/**
 * One undoing of a merge: its record, and what every kind of thing asks of home's pages.
 *
 * `undoMerge` (apply.ts) opens one of these and hands it to the steps for each kind of
 * thing (undo-pages.ts, undo-documents.ts, undo-places.ts, undo-tracks.ts,
 * undo-alongside.ts). Each step ends by settling its line of the record: undone or not,
 * with the words a person reads beside it.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { driveMergeActions } from "../../db/schema.ts";
import type { MergeRow } from "./apply-run.ts";

export type ActionRow = typeof driveMergeActions.$inferSelect;

export interface UndoOptions {
  removeDocuments: boolean;
}

export const CHANGED = "It has been changed since the merge, so it was left as it is.";

export type UndoRun = ReturnType<typeof undoRun>;

export function undoRun(ctx: AppContext, merge: MergeRow, options: UndoOptions) {
  const { db, sqlite } = ctx;
  // An action already undone stays as it was settled: it is never settled, or done, twice.
  const settle = (action: ActionRow, undone: boolean, message: string | null) => {
    db.update(driveMergeActions)
      .set({ undoneAt: undone ? Date.now() : null, undoMessage: message })
      .where(and(eq(driveMergeActions.mergeId, merge.id), eq(driveMergeActions.seq, action.seq), isNull(driveMergeActions.undoneAt)))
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

  return { ctx, merge, options, settle, pageRow, alive };
}
