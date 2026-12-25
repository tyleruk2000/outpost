/**
 * Hills in a walking and cycling build: what a build would make its heights from, worked out before it starts.
 *
 * Where terrain is installed for the area of a build, Outpost first makes heights from it in the form the streets
 * service reads (hgt.ts), in the build's work folder, and the service builds its streets with them: each street then
 * knows how steep it is, and routes are chosen with the hills in mind (`use_hills`, client.ts). The heights are
 * removed once the build has ended. Without terrain the build is as it always was, and says so.
 *
 * The area of a build is what its source files say they cover (the box in each file's header, as Geofabrik writes
 * it); for a file that does not say, or one still to be downloaded, its country's box.
 */
import type { Bbox } from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { countryOf } from "../../core/geo/countries.ts";
import { blobs, readHeader } from "../../core/geo/pbf.ts";
import type { TerrainArchive } from "./heights-convert.ts";
import { cellsFor, HGT_BYTES, type HgtCell } from "./hgt.ts";

/**
 * About how long one square planned takes on a Raspberry Pi 5, in seconds. Measured on the owner's Pi 5 (8 GB, SD card)
 * on 22 Dec 2026: the United Kingdom's 132 squares planned (84 written, 2.18 GB; the 48 others hold only sea and are
 * skipped after a look) were made in about 6 min 50 s on a NAS work folder, 410 s / 132 = 3.1 s a square planned
 * (4.9 s a square written). Counted per square planned, as the estimate is made before anyone knows which hold land.
 * See docs/development/street-routes-measurements.md ("Hills in a build"). It was 12, a guess from a Mac, until then.
 */
export const HEIGHTS_SECONDS_PER_CELL = 3.1;

/** About how many minutes making heights for this many squares takes on a Raspberry Pi 5: at least one. */
export const heightsMinutes = (squares: number) => Math.max(1, Math.ceil((squares * HEIGHTS_SECONDS_PER_CELL) / 60));

export interface HeightsPlan {
  /** The squares to make, at most: those with no terrain in them, or only sea, are left out as they are met. */
  cells: HgtCell[];
  archives: TerrainArchive[];
  /** The terrain read, as Offline maps names it. */
  terrain: string[];
  /** The room the heights take at most, in bytes: every square is the same size. */
  bytes: number;
  /** About how long making them takes on a Raspberry Pi 5, in minutes (heightsMinutes). */
  minutes: number;
  /** Names the squares and the terrain: heights already whole for the same are not made again. */
  key: string;
}

/** The area a source file says it covers, from its header; null where it does not say or cannot be read. */
export async function areaOfFile(filePath: string): Promise<Bbox | null> {
  try {
    for await (const blob of blobs(filePath)) {
      if (blob.type !== "OSMHeader") break;
      const box = readHeader(blob.data).bbox;
      return box && box[0] < box[2] && box[1] < box[3] ? box : null;
    }
  } catch {
    // Not a file this reads: its country's box is used instead.
  }
  return null;
}

/** A country's box, for a source file that does not say what it covers. */
export const areaOfCountry = (code: string | null): Bbox | null => (code ? (countryOf(code)?.bbox ?? null) : null);

/** What a build over these areas would make its heights from; null where no installed terrain reaches any of them. */
export function planHeights(ctx: AppContext, areas: ReadonlyArray<Bbox>): HeightsPlan | null {
  const maps = ctx.services.maps;
  if (!maps || areas.length === 0) return null;
  const regions = maps.tiles
    .regions()
    .filter((region) => region.tileType === "terrain" && region.status === "installed" && region.available)
    // The most detailed first; among equals the smaller, then the newer: the order the map reads them in.
    .sort((a, b) => b.maxZoom - a.maxZoom || area(a.bounds) - area(b.bounds) || b.installedAt - a.installedAt);
  const used = regions.filter((region) => cellsFor(areas, [region.bounds]).length > 0);
  const cells = cellsFor(
    areas,
    used.map((region) => region.bounds),
  );
  if (cells.length === 0) return null;
  const archives: TerrainArchive[] = used.map((region) => ({
    path: ctx.services.collections.absolutePath(region.id),
    bounds: region.bounds,
    minZoom: region.minZoom,
    maxZoom: region.maxZoom,
  }));
  return {
    cells,
    archives,
    terrain: used.map((region) => region.name),
    bytes: cells.length * HGT_BYTES,
    minutes: heightsMinutes(cells.length),
    key: JSON.stringify([
      cells.map((cell) => [cell.lat, cell.lon]),
      used.map((region) => [region.id, region.installedAt, region.sizeBytes]),
      // Heights made from several archives before each was read where its own box holds it, with its own zooms
      // (outpost-cpo8), could have gaps where a coarser archive held the ground: they are made again, once.
      ...(used.length > 1 ? ["each archive where it holds"] : []),
    ]),
  };
}

const area = (box: Bbox) => Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);
