/**
 * Undoing what a merge did to a track: one it added is removed, one it updated or replaced
 * is put back, and one it removed is added again. A track changed since the merge is left
 * as it is.
 */
import { asColor } from "./apply-run.ts";
import { trackGpx } from "./apply-tracks.ts";
import { currentTrackHash } from "./fingerprint.ts";
import { type ActionRow, CHANGED, type UndoRun } from "./undo-run.ts";

export function trackUndo(run: UndoRun) {
  const { ctx, settle } = run;
  const { sqlite } = ctx;
  const { annotations } = ctx.services.maps;

  async function undoTrack(action: ActionRow, id: string, undo: Record<string, unknown> | null): Promise<void> {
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

  return { undoTrack };
}
