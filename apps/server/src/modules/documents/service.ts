/**
 * The document library: files a person adds, kept exactly as they were given.
 *
 * A document is a row with a stable id plus one original file in a storage location
 * (`locationId` + `relPath`). The original is never modified. Everything Outpost
 * derives from it (extracted text, the search entry) lives in the data directory and
 * can be rebuilt from the original at any time.
 *
 * Files arrive two ways, through an upload or through `ingestFile` for a file already
 * on disk, and both end in `commit`: check for a duplicate, move the staged file into
 * `documents/<id>/`, record it, and queue reading its text.
 *
 * This file holds what a person can ask of the library. A document's tags are in `tags.ts`,
 * how it is shown and found in `reading.ts`, adding one in `adding.ts`, and reading its text
 * in `extraction.ts` (OCR, in `ocr.ts`).
 */
import fs from "node:fs";
import path from "node:path";
import type {
  DocumentDto,
  DocumentFacets,
  DocumentListResponse,
  DocumentPatch,
  DocumentSort,
  DocumentTextResponse,
  DocumentType,
  OcrStatus,
  TagDto,
} from "@outpost/shared";
import { and, asc, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest, messageOf, notFound } from "../../core/errors.ts";
import { resolveInside } from "../../core/fs-safe.ts";
import { extensionsOfType, formatForExt } from "../../core/ingest/file-types.ts";
import { discardPart, INCOMING_DIR, type StagedFile } from "../../core/ingest/staging.ts";
import type { JobRow } from "../../core/jobs.ts";
import { bookDetails, documents, documentTags, tags } from "../../db/schema.ts";
import type { LocationRow } from "../storage/service.ts";
import { blankToNull, type CommitOptions, createDocumentAdding, type IngestInput, type IngestOutcome, MAX_TITLE_LENGTH } from "./adding.ts";
import { createExtractedStore } from "./extracted-store.ts";
import { createDocumentExtraction, EXTRACT_JOB } from "./extraction.ts";
import { createDocumentOcr } from "./ocr.ts";
import { createPdfBudget } from "./pdf-budget.ts";
import { createDocumentReading, SEARCH_KIND } from "./reading.ts";
import { cleanTags, createDocumentTags, tagKey } from "./tags.ts";

export type { CommitOptions, IngestInput, IngestOutcome };
export { cleanTags, EXTRACT_JOB };

export type DocumentRow = typeof documents.$inferSelect;

/** Part files older than this at start-up belong to uploads that never finished. */
const STALE_PART_MS = 24 * 60 * 60 * 1000;

export interface DocumentListQuery {
  /** Matches part of the title or the original file name. */
  q?: string;
  category?: string;
  tag?: string;
  type?: DocumentType;
  /**
   * Chapters of books are left out of the list unless it is being searched by name
   * (`q`) or by tag: a book is one thing in the library, reached from its own page.
   * True lists them always, false never.
   */
  chapters?: boolean;
  sort?: DocumentSort;
  order?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

export interface DocumentsService {
  /** Throws `not_found` when there is no such document. */
  get(id: string): DocumentDto;
  /** Absolute path of the original. Throws `storage_unavailable` while its location is disconnected. */
  absolutePath(id: string): string;
  /**
   * `absolutePath`, for reading the original: on a network share the folders above it are looked
   * at first (`storage.resolveForReading`), so one swapped for a link that leads out of every
   * storage location is not read through. Open it with `openRegularFile`.
   */
  pathForReading(id: string): Promise<string>;
  /**
   * Adds a file that is already on disk, with the same validation, hashing, duplicate
   * detection and text extraction as an upload. Throws `AppError` when it is refused.
   */
  ingestFile(input: IngestInput): Promise<IngestOutcome>;
  list(query?: DocumentListQuery): DocumentListResponse;
  facets(): DocumentFacets;
  update(id: string, patch: DocumentPatch): Promise<DocumentDto>;
  /**
   * Removes a document and, because the person asked, its original file. With
   * `forget` only Outpost's record goes and the file is left where it is. A file Outpost
   * did not place itself (recorded where it lay, as a book in a Calibre folder is) is
   * always left, whatever the caller asks: `fileKept` says which happened.
   */
  remove(id: string, options?: { forget?: boolean }): Promise<{ fileKept: boolean }>;
  /** Writes the search entry again, after another module recorded more about the document (a book's series). */
  refreshSearch(id: string): Promise<void>;
  /** Records that another module has moved the original. Touches no files. */
  relocate(id: string, locationId: string, relPath: string): Promise<DocumentDto>;
  /** Queues reading the text again, unless that is already under way. */
  reextract(id: string): { document: DocumentDto; job: JobRow };
  /** Whether this installation can read text from scans (OCR), and with which languages. */
  ocrStatus(): Promise<OcrStatus>;
  /**
   * Queues reading the text of scanned pages or of an image by OCR, or returns the job
   * already doing so. With `redo`, pages OCR has read before are read again.
   */
  ocr(id: string, options?: { redo?: boolean }): Promise<{ document: DocumentDto; job: JobRow }>;
  text(id: string, page?: number): Promise<DocumentTextResponse>;
  tags(): TagDto[];
  /** The location an upload goes to. Throws `storage_unavailable` when it is disconnected. */
  uploadLocation(locationId?: string): LocationRow;
  /** Turns a staged file into a document (or reports the duplicate). Consumes the part file. */
  commitStaged(staged: StagedFile, options: CommitOptions): Promise<IngestOutcome>;
}

declare module "../../core/context.ts" {
  interface Services {
    documents: DocumentsService;
  }
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");
const subjectOf = (id: string) => `document:${id}`;

export function createDocumentsService(ctx: AppContext): DocumentsService {
  const { db, sqlite, events } = ctx;
  const { storage, search, settings } = ctx.services;
  const extracted = createExtractedStore(ctx);
  /** Shared by text extraction and OCR: how much of their PDFs the workers hold at once. */
  const pdfBudget = createPdfBudget();

  const findRow = (id: string) => db.select().from(documents).where(eq(documents.id, id)).get();
  const changed = (id: string) => events.publish({ type: "documents.changed", id });

  function requireRow(id: string): DocumentRow {
    const row = findRow(id);
    if (!row) throw notFound("Document");
    return row;
  }

  // ── Tags ──

  const tagging = createDocumentTags(ctx);
  const { tagNames, tagIdsOf, pruneTag, setTags } = tagging;

  // ── Reading and search ──

  const reading = createDocumentReading(ctx, { findRow, extracted, tagNames });
  const { notAChapter, toDtos, toDto, index, reindex } = reading;

  // ── Adding ──

  function enqueueExtraction(row: DocumentRow): JobRow {
    // Named by the file: a title taken from the file's name now is replaced by the one reading finds ("kit-list" becomes
    // "Kit list"), and the task would have gone on naming the document by a name it no longer has.
    return ctx.jobs.enqueue(
      EXTRACT_JOB,
      { documentId: row.id },
      { title: `Reading text from "${row.originalName || row.title}"`, subject: subjectOf(row.id) },
    );
  }

  /**
   * Changes to one document's stored text run one at a time. Reading the file's own
   * text and OCR both rewrite the same stored file, and may finish close together.
   */
  const textLocks = new Map<string, Promise<unknown>>();
  function exclusive<T>(id: string, task: () => Promise<T>): Promise<T> {
    const run = (textLocks.get(id) ?? Promise.resolve()).then(task, task);
    const settled = run.catch(() => undefined);
    textLocks.set(id, settled);
    void settled.then(() => {
      if (textLocks.get(id) === settled) textLocks.delete(id);
    });
    return run;
  }

  const ocr = createDocumentOcr(ctx, { findRow, index, changed, subjectOf, extracted, exclusive, pdfBudget });

  const { uploadLocation, oneAtATime, commit, ingestFile } = createDocumentAdding(ctx, {
    requireRow,
    changed,
    enqueueExtraction,
    tags: tagging,
    reading,
  });

  // ── Text extraction ──

  createDocumentExtraction(ctx, { findRow, changed, index, extracted, exclusive, ocr, pdfBudget });

  /** Removes part files left behind by uploads that were cut off by a crash or restart. */
  async function sweepIncoming(): Promise<void> {
    const cutoff = Date.now() - STALE_PART_MS;
    for (const location of storage.list()) {
      if (location.status !== "available") continue;
      const dir = await storage.resolveChecked(location.id, INCOMING_DIR).catch(() => null);
      if (!dir) continue;
      for (const name of await fs.promises.readdir(dir).catch(() => [] as string[])) {
        if (!name.endsWith(".part")) continue;
        const file = path.join(dir, name);
        const stat = await fs.promises.stat(file).catch(() => undefined);
        if (stat?.isFile() && stat.mtimeMs < cutoff) await discardPart(file);
      }
    }
  }
  void sweepIncoming().catch((error) => ctx.log.warn({ err: error }, "could not clean up unfinished uploads"));

  // Documents read before OCR existed have no count of scanned pages. Those with no
  // text at all are counted here so that they offer OCR too; a PDF with only some
  // pages scanned is counted the next time its text is read.
  const mostPages = settings.get("indexing.maxPdfPages");
  sqlite
    .prepare(
      `UPDATE documents SET scan_pages = CASE WHEN ext = 'pdf' THEN min(page_count, @most) ELSE 1 END
       WHERE scan_pages = 0 AND ocr_pages IS NULL AND extraction = 'unsupported' AND text_chars = 0
         AND ((ext = 'pdf' AND page_count > 0) OR ext IN ('png', 'jpg', 'jpeg', 'gif', 'webp'))`,
    )
    .run({ most: mostPages > 0 ? mostPages : Number.MAX_SAFE_INTEGER });

  // Counted as the list shows them: a book's chapters are not separate documents here.
  const loose = "NOT EXISTS (SELECT 1 FROM book_chapters bc WHERE bc.document_id = documents.id)";
  const facetStatements = {
    categories: sqlite.prepare(
      `SELECT min(category) AS name, count(*) AS count FROM documents
       WHERE category IS NOT NULL AND category != '' AND ${loose}
       GROUP BY category COLLATE NOCASE ORDER BY count DESC, name COLLATE NOCASE`,
    ),
    tags: sqlite.prepare(
      `SELECT t.name AS name, count(*) AS count FROM document_tags dt JOIN tags t ON t.id = dt.tag_id
       GROUP BY t.id ORDER BY count DESC, t.name COLLATE NOCASE`,
    ),
    types: sqlite.prepare(`SELECT ext, count(*) AS count FROM documents WHERE ${loose} GROUP BY ext`),
    totals: sqlite.prepare(`SELECT count(*) AS total, coalesce(sum(size_bytes), 0) AS totalBytes FROM documents WHERE ${loose}`),
    // An audiobook of several files is one book, kept as a collection; the Library offers it under "Audiobooks".
    audiobooks: sqlite.prepare(`SELECT count(*) AS count FROM collections WHERE json_extract(meta, '$.audiobook') IS NOT NULL`),
  };
  const tagList = sqlite.prepare(
    `SELECT t.id AS id, t.name AS name, count(dt.document_id) AS documentCount
     FROM tags t LEFT JOIN document_tags dt ON dt.tag_id = t.id
     GROUP BY t.id ORDER BY t.name COLLATE NOCASE`,
  );

  // ── The service ──

  const sortColumn: Record<DocumentSort, SQL> = {
    added: sql`${documents.createdAt}`,
    title: sql`${documents.title} collate nocase`,
    size: sql`${documents.sizeBytes}`,
  };

  const service: DocumentsService = {
    get: (id) => toDto(requireRow(id)),

    absolutePath(id) {
      const row = requireRow(id);
      return storage.resolve(row.locationId, row.relPath);
    },

    async pathForReading(id) {
      const row = requireRow(id);
      return storage.resolveForReading(row.locationId, row.relPath);
    },

    ingestFile,
    uploadLocation,
    commitStaged: (staged, options) => oneAtATime(() => commit(staged, options)),

    list(query = {}) {
      const conditions: SQL[] = [];
      if (query.q) {
        const pattern = `%${escapeLike(query.q)}%`;
        conditions.push(
          sql`(${documents.title} like ${pattern} escape '\\' or ${documents.originalName} like ${pattern} escape '\\' or exists (select 1 from ${bookDetails} where ${bookDetails.documentId} = ${documents.id} and ${bookDetails.series} like ${pattern} escape '\\'))`,
        );
      }
      if (query.category) conditions.push(sql`${documents.category} = ${query.category} collate nocase`);
      if (query.type) conditions.push(inArray(documents.ext, extensionsOfType(query.type)));
      if (query.tag) {
        const wanted = tagKey(query.tag.trim());
        const tag = db
          .select()
          .from(tags)
          .all()
          .find((candidate) => tagKey(candidate.name) === wanted);
        if (!tag) return { documents: [], total: 0 };
        conditions.push(
          sql`exists (select 1 from ${documentTags} where ${documentTags.documentId} = ${documents.id} and ${documentTags.tagId} = ${tag.id})`,
        );
      }
      if (!(query.chapters ?? Boolean(query.q || query.tag))) conditions.push(notAChapter);
      const where = conditions.length > 0 ? and(...conditions) : undefined;
      const sort = query.sort ?? "added";
      // Newest and largest first, but titles from A to Z, unless asked otherwise.
      const direction = (query.order ?? (sort === "title" ? "asc" : "desc")) === "asc" ? asc : desc;
      const rows = db
        .select()
        .from(documents)
        .where(where)
        .orderBy(direction(sortColumn[sort]), direction(documents.id))
        .limit(Math.min(Math.max(query.limit ?? 50, 1), 200))
        .offset(Math.max(query.offset ?? 0, 0))
        .all();
      const total = db.select({ n: sql<number>`count(*)` }).from(documents).where(where).get()?.n ?? 0;
      return { documents: toDtos(rows), total };
    },

    facets() {
      const byType = new Map<DocumentType, number>();
      for (const row of facetStatements.types.all() as Array<{ ext: string; count: number }>) {
        const type = formatForExt(row.ext)?.type ?? "text";
        byType.set(type, (byType.get(type) ?? 0) + row.count);
      }
      const books = (facetStatements.audiobooks.get() as { count: number }).count;
      if (books > 0) byType.set("audio", (byType.get("audio") ?? 0) + books);
      const totals = facetStatements.totals.get() as { total: number; totalBytes: number };
      return {
        categories: facetStatements.categories.all() as Array<{ name: string; count: number }>,
        tags: facetStatements.tags.all() as Array<{ name: string; count: number }>,
        types: [...byType].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
        total: totals.total,
        totalBytes: totals.totalBytes,
      };
    },

    async update(id, patch) {
      requireRow(id);
      const set: Partial<DocumentRow> = { updatedAt: Date.now() };
      if (patch.title !== undefined) {
        const title = patch.title.trim();
        if (!title) throw badRequest("A document needs a title.");
        set.title = title.slice(0, MAX_TITLE_LENGTH);
      }
      if (patch.description !== undefined) set.description = blankToNull(patch.description);
      if (patch.category !== undefined) set.category = blankToNull(patch.category);
      if (patch.author !== undefined) set.author = blankToNull(patch.author);
      if (patch.source !== undefined) set.source = blankToNull(patch.source);
      if (patch.language !== undefined) set.language = blankToNull(patch.language);
      const tagList = patch.tags === undefined ? undefined : cleanTags(patch.tags);
      sqlite.transaction(() => {
        db.update(documents).set(set).where(eq(documents.id, id)).run();
        if (tagList) setTags(id, tagList);
      })();
      await reindex(id);
      changed(id);
      return toDto(requireRow(id));
    },

    async remove(id, options = {}) {
      const row = requireRow(id);
      const location = storage.get(row.locationId);
      // The server decides, not the caller: a file Outpost did not place is the person's, and stays.
      const forget = options.forget === true || row.keptInPlace;
      if (!forget && !storage.isAvailable(location.id)) {
        throw new AppError(
          "storage_unavailable",
          storage.unavailableMessage(
            location,
            `"${location.name}" is not connected, so the file of "${row.title}" cannot be deleted. Reconnect it and try again, or remove only Outpost's record of this document and leave the file where it is.`,
          ),
          { locationId: location.id, canForget: true },
        );
      }
      // Stop reading a file that is about to go, rather than let that job fail on it.
      for (const job of ctx.jobs.findBySubject(subjectOf(id))) {
        if (job.state === "queued" || job.state === "running" || job.state === "paused") ctx.jobs.cancel(job.id);
      }
      if (!forget) {
        const deleteFileAt = async (at: { locationId: string; relPath: string }) => {
          const where = storage.get(at.locationId);
          // Never deleted through a link that leads out of the storage locations.
          const file = await storage.resolveChecked(where.id, at.relPath);
          // Only the folder Outpost made for this document goes with it. A file that
          // was relocated somewhere else leaves its surroundings alone.
          const ownFolder = `documents/${row.id}`;
          const folder = at.relPath.startsWith(`${ownFolder}/`) ? await storage.resolveChecked(where.id, ownFolder) : null;
          try {
            await fs.promises.rm(file, { force: true });
            if (folder) await fs.promises.rm(folder, { recursive: true, force: true });
          } catch (error) {
            throw new AppError(
              "storage_unavailable",
              `The file of "${row.title}" could not be deleted from "${where.name}" (${messageOf(error)}). Check that the drive is writable and try again. Nothing was removed.`,
              { locationId: where.id },
            );
          }
        };
        let deleted = { locationId: row.locationId, relPath: row.relPath };
        await deleteFileAt(deleted);
        // A move that was copying this document may have pointed its record at the copy while the file was
        // being deleted (outpost-hxty): the document's file is then the copy, and it goes as well. Only a
        // file the record names is removed; a move changes the record once, so this settles at once.
        for (let round = 0; round < 3; round += 1) {
          const now = findRow(id);
          if (!now || (now.locationId === deleted.locationId && now.relPath === deleted.relPath)) break;
          deleted = { locationId: now.locationId, relPath: now.relPath };
          if (!storage.isAvailable(deleted.locationId)) break;
          await deleteFileAt(deleted);
        }
      }
      const tagIds = tagIdsOf(id);
      sqlite.transaction(() => {
        db.delete(documents).where(eq(documents.id, id)).run();
        for (const tagId of tagIds) pruneTag.run({ id: tagId });
      })();
      search.remove(SEARCH_KIND, id);
      await extracted.remove(id);
      changed(id);
      return { fileKept: forget };
    },

    refreshSearch: (id) => reindex(id),

    async relocate(id, locationId, relPath) {
      requireRow(id);
      const location = storage.get(locationId);
      const relative = path.relative(location.path, resolveInside(location.path, relPath)).split(path.sep).join("/");
      if (!relative) throw badRequest("A document's path must name a file inside the storage location.");
      db.update(documents).set({ locationId, relPath: relative, updatedAt: Date.now() }).where(eq(documents.id, id)).run();
      await reindex(id);
      changed(id);
      return toDto(requireRow(id));
    },

    reextract(id) {
      const row = requireRow(id);
      const underWay = ctx.jobs
        .findBySubject(subjectOf(id))
        .find((job) => job.type === EXTRACT_JOB && (job.state === "queued" || job.state === "running"));
      if (underWay) return { document: toDto(row), job: underWay };
      // The two would rewrite the same stored text. What OCR has finished is kept.
      ocr.cancel(id);
      // Fails now, with a clear message, rather than later in the background.
      if (formatForExt(row.ext)?.type !== "image") storage.resolve(row.locationId, row.relPath);
      db.update(documents).set({ extraction: "pending", extractionDetail: null, updatedAt: Date.now() }).where(eq(documents.id, id)).run();
      const fresh = requireRow(id);
      const job = enqueueExtraction(fresh);
      changed(id);
      return { document: toDto(fresh), job };
    },

    ocrStatus: () => ocr.status(),

    async ocr(id, options = {}) {
      const job = await ocr.start(requireRow(id), options);
      return { document: toDto(requireRow(id)), job };
    },

    async text(id, page) {
      const row = requireRow(id);
      const sections = await extracted.read(id);
      const wanted = page === undefined ? sections : sections.filter((section) => section.page === page);
      return {
        documentId: row.id,
        extraction: row.extraction,
        extractionDetail: row.extractionDetail,
        pageCount: row.pageCount,
        sections: wanted.map((section) => ({
          page: section.page ?? null,
          heading: section.heading ?? null,
          text: section.text,
          ocr: section.ocr === true,
        })),
      };
    },

    tags: () => tagList.all() as TagDto[],
  };

  return service;
}
