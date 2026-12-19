/**
 * Heights for the streets service, made from the terrain that is installed.
 *
 * Valhalla reads heights as ".hgt" files, the format of the Shuttle Radar Topography Mission: one file for each
 * square of one degree, named for its south-west corner inside a folder for its latitude ("N51/N51W001.hgt" is 51 to
 * 52° N, 1° W to 0°). A file is 3,601 rows of 3,601 heights (one every arc second, about 30 m; the last row and
 * column are the next square's first), from the north-west corner, row by row southwards, each a whole number of
 * metres in two bytes, the high byte first; -32768 where the height is not known. That is 25,934,402 bytes a square,
 * whatever is in it. Valhalla reads only files of exactly this size.
 *
 * Here each square is read from Outpost's own terrain tiles (the same reading as a route's heights and the walking
 * reach: `createTileSampler` in the shared package) and written as such a file. Nothing is downloaded. A square
 * with no terrain in it, or none of it above the sea, is not written: Valhalla takes a missing file as "not known"
 * and treats those streets as flat.
 */
import fs from "node:fs";
import path from "node:path";
import type { Bbox, ElevationSampler } from "@outpost/shared";

/** Heights along one side of a square: one every arc second, both ends included. */
export const HGT_DIM = 3601;
/** The size of every .hgt file. */
export const HGT_BYTES = HGT_DIM * HGT_DIM * 2;
/** "Not known", as the format and Valhalla have it. */
export const HGT_NO_DATA = -32768;
/**
 * How far apart the heights are taken to be when the terrain's detail is chosen, in metres: tiles whose cells are
 * about 30 m (an arc second) or a little finer, never the finest there is where that is finer than the file can hold.
 */
const SPACING_M = 60;
/** Rows read from the terrain at a time: 32 rows are 115,000 heights, a strip about a kilometre deep. */
const ROWS_AT_A_TIME = 32;
/** A first look at a square: one height every arc minute (61 by 61). All unknown means the square is left out. */
const LOOK_EVERY = 60;

/** A square of one degree, by its south-west corner in whole degrees. */
export interface HgtCell {
  lat: number;
  lon: number;
}

const pad = (value: number, width: number) => String(Math.abs(value)).padStart(width, "0");

/** "N51W001.hgt", "S34E151.hgt". */
export function hgtName(cell: HgtCell): string {
  return `${cell.lat < 0 ? "S" : "N"}${pad(cell.lat, 2)}${cell.lon < 0 ? "W" : "E"}${pad(cell.lon, 3)}.hgt`;
}

/** Where Valhalla looks for a square inside its heights folder: "N51/N51W001.hgt". */
export function hgtRelPath(cell: HgtCell): string {
  return `${cell.lat < 0 ? "S" : "N"}${pad(cell.lat, 2)}/${hgtName(cell)}`;
}

/**
 * The squares that hold some of each area and some of the terrain: where a build's streets are and heights can be
 * read. Sorted from the north-west, row by row, and each once.
 */
export function cellsFor(areas: ReadonlyArray<Bbox>, terrains: ReadonlyArray<Bbox>): HgtCell[] {
  const found = new Map<string, HgtCell>();
  for (const area of areas) {
    for (const terrain of terrains) {
      const west = Math.max(area[0], terrain[0], -180);
      const south = Math.max(area[1], terrain[1], -90);
      const east = Math.min(area[2], terrain[2], 180);
      const north = Math.min(area[3], terrain[3], 90);
      if (!(west < east && south < north)) continue;
      // A box that ends exactly on a whole degree does not reach into the next square.
      const lastLat = Math.min(89, Math.ceil(north) - 1);
      const lastLon = Math.min(179, Math.ceil(east) - 1);
      for (let lat = Math.floor(south); lat <= lastLat; lat += 1) {
        for (let lon = Math.floor(west); lon <= lastLon; lon += 1) found.set(`${lat}/${lon}`, { lat, lon });
      }
    }
  }
  return [...found.values()].sort((a, b) => b.lat - a.lat || a.lon - b.lon);
}

export interface HgtWritten {
  /** False where the square was left out: no terrain in it, or none of it above the sea. */
  written: boolean;
  /** The share of its heights that are known, 0 to 1. */
  known: number;
  /** The highest and the lowest height written, in metres; null where none is known. */
  highest: number | null;
  lowest: number | null;
}

interface StopSignal {
  readonly aborted: boolean;
  throwIfAborted(): void;
}

/**
 * Writes one square's .hgt file under `dir` from the terrain `sampler` reads, as a ".part" file renamed into place
 * once whole. Leaves nothing behind where the square is left out, or when stopped.
 */
export async function writeHgt(sampler: ElevationSampler, cell: HgtCell, dir: string, signal?: StopSignal): Promise<HgtWritten> {
  const none: HgtWritten = { written: false, known: 0, highest: null, lowest: null };
  // A first look, one height every arc minute: a square of open sea, or outside the terrain, is left at once.
  const lookDim = (HGT_DIM - 1) / LOOK_EVERY + 1;
  const lookLons = new Float64Array(lookDim * lookDim);
  const lookLats = new Float64Array(lookDim * lookDim);
  for (let row = 0; row < lookDim; row += 1) {
    for (let column = 0; column < lookDim; column += 1) {
      lookLons[row * lookDim + column] = cell.lon + (column * LOOK_EVERY) / (HGT_DIM - 1);
      lookLats[row * lookDim + column] = cell.lat + 1 - (row * LOOK_EVERY) / (HGT_DIM - 1);
    }
  }
  const look = await sampler.sampleGrid(lookLons, lookLats, SPACING_M, signal);
  if (!look.heights.some((height) => height > 0)) return none;

  const target = path.join(dir, hgtRelPath(cell));
  const part = `${target}.part`;
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  const handle = await fs.promises.open(part, "w");
  let known = 0;
  let highest = Number.NEGATIVE_INFINITY;
  let lowest = Number.POSITIVE_INFINITY;
  try {
    const lons = new Float64Array(ROWS_AT_A_TIME * HGT_DIM);
    const lats = new Float64Array(ROWS_AT_A_TIME * HGT_DIM);
    for (let index = 0; index < lons.length; index += 1) lons[index] = cell.lon + (index % HGT_DIM) / (HGT_DIM - 1);
    const bytes = Buffer.alloc(ROWS_AT_A_TIME * HGT_DIM * 2);
    for (let first = 0; first < HGT_DIM; first += ROWS_AT_A_TIME) {
      signal?.throwIfAborted();
      const rows = Math.min(ROWS_AT_A_TIME, HGT_DIM - first);
      const count = rows * HGT_DIM;
      for (let row = 0; row < rows; row += 1) lats.fill(cell.lat + 1 - (first + row) / (HGT_DIM - 1), row * HGT_DIM, (row + 1) * HGT_DIM);
      const { heights } = await sampler.sampleGrid(lons.subarray(0, count), lats.subarray(0, count), SPACING_M, signal);
      for (let index = 0; index < count; index += 1) {
        const height = heights[index]!;
        let value = HGT_NO_DATA;
        if (!Number.isNaN(height)) {
          value = Math.max(-32767, Math.min(32767, Math.round(height)));
          known += 1;
          if (value > highest) highest = value;
          if (value < lowest) lowest = value;
        }
        bytes.writeInt16BE(value, index * 2);
      }
      await handle.write(bytes, 0, count * 2);
    }
  } catch (error) {
    await handle.close();
    await fs.promises.rm(part, { force: true });
    throw error;
  }
  await handle.close();
  if (known === 0 || highest <= 0) {
    await fs.promises.rm(part, { force: true });
    return none;
  }
  await fs.promises.rename(part, target);
  return { written: true, known: known / (HGT_DIM * HGT_DIM), highest, lowest };
}

/**
 * The height Valhalla reads from a .hgt file at a point: between the four heights around it, weighted by how near
 * each is, as its own reading does (src/skadi/sample.cc). For the tests, and for checking a file made here.
 */
export function readHgt(file: Buffer, cell: HgtCell, lat: number, lon: number): number | null {
  if (file.length !== HGT_BYTES) return null;
  const u = (lon - cell.lon) * (HGT_DIM - 1);
  const v = (1 - (lat - cell.lat)) * (HGT_DIM - 1);
  if (u < 0 || v < 0 || u > HGT_DIM - 1 || v > HGT_DIM - 1) return null;
  const x0 = Math.min(HGT_DIM - 2, Math.floor(u));
  const y0 = Math.min(HGT_DIM - 2, Math.floor(v));
  const fx = u - x0;
  const fy = v - y0;
  const at = (column: number, row: number) => file.readInt16BE((row * HGT_DIM + column) * 2);
  let sum = 0;
  let weight = 0;
  for (const [column, row, share] of [
    [x0, y0, (1 - fx) * (1 - fy)],
    [x0 + 1, y0, fx * (1 - fy)],
    [x0, y0 + 1, (1 - fx) * fy],
    [x0 + 1, y0 + 1, fx * fy],
  ] as const) {
    const value = at(column, row);
    if (value === HGT_NO_DATA) continue;
    sum += value * share;
    weight += share;
  }
  return weight > 0 ? sum / weight : null;
}
