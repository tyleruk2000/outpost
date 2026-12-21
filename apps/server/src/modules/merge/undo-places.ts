/**
 * Undoing what a merge did to a saved place: one it added is removed, one it updated is put
 * back, and one it removed is added again. A place changed since the merge is left as it is.
 */
import { asMarkerIcon } from "@outpost/shared";
import { asColor } from "./apply-run.ts";
import { currentPlaceHash } from "./fingerprint.ts";
import { type ActionRow, CHANGED, type UndoRun } from "./undo-run.ts";

export function placeUndo(run: UndoRun) {
  const { ctx, settle, pageRow } = run;
  const { sqlite } = ctx;
  const { annotations } = ctx.services.maps;

  function undoPlace(action: ActionRow, id: string, undo: Record<string, unknown> | null) {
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

  return { undoPlace };
}
