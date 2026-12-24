/**
 * Highlights on pages of reference archives (Wikipedia and the like).
 *
 * They live in `reference_highlights`, under the archive's name without its date (the key
 * learning progress uses), so that updating an archive, or taking it away and adding it
 * again, keeps them. Nothing here reads an archive: the reader says which page is on show
 * and which words were selected, as the archive's page reported them through the proxy's
 * script, so every field is treated as words a stranger typed. A passage is found again
 * on the page by its words; one whose words are no longer there stays listed.
 */
import {
  HIGHLIGHT_CONTEXT_CHARS,
  MAX_HIGHLIGHT_CHARS,
  MAX_HIGHLIGHT_NOTE_CHARS,
  MAX_REFERENCE_HIGHLIGHTS_PER_PAGE,
  type NoteNodeJson,
  type ReferenceHighlightDto,
  referenceHighlightUrl,
  referenceReaderUrl,
} from "@outpost/shared";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { badRequest, conflict, notFound } from "../../core/errors.ts";
import { newId } from "../../core/ids.ts";
import type { CollectionRow } from "../collections/service.ts";
import { archiveKey } from "../learning/archive-key.ts";

type Row = ReferenceHighlightRow;

export const REFERENCE_SEARCH_KIND = "highlight";
const TITLE_MAX = 200;

export interface ReferenceHighlightRow {
  id: string;
  archive: string;
  archiveTitle: string;
  path: string;
  title: string;
  exact: string;
  prefix: string;
  suffix: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}

/** An address inside an archive, as the reader decoded it: no climbing out, no control characters. */
const pagePath = z
  .string()
  .max(2000)
  .refine((value) => !value.split("/").includes("..") && !/\p{Cc}/u.test(value), "That is not a page of the archive.");
const collectionId = z.string().min(1).max(100);

export const referenceCreateBody = z.object({
  collectionId,
  path: pagePath,
  title: z.string().max(1000).optional(),
  exact: z.string().max(MAX_HIGHLIGHT_CHARS * 2),
  prefix: z
    .string()
    .max(HIGHLIGHT_CONTEXT_CHARS * 4)
    .optional(),
  suffix: z
    .string()
    .max(HIGHLIGHT_CONTEXT_CHARS * 4)
    .optional(),
  note: z.string().max(MAX_HIGHLIGHT_NOTE_CHARS).optional(),
});
export type ReferenceCreateInput = z.infer<typeof referenceCreateBody>;
export const referenceListQuery = z.object({ collectionId, path: pagePath.optional() });
export const referenceToNotesBody = z.object({ collectionId, path: pagePath.optional() });

export interface ReferenceHighlights {
  /** The highlights of an installed archive, or of one page of it. */
  list(collection: string, path?: string): ReferenceHighlightDto[];
  search(query: string, limit: number): ReferenceHighlightDto[];
  find(id: string): ReferenceHighlightDto | null;
  create(input: ReferenceCreateInput): ReferenceHighlightDto;
  update(id: string, note: string, baseUpdatedAt?: number): ReferenceHighlightDto;
  remove(id: string): void;
  toNotes(collection: string, path?: string): { id: string; title: string };
  /**
   * Takes in a highlight made elsewhere (on a portable drive), as it was, whether or not its archive is here.
   * The caller has checked every field and that no such passage is marked already.
   */
  adopt(highlight: Omit<ReferenceHighlightRow, "updatedAt">): ReferenceHighlightDto;
  /** Writes every search entry again: an archive was added, renamed or taken away. */
  reindex(): void;
  /** Deletes every one, with its place in search ("erase everything"). How many there were. */
  eraseAll(): number;
}

const COLUMNS = `id, archive, archive_title AS archiveTitle, path, title, exact, prefix, suffix, note, created_at AS createdAt, updated_at AS updatedAt`;

/** Collapses runs of white space, and drops control characters a page might have sent. */
const squash = (value: string) => value.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ");

export function createReferenceHighlights(ctx: AppContext): ReferenceHighlights {
  const { sqlite } = ctx;
  const { search, notes } = ctx.services;

  const getStatement = sqlite.prepare(`SELECT ${COLUMNS} FROM reference_highlights WHERE id = ?`);
  const allStatement = sqlite.prepare(`SELECT ${COLUMNS} FROM reference_highlights`);
  const archiveStatement = sqlite.prepare(
    `SELECT ${COLUMNS} FROM reference_highlights WHERE archive = ? ORDER BY title COLLATE NOCASE, path, created_at, id`,
  );
  const pageStatement = sqlite.prepare(
    `SELECT ${COLUMNS} FROM reference_highlights WHERE archive = ? AND path = ? ORDER BY created_at, id`,
  );
  const countStatement = sqlite.prepare(`SELECT count(*) AS n FROM reference_highlights WHERE archive = ? AND path = ?`);
  const sameStatement = sqlite.prepare(
    `SELECT ${COLUMNS} FROM reference_highlights
      WHERE archive = @archive AND path = @path AND exact = @exact AND prefix = @prefix AND suffix = @suffix`,
  );
  const insert = sqlite.prepare(
    `INSERT INTO reference_highlights (id, archive, archive_title, path, title, exact, prefix, suffix, note, created_at, updated_at)
     VALUES (@id, @archive, @archiveTitle, @path, @title, @exact, @prefix, @suffix, @note, @createdAt, @updatedAt)`,
  );
  const setNote = sqlite.prepare(`UPDATE reference_highlights SET note = ?, updated_at = ? WHERE id = ?`);
  const deleteStatement = sqlite.prepare(`DELETE FROM reference_highlights WHERE id = ?`);
  const searchStatement = sqlite.prepare(
    `SELECT ${COLUMNS} FROM reference_highlights
      WHERE @q = '' OR exact LIKE @like ESCAPE '\\' OR note LIKE @like ESCAPE '\\' OR title LIKE @like ESCAPE '\\' OR archive_title LIKE @like ESCAPE '\\'
      ORDER BY updated_at DESC, id LIMIT @limit`,
  );

  /** Installed archives by the key highlights are kept under; one that can be read wins over one that cannot. */
  function installed(): Map<string, CollectionRow> {
    const byKey = new Map<string, CollectionRow>();
    for (const row of ctx.services.collections.list({ kind: "zim" })) {
      const key = archiveKey(row);
      if (key && (!byKey.has(key) || row.status === "installed")) byKey.set(key, row);
    }
    return byKey;
  }

  function archiveOf(id: string): { row: CollectionRow; key: string } {
    const row = ctx.services.collections.get(id);
    const key = row?.kind === "zim" ? archiveKey(row) : null;
    if (!row || !key) throw notFound("Collection");
    return { row, key };
  }

  function toDto(row: Row, byKey = installed()): ReferenceHighlightDto {
    const collection = byKey.get(row.archive);
    const here = collection?.status === "installed" ? collection : undefined;
    return {
      ...row,
      archiveTitle: collection?.title ?? row.archiveTitle,
      collectionId: here?.id ?? null,
      url: referenceHighlightUrl(row.id),
      readerUrl: here ? referenceReaderUrl(here.id, row.path, row.id) : null,
    };
  }

  function getRow(id: string): Row {
    const row = getStatement.get(id) as Row | undefined;
    if (!row) throw notFound("That highlight");
    return row;
  }

  function index(row: Row, byKey = installed()): void {
    const archiveTitle = byKey.get(row.archive)?.title ?? row.archiveTitle;
    search.upsert({
      kind: REFERENCE_SEARCH_KIND,
      entityId: row.id,
      title: row.title || archiveTitle,
      subtitle: row.note || archiveTitle,
      collection: "Highlights",
      url: referenceHighlightUrl(row.id),
      tags: [],
      sections: [{ text: row.exact }, ...(row.note ? [{ heading: "Margin note", text: row.note }] : [])],
    });
  }

  const escapeLike = (value: string) => value.replace(/[\\%_]/g, (match) => `\\${match}`);

  const service: ReferenceHighlights = {
    list(collection, path) {
      const { key } = archiveOf(collection);
      const rows = (path === undefined ? archiveStatement.all(key) : pageStatement.all(key, path)) as Row[];
      const byKey = installed();
      return rows.map((row) => toDto(row, byKey));
    },

    search(query, limit) {
      const q = query.trim();
      const byKey = installed();
      return (searchStatement.all({ q, like: `%${escapeLike(q)}%`, limit }) as Row[]).map((row) => toDto(row, byKey));
    },

    find(id) {
      const row = getStatement.get(id) as Row | undefined;
      return row ? toDto(row) : null;
    },

    create(input) {
      const archive = archiveOf(input.collectionId);
      const exact = squash(input.exact).trim();
      if (!exact) throw badRequest("Select some words to mark first.");
      if (exact.length > MAX_HIGHLIGHT_CHARS) {
        throw badRequest(`A highlight can mark up to ${MAX_HIGHLIGHT_CHARS.toLocaleString("en-GB")} characters. Select a shorter passage.`);
      }
      const now = Date.now();
      const row: Row = {
        id: newId(),
        archive: archive.key,
        archiveTitle: archive.row.title.slice(0, TITLE_MAX),
        path: input.path,
        title: squash(input.title ?? "")
          .trim()
          .slice(0, TITLE_MAX),
        exact,
        prefix: squash(input.prefix ?? "").slice(-HIGHLIGHT_CONTEXT_CHARS),
        suffix: squash(input.suffix ?? "").slice(0, HIGHLIGHT_CONTEXT_CHARS),
        note: (input.note ?? "").trim(),
        createdAt: now,
        updatedAt: now,
      };
      // The same passage marked twice is one highlight; a note given the second time is added to it.
      const same = sameStatement.get(row) as Row | undefined;
      if (same) return row.note && !same.note ? service.update(same.id, row.note) : toDto(same);
      if ((countStatement.get(row.archive, row.path) as { n: number }).n >= MAX_REFERENCE_HIGHLIGHTS_PER_PAGE) {
        throw badRequest(`A page can carry up to ${MAX_REFERENCE_HIGHLIGHTS_PER_PAGE} highlights. Delete one from this page first.`);
      }
      insert.run(row);
      index(row);
      ctx.events.publish({ type: "highlights.changed" });
      return toDto(row);
    },

    adopt(highlight) {
      const taken =
        getStatement.get(highlight.id) !== undefined ||
        sqlite.prepare("SELECT 1 FROM document_highlights WHERE id = ?").get(highlight.id) !== undefined;
      const row: Row = { ...highlight, id: taken ? newId() : highlight.id, updatedAt: Date.now() };
      insert.run(row);
      index(row);
      ctx.events.publish({ type: "highlights.changed" });
      return toDto(row);
    },

    update(id, note, baseUpdatedAt) {
      const row = getRow(id);
      if (baseUpdatedAt !== undefined && row.updatedAt > baseUpdatedAt)
        throw conflict(
          "This highlight's note was changed somewhere else after you opened it. Your note was not saved over it; open it again to see the newer one.",
          { current: { updatedAt: row.updatedAt, note: row.note } },
        );
      const next = { ...row, note: note.trim(), updatedAt: Math.max(Date.now(), row.updatedAt + 1) };
      setNote.run(next.note, next.updatedAt, id);
      index(next);
      ctx.events.publish({ type: "highlights.changed" });
      return toDto(next);
    },

    remove(id) {
      getRow(id);
      deleteStatement.run(id);
      search.remove(REFERENCE_SEARCH_KIND, id);
      ctx.events.publish({ type: "highlights.changed" });
    },

    toNotes(collection, path) {
      const { row: archive } = archiveOf(collection);
      const rows = service.list(collection, path);
      if (rows.length === 0) throw badRequest("There are no highlights to copy. Mark a passage first.");
      const text = (value: string, href?: string): NoteNodeJson =>
        href ? { type: "text", text: value, marks: [{ type: "link", attrs: { href } }] } : { type: "text", text: value };
      const paragraph = (...content: NoteNodeJson[]): NoteNodeJson => ({ type: "paragraph", content });
      const from = path !== undefined && rows[0]!.title ? `${rows[0]!.title} in ${archive.title}` : archive.title;
      const content: NoteNodeJson[] = [paragraph(text("From "), text(from, referenceReaderUrl(archive.id, path ?? "")), text("."))];
      for (const row of rows) {
        content.push({ type: "blockquote", content: [paragraph(text(row.exact))] });
        if (row.note) content.push(paragraph(text(row.note)));
        content.push(paragraph(text(row.title || "Go to the passage", row.url)));
      }
      const page = notes.create({ title: `Highlights from ${from}`.slice(0, 300), content: { type: "doc", content } });
      return { id: page.id, title: page.title };
    },

    reindex() {
      const byKey = installed();
      for (const row of allStatement.all() as Row[]) index(row, byKey);
    },

    eraseAll() {
      const rows = allStatement.all() as Row[];
      for (const row of rows) {
        deleteStatement.run(row.id);
        search.remove(REFERENCE_SEARCH_KIND, row.id);
      }
      if (rows.length > 0) ctx.events.publish({ type: "highlights.changed" });
      return rows.length;
    },
  };
  return service;
}
