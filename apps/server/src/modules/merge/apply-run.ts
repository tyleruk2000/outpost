/**
 * One run of a merge: its record, and where the drive's things are at home.
 *
 * `applyMerge` (apply.ts) opens one of these and hands it to the steps for each kind of
 * thing (apply-pages.ts, apply-documents.ts, apply-places.ts, apply-tracks.ts,
 * apply-collections.ts). What they share is here and nowhere else: the next line of the
 * record, the ids given to new pages, and the attachments already looked for.
 */
import fs from "node:fs";
import path from "node:path";
import type { MergeAnalysis, MergeChoice, MergeItem } from "@outpost/shared";
import { MARKER_COLORS, type MarkerColor } from "@outpost/shared";
import { eq } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { AppError } from "../../core/errors.ts";
import { sha256File } from "../../core/hashing.ts";
import { dateInWords } from "../../core/locale.ts";
import { driveMergeActions, type driveMerges } from "../../db/schema.ts";
import { GONE, type MemoryEntry } from "./diff.ts";
import { fileInside, type openStaged } from "./drive.ts";
import { type readBaseline, type readSnapshot, tagKey } from "./fingerprint.ts";

export type MergeRow = typeof driveMerges.$inferSelect;

/** The drive went away while it was being read. Nothing more is attempted: half a page's pictures is not a page. */
export class DriveGone extends AppError {
  constructor() {
    super(
      "storage_unavailable",
      "The drive was disconnected before everything had been brought back. Plug it in and look at it again; what is already here is not brought back twice.",
    );
  }
}

/** True while the drive's folder is still where it was. */
export const driveIsThere = (merge: Pick<MergeRow, "drivePath">): boolean =>
  fs.existsSync(path.join(merge.drivePath, "outpost-portable.json"));

export type NewAction = Omit<typeof driveMergeActions.$inferInsert, "mergeId" | "seq" | "createdAt">;

const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const PREFIX = { note: "/notes/", document: "/library/documents/", attachment: "/api/attachments/" } as const;

export const dateWords = (time: number) => dateInWords(time);

/** Tags the notes and documents services will accept: theirs refuse a whole save for one bad tag. */
export function safeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of tags) {
    const name = raw
      .normalize("NFC")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being removed
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!name || name.includes(",") || name.length > 50 || seen.has(tagKey(name)) || kept.length >= 50) continue;
    seen.add(tagKey(name));
    kept.push(name);
  }
  return kept;
}

export const asColor = (value: string): MarkerColor =>
  (MARKER_COLORS as readonly string[]).includes(value) ? (value as MarkerColor) : "teal";

/** Home must still be what the preview showed. If it is not, nothing is overwritten. */
export const CHANGED_SINCE =
  "It changed at home after the preview was made, so it was left alone. Look at the drive again to see it as it is now.";

export interface ApplyInput {
  merge: MergeRow;
  analysis: MergeAnalysis;
  choices: Record<string, MergeChoice>;
  stagedFile: string;
  homeMigrations: number;
  memory: Map<string, MemoryEntry>;
  signal: AbortSignal;
  progress: (update: { current: number; total: number; message: string }) => void;
}

/** What `applyMerge` has opened and read before the first change is made. */
export interface MergeSource {
  staged: ReturnType<typeof openStaged>;
  drive: Awaited<ReturnType<typeof readSnapshot>>;
  baseline: ReturnType<typeof readBaseline> | null;
  /** Where a copy made beside home's own says it came from. */
  from: string;
}

export type MergeRun = ReturnType<typeof mergeRun>;

export function mergeRun(ctx: AppContext, input: ApplyInput, source: MergeSource) {
  const { db, sqlite } = ctx;
  const { notes } = ctx.services;
  const { merge, analysis, memory, signal } = input;
  const { staged, drive, baseline, from } = source;

  const libraryRoot = path.join(merge.drivePath, "library");
  const attachmentsRoot = path.join(merge.drivePath, merge.sourceFolder, "attachments");

  // ── The record ──
  const earlier = db.select().from(driveMergeActions).where(eq(driveMergeActions.mergeId, merge.id)).all();
  const done = new Set(earlier.map((action) => action.itemKey).filter((key): key is string => key !== null));
  let seq = earlier.reduce((max, action) => Math.max(max, action.seq), 0) + 1;
  const record = (action: NewAction): void => {
    db.insert(driveMergeActions)
      .values({ ...action, mergeId: merge.id, seq, createdAt: Date.now() })
      .run();
    seq += 1;
  };
  /** A change and its line in the record, together or not at all. */
  const together = <T>(work: () => T): T => sqlite.transaction(work).immediate();

  const choiceOf = (item: MergeItem): MergeChoice => {
    if (item.blocked) return "skip";
    const chosen = input.choices[item.key];
    return chosen && item.choices.includes(chosen) ? chosen : item.defaultChoice;
  };

  // ── Where the drive's things are at home ──
  const allocated = new Map<string, string>();
  const documentIds = new Map<string, string>();
  const attachmentIds = new Map<string, string | null>();

  const homePage = (id: string) =>
    sqlite
      .prepare(
        "SELECT id, parent_id AS parentId, trashed_at AS trashedAt, is_template AS isTemplate, created_at AS createdAt FROM notes WHERE id = ?",
      )
      .get(id) as { id: string; parentId: string | null; trashedAt: number | null; isTemplate: number; createdAt: number } | undefined;
  const usablePage = (id: string | null): boolean => {
    const row = id ? homePage(id) : undefined;
    return row !== undefined && row.trashedAt === null;
  };

  function resolvePage(driveId: string): string | null {
    const fresh = allocated.get(driveId);
    if (fresh) return fresh;
    const remembered = memory.get(`page:${driveId}`);
    if (remembered?.homeItemId && remembered.driveHash !== GONE) return remembered.homeItemId;
    const row = homePage(driveId);
    if (!row) return null;
    if (baseline?.pages.has(driveId)) return driveId;
    return analysis.baseline !== "recorded" && drive.pages.get(driveId)?.createdAt === row.createdAt ? driveId : null;
  }

  function resolveDocument(driveId: string): string | null {
    const fresh = documentIds.get(driveId);
    if (fresh) return fresh;
    const remembered = memory.get(`document:${driveId}`);
    if (remembered?.homeItemId && remembered.driveHash !== GONE) return remembered.homeItemId;
    const theirs = drive.documents.get(driveId);
    const row = sqlite.prepare("SELECT created_at AS createdAt FROM documents WHERE id = ?").get(driveId) as
      | { createdAt: number }
      | undefined;
    if (row && (baseline?.documents.has(driveId) || (analysis.baseline !== "recorded" && theirs?.createdAt === row.createdAt)))
      return driveId;
    if (!theirs) return null;
    const same = sqlite.prepare("SELECT id FROM documents WHERE sha256 = ? ORDER BY created_at LIMIT 1").get(theirs.sha256) as
      | { id: string }
      | undefined;
    return same?.id ?? null;
  }

  /** The attachment at home that holds the same bytes, copying it from the drive when there is none. */
  async function ensureAttachment(driveId: string): Promise<string | null> {
    if (attachmentIds.has(driveId)) return attachmentIds.get(driveId)!;
    const found = await (async (): Promise<string | null> => {
      const theirs = drive.attachments.get(driveId);
      if (!theirs) return null;
      const sameId = sqlite.prepare("SELECT sha256 FROM attachments WHERE id = ?").get(driveId) as { sha256: string } | undefined;
      if (sameId?.sha256 === theirs.sha256) return driveId;
      const sameBytes = sqlite.prepare("SELECT id FROM attachments WHERE sha256 = ? LIMIT 1").get(theirs.sha256) as
        | { id: string }
        | undefined;
      if (sameBytes) return sameBytes.id;
      const source = await fileInside(attachmentsRoot, theirs.relPath);
      if (!source || source.size > MAX_ATTACHMENT_BYTES) return null;
      if ((await sha256File(source.file, { signal })) !== theirs.sha256) return null;
      try {
        const saved = await notes.createAttachmentFromFile({ sourcePath: source.file, filename: theirs.filename });
        if (saved.sha256 !== theirs.sha256) {
          await notes.deleteAttachment(saved.id).catch(() => undefined);
          return null;
        }
        record({
          kind: "attachment",
          outcome: "added",
          title: saved.filename,
          message: "Copied from the drive and checked against its checksum.",
          driveItemId: driveId,
          homeItemId: saved.id,
        });
        return saved.id;
      } catch (error) {
        if (error instanceof AppError) return null;
        throw error;
      }
    })();
    attachmentIds.set(driveId, found);
    return found;
  }

  function keep(item: MergeItem, kind: NewAction["kind"], message: string, gone = false): void {
    record({
      itemKey: item.key,
      kind,
      outcome: "kept",
      title: item.title,
      message,
      driveItemId: item.driveItemId,
      homeItemId: item.homeItemId,
      driveHash: gone ? GONE : item.driveHash,
      // Null: the two sides are known to differ, so the next change on the drive is a conflict again.
      homeHash: null,
    });
    if (gone) {
      for (const member of item.members ?? []) {
        record({
          kind,
          outcome: "kept",
          title: item.title,
          message: "Kept with the page above it.",
          driveItemId: member,
          driveHash: GONE,
        });
      }
    }
  }

  return {
    ctx,
    input,
    merge,
    analysis,
    signal,
    staged,
    drive,
    baseline,
    from,
    libraryRoot,
    done,
    record,
    together,
    choiceOf,
    allocated,
    documentIds,
    attachmentIds,
    homePage,
    usablePage,
    resolvePage,
    resolveDocument,
    ensureAttachment,
    keep,
  };
}
