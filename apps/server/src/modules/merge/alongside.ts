/**
 * What comes home with the pages and documents without being asked about one by one:
 * highlights (in documents and on pages of reference archives) and earlier versions of
 * pages. Both are only ever added to; nothing at home is removed or written over.
 *
 * Highlights:
 * - one made on the drive is added, if its document is at home (or came with this merge);
 * - a note changed on the drive replaces home's when home's was not changed, and is added
 *   under home's when both were ("From the drive: …"), unless together they are too long;
 * - one deleted on the drive stays at home; one deleted at home is not brought back.
 * Earlier versions made on the drive are added to the page they belong to.
 *
 * "Made on the drive" is told from the record the drive carries (the highlights and
 * versions there were when it was written). A drive written before that record covered
 * them is read by dates: a highlight made or changed after the drive was written counts
 * as the drive's (its versions are all the drive's, as none were carried then). A drive
 * from another library offers what its own record does not hold.
 *
 * The drive's database is whatever was on the drive: every value is checked, and the
 * content of a version goes through the same sanitiser as a page.
 */
import { encryptedNoteArmor, HIGHLIGHT_CONTEXT_CHARS, MAX_HIGHLIGHT_CHARS, MAX_HIGHLIGHT_NOTE_CHARS } from "@outpost/shared";
import type Database from "better-sqlite3";
import type { AppContext } from "../../core/context.ts";
import { yieldToEventLoop } from "../../core/event-loop.ts";
import { type Baseline, highlightNoteHash, isId, LIMITS, readBaseline, tableExists } from "./fingerprint.ts";

type Sqlite = InstanceType<typeof Database>;

export interface AlongsideOptions {
  /** The record the drive carries, whoever wrote it; null when it has none. */
  baseline: Baseline | null;
  /** Whether the drive was written by another library. */
  otherLibrary: boolean;
  writtenAt: number | null;
}

/** How a drive's highlights and versions are to be read, from the drive's own record and what the comparison found. */
export function alongsideOptions(drive: Sqlite, analysis: { baseline: string; driveWrittenAt: number | null }): AlongsideOptions {
  let baseline: Baseline | null = null;
  try {
    baseline = readBaseline(drive);
  } catch {
    // A record too large to read: the drive is read by dates.
  }
  return { baseline, otherLibrary: analysis.baseline === "other-library", writtenAt: analysis.driveWrittenAt };
}

interface Passage {
  id: string;
  exact: string;
  prefix: string;
  suffix: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}
interface InDocument extends Passage {
  where: "document";
  documentId: string;
  page: number | null;
  chapter: number | null;
}
interface OnPage extends Passage {
  where: "reference";
  archive: string;
  archiveTitle: string;
  path: string;
  title: string;
}
type DriveHighlight = InDocument | OnPage;

const words = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.length <= max && !/\p{Cc}/u.test(value.replace(/[\n\t]/g, "")) ? value : null;
const whole = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1_000_000 ? value : null;
const time = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0);
const squash = (value: string) => value.replace(/\s+/g, " ");

/** The tables read here, and the columns needed from each. A drive may lack any of them: it is then not read. */
const COLUMNS = {
  document_highlights: ["id", "document_id", "page", "chapter", "exact", "prefix", "suffix", "note", "created_at", "updated_at"],
  reference_highlights: [
    "id",
    "archive",
    "archive_title",
    "path",
    "title",
    "exact",
    "prefix",
    "suffix",
    "note",
    "created_at",
    "updated_at",
  ],
  note_versions: ["id", "note_id", "title", "content", "saved_at"],
} as const;

/**
 * Whether the drive has this as a real table with these as plain stored columns, as drive.ts asks of the tables
 * a merge must have: a view, or a generated column, is an expression the drive chose and is never read.
 */
function readable(drive: Sqlite, table: keyof typeof COLUMNS): boolean {
  if (!tableExists(drive, table)) return false;
  const info = drive.prepare(`SELECT name, hidden FROM pragma_table_xinfo('${table}')`).all() as Array<{ name: string; hidden: number }>;
  const plain = new Set(info.filter((column) => column.hidden === 0).map((column) => column.name));
  return COLUMNS[table].every((column) => plain.has(column));
}

/** The drive's highlights that hold up, both kinds. */
function readHighlights(drive: Sqlite): DriveHighlight[] {
  const found: DriveHighlight[] = [];
  const passage = (row: Record<string, unknown>): Passage | null => {
    const exact = words(row.exact, MAX_HIGHLIGHT_CHARS);
    const prefix = words(row.prefix, HIGHLIGHT_CONTEXT_CHARS * 4);
    const suffix = words(row.suffix, HIGHLIGHT_CONTEXT_CHARS * 4);
    const note = words(row.note, MAX_HIGHLIGHT_NOTE_CHARS);
    if (!isId(row.id) || exact === null || prefix === null || suffix === null || note === null || !squash(exact).trim()) return null;
    return {
      id: row.id,
      exact: squash(exact).trim(),
      prefix: squash(prefix).slice(-HIGHLIGHT_CONTEXT_CHARS),
      suffix: squash(suffix).slice(0, HIGHLIGHT_CONTEXT_CHARS),
      note: note.trim(),
      createdAt: time(row.created_at),
      updatedAt: time(row.updated_at),
    };
  };
  if (readable(drive, "document_highlights")) {
    const rows = drive
      .prepare(
        `SELECT id, document_id, page, chapter, exact, prefix, suffix, note, created_at, updated_at FROM document_highlights LIMIT ${LIMITS.highlights}`,
      )
      .all() as Array<Record<string, unknown>>;
    for (const row of rows) {
      const base = passage(row);
      if (!base || !isId(row.document_id)) continue;
      found.push({ ...base, where: "document", documentId: row.document_id, page: whole(row.page), chapter: whole(row.chapter) });
    }
  }
  if (readable(drive, "reference_highlights")) {
    const rows = drive
      .prepare(
        `SELECT id, archive, archive_title, path, title, exact, prefix, suffix, note, created_at, updated_at FROM reference_highlights LIMIT ${LIMITS.highlights}`,
      )
      .all() as Array<Record<string, unknown>>;
    for (const row of rows) {
      const base = passage(row);
      const archive = words(row.archive, 200);
      const archiveTitle = words(row.archive_title, 200);
      const path = words(row.path, 2000);
      const title = words(row.title, 200);
      if (!base || !archive?.trim() || archiveTitle === null || path === null || title === null) continue;
      if (/[\n\t]/.test(archive + path) || path.split("/").includes("..")) continue;
      found.push({ ...base, where: "reference", archive, archiveTitle: squash(archiveTitle), path, title: squash(title) });
    }
  }
  return found;
}

interface HomeHighlight {
  id: string;
  note: string;
}

/** The same highlight at home: by its id, or else the same passage marked in the same place. */
function atHome(home: Sqlite, theirs: DriveHighlight, documentId: string | null): HomeHighlight | undefined {
  if (theirs.where === "document") {
    const same = home.prepare("SELECT id, note FROM document_highlights WHERE id = ?").get(theirs.id) as HomeHighlight | undefined;
    if (same || !documentId) return same;
    return home
      .prepare(
        "SELECT id, note FROM document_highlights WHERE document_id = ? AND page IS ? AND chapter IS ? AND exact = ? AND prefix = ? AND suffix = ?",
      )
      .get(documentId, theirs.page, theirs.chapter, theirs.exact, theirs.prefix, theirs.suffix) as HomeHighlight | undefined;
  }
  return (
    (home.prepare("SELECT id, note FROM reference_highlights WHERE id = ?").get(theirs.id) as HomeHighlight | undefined) ??
    (home
      .prepare("SELECT id, note FROM reference_highlights WHERE archive = ? AND path = ? AND exact = ? AND prefix = ? AND suffix = ?")
      .get(theirs.archive, theirs.path, theirs.exact, theirs.prefix, theirs.suffix) as HomeHighlight | undefined)
  );
}

type Decision = "add" | "set" | "both" | null;

/** What to do with one of the drive's highlights, given the same one at home if there is one. */
export function decide(
  theirs: Pick<Passage, "id" | "note" | "createdAt" | "updatedAt">,
  home: Pick<HomeHighlight, "note"> | undefined,
  options: AlongsideOptions,
): Decision {
  const known = options.baseline?.highlights;
  const was = known?.get(theirs.id);
  const since = (at: number) => options.writtenAt !== null && at > options.writtenAt;
  if (!home) {
    // In the record: it was at home when the drive was written, and has been deleted there since.
    if (known) return was === undefined ? "add" : null;
    return options.otherLibrary || since(theirs.createdAt) ? "add" : null;
  }
  if (home.note === theirs.note) return null;
  const driveChanged = known
    ? was === undefined || highlightNoteHash(theirs.note) !== was
    : options.otherLibrary || since(theirs.updatedAt);
  if (!driveChanged) return null;
  const homeChanged = was !== undefined ? highlightNoteHash(home.note) !== was : home.note !== "";
  if (!homeChanged) return "set";
  // Both wrote something. Home's stays, and the drive's is added under it unless it is there already.
  if (!theirs.note || home.note.includes(theirs.note)) return null;
  return "both";
}

const together = (home: string, theirs: string) => `${home}\n\nFrom the drive: ${theirs}`;

/** The ids of the drive's earlier versions that were made on it, a page of rows at a time. */
function* newVersions(drive: Sqlite, options: AlongsideOptions): Generator<{ id: string; noteId: string; rowid: number }> {
  if (!readable(drive, "note_versions")) return;
  const known = options.baseline?.versions;
  const statement = drive.prepare("SELECT rowid AS rowid, id, note_id FROM note_versions WHERE rowid > ? ORDER BY rowid LIMIT 500");
  let last = Number.MIN_SAFE_INTEGER;
  let read = 0;
  for (;;) {
    const rows = statement.all(last) as Array<{ rowid: number; id: unknown; note_id: unknown }>;
    if (rows.length === 0) return;
    for (const row of rows) {
      last = row.rowid;
      read += 1;
      if (read > LIMITS.versions) return;
      if (isId(row.id) && isId(row.note_id) && !known?.has(row.id)) yield { id: row.id, noteId: row.note_id, rowid: row.rowid };
    }
  }
}

/** For the preview: how many highlights and earlier versions would come, at most. Changes nothing. */
export function countAlongside(home: Sqlite, drive: Sqlite, options: AlongsideOptions): { highlights: number; versions: number } {
  let highlights = 0;
  for (const theirs of readHighlights(drive)) {
    const mine = atHome(home, theirs, theirs.where === "document" ? theirs.documentId : null);
    const decision = decide(theirs, mine, options);
    if (decision === "both" && mine && together(mine.note, theirs.note).length > MAX_HIGHLIGHT_NOTE_CHARS) continue;
    if (decision) highlights += 1;
  }
  let versions = 0;
  const has = home.prepare("SELECT 1 FROM note_versions WHERE id = ?");
  for (const version of newVersions(drive, options)) if (!has.get(version.id)) versions += 1;
  return { highlights, versions };
}

export interface AlongsideAction {
  kind: "highlight" | "version";
  outcome: "added" | "updated" | "skipped";
  title: string;
  message: string;
  driveItemId: string;
  homeItemId: string;
  homeHash?: string;
  undo?: Record<string, unknown>;
}

/** Brings them home. Safe to run again after a stop: what is already here is left alone. */
export async function bringAlongside(
  ctx: AppContext,
  input: {
    drive: Sqlite;
    options: AlongsideOptions;
    resolvePage(driveId: string): string | null;
    resolveDocument(driveId: string): string | null;
    record(action: AlongsideAction): void;
    signal: AbortSignal;
  },
): Promise<void> {
  const { sqlite } = ctx;
  const { highlights, notes } = ctx.services;
  const { drive, options, record, signal } = input;
  const short = (value: string) => (value.length > 120 ? `${value.slice(0, 119)}…` : value);

  let seen = 0;
  for (const theirs of readHighlights(drive)) {
    seen += 1;
    if (seen % 200 === 0) await yieldToEventLoop();
    signal.throwIfAborted();
    const documentId = theirs.where === "document" ? input.resolveDocument(theirs.documentId) : null;
    // A highlight whose document did not come home stays on the drive, to be offered with it another time.
    if (theirs.where === "document" && !documentId) continue;
    const mine = atHome(sqlite, theirs, documentId);
    const decision = decide(theirs, mine, options);
    if (!decision) continue;
    const title = short(theirs.exact);
    sqlite
      .transaction(() => {
        if (decision === "add") {
          const { id: _id, updatedAt: _updatedAt, where: _where, ...rest } = theirs;
          const added =
            theirs.where === "document"
              ? highlights.adopt({ ...(rest as Omit<InDocument, "id" | "updatedAt" | "where">), id: theirs.id, documentId: documentId! })
              : highlights.reference.adopt({ ...(rest as Omit<OnPage, "id" | "updatedAt" | "where">), id: theirs.id });
          return record({
            kind: "highlight",
            outcome: "added",
            title,
            message: "A highlight made on the drive.",
            driveItemId: theirs.id,
            homeItemId: added.id,
            homeHash: highlightNoteHash(added.note),
          });
        }
        const home = mine!;
        const note = decision === "set" ? theirs.note : together(home.note, theirs.note);
        if (note.length > MAX_HIGHLIGHT_NOTE_CHARS) {
          return record({
            kind: "highlight",
            outcome: "skipped",
            title,
            message:
              "Its note was changed here and on the drive, and the two are too long to keep together. Home's was kept; the drive's is still on the drive.",
            driveItemId: theirs.id,
            homeItemId: home.id,
          });
        }
        const updated = theirs.where === "document" ? highlights.update(home.id, note) : highlights.reference.update(home.id, note);
        record({
          kind: "highlight",
          outcome: "updated",
          title,
          message:
            decision === "set"
              ? "Its note was changed on the drive."
              : "Its note was changed here and on the drive: the drive's was added under home's.",
          driveItemId: theirs.id,
          homeItemId: home.id,
          homeHash: highlightNoteHash(updated.note),
          undo: { note: home.note },
        });
      })
      .immediate();
  }

  // Earlier versions. Each has its line in the record (not shown in the report: it went with its page), so that an
  // undo takes back exactly what came, however far a merge that was stopped had got.
  const read = drive.prepare(
    `SELECT title, content, saved_at FROM note_versions WHERE rowid = ? AND length(content) <= ${LIMITS.pageBytes}`,
  );
  const homePage = sqlite.prepare("SELECT title, content FROM notes WHERE id = ?");
  let count = 0;
  for (const version of newVersions(drive, options)) {
    count += 1;
    if (count % 50 === 0) await yieldToEventLoop();
    signal.throwIfAborted();
    const pageId = input.resolvePage(version.noteId);
    if (!pageId) continue;
    const page = homePage.get(pageId) as { title: string; content: string } | undefined;
    if (!page) continue;
    const row = read.get(version.rowid) as { title: unknown; content: unknown; saved_at: unknown } | undefined;
    if (!row || typeof row.content !== "string" || time(row.saved_at) === 0) continue;
    let content: unknown;
    let wasEncrypted = false;
    let pageEncrypted = false;
    try {
      const parsed = JSON.parse(row.content) as unknown;
      wasEncrypted = encryptedNoteArmor(parsed) !== null;
      content = notes.content.sanitizeDoc(parsed);
      pageEncrypted = encryptedNoteArmor(JSON.parse(page.content)) !== null;
    } catch {
      continue;
    }
    const encrypted = encryptedNoteArmor(content) !== null;
    // An encrypted page keeps no plain text, at home as on the drive; and ciphertext that did not survive is not kept as text.
    if ((pageEncrypted || wasEncrypted) && !encrypted) continue;
    sqlite
      .transaction(() => {
        const id = notes.versions.adopt({
          id: version.id,
          noteId: pageId,
          title: (words(row.title, 1000) ?? "").slice(0, LIMITS.title),
          content,
          savedAt: time(row.saved_at),
        });
        if (!id) return;
        record({
          kind: "version",
          outcome: "added",
          title: page.title || "Untitled",
          message: "An earlier version of the page, from the drive.",
          driveItemId: version.id,
          homeItemId: pageId,
          undo: { ids: [id] },
        });
      })
      .immediate();
  }
}
