/**
 * Undoing what came alongside a merge's pages and documents: a highlight, or the earlier
 * versions of a page (alongside.ts).
 */
import { highlightNoteHash } from "./fingerprint.ts";
import type { ActionRow, UndoRun } from "./undo-run.ts";

export function alongsideUndo(run: UndoRun) {
  const { ctx, settle } = run;
  const { sqlite } = ctx;
  const { notes } = ctx.services;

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

  return { undoAlongside };
}
