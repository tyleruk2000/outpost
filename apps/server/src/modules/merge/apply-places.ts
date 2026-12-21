/**
 * A merge's saved places: adding one from the drive, updating and removing one at home.
 *
 * Each goes through the maps module's annotations, and each change is written with its
 * line in the record in one transaction (`together`).
 */
import type { MergeItem } from "@outpost/shared";
import { asMarkerIcon } from "@outpost/shared";
import { badRequest } from "../../core/errors.ts";
import { asColor, CHANGED_SINCE, type MergeRun } from "./apply-run.ts";
import { GONE } from "./diff.ts";
import { currentPlaceHash, type PlaceState } from "./fingerprint.ts";

export function placeSteps(run: MergeRun) {
  const { sqlite } = run.ctx;
  const { annotations } = run.ctx.services.maps;
  const { drive, from, record, together, resolvePage } = run;

  const placeFields = (place: PlaceState) => ({
    name: place.name.trim().slice(0, 200) || "Saved place",
    note: place.note,
    lat: place.lat,
    lon: place.lon,
    color: asColor(place.color),
    // A drive from before places had icons says nothing about them: what home has is then left as it is.
    ...(place.icon === null ? {} : { icon: asMarkerIcon(place.icon), gpxSym: place.gpxSym }),
    isFavorite: place.isFavorite,
    noteId: place.noteId ? (resolvePage(place.noteId) ?? null) : null,
  });
  const placeNow = (id: string) =>
    sqlite
      .prepare(
        "SELECT name, note, lat, lon, color, icon, gpx_sym AS gpxSym, is_favorite AS isFavorite, note_id AS noteId FROM markers WHERE id = ?",
      )
      .get(id) as
      | {
          name: string;
          note: string;
          lat: number;
          lon: number;
          color: string;
          icon: string;
          gpxSym: string | null;
          isFavorite: number;
          noteId: string | null;
        }
      | undefined;

  function drivePlace(item: MergeItem): PlaceState {
    const place = drive.places.get(item.driveItemId);
    if (!place) throw badRequest("This saved place could not be read from the drive.");
    if (place.lat < -90 || place.lat > 90 || place.lon < -180 || place.lon > 180)
      throw badRequest("Its position on the drive is not a place on the map.");
    return place;
  }

  function addPlace(item: MergeItem, beside: boolean): void {
    const place = drivePlace(item);
    const fields = placeFields(place);
    if (beside) fields.name = `${fields.name} (${from})`.slice(0, 200);
    together(() => {
      const created = annotations.createMarker(fields);
      record({
        itemKey: item.key,
        kind: "place",
        outcome: beside ? "copied" : "added",
        title: created.name,
        message: beside ? "Home’s was kept; the drive’s was added beside it." : "Added from the drive.",
        driveItemId: place.id,
        homeItemId: created.id,
        driveHash: place.hash,
        homeHash: currentPlaceHash(sqlite, created.id),
      });
    });
  }

  function updatePlace(item: MergeItem): void {
    const place = drivePlace(item);
    const id = item.homeItemId!;
    together(() => {
      const before = placeNow(id);
      if (!before || currentPlaceHash(sqlite, id) !== item.homeHash) {
        record({ itemKey: item.key, kind: "place", outcome: "skipped", title: item.title, message: CHANGED_SINCE, homeItemId: id });
        return;
      }
      annotations.updateMarker(id, placeFields(place));
      record({
        itemKey: item.key,
        kind: "place",
        outcome: "updated",
        title: place.name,
        message: "Updated from the drive. What it was is kept in this record.",
        driveItemId: place.id,
        homeItemId: id,
        driveHash: place.hash,
        homeHash: currentPlaceHash(sqlite, id),
        undo: { type: "place", ...before, isFavorite: before.isFavorite === 1 },
      });
    });
  }

  function removePlace(item: MergeItem): void {
    const id = item.homeItemId!;
    together(() => {
      const before = placeNow(id);
      if (!before || currentPlaceHash(sqlite, id) !== item.homeHash) {
        record({ itemKey: item.key, kind: "place", outcome: "skipped", title: item.title, message: CHANGED_SINCE, homeItemId: id });
        return;
      }
      annotations.removeMarker(id);
      record({
        itemKey: item.key,
        kind: "place",
        outcome: "removed",
        title: item.title,
        message: "Removed because you ticked it. Undoing this merge adds it again.",
        driveItemId: item.driveItemId,
        homeItemId: id,
        driveHash: GONE,
        undo: { type: "place-removed", ...before, isFavorite: before.isFavorite === 1 },
      });
    });
  }

  return { addPlace, updatePlace, removePlace };
}
