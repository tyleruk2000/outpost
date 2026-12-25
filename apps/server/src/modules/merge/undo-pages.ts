/**
 * Undoing what a merge did to a page: one it added goes to the trash unless it has been
 * written in since, one it updated is put
 * back (or, when it has been written in since, its earlier version comes back beside it),
 * one it moved goes back, and one it put in the trash is restored.
 */
import { dateWords, safeTags } from "./apply-run.ts";
import { currentPageHash } from "./fingerprint.ts";
import type { ActionRow, UndoRun } from "./undo-run.ts";

interface PageBefore {
  title: string;
  icon: string | null;
  content: unknown;
  tags: string[];
  coverAttachmentId: string | null;
}

export function pageUndo(run: UndoRun) {
  const { ctx, merge, settle, pageRow, alive } = run;
  const { sqlite } = ctx;
  const { notes } = ctx.services;

  function undoPage(action: ActionRow, id: string, undo: Record<string, unknown> | null) {
    const row = pageRow(id);
    if (action.outcome === "added" || action.outcome === "copied") {
      if (!row || row.trashedAt !== null) return settle(action, true, "It was already in the trash or gone.");
      const children = sqlite.prepare("SELECT count(*) AS n FROM notes WHERE parent_id = ? AND trashed_at IS NULL").get(id) as {
        n: number;
      };
      if (children.n > 0) return settle(action, false, "It has sub-pages that were added since, so it was left where it is.");
      // Never over what a person has written since: a page changed after the merge stays, as a place does.
      if (action.homeHash && currentPageHash(sqlite, id) !== action.homeHash)
        return settle(action, false, "It has been changed since the merge, so it was left where it is.");
      notes.trash(id);
      return settle(action, true, "Moved to the trash.");
    }
    if (action.outcome === "updated" && undo) {
      const before = undo as unknown as PageBefore;
      if (!row) return settle(action, false, "The page no longer exists. The version from before the merge is still kept in this record.");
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

  return { undoPage };
}
