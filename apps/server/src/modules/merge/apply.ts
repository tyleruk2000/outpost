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
 *
 * `applyMerge` holds the order of work only. What is done to each kind of thing is in
 * `apply-pages.ts`, `apply-documents.ts`, `apply-places.ts`, `apply-tracks.ts` and
 * `apply-collections.ts`; what they share (the record, and where the drive's things are
 * at home) is the run in `apply-run.ts`.
 *
 * `undoMerge` likewise holds only which kind of thing each line of the record is. Undoing
 * each kind is in `undo-pages.ts`, `undo-documents.ts`, `undo-places.ts`, `undo-tracks.ts`
 * and `undo-alongside.ts`; what they share (settling a line of the record) is the run in
 * `undo-run.ts`.
 */
import type { MergeItem } from "@outpost/shared";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { AppError, messageOf } from "../../core/errors.ts";
import { newId } from "../../core/ids.ts";
import { driveMergeActions } from "../../db/schema.ts";
import { alongsideOptions, bringAlongside } from "./alongside.ts";
import { collectionSteps } from "./apply-collections.ts";
import { documentSteps } from "./apply-documents.ts";
import { pageSteps } from "./apply-pages.ts";
import { placeSteps } from "./apply-places.ts";
import { type ApplyInput, DriveGone, dateWords, type MergeRow, mergeRun, type NewAction, safeTags } from "./apply-run.ts";
import { cleanTrack, trackSteps } from "./apply-tracks.ts";
import { openStaged } from "./drive.ts";
import { readBaseline, readSnapshot } from "./fingerprint.ts";
import { alongsideUndo } from "./undo-alongside.ts";
import { documentUndo } from "./undo-documents.ts";
import { pageUndo } from "./undo-pages.ts";
import { placeUndo } from "./undo-places.ts";
import { type ActionRow, type UndoOptions, undoRun } from "./undo-run.ts";
import { trackUndo } from "./undo-tracks.ts";

export { cleanTrack, safeTags };

// ── Applying ────────────────────────────────────────────────────────────────

/** One thing to do, with the words shown while it is done. */
interface Work {
  item: MergeItem;
  label: string;
  kind: NewAction["kind"];
  run: () => void | Promise<void>;
}

export async function applyMerge(ctx: AppContext, input: ApplyInput): Promise<void> {
  const { merge, analysis, signal } = input;

  const from = `from drive ${merge.driveLabel}, ${dateWords(Date.now())}`;

  const staged = openStaged(input.stagedFile, input.homeMigrations, analysis.driveAppVersion);
  try {
    const drive = await readSnapshot(staged.db, signal);
    const baseline = analysis.baseline === "recorded" ? readBaseline(staged.db) : null;

    const run = mergeRun(ctx, input, { staged, drive, baseline, from });
    const { done, record, choiceOf, allocated, homePage, resolvePage, resolveDocument, keep } = run;

    const { createPage, updatePage, movePage, trashPage } = pageSteps(run);
    const { addDocument, updateDocument, removeDocument } = documentSteps(run);
    const { addPlace, updatePlace, removePlace } = placeSteps(run);
    const { addTrack, updateTrack, removeTrack } = trackSteps(run);
    const { copyCollection } = collectionSteps(run);

    // ── The order of work ──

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

export async function undoMerge(ctx: AppContext, merge: MergeRow, options: UndoOptions): Promise<void> {
  const { db } = ctx;
  const actions = db
    .select()
    .from(driveMergeActions)
    .where(and(eq(driveMergeActions.mergeId, merge.id), isNull(driveMergeActions.undoneAt)))
    .all()
    .sort((a, b) => b.seq - a.seq);

  const run = undoRun(ctx, merge, options);
  const { settle } = run;
  const { undoAlongside } = alongsideUndo(run);
  const { undoPage } = pageUndo(run);
  const { undoDocument } = documentUndo(run);
  const { undoPlace } = placeUndo(run);
  const { undoTrack } = trackUndo(run);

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

    if (action.kind === "page") return undoPage(action, id, undo);
    if (action.kind === "document") return undoDocument(action, id, undo);
    if (action.kind === "place") return undoPlace(action, id, undo);
    if (action.kind === "track") return undoTrack(action, id, undo);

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
