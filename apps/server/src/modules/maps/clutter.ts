/**
 * What stands on the ground, read from the installed map: houses, shops and works, and woods, for a radio's reach
 * (`radio-reach.ts` and `radio-clutter.ts` in the shared package say what is done with it and from which sources).
 *
 * The installed map's vector tiles have a `landuse` layer of polygons, each with a `kind` (OpenStreetMap's land use).
 * A tile is read once (`readVectorTile`, the walking reach's reader), its polygons drawn into a small picture of 256
 * by 256 cells, one byte a cell holding the kind of clutter there (`LANDUSE_CLUTTER`), and the picture kept; a
 * position is then one look in its tile's picture. Nothing is downloaded: where no map is installed there is no
 * answer, and the reach says it was worked out over open ground.
 *
 * How fine. The ground of a range is read every 10 m out to 2 km, every 50 m to 25 km, then every 100 and 250 m to
 * 100 km. Clutter is read from zoom 12 for the first (cells of about 24 m at 52° north: finer than the 30 m the method
 * wants its points apart), zoom 11 for the second (47 m) and zoom 10 beyond (94 m), each no finer than the map holds.
 * A zoom lower for the far ground would be a quarter of the tiles, and the map at zoom 9 has lost a third of its
 * houses and more of its woods, which it leaves out as it zooms out.
 *
 * What it costs, measured on a Mac (M-series, 21 December 2026) over the map of a built-up part of England, for one
 * whole range: 95 tiles (4 at zoom 12, 23 at zoom 11, 68 at zoom 10) are unzipped, read and drawn in about 0.45 s the
 * first time, and their pictures kept (6 MB); the 800,000 positions are then looked up in 0.1 s, as they are for any
 * later range nearby. Only polygons of a kind that says what stands there are read (`isClutter`): fields are more
 * than half of a tile, and reading them all took 0.7 s. A Raspberry Pi 5 is three to four times slower.
 */
import zlib from "node:zlib";
import { CLUTTER_OPEN, type ClutterSampler, clutterCode, LANDUSE_CLUTTER, LANDUSE_ORDER } from "@outpost/shared";
import { yieldToEventLoop } from "../../core/event-loop.ts";
import type { TileServer } from "./tile-server.ts";
import { readVectorTile, type TileFeature } from "./vector-tile.ts";

/** Cells along each side of a tile's picture. */
const CELLS = 256;
/** Pictures kept, most recently used last: 64 kB each, and one range reads about 110. */
const KEPT = 160;
/** The zoom read for ground this many metres apart or closer, finest first; beyond the last, `FAR_ZOOM`. */
const ZOOMS: ReadonlyArray<{ stepMeters: number; zoom: number }> = [
  { stepMeters: 10, zoom: 12 },
  { stepMeters: 50, zoom: 11 },
];
const FAR_ZOOM = 10;
const LAYERS = new Set(["landuse"]);
const DEG = Math.PI / 180;
/** Only polygons of a kind that says what stands there are read: most of a tile's land use is fields. */
const isClutter = (properties: TileFeature["properties"], type: number) =>
  type === 3 && LANDUSE_CLUTTER[String(properties.kind ?? "")] !== undefined;

/** The clutter each polygon of a tile's land use stands for, drawn into a picture; `LANDUSE_ORDER` says what covers what. */
export function drawClutter(features: readonly TileFeature[], extent: number, cells = CELLS): Uint8Array {
  const picture = new Uint8Array(cells * cells);
  const scale = cells / extent;
  const rows: number[][] = Array.from({ length: cells }, () => []);
  const byKind = new Map<string, TileFeature[]>();
  for (const feature of features) {
    if (feature.type !== 3) continue;
    const kind = LANDUSE_CLUTTER[String(feature.properties.kind ?? "")];
    if (!kind) continue;
    const list = byKind.get(kind);
    if (list) list.push(feature);
    else byKind.set(kind, [feature]);
  }
  for (const kind of LANDUSE_ORDER) {
    const code = clutterCode(kind);
    for (const feature of byKind.get(kind) ?? []) fill(feature.parts, scale, cells, picture, code, rows);
  }
  return picture;
}

/**
 * Sets every cell whose centre is inside a polygon (its rings taken together, even-odd, so holes stay as they were).
 * Each edge is put down once, on the rows whose centres it crosses (`rows`, emptied again before returning), so a
 * polygon of many short edges costs its edges and not its edges times its height.
 */
function fill(rings: readonly number[][], scale: number, cells: number, picture: Uint8Array, value: number, rows: number[][]): void {
  let first = cells;
  let last = -1;
  for (const ring of rings)
    for (let index = 0; index + 3 < ring.length; index += 2) {
      const y0 = ring[index + 1]! * scale;
      const y1 = ring[index + 3]! * scale;
      if (y0 === y1) continue;
      const low = Math.min(y0, y1);
      const high = Math.max(y0, y1);
      // The rows whose centre (row + 0.5) is at or past the lower end and short of the higher.
      const from = Math.max(0, Math.ceil(low - 0.5));
      const to = Math.min(cells - 1, Math.ceil(high - 0.5) - 1);
      if (to < from) continue;
      const x0 = ring[index]! * scale;
      const slope = (ring[index + 2]! * scale - x0) / (y1 - y0);
      for (let row = from; row <= to; row += 1) rows[row]!.push(x0 + (row + 0.5 - y0) * slope);
      if (from < first) first = from;
      if (to > last) last = to;
    }
  for (let row = first; row <= last; row += 1) {
    const crossings = rows[row]!;
    if (crossings.length === 0) continue;
    if (crossings.length > 2) crossings.sort((a, b) => a - b);
    else if (crossings.length === 2 && crossings[0]! > crossings[1]!) crossings.reverse();
    for (let index = 0; index + 1 < crossings.length; index += 2) {
      const from = Math.max(0, Math.ceil(crossings[index]! - 0.5));
      const to = Math.min(cells - 1, Math.floor(crossings[index + 1]! - 0.5));
      if (to >= from) picture.fill(value, row * cells + from, row * cells + to + 1);
    }
    crossings.length = 0;
  }
}

/** A tile with no land use in it: open ground. */
const EMPTY = new Uint8Array(CELLS * CELLS);

export interface MapClutter extends ClutterSampler {
  /** Names the maps installed: an answer worked out from one set is not the answer for another. */
  edition(): string;
}

export function createClutterSampler(
  tiles: Pick<TileServer, "getTile" | "sources" | "regions">,
  log?: { warn(details: object, message: string): void },
): MapClutter {
  const kept = new Map<string, Uint8Array>();
  let keptFor = "";

  const edition = () =>
    tiles
      .regions()
      .filter((region) => region.tileType === "vector")
      .map((region) => `${region.id}:${region.installedAt}:${region.status}:${region.available}`)
      .join(",");

  /** A tile's picture: kept, or read and drawn now. Null where the map has no tile there. */
  async function pictureOf(zoom: number, x: number, y: number): Promise<Uint8Array | null> {
    const key = `${zoom}/${x}/${y}`;
    const known = kept.get(key);
    if (known) {
      kept.delete(key);
      kept.set(key, known);
      return known;
    }
    let picture: Uint8Array | null = null;
    try {
      const served = await tiles.getTile("vector", zoom, x, y);
      if (!served) return null;
      let bytes: Uint8Array = served.data;
      if (served.contentEncoding === "gzip") bytes = zlib.gunzipSync(served.data);
      else if (served.contentEncoding === "br") bytes = zlib.brotliDecompressSync(served.data);
      else if (served.contentEncoding) return null;
      const layer = readVectorTile(bytes, LAYERS, isClutter).get("landuse");
      picture = layer ? drawClutter(layer.features, layer.extent) : EMPTY;
    } catch (error) {
      // A tile that cannot be read is open ground, as a tile with nothing in it is: the reach is then the kinder one there.
      log?.warn({ err: error, tile: key }, "map tile could not be read for a radio's surroundings");
      picture = EMPTY;
    }
    kept.set(key, picture);
    while (kept.size > KEPT) kept.delete(kept.keys().next().value!);
    return picture;
  }

  return {
    edition,
    async sampleGrid(lons, lats, stepMeters, signal) {
      const basemap = tiles.sources().sources.basemap;
      if (!basemap) return null;
      const now = edition();
      if (now !== keptFor) {
        kept.clear();
        keptFor = now;
      }
      const wanted = ZOOMS.find((each) => stepMeters <= each.stepMeters)?.zoom ?? FAR_ZOOM;
      const zoom = Math.max(basemap.minzoom, Math.min(wanted, basemap.maxzoom));
      const scale = 2 ** zoom;
      const count = lons.length;
      // Each position's tile (by its place in `needed`) and its cell in that tile's picture.
      const slot = new Int32Array(count);
      const cell = new Int32Array(count);
      const needed: Array<{ x: number; y: number }> = [];
      const slots = new Map<number, number>();
      let lastTile = -1;
      let lastSlot = -1;
      for (let index = 0; index < count; index += 1) {
        const lat = Math.max(-85.05, Math.min(85.05, lats[index]!)) * DEG;
        const wx = ((lons[index]! + 180) / 360) * scale;
        const wy = ((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * scale;
        const x = Math.min(scale - 1, Math.max(0, Math.floor(wx)));
        const y = Math.min(scale - 1, Math.max(0, Math.floor(wy)));
        const tile = y * scale + x;
        if (tile !== lastTile) {
          let found = slots.get(tile);
          if (found === undefined) {
            found = needed.length;
            needed.push({ x, y });
            slots.set(tile, found);
          }
          lastTile = tile;
          lastSlot = found;
        }
        slot[index] = lastSlot;
        const column = Math.min(CELLS - 1, Math.max(0, Math.floor((wx - x) * CELLS)));
        const row = Math.min(CELLS - 1, Math.max(0, Math.floor((wy - y) * CELLS)));
        cell[index] = row * CELLS + column;
      }
      const pictures: Array<Uint8Array | null> = [];
      let held = 0;
      for (const [index, tile] of needed.entries()) {
        signal?.throwIfAborted();
        const picture = await pictureOf(zoom, tile.x, tile.y);
        pictures.push(picture);
        if (picture) held += 1;
        // Other requests have their turn between tiles: a range reads about a hundred.
        if (index % 8 === 7) await yieldToEventLoop();
      }
      // The map holds none of the ground asked about (a map of somewhere else): as with no map at all.
      if (held === 0) return null;
      const kinds = new Uint8Array(count);
      for (let index = 0; index < count; index += 1) kinds[index] = pictures[slot[index]!]?.[cell[index]!] ?? CLUTTER_OPEN;
      return kinds;
    },
  };
}
