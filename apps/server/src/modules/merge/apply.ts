/**
 * Carrying out a merge, one thing at a time, and undoing one.
 *
 * Every change at home goes through the service that owns the thing (notes, documents,
 * maps, collections), so a page from a drive is sanitised, indexed and linked exactly
 * like a page typed here, and a document is checked, hashed and read like an upload.
 * Each change is written to the merge's record in the same transaction, with whatever
 * was there before, so that stopping part-way leaves a library that is whole and a
 * record that says exactly how far it got.
 *
 * Nothing here writes to the drive. Files are only ever read from it, through
 * `fileInside`, and each is hashed against the drive's own record before it is used.
 */
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { MergeItem } from "@outpost/shared";
import { asMarkerIcon } from "@outpost/shared";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest, messageOf } from "../../core/errors.ts";
import { assertMayOpen, placeWithoutReplacing, safeFileName } from "../../core/fs-safe.ts";
import { sha256File } from "../../core/hashing.ts";
import { newId } from "../../core/ids.ts";
import { driveMergeActions } from "../../db/schema.ts";
import { alongsideOptions, bringAlongside } from "./alongside.ts";
import { documentSteps } from "./apply-documents.ts";
import { pageSteps } from "./apply-pages.ts";
import { placeSteps } from "./apply-places.ts";
import {
  type ApplyInput,
  asColor,
  DriveGone,
  dateWords,
  driveIsThere,
  type MergeRow,
  mergeRun,
  type NewAction,
  safeTags,
} from "./apply-run.ts";
import { cleanTrack, trackGpx, trackSteps } from "./apply-tracks.ts";
import { fileInside, openStaged } from "./drive.ts";
import {
  currentDocumentHash,
  currentPageHash,
  currentPlaceHash,
  currentTrackHash,
  highlightNoteHash,
  readBaseline,
  readSnapshot,
} from "./fingerprint.ts";

export { cleanTrack, safeTags };

type ActionRow = typeof driveMergeActions.$inferSelect;

const SUPPORTED_COLLECTIONS = ["zim", "map", "terrain"] as const;

const collectionMeta = z.object({
  zim: z
    .object({
      bookName: z.string().max(300),
      uuid: z.string().max(100),
      articleCount: z.number().int().nonnegative().optional(),
      flavour: z.string().max(100).optional(),
    })
    .optional(),
  map: z
    .object({
      bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
      minZoom: z.number().int().min(0).max(30),
      maxZoom: z.number().int().min(0).max(30),
      tileType: z.enum(["vector", "terrain"]),
      sourceBuild: z.string().max(100).optional(),
      format: z.enum(["pmtiles", "mbtiles"]),
    })
    .optional(),
});

// ── Applying ────────────────────────────────────────────────────────────────

export async function applyMerge(ctx: AppContext, input: ApplyInput): Promise<void> {
  const { collections, storage } = ctx.services;
  const { merge, analysis, signal } = input;

  const from = `from drive ${merge.driveLabel}, ${dateWords(Date.now())}`;

  const staged = openStaged(input.stagedFile, input.homeMigrations, analysis.driveAppVersion);
  try {
    const drive = await readSnapshot(staged.db, signal);
    const baseline = analysis.baseline === "recorded" ? readBaseline(staged.db) : null;

    const run = mergeRun(ctx, input, { staged, drive, baseline, from });
    const { libraryRoot, done, record, choiceOf, allocated, homePage, resolvePage, resolveDocument, keep } = run;

    const { createPage, updatePage, movePage, trashPage } = pageSteps(run);

    const { addDocument, updateDocument, removeDocument } = documentSteps(run);

    const { addPlace, updatePlace, removePlace } = placeSteps(run);

    const { addTrack, updateTrack, removeTrack } = trackSteps(run);

    // ── Collections ──

    async function copyCollection(item: MergeItem, onBytes: (label: string) => void): Promise<void> {
      const row = staged.db
        .prepare(
          "SELECT kind, title, catalog_entry_id, description, category, language, publisher, license, attribution, version, rel_path, size_bytes, sha256, meta FROM collections WHERE id = ?",
        )
        .get(item.driveItemId) as Record<string, unknown> | undefined;
      const theirs = drive.collections.find((entry) => entry.id === item.driveItemId);
      if (!row || !theirs) throw badRequest("This collection's record could not be read from the drive.");
      const kind = SUPPORTED_COLLECTIONS.find((supported) => supported === theirs.kind);
      if (!kind || theirs.isBook) throw badRequest("A merge copies reference collections and maps only.");
      let meta: z.infer<typeof collectionMeta>;
      try {
        meta = collectionMeta.parse(JSON.parse(String(row.meta)));
      } catch {
        throw badRequest("Its record on the drive is incomplete, so it was not copied. Download it at home from Explore instead.");
      }
      const source = await fileInside(libraryRoot, theirs.relPath);
      if (!source && !driveIsThere(merge)) throw new DriveGone();
      if (!source) throw badRequest("Its file is not on the drive, so it was not copied.");

      const location = storage.getDefault();
      const fileName = safeFileName(path.basename(theirs.relPath.replaceAll("\\", "/")), `collection-${item.driveItemId}`);
      // The same folders a download uses: collections/zim, collections/maps, collections/terrain.
      const relPath = `collections/${kind === "map" ? "maps" : kind}/${fileName}`;
      const target = await storage.resolveChecked(location.id, relPath);
      if (fs.existsSync(target)) {
        throw badRequest(`A file named “${fileName}” is already in your library’s folder, so nothing was copied over it.`);
      }
      await storage.assertSpace(location.id, source.size);
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      const partial = `${target}.part`;
      try {
        assertMayOpen(source.file);
        await pipeline(
          fs.createReadStream(source.file, { highWaterMark: 1024 * 1024 }),
          async function* (chunks) {
            for await (const chunk of chunks) {
              onBytes(`Copying ${theirs.title}`);
              yield chunk;
            }
          },
          fs.createWriteStream(partial, { flags: "wx" }),
          { signal },
        );
        const expected = theirs.sha256?.toLowerCase() ?? null;
        const actual = await sha256File(partial, { signal });
        if (expected ? actual !== expected : (await sha256File(source.file, { signal })) !== actual) {
          throw badRequest("The copy does not match the file on the drive (or the drive’s checksum for it), so it was not kept.");
        }
        // Never over a file put there while this one was copied.
        await placeWithoutReplacing(partial, target).catch((error: NodeJS.ErrnoException) => {
          throw error.code === "EEXIST"
            ? badRequest(`A file named “${fileName}” is already in your library’s folder, so nothing was copied over it.`)
            : error;
        });
        const text = (value: unknown, max: number) => (typeof value === "string" && value ? value.slice(0, max) : null);
        const created = await collections.create({
          kind,
          title: theirs.title.trim() || fileName,
          locationId: location.id,
          relPath,
          catalogEntryId: theirs.catalogEntryId,
          description: text(row.description, 20_000),
          category: text(row.category, 200),
          language: text(row.language, 64),
          publisher: text(row.publisher, 300),
          license: text(row.license, 300),
          attribution: text(row.attribution, 2000),
          version: theirs.version,
          sizeBytes: source.size,
          sha256: actual,
          meta,
        });
        record({
          itemKey: item.key,
          kind: "collection",
          outcome: "added",
          title: created.title,
          message: "Copied from the drive and checked against its checksum.",
          driveItemId: item.driveItemId,
          homeItemId: created.id,
        });
      } catch (error) {
        // A ".part" that was already there (EEXIST from "wx") is not Outpost's to remove.
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") await fs.promises.rm(partial, { force: true });
        throw error;
      }
    }

    // ── The order of work ──

    interface Work {
      item: MergeItem;
      label: string;
      kind: NewAction["kind"];
      run: () => void | Promise<void>;
    }
    const work: Work[] = [];
    const items = analysis.items.filter((item) => !done.has(item.key) && !item.blocked);
    const of = (kind: MergeItem["kind"]) => items.filter((item) => item.kind === kind);
    const bringsBack = (item: MergeItem) => item.conflict === "deleted-at-home" || item.conflict === "missing-at-home";

    // Documents first, so that pages which show them can point at home's copies.
    for (const item of of("document")) {
      const choice = choiceOf(item);
      if ((item.change === "added" && choice === "apply") || (item.change === "conflict" && bringsBack(item) && choice === "both")) {
        work.push({ item, kind: "document", label: `Copying ${item.title}`, run: () => addDocument(item) });
      }
    }

    // New pages: parents before their sub-pages, and every id settled before the first page is
    // written, so that links between new pages are right the first time.
    const creating = of("page").filter((item) => {
      const choice = choiceOf(item);
      return (item.change === "added" && choice === "apply") || (item.change === "conflict" && bringsBack(item) && choice === "both");
    });
    const depthOf = (id: string): number => {
      let depth = 0;
      const seen = new Set<string>();
      let current = drive.pages.get(id)?.parentId ?? null;
      while (current && !seen.has(current) && depth < 200) {
        seen.add(current);
        depth += 1;
        current = drive.pages.get(current)?.parentId ?? null;
      }
      return depth;
    };
    creating.sort((a, b) => depthOf(a.driveItemId) - depthOf(b.driveItemId));
    for (const item of creating) {
      // The same id as on the drive when nothing at home has it: an id is random enough that
      // a clash means the two are different pages, and then the page gets a new one.
      allocated.set(item.driveItemId, homePage(item.driveItemId) ? newId() : item.driveItemId);
      work.push({ item, kind: "page", label: `Adding ${item.title}`, run: () => createPage(item) });
    }

    for (const item of of("page")) {
      const choice = choiceOf(item);
      if (item.change === "edited" && choice === "apply")
        work.push({ item, kind: "page", label: `Updating ${item.title}`, run: () => updatePage(item) });
      else if (item.change === "conflict") {
        if (choice === "home") {
          work.push({
            item,
            kind: "page",
            label: item.title,
            run: () =>
              keep(
                item,
                "page",
                bringsBack(item)
                  ? "Left as it is at home; the drive’s version was not brought back."
                  : "Home’s version was kept. The drive’s version stays on the drive.",
              ),
          });
        } else if (!bringsBack(item) && choice === "drive") {
          work.push({ item, kind: "page", label: `Updating ${item.title}`, run: () => updatePage(item) });
        } else if (!bringsBack(item) && choice === "both") {
          work.push({ item, kind: "page", label: `Adding ${item.title}`, run: () => createPage(item, { beside: item.homeItemId! }) });
        }
      }
    }
    for (const item of of("page")) {
      if (item.change === "moved" && choiceOf(item) === "apply")
        work.push({ item, kind: "page", label: `Moving ${item.title}`, run: () => movePage(item) });
    }
    for (const item of of("page")) {
      if (item.change !== "deleted") continue;
      if (choiceOf(item) === "apply")
        work.push({ item, kind: "page", label: `Moving ${item.title} to the trash`, run: () => trashPage(item) });
      else work.push({ item, kind: "page", label: item.title, run: () => keep(item, "page", "Deleted on the drive; kept at home.", true) });
    }

    for (const item of of("document")) {
      const choice = choiceOf(item);
      if (item.change === "edited" && choice === "apply")
        work.push({ item, kind: "document", label: `Updating ${item.title}`, run: () => updateDocument(item) });
      else if (item.change === "conflict" && choice === "home") {
        work.push({
          item,
          kind: "document",
          label: item.title,
          run: () => keep(item, "document", bringsBack(item) ? "Left out of your library, as it is at home." : "Home’s details were kept."),
        });
      } else if (item.change === "conflict" && !bringsBack(item) && choice === "drive") {
        work.push({ item, kind: "document", label: `Updating ${item.title}`, run: () => updateDocument(item) });
      } else if (item.change === "deleted") {
        if (choice === "apply") work.push({ item, kind: "document", label: `Removing ${item.title}`, run: () => removeDocument(item) });
        else
          work.push({
            item,
            kind: "document",
            label: item.title,
            run: () => keep(item, "document", "Removed on the drive; kept at home.", true),
          });
      }
    }

    for (const kind of ["place", "track"] as const) {
      const add = (item: MergeItem, beside: boolean) => (kind === "place" ? addPlace(item, beside) : addTrack(item, beside));
      const update = (item: MergeItem) => (kind === "place" ? updatePlace(item) : updateTrack(item));
      const remove = (item: MergeItem) => (kind === "place" ? removePlace(item) : removeTrack(item));
      for (const item of of(kind)) {
        const choice = choiceOf(item);
        if (item.change === "added" && choice === "apply")
          work.push({ item, kind, label: `Adding ${item.title}`, run: () => add(item, false) });
        else if (item.change === "edited" && choice === "apply")
          work.push({ item, kind, label: `Updating ${item.title}`, run: () => update(item) });
        else if (item.change === "conflict") {
          if (choice === "home") work.push({ item, kind, label: item.title, run: () => keep(item, kind, "Home’s was kept.") });
          else if (choice === "drive" && !bringsBack(item))
            work.push({ item, kind, label: `Updating ${item.title}`, run: () => update(item) });
          else if (choice === "both") work.push({ item, kind, label: `Adding ${item.title}`, run: () => add(item, !bringsBack(item)) });
        } else if (item.change === "deleted") {
          if (choice === "apply") work.push({ item, kind, label: `Removing ${item.title}`, run: () => remove(item) });
          else work.push({ item, kind, label: item.title, run: () => keep(item, kind, "Removed on the drive; kept at home.", true) });
        }
      }
    }

    // The large things last: stopping during one loses nothing that came before it.
    let current = 0;
    for (const item of of("collection")) {
      if (choiceOf(item) !== "apply") continue;
      work.push({
        item,
        kind: "collection",
        label: `Copying ${item.title}`,
        run: () => copyCollection(item, (message) => input.progress({ current, total: work.length, message })),
      });
    }

    for (const step of work) {
      signal.throwIfAborted();
      input.progress({ current, total: work.length, message: step.label });
      try {
        await step.run();
      } catch (error) {
        if (signal.aborted || error instanceof DriveGone) throw error;
        ctx.log.warn({ err: error, item: step.item.key }, "merge item failed");
        const known = error instanceof AppError || error instanceof z.ZodError;
        record({
          itemKey: step.item.key,
          kind: step.kind,
          outcome: "failed",
          title: step.item.title,
          message: known
            ? error instanceof z.ZodError
              ? (error.issues[0]?.message ?? "It is not something Outpost can hold.")
              : error.message
            : `Something went wrong: ${messageOf(error)}`,
          homeItemId: step.item.homeItemId,
        });
      }
      current += 1;
    }
    // Last, what comes with the pages and documents: highlights and earlier versions of pages (alongside.ts).
    input.progress({ current: work.length, total: work.length, message: "Bringing highlights and earlier versions of pages" });
    await bringAlongside(ctx, {
      drive: staged.db,
      options: alongsideOptions(staged.db, analysis),
      resolvePage,
      resolveDocument,
      record,
      signal,
    });
    input.progress({ current: work.length, total: work.length, message: "Done" });
  } finally {
    staged.close();
  }
}

// ── Undoing ─────────────────────────────────────────────────────────────────

interface PageBefore {
  title: string;
  icon: string | null;
  content: unknown;
  tags: string[];
  coverAttachmentId: string | null;
}

export async function undoMerge(ctx: AppContext, merge: MergeRow, options: { removeDocuments: boolean }): Promise<void> {
  const { db, sqlite } = ctx;
  const { notes, documents, maps } = ctx.services;
  const annotations = maps.annotations;
  const actions = db
    .select()
    .from(driveMergeActions)
    .where(and(eq(driveMergeActions.mergeId, merge.id), isNull(driveMergeActions.undoneAt)))
    .all()
    .sort((a, b) => b.seq - a.seq);

  const settle = (action: ActionRow, undone: boolean, message: string | null) => {
    db.update(driveMergeActions)
      .set({ undoneAt: undone ? Date.now() : null, undoMessage: message })
      .where(and(eq(driveMergeActions.mergeId, merge.id), eq(driveMergeActions.seq, action.seq)))
      .run();
  };
  const pageRow = (id: string) =>
    sqlite.prepare("SELECT id, parent_id AS parentId, trashed_at AS trashedAt FROM notes WHERE id = ?").get(id) as
      | { id: string; parentId: string | null; trashedAt: number | null }
      | undefined;
  const alive = (id: string | null) => {
    const row = id ? pageRow(id) : undefined;
    return row !== undefined && row.trashedAt === null;
  };
  const CHANGED = "It has been changed since the merge, so it was left as it is.";

  /** A highlight or an earlier version that came with the merge (alongside.ts). */
  function undoAlongside(action: ActionRow, id: string, undo: Record<string, unknown> | null) {
    if (action.kind === "version") {
      const ids = Array.isArray(undo?.ids) ? undo.ids.filter((entry): entry is string => typeof entry === "string") : [];
      notes.versions.remove(id, ids);
      return settle(action, true, null);
    }
    const { highlights } = ctx.services;
    const inDocument = sqlite.prepare("SELECT note FROM document_highlights WHERE id = ?").get(id) as { note: string } | undefined;
    const row =
      inDocument ?? (sqlite.prepare("SELECT note FROM reference_highlights WHERE id = ?").get(id) as { note: string } | undefined);
    if (!row) return settle(action, true, "It was already gone.");
    if (highlightNoteHash(row.note) !== action.homeHash)
      return settle(action, false, "Its note has been changed since the merge, so it was left as it is.");
    if (action.outcome === "added") {
      if (inDocument) highlights.remove(id);
      else highlights.reference.remove(id);
      return settle(action, true, "Removed.");
    }
    const before = typeof undo?.note === "string" ? undo.note : "";
    if (inDocument) highlights.update(id, before);
    else highlights.reference.update(id, before);
    return settle(action, true, "Its note was put back as it was before the merge.");
  }

  async function undoOne(action: ActionRow): Promise<void> {
    const id = action.homeItemId;
    const undo = action.undo as Record<string, unknown> | null;
    // A decision with nothing to put back is simply forgotten, so the drive's version is offered again.
    if (["kept", "already", "skipped", "failed"].includes(action.outcome) || action.kind === "attachment") {
      if (action.kind !== "attachment" && action.outcome !== "skipped" && action.outcome !== "failed") settle(action, true, null);
      return;
    }
    if (!id) return settle(action, true, null);
    if (action.kind === "highlight" || action.kind === "version") return undoAlongside(action, id, undo);

    if (action.kind === "page") {
      const row = pageRow(id);
      if (action.outcome === "added" || action.outcome === "copied") {
        if (!row || row.trashedAt !== null) return settle(action, true, "It was already in the trash or gone.");
        const children = sqlite.prepare("SELECT count(*) AS n FROM notes WHERE parent_id = ? AND trashed_at IS NULL").get(id) as {
          n: number;
        };
        if (children.n > 0) return settle(action, false, "It has sub-pages that were added since, so it was left where it is.");
        notes.trash(id);
        return settle(action, true, "Moved to the trash.");
      }
      if (action.outcome === "updated" && undo) {
        const before = undo as unknown as PageBefore;
        if (!row)
          return settle(action, false, "The page no longer exists. The version from before the merge is still kept in this record.");
        const unchanged = row.trashedAt === null && currentPageHash(sqlite, id) === action.homeHash;
        const cover =
          before.coverAttachmentId && sqlite.prepare("SELECT 1 FROM attachments WHERE id = ?").get(before.coverAttachmentId)
            ? before.coverAttachmentId
            : null;
        if (unchanged) {
          notes.update(id, {
            title: before.title,
            icon: before.icon,
            content: before.content,
            tags: safeTags(before.tags),
            coverAttachmentId: cover,
          });
          return settle(action, true, "Put back as it was before the merge.");
        }
        // Never over what a person has written since: the earlier version comes back as a page of its own.
        const parentId = row.trashedAt === null && alive(row.parentId) ? row.parentId : null;
        notes.adopt({
          parentId,
          afterId: row.trashedAt === null && row.parentId === parentId ? id : undefined,
          title: `${before.title.trim() || "Untitled"} (as it was before the merge of ${dateWords(merge.createdAt)})`.slice(0, 300),
          icon: before.icon,
          content: before.content,
          tags: safeTags(before.tags),
          coverAttachmentId: cover,
        });
        return settle(
          action,
          true,
          "The page has changed since the merge, so the version from before it was added beside it as a page of its own.",
        );
      }
      if (action.outcome === "moved" && undo) {
        if (!row || row.trashedAt !== null || row.parentId !== (undo.movedTo ?? null))
          return settle(action, false, "It has been moved again since, so it was left where it is.");
        const back = typeof undo.parentId === "string" && alive(undo.parentId) ? undo.parentId : null;
        notes.move(id, { parentId: back });
        return settle(action, true, "Moved back.");
      }
      if (action.outcome === "trashed") {
        if (!undo) return settle(action, true, null);
        if (!row) return settle(action, false, "It has been deleted for good since, so it cannot be brought back.");
        if (row.trashedAt !== null) notes.restore(id);
        return settle(action, true, "Restored from the trash.");
      }
      return settle(action, true, null);
    }

    if (action.kind === "document") {
      const exists = sqlite.prepare("SELECT 1 FROM documents WHERE id = ?").get(id) !== undefined;
      if (action.outcome === "added") {
        if (!exists) return settle(action, true, "It was already removed.");
        if (!options.removeDocuments) return settle(action, false, "Still in your library. Remove it there if you do not want it.");
        await documents.remove(id);
        return settle(action, true, "Removed from your library.");
      }
      if (action.outcome === "updated" && undo) {
        if (!exists || currentDocumentHash(sqlite, id) !== action.homeHash) return settle(action, false, CHANGED);
        await documents.update(id, {
          title: String(undo.title),
          category: undo.category as string | null,
          description: undo.description as string | null,
          author: undo.author as string | null,
          source: undo.source as string | null,
          language: undo.language as string | null,
          tags: safeTags(undo.tags as string[]),
        });
        return settle(action, true, "Its details were put back.");
      }
      if (action.outcome === "removed") return settle(action, false, "Its file was deleted, so it cannot be brought back.");
      return settle(action, true, null);
    }

    if (action.kind === "place") {
      const exists = sqlite.prepare("SELECT 1 FROM markers WHERE id = ?").get(id) !== undefined;
      const fields = (value: Record<string, unknown>) => ({
        name: String(value.name),
        note: String(value.note ?? ""),
        lat: value.lat as number,
        lon: value.lon as number,
        color: asColor(String(value.color)),
        // A record made before places had icons has neither: the place goes back to a plain pin, which is what it was.
        icon: asMarkerIcon(value.icon),
        gpxSym: typeof value.gpxSym === "string" ? value.gpxSym : null,
        isFavorite: value.isFavorite === true,
        noteId: typeof value.noteId === "string" && pageRow(value.noteId) ? value.noteId : null,
      });
      if (action.outcome === "added" || action.outcome === "copied") {
        if (!exists) return settle(action, true, "It was already removed.");
        if (currentPlaceHash(sqlite, id) !== action.homeHash) return settle(action, false, CHANGED);
        annotations.removeMarker(id);
        return settle(action, true, "Removed.");
      }
      if (action.outcome === "updated" && undo) {
        if (!exists || currentPlaceHash(sqlite, id) !== action.homeHash) return settle(action, false, CHANGED);
        annotations.updateMarker(id, fields(undo));
        return settle(action, true, "Put back as it was.");
      }
      if (action.outcome === "removed" && undo) {
        annotations.createMarker(fields(undo));
        return settle(action, true, "Added again.");
      }
      return settle(action, true, null);
    }

    if (action.kind === "track") {
      const exists = sqlite.prepare("SELECT 1 FROM tracks WHERE id = ?").get(id) !== undefined;
      const again = async (value: Record<string, unknown>) => {
        const imported = await annotations.importTrack({
          source: trackGpx(String(value.name), String(value.description ?? ""), String(value.geojson)),
          filename: typeof value.sourceFilename === "string" ? value.sourceFilename : undefined,
          name: String(value.name),
          color: asColor(String(value.color)),
          importWaypointsAsMarkers: false,
        });
        if (imported.track && String(value.description ?? "").trim()) {
          annotations.updateTrack(imported.track.id, { description: String(value.description) });
        }
      };
      if (action.outcome === "added" || action.outcome === "copied") {
        if (!exists) return settle(action, true, "It was already removed.");
        if (currentTrackHash(sqlite, id) !== action.homeHash) return settle(action, false, CHANGED);
        annotations.removeTrack(id);
        return settle(action, true, "Removed.");
      }
      if (action.outcome === "updated" && undo) {
        if (!exists || currentTrackHash(sqlite, id) !== action.homeHash) return settle(action, false, CHANGED);
        if (undo.type === "track-replaced") {
          await again(undo);
          annotations.removeTrack(id);
          return settle(action, true, "The track that was here before the merge was put back.");
        }
        annotations.updateTrack(id, {
          name: String(undo.name),
          description: String(undo.description ?? ""),
          color: asColor(String(undo.color)),
        });
        return settle(action, true, "Put back as it was.");
      }
      if (action.outcome === "removed" && undo) {
        await again(undo);
        return settle(action, true, "Added again.");
      }
      return settle(action, true, null);
    }

    if (action.kind === "collection") return settle(action, false, "Still in your library. Remove it there if you do not want it.");
  }

  for (const action of actions) {
    try {
      await undoOne(action);
    } catch (error) {
      ctx.log.warn({ err: error, merge: merge.id, seq: action.seq }, "undoing a merge action failed");
      settle(action, false, `Could not be undone: ${messageOf(error)}`);
    }
  }
}
