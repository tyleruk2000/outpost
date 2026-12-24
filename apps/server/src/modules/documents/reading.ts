/**
 * How a document is shown and how it is found: the row as the API gives it (with its tags,
 * the book it is a chapter of, and whether its storage is connected), and its entry in search.
 */
import type { DocumentDto } from "@outpost/shared";
import { eq, inArray, sql } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { formatForExt } from "../../core/ingest/file-types.ts";
import { bookChapters, bookDetails, collections, documents } from "../../db/schema.ts";
import type { ExtractedSection } from "./extract-types.ts";
import type { ExtractedStore } from "./extracted-store.ts";
import type { DocumentTags } from "./tags.ts";

type DocumentRow = typeof documents.$inferSelect;

export const SEARCH_KIND = "document";

export type DocumentReading = ReturnType<typeof createDocumentReading>;

export function createDocumentReading(
  ctx: AppContext,
  deps: { findRow: (id: string) => DocumentRow | undefined; extracted: ExtractedStore; tagNames: DocumentTags["tagNames"] },
) {
  const { db } = ctx;
  const { storage, search } = ctx.services;
  const { findRow, extracted, tagNames } = deps;

  // ── Reading ──

  /** The book each of these documents is a chapter of, for those that are. */
  function booksOf(documentIds: string[]): Map<string, { collectionId: string; title: string; number: string | null }> {
    const found = new Map<string, { collectionId: string; title: string; number: string | null }>();
    if (documentIds.length === 0) return found;
    const rows = db
      .select({
        documentId: bookChapters.documentId,
        collectionId: bookChapters.collectionId,
        title: collections.title,
        number: bookChapters.number,
      })
      .from(bookChapters)
      .innerJoin(collections, eq(collections.id, bookChapters.collectionId))
      .where(inArray(bookChapters.documentId, documentIds))
      .all();
    for (const { documentId, ...book } of rows) found.set(documentId, book);
    return found;
  }

  /**
   * The name of the series a book from Calibre is in, for search to find it by: the name alone,
   * so that the bare words "series" and "book" do not find every book of every series.
   */
  function seriesLine(documentId: string): string | null {
    const row = db.select({ series: bookDetails.series }).from(bookDetails).where(eq(bookDetails.documentId, documentId)).get();
    return row?.series || null;
  }

  /** True for every document that is not a chapter of a book. */
  const notAChapter = sql`not exists (select 1 from ${bookChapters} where ${bookChapters.documentId} = ${documents.id})`;

  function toDtos(rows: DocumentRow[]): DocumentDto[] {
    const names = tagNames(rows.map((row) => row.id));
    const books = booksOf(rows.map((row) => row.id));
    const connected = new Set(
      storage
        .list()
        .filter((location) => location.status === "available")
        .map((location) => location.id),
    );
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      originalName: row.originalName,
      // Rows written by an older version with a type no longer on the list still show.
      type: formatForExt(row.ext)?.type ?? "text",
      mime: row.mime,
      ext: row.ext,
      sizeBytes: row.sizeBytes,
      sha256: row.sha256,
      locationId: row.locationId,
      locationAvailable: connected.has(row.locationId),
      relPath: row.relPath,
      ownFile: !row.keptInPlace,
      category: row.category,
      description: row.description,
      author: row.author,
      source: row.source,
      language: row.language,
      tags: names.get(row.id) ?? [],
      pageCount: row.pageCount,
      extraction: row.extraction,
      extractionDetail: row.extractionDetail,
      textChars: row.textChars,
      scanPages: row.scanPages,
      ocrPages: row.ocrPages,
      ocrDetail: row.ocrDetail,
      fileUrl: `/api/documents/${row.id}/file`,
      book: books.get(row.id) ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }

  const toDto = (row: DocumentRow) => toDtos([row])[0]!;

  // ── Search ──

  function index(row: DocumentRow, sections: ExtractedSection[]): void {
    // A chapter is told apart from other chapters of the same name by its book.
    const book = booksOf([row.id]).get(row.id);
    // A recording has no text, so its author is what search can find it by. A chapter is found through its book.
    const byline: ExtractedSection[] = !book && row.author && formatForExt(row.ext)?.type === "audio" ? [{ text: `By ${row.author}` }] : [];
    // A book's series is found as its title is: "Discworld" finds every book of it.
    const series = seriesLine(row.id);
    if (series) byline.push({ text: series });
    search.upsert({
      kind: SEARCH_KIND,
      entityId: row.id,
      title: row.title,
      subtitle: book ? `${book.title}${book.number ? `, chapter ${book.number}` : ""}` : row.author || row.originalName,
      collection: row.category,
      url: `/library/documents/${row.id}`,
      sourcePath: row.relPath,
      tags: tagNames([row.id]).get(row.id) ?? [],
      sections: [...byline, ...sections],
    });
  }

  /** Refreshes the search entry after a change to title, tags or other metadata. */
  async function reindex(id: string): Promise<void> {
    const sections = await extracted.read(id);
    const row = findRow(id);
    if (row) index(row, sections);
  }

  return { notAChapter, toDtos, toDto, index, reindex };
}
