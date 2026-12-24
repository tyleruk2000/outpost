/**
 * Undoing what a merge did to a document: one it added is removed only when the person
 * asked for that, one whose details it updated gets them back, and one it removed cannot
 * come back, because its file was deleted.
 */
import { safeTags } from "./apply-run.ts";
import { currentDocumentHash } from "./fingerprint.ts";
import { type ActionRow, CHANGED, type UndoRun } from "./undo-run.ts";

export function documentUndo(run: UndoRun) {
  const { ctx, options, settle } = run;
  const { sqlite } = ctx;
  const { documents } = ctx.services;

  async function undoDocument(action: ActionRow, id: string, undo: Record<string, unknown> | null): Promise<void> {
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
    if (action.outcome === "removed") {
      if (undo?.fileKept === true)
        return settle(action, false, "Its file is still where it was. Add it to the library again from there if you want it back.");
      return settle(action, false, "Its file was deleted, so it cannot be brought back.");
    }
    return settle(action, true, null);
  }

  return { undoDocument };
}
