/**
 * A merge's tracks: adding one from the drive, updating and removing one at home.
 *
 * A track from a drive is untrusted JSON. It is cleaned here, written out as GPX and read
 * back in through the maps module's own import, like any GPX file.
 */
import type { MergeItem } from "@outpost/shared";
import { badRequest } from "../../core/errors.ts";
import { safeFileName } from "../../core/fs-safe.ts";
import { buildGpx, splitCollection, type TrackCollection, type TrackFeature } from "../maps/gpx.ts";
import { asColor, CHANGED_SINCE, type MergeRun } from "./apply-run.ts";
import { GONE } from "./diff.ts";
import { currentTrackHash, LIMITS } from "./fingerprint.ts";

// ── A track's geometry, cleaned ─────────────────────────────────────────────

const short = (value: unknown, max: number): string | undefined => (typeof value === "string" && value ? value.slice(0, max) : undefined);

function position(value: unknown): [number, number] | [number, number, number] | null {
  if (!Array.isArray(value)) return null;
  const [lon, lat, ele] = value as unknown[];
  if (typeof lon !== "number" || typeof lat !== "number" || !Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return typeof ele === "number" && Number.isFinite(ele) ? [lon, lat, ele] : [lon, lat];
}

const line = (value: unknown): Array<[number, number] | [number, number, number]> =>
  Array.isArray(value) ? value.map(position).filter((point): point is NonNullable<typeof point> => point !== null) : [];

/**
 * Rebuilds a stored track from untrusted JSON, keeping only what a track is made of:
 * lines, waypoints, and their names. It is then written out as GPX and read back in
 * through the same parser as any GPX file, which is what finally decides what is valid.
 */
export function cleanTrack(raw: string): TrackCollection {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw badRequest("Its route on the drive could not be read.");
  }
  const input = (parsed as { features?: unknown } | null)?.features;
  if (!Array.isArray(input)) throw badRequest("Its route on the drive could not be read.");
  const features: TrackFeature[] = [];
  for (const feature of input.slice(0, 20_000) as Array<{
    geometry?: { type?: unknown; coordinates?: unknown };
    properties?: Record<string, unknown>;
  }>) {
    const geometry = feature?.geometry;
    const given = feature?.properties && typeof feature.properties === "object" ? feature.properties : {};
    const properties: TrackFeature["properties"] = {};
    const name = short(given.name, 200);
    const desc = short(given.desc, 20_000);
    const time = short(given.time, 40);
    const sym = short(given.sym, 100);
    if (name) properties.name = name;
    if (desc) properties.desc = desc;
    if (time) properties.time = time;
    if (sym) properties.sym = sym;
    if (given._gpxType === "rte" || given._gpxType === "trk") properties._gpxType = given._gpxType;
    if (geometry?.type === "Point") {
      const point = position(geometry.coordinates);
      if (point) features.push({ type: "Feature", properties, geometry: { type: "Point", coordinates: point } });
    } else if (geometry?.type === "LineString") {
      const coordinates = line(geometry.coordinates);
      if (coordinates.length > 0) features.push({ type: "Feature", properties, geometry: { type: "LineString", coordinates } });
    } else if (geometry?.type === "MultiLineString" && Array.isArray(geometry.coordinates)) {
      const coordinates = geometry.coordinates.map(line).filter((segment) => segment.length > 0);
      if (coordinates.length > 0) features.push({ type: "Feature", properties, geometry: { type: "MultiLineString", coordinates } });
    }
  }
  if (features.length === 0) throw badRequest("Its route on the drive has no lines or waypoints in it.");
  return { type: "FeatureCollection", features };
}

export function trackGpx(name: string, description: string, raw: string): string {
  const { lines, waypoints } = splitCollection(cleanTrack(raw));
  if (lines.length === 1 && !lines[0]!.properties.name) lines[0] = { ...lines[0]!, properties: { ...lines[0]!.properties, name } };
  return buildGpx({ name, description: description || undefined, lines, waypoints });
}

export function trackSteps(run: MergeRun) {
  const { sqlite } = run.ctx;
  const { annotations } = run.ctx.services.maps;
  const { staged, drive, from, record, together } = run;

  const trackNow = (id: string) =>
    sqlite.prepare("SELECT name, description, color, source_filename AS sourceFilename, geojson FROM tracks WHERE id = ?").get(id) as
      | { name: string; description: string; color: string; sourceFilename: string | null; geojson: string }
      | undefined;

  function driveTrack(item: MergeItem) {
    const state = drive.tracks.get(item.driveItemId);
    const row = staged.db
      .prepare(`SELECT geojson FROM tracks WHERE id = ? AND length(geojson) <= ${LIMITS.trackBytes}`)
      .get(item.driveItemId) as { geojson: unknown } | undefined;
    if (!state || state.hash === null || typeof row?.geojson !== "string") throw badRequest("This track could not be read from the drive.");
    return { state, geojson: row.geojson };
  }

  async function importTrack(name: string, description: string, color: string, sourceFilename: string | null, geojson: string) {
    const imported = await annotations.importTrack({
      source: trackGpx(name, description, geojson),
      filename: sourceFilename ? safeFileName(sourceFilename, "track.gpx") : undefined,
      name: name.trim().slice(0, 200) || "Track",
      color: asColor(color),
      importWaypointsAsMarkers: false,
    });
    if (!imported.track) throw badRequest("This track has no line in it, so it was not added.");
    if (description.trim()) annotations.updateTrack(imported.track.id, { description: description.slice(0, 20_000) });
    return imported.track;
  }

  async function addTrack(item: MergeItem, beside: boolean): Promise<void> {
    const { state, geojson } = driveTrack(item);
    const name = beside ? `${state.name.trim() || "Track"} (${from})`.slice(0, 200) : state.name;
    const created = await importTrack(name, state.description, state.color, state.sourceFilename, geojson);
    record({
      itemKey: item.key,
      kind: "track",
      outcome: beside ? "copied" : "added",
      title: created.name,
      message: beside ? "Home’s was kept; the drive’s was added beside it." : "Added from the drive.",
      driveItemId: state.id,
      homeItemId: created.id,
      driveHash: state.hash,
      homeHash: currentTrackHash(sqlite, created.id),
    });
  }

  async function updateTrack(item: MergeItem): Promise<void> {
    const { state, geojson } = driveTrack(item);
    const id = item.homeItemId!;
    const before = trackNow(id);
    if (!before || currentTrackHash(sqlite, id) !== item.homeHash) {
      record({ itemKey: item.key, kind: "track", outcome: "skipped", title: item.title, message: CHANGED_SINCE, homeItemId: id });
      return;
    }
    if (before.geojson === geojson) {
      together(() => {
        annotations.updateTrack(id, {
          name: state.name.trim().slice(0, 200) || before.name,
          description: state.description,
          color: asColor(state.color),
        });
        record({
          itemKey: item.key,
          kind: "track",
          outcome: "updated",
          title: state.name,
          message: "Its name, description or colour was updated from the drive.",
          driveItemId: state.id,
          homeItemId: id,
          driveHash: state.hash,
          homeHash: currentTrackHash(sqlite, id),
          undo: { type: "track", name: before.name, description: before.description, color: before.color },
        });
      });
      return;
    }
    // The line itself changed. The drive's is added first; home's goes only once that has worked.
    const created = await importTrack(state.name, state.description, state.color, state.sourceFilename, geojson);
    together(() => {
      annotations.removeTrack(id);
      record({
        itemKey: item.key,
        kind: "track",
        outcome: "updated",
        title: created.name,
        message: "Replaced with the drive’s. The one that was here is kept in this record.",
        driveItemId: state.id,
        homeItemId: created.id,
        driveHash: state.hash,
        homeHash: currentTrackHash(sqlite, created.id),
        undo: { type: "track-replaced", ...before },
      });
    });
  }

  function removeTrack(item: MergeItem): void {
    const id = item.homeItemId!;
    together(() => {
      const before = trackNow(id);
      if (!before || currentTrackHash(sqlite, id) !== item.homeHash) {
        record({ itemKey: item.key, kind: "track", outcome: "skipped", title: item.title, message: CHANGED_SINCE, homeItemId: id });
        return;
      }
      annotations.removeTrack(id);
      record({
        itemKey: item.key,
        kind: "track",
        outcome: "removed",
        title: item.title,
        message: "Removed because you ticked it. Undoing this merge adds it again.",
        driveItemId: item.driveItemId,
        homeItemId: id,
        driveHash: GONE,
        undo: { type: "track-removed", ...before },
      });
    });
  }

  return { addTrack, updateTrack, removeTrack };
}
