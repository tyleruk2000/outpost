/**
 * Making the heights for a walking and cycling build: each square of one degree the build needs, read from the
 * installed terrain archives and written as a .hgt file (hgt.ts). Runs in a process of its own at the lowest
 * priority (heights-host.ts starts it), reading the archives itself, so that the server answers as usual meanwhile.
 * Nothing is downloaded, and nothing but the folder given is written to.
 */
import fs from "node:fs";
import path from "node:path";
import { type Bbox, createTileSampler, type ElevationSampler, type HeightTile } from "@outpost/shared";
import { decodeTile } from "../maps/elevation.ts";
import { contentEncodingOf, contentTypeOf } from "../maps/pmtiles/header.ts";
import { LocalArchive } from "../maps/pmtiles/reader.ts";
import { type HgtCell, hgtRelPath, writeHgt } from "./hgt.ts";

/** One installed terrain archive: its file and what its record says it holds. */
export interface TerrainArchive {
  path: string;
  bounds: Bbox;
  minZoom: number;
  maxZoom: number;
}

export interface HeightsRequest {
  /** The terrain to read, the most detailed first: a tile is taken from the first archive that has it. */
  archives: TerrainArchive[];
  cells: HgtCell[];
  /** The folder the .hgt files are written under. Made if it is not there. */
  dir: string;
}

export interface HeightsResult {
  /** The files written, as paths under the folder ("N51/N51W001.hgt"). */
  written: string[];
  /** Squares left out: no terrain in them, or none of it above the sea. */
  skipped: number;
}

/** The file that says the folder's heights are whole, and what they were made for. */
export const HEIGHTS_MARKER = "heights.json";

/**
 * Decoded tiles kept between one strip of a square and the next (about 1 MB each at 512 cells across): a strip of a
 * square crosses 6 to 25 tiles, and the next strip reads the same ones again.
 */
const KEPT_TILES = 96;

/** A reading of heights straight from terrain archives, most detailed first. Close it when done. */
export async function archiveSampler(archives: TerrainArchive[]): Promise<{ sampler: ElevationSampler; close(): Promise<void> }> {
  const open: Array<{ archive: LocalArchive; from: TerrainArchive }> = [];
  for (const from of archives) {
    try {
      open.push({ archive: await LocalArchive.open(from.path), from });
    } catch {
      // An archive that cannot be opened (its drive gone) is a gap in the heights, as it is for the map.
    }
  }
  const kept = new Map<string, HeightTile | null>();
  const sampler = createTileSampler({
    terrain: () =>
      open.length === 0
        ? null
        : {
            minzoom: Math.min(...open.map((each) => each.from.minZoom)),
            maxzoom: Math.max(...open.map((each) => each.from.maxZoom)),
            bounds: [
              Math.min(...open.map((each) => each.from.bounds[0])),
              Math.min(...open.map((each) => each.from.bounds[1])),
              Math.max(...open.map((each) => each.from.bounds[2])),
              Math.max(...open.map((each) => each.from.bounds[3])),
            ],
            // Each archive with its own zooms, so that each place is read from the archives that hold it.
            parts: open.map(({ from }) => ({ bounds: from.bounds, minzoom: from.minZoom, maxzoom: from.maxZoom })),
          },
    async getTile(z, x, y) {
      const key = `${z}/${x}/${y}`;
      const had = kept.get(key);
      if (had !== undefined) {
        kept.delete(key);
        kept.set(key, had);
        return had;
      }
      let tile: HeightTile | null = null;
      for (const { archive, from } of open) {
        if (z < from.minZoom || z > from.maxZoom) continue;
        const data = await archive.getTile(z, x, y).catch(() => undefined);
        if (!data) continue;
        tile = decodeTile({
          data,
          contentType: contentTypeOf(archive.header.tileType),
          contentEncoding: contentEncodingOf(archive.header.tileCompression),
        });
        if (tile) break;
      }
      kept.set(key, tile);
      for (const oldest of kept.keys()) {
        if (kept.size <= KEPT_TILES) break;
        kept.delete(oldest);
      }
      return tile;
    },
  });
  return {
    sampler,
    async close() {
      await Promise.all(open.map((each) => each.archive.close().catch(() => undefined)));
    },
  };
}

/** Writes every square asked for, one after another, saying how far it is after each. */
export async function convertHeights(
  request: HeightsRequest,
  progress: (done: number, total: number) => void = () => {},
  signal?: AbortSignal,
): Promise<HeightsResult> {
  await fs.promises.mkdir(request.dir, { recursive: true });
  const { sampler, close } = await archiveSampler(request.archives);
  const written: string[] = [];
  let skipped = 0;
  try {
    let done = 0;
    for (const cell of request.cells) {
      signal?.throwIfAborted();
      const made = await writeHgt(sampler, cell, request.dir, signal);
      if (made.written) written.push(hgtRelPath(cell));
      else skipped += 1;
      done += 1;
      progress(done, request.cells.length);
    }
  } finally {
    await close();
  }
  return { written, skipped };
}

/** Whether a folder's heights are whole: its marker is there, for the same squares, and every file it names. */
export function heightsWhole(dir: string, key: string): HeightsResult | null {
  try {
    const marker = JSON.parse(fs.readFileSync(path.join(dir, HEIGHTS_MARKER), "utf8")) as {
      key?: string;
      written?: string[];
      skipped?: number;
    };
    if (marker.key !== key || !Array.isArray(marker.written)) return null;
    for (const file of marker.written) if (!fs.existsSync(path.join(dir, file))) return null;
    return { written: marker.written, skipped: marker.skipped ?? 0 };
  } catch {
    return null;
  }
}
