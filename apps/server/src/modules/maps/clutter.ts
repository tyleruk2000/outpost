/**
 * What stands on the ground, read from the installed map: houses, shops and works, and woods, for a radio's reach
 * (`radio-reach.ts` and `radio-clutter.ts` in the shared package say what is done with it and from which sources).
 *
 * The installed map's vector tiles have a `landuse` layer of polygons, each with a `kind` (OpenStreetMap's land use),
 * a `water` layer and, from zoom 11, a `buildings` layer. A tile is read once (`readVectorTile`, the walking reach's
 * reader), its polygons drawn into a small picture of 256 by 256 cells, one byte a cell holding the kind of clutter
 * there, and the picture kept; a position is then one look in its tile's picture. Nothing is downloaded: where no
 * map is installed there is no answer, and the reach says it was worked out over open ground.
 *
 * Three things are told apart as a tile is drawn (`drawClutter`): clutter (`LANDUSE_CLUTTER`), ground the map says is
 * open (a park, a field, water: `LANDUSE_OPEN` and the cut-outs of `LANDUSE_CLUTTER`), and ground it says nothing
 * about, which is much of a town: the roads between the houses have no land use, and where every building is mapped
 * the block they stand in often has none either. Such ground is then settled as houses where
 * (a) the map's coarse `landcover` layer has it inside an `urban_area`, or (b) at least half of the ground within
 * 150 m is drawn as houses, shops or works, or a third of it is under buildings, or as much between the two; and as
 * open everywhere else. `radio-clutter.ts` says why, and that it is a judgement.
 *
 * (a) The `landcover` layer is only in the map's low zooms (7 and below in the map measured). The highest zoom that
 * has it is looked for once for each set of maps installed, from zoom 12 down, at the first, middle and last of the
 * positions asked about; the tile of that zoom over each tile read gives its `urban_area` polygons, drawn at the
 * finer tile's own scale. A map without the layer has (b) alone.
 * (b) A picture is drawn 4 cells wider than its tile on every side, from the 64 units (of 4,096) of its neighbours
 * that a tile of this map carries, so that ground at a tile's edge is judged by what is across the edge too. At zoom
 * 12 that is 96 m of the 150: the ground further across is left out of the count, not taken as open. A map whose
 * tiles carry less has a little less filled in at their edges. The buildings are drawn into a mask of their own over
 * the same wider picture and counted with the land use: a cell under one, where the land use is not houses, shops or
 * works already, counts as one and a half of those.
 *
 * How fine. The ground of a range is read every 10 m out to 2 km, every 50 m to 25 km, then every 100 and 250 m to
 * 100 km. Clutter is read from zoom 12 for the first (cells of about 24 m at 52° north: finer than the 30 m the method
 * wants its points apart), zoom 11 for the second (47 m) and zoom 10 beyond (94 m), each no finer than the map holds.
 * A zoom lower for the far ground would be a quarter of the tiles, and the map at zoom 9 has lost a third of its
 * houses and more of its woods, which it leaves out as it zooms out.
 *
 * What it costs, measured on a Mac (M-series, 21 December 2026) over the map of a built-up part of England, for one
 * whole range: 95 tiles (4 at zoom 12, 23 at zoom 11, 68 at zoom 10) are unzipped, read, drawn and settled in about
 * 0.64 s the first time, and their pictures kept (6 MB); the 800,000 positions are then looked up in 0.08 s, as they
 * are for any later range nearby. Ten more tiles are read once: six to find the landcover's zoom and the four of that
 * zoom the range lies in, whose built-up areas are kept (a few hundred points). Before ground with no land use was
 * settled it was 0.42 s: then only polygons of a kind that says what stands there were read, and now the fields are
 * too, to know them from ground the map says nothing of. They are half of the map's points, and reading them is half
 * of the 0.2 s more; settling a picture is 0.6 ms. A Raspberry Pi 5 is three to four times slower (not timed since).
 * Reading the buildings too (24 December 2026) reads no more tiles: only those of zoom 11 and 12 carry any, 27 of the
 * 95. Not measured on a real map: over made-up tiles of 2,000 buildings each at zoom 11 and 12 (98 tiles), a whole
 * range took about 330 ms against about 290 ms without, on a Mac under heavy load; nothing more is kept.
 */
import zlib from "node:zlib";
import {
  CLUTTER_BUILDINGS_SHARE,
  CLUTTER_HEMMED_METERS,
  CLUTTER_HEMMED_SHARE,
  CLUTTER_OPEN,
  CLUTTER_RULES,
  CLUTTER_SUBURBAN,
  CLUTTER_URBAN,
  type ClutterSampler,
  clutterCode,
  LANDUSE_CLUTTER,
  LANDUSE_OPEN,
  LANDUSE_ORDER,
} from "@outpost/shared";
import { yieldToEventLoop } from "../../core/event-loop.ts";
import type { TileServer } from "./tile-server.ts";
import { readVectorTile, type TileFeature, type TileLayer } from "./vector-tile.ts";

/** Cells along each side of a tile's picture. */
const CELLS = 256;
/** Cells drawn beyond each side of a tile while it is settled: what a tile of the map carries of its neighbours. */
const MARGIN = 4;
/** Pictures kept, most recently used last: 64 kB each, and one range reads about 95. */
const KEPT = 160;
/** The low-zoom tiles whose built-up areas are kept: a range lies in one to four of them. */
const KEPT_COVERS = 12;
/** The zoom read for ground this many metres apart or closer, finest first; beyond the last, `FAR_ZOOM`. */
const ZOOMS: ReadonlyArray<{ stepMeters: number; zoom: number }> = [
  { stepMeters: 10, zoom: 12 },
  { stepMeters: 50, zoom: 11 },
];
const FAR_ZOOM = 10;
const FINEST_ZOOM = ZOOMS[0]!.zoom;
/** A tile of this zoom (some 800 km across in the middle latitudes) is "near here" for having looked for the landcover. */
const SOUGHT_ZOOM = 5;
const LAYERS = new Set(["landuse", "water", "buildings"]);
const COVER_LAYERS = new Set(["landcover"]);
const DEG = Math.PI / 180;
const EARTH_ROUND_METERS = 40_075_016.686;
/** While a picture is drawn: ground the map says is open, as against ground it says nothing about (0). */
const SAID_OPEN = 4;
const OPEN_KINDS = new Set(LANDUSE_OPEN);
/**
 * Polygons of a kind that says what stands there or that nothing does, and all water. A designation (a nature
 * reserve, a military area) says neither and is not read.
 */
const isGround = (properties: TileFeature["properties"], type: number, layer: string) => {
  if (type !== 3) return false;
  if (layer === "water" || layer === "buildings") return true;
  const kind = String(properties.kind ?? "");
  return LANDUSE_CLUTTER[kind] !== undefined || OPEN_KINDS.has(kind);
};
const isUrbanArea = (properties: TileFeature["properties"], type: number) => type === 3 && properties.kind === "urban_area";

export interface GroundLayers {
  landuse?: TileLayer | undefined;
  water?: TileLayer | undefined;
  buildings?: TileLayer | undefined;
}

/**
 * A tile's picture: `cells` by `cells`, each the code of the clutter there or open.
 *
 * First everything the map draws goes into a picture `margin` cells wider on every side: the fields
 * (`LANDUSE_OPEN`), then the clutter and the open ground cut out of it (`LANDUSE_ORDER` says what covers what), then
 * the water over everything. Then the ground with nothing drawn on it is settled: houses where `urban` (a mask of the
 * tile's cells, from `drawOver`) has it in a built-up area, or where at least `CLUTTER_HEMMED_SHARE` of the cells
 * whose centres are within `hemmed` cells of it, as far as the wider picture goes, are houses, shops or works, or
 * `CLUTTER_BUILDINGS_SHARE` of them are under `buildings`, or as much of the two together; open otherwise. Ground
 * the map draws as open is never settled as anything else.
 */
export function drawClutter(
  layers: GroundLayers,
  hemmed: number,
  urban: Uint8Array | null = null,
  cells = CELLS,
  margin = MARGIN,
): Uint8Array {
  const side = cells + 2 * margin;
  const ground = new Uint8Array(side * side);
  const rows: number[][] = Array.from({ length: side }, () => []);
  if (layers.landuse) {
    const scale = cells / layers.landuse.extent;
    const byKind = new Map<string, TileFeature[]>();
    for (const feature of layers.landuse.features) {
      if (feature.type !== 3) continue;
      const name = String(feature.properties.kind ?? "");
      const kind = LANDUSE_CLUTTER[name];
      if (kind) {
        const list = byKind.get(kind);
        if (list) list.push(feature);
        else byKind.set(kind, [feature]);
      } else if (OPEN_KINDS.has(name)) fill(feature.parts, scale, margin, margin, side, ground, SAID_OPEN, rows);
    }
    for (const kind of LANDUSE_ORDER) {
      const code = kind === "open" ? SAID_OPEN : clutterCode(kind);
      for (const feature of byKind.get(kind) ?? []) fill(feature.parts, scale, margin, margin, side, ground, code, rows);
    }
  }
  if (layers.water) {
    const scale = cells / layers.water.extent;
    for (const feature of layers.water.features)
      if (feature.type === 3) fill(feature.parts, scale, margin, margin, side, ground, SAID_OPEN, rows);
  }

  // The map's buildings, on their own: whatever the land use under them.
  let housed: Uint8Array | null = null;
  if (layers.buildings && layers.buildings.features.length > 0) {
    housed = new Uint8Array(side * side);
    const scale = cells / layers.buildings.extent;
    for (const feature of layers.buildings.features)
      if (feature.type === 3) fill(feature.parts, scale, margin, margin, side, housed, 1, rows);
  }

  // How much each row holds, up to each column, of what says a place is built on, for counting a span of a row in one
  // step: a cell of houses, shops or works by its land use counts 1 / `CLUTTER_HEMMED_SHARE`, a cell under a building
  // on other ground 1 / `CLUTTER_BUILDINGS_SHARE`, so that ground is settled as houses where the sum within the circle
  // is at least the cells counted: half of it built on by land use, a third under buildings, or as much between.
  const byUse = 1 / CLUTTER_HEMMED_SHARE;
  const byRoof = 1 / CLUTTER_BUILDINGS_SHARE;
  const before = new Float64Array(side * (side + 1));
  let built = 0;
  for (let row = 0; row < side; row += 1) {
    let sum = 0;
    const at = row * (side + 1);
    for (let column = 0; column < side; column += 1) {
      const code = ground[row * side + column]!;
      if (code === CLUTTER_SUBURBAN || code === CLUTTER_URBAN) sum += byUse;
      else if (housed?.[row * side + column]) sum += byRoof;
      before[at + column + 1] = sum;
    }
    built += sum;
  }
  // Half the width of the circle on each row above and below a cell.
  const reach = Math.floor(hemmed);
  const halves: number[] = [];
  for (let down = -reach; down <= reach; down += 1) halves.push(Math.floor(Math.sqrt(hemmed * hemmed - down * down)));
  const picture = new Uint8Array(cells * cells);
  for (let row = 0; row < cells; row += 1)
    for (let column = 0; column < cells; column += 1) {
      const code = ground[(row + margin) * side + column + margin]!;
      if (code === SAID_OPEN) continue;
      const index = row * cells + column;
      if (code !== 0) {
        picture[index] = code;
        continue;
      }
      if (urban?.[index]) {
        picture[index] = CLUTTER_SUBURBAN;
        continue;
      }
      if (built === 0 || reach === 0) continue;
      let within = 0;
      let counted = 0;
      for (let down = -reach; down <= reach; down += 1) {
        const y = row + margin + down;
        if (y < 0 || y >= side) continue;
        const half = halves[down + reach]!;
        const from = Math.max(0, column + margin - half);
        const to = Math.min(side - 1, column + margin + half);
        within += before[y * (side + 1) + to + 1]! - before[y * (side + 1) + from]!;
        counted += to - from + 1;
      }
      // A little short of the count, so that a share met exactly is not lost to rounding.
      if (within >= counted - 1e-9) picture[index] = CLUTTER_SUBURBAN;
    }
  return picture;
}

/** Polygons of a coarser tile as they lie over one finer tile's picture: a cell is 1 where its centre is inside any. */
export function drawOver(
  features: readonly TileFeature[],
  extent: number,
  /** How many of the finer tiles lie along the coarser one's side, and which of them this is. */
  across: number,
  column: number,
  row: number,
  cells = CELLS,
): Uint8Array {
  const mask = new Uint8Array(cells * cells);
  const rows: number[][] = Array.from({ length: cells }, () => []);
  const scale = (cells / extent) * across;
  for (const feature of features) if (feature.type === 3) fill(feature.parts, scale, -column * cells, -row * cells, cells, mask, 1, rows);
  return mask;
}

/**
 * Sets every cell whose centre is inside a polygon (its rings taken together, even-odd, so holes stay as they were).
 * A point of the polygon is at `scale` times its own units plus `left` and `top`, in cells of a picture `side` wide.
 * Each edge is put down once, on the rows whose centres it crosses (`rows`, emptied again before returning), so a
 * polygon of many short edges costs its edges and not its edges times its height.
 */
function fill(
  rings: readonly number[][],
  scale: number,
  left: number,
  top: number,
  side: number,
  picture: Uint8Array,
  value: number,
  rows: number[][],
): void {
  let first = side;
  let last = -1;
  for (const ring of rings)
    for (let index = 0; index + 3 < ring.length; index += 2) {
      const y0 = ring[index + 1]! * scale + top;
      const y1 = ring[index + 3]! * scale + top;
      if (y0 === y1) continue;
      const low = Math.min(y0, y1);
      const high = Math.max(y0, y1);
      // The rows whose centre (row + 0.5) is at or past the lower end and short of the higher.
      const from = Math.max(0, Math.ceil(low - 0.5));
      const to = Math.min(side - 1, Math.ceil(high - 0.5) - 1);
      if (to < from) continue;
      const x0 = ring[index]! * scale + left;
      const slope = (ring[index + 2]! * scale + left - x0) / (y1 - y0);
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
      const to = Math.min(side - 1, Math.floor(crossings[index + 1]! - 0.5));
      if (to >= from) picture.fill(value, row * side + from, row * side + to + 1);
    }
    crossings.length = 0;
  }
}

/** A tile with nothing standing on it: open ground. */
const EMPTY = new Uint8Array(CELLS * CELLS);

/** How many cells of a tile's picture `CLUTTER_HEMMED_METERS` is, at the latitude of the tile's middle. */
export function hemmedCells(zoom: number, y: number, cells = CELLS): number {
  const latitude = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** zoom)));
  return CLUTTER_HEMMED_METERS / ((EARTH_ROUND_METERS * Math.cos(latitude)) / 2 ** zoom / cells);
}

export interface MapClutter extends ClutterSampler {
  /** Names the maps installed and the rules they are read by: an answer worked out from one is not the answer for another. */
  edition(): string;
}

/** The built-up areas of one low-zoom tile, in its own units; null where it has none. */
type Cover = { extent: number; features: TileFeature[] } | null;

export function createClutterSampler(
  tiles: Pick<TileServer, "getTile" | "sources" | "regions">,
  log?: { warn(details: object, message: string): void },
): MapClutter {
  const kept = new Map<string, Uint8Array>();
  const covers = new Map<string, Cover>();
  /** The highest zoom whose tiles have a `landcover` layer; null with none; undefined until looked for. */
  let coverZoom: number | null | undefined;
  /** Where it was looked for and not found, by a tile of `SOUGHT_ZOOM`: not looked for again from there. */
  const sought = new Set<string>();
  let keptFor = "";

  const installed = () =>
    tiles
      .regions()
      .filter((region) => region.tileType === "vector")
      .map((region) => `${region.id}:${region.installedAt}:${region.status}:${region.available}`)
      .join(",");
  const edition = () => `${CLUTTER_RULES}|${installed()}`;

  /** A tile's bytes as they were written; null where the map has no tile there or packs it in a way not read. */
  async function bytesOf(zoom: number, x: number, y: number): Promise<Uint8Array | null> {
    const served = await tiles.getTile("vector", zoom, x, y);
    if (!served) return null;
    if (served.contentEncoding === "gzip") return zlib.gunzipSync(served.data);
    if (served.contentEncoding === "br") return zlib.brotliDecompressSync(served.data);
    return served.contentEncoding ? null : served.data;
  }

  /** The highest zoom, from `FINEST_ZOOM` down, at which a tile over any of the places has a `landcover` layer. */
  async function findCoverZoom(lons: Float64Array, lats: Float64Array, minZoom: number, maxZoom: number): Promise<number | null> {
    const places = [...new Set([0, lons.length >> 1, lons.length - 1])];
    for (let zoom = Math.min(FINEST_ZOOM, maxZoom); zoom >= minZoom; zoom -= 1) {
      const looked = new Set<string>();
      for (const place of places) {
        const [x, y] = tileOf(lons[place]!, lats[place]!, zoom);
        if (looked.has(`${x}/${y}`)) continue;
        looked.add(`${x}/${y}`);
        try {
          const bytes = await bytesOf(zoom, Math.floor(x), Math.floor(y));
          // Only whether the layer is there: no feature is kept, so no shape is read.
          if (bytes && readVectorTile(bytes, COVER_LAYERS, () => false).has("landcover")) return zoom;
        } catch {
          // A tile that cannot be read says nothing either way.
        }
      }
    }
    return null;
  }

  /** The built-up areas of the tile of the landcover's zoom that lies over a tile, kept. */
  async function coverOf(zoom: number, x: number, y: number): Promise<Cover> {
    const key = `${zoom}/${x}/${y}`;
    const known = covers.get(key);
    if (known !== undefined) return known;
    let cover: Cover = null;
    try {
      const bytes = await bytesOf(zoom, x, y);
      const layer = bytes ? readVectorTile(bytes, COVER_LAYERS, isUrbanArea).get("landcover") : undefined;
      if (layer && layer.features.length > 0) cover = layer;
    } catch (error) {
      log?.warn({ err: error, tile: key }, "map tile could not be read for its built-up areas");
    }
    covers.set(key, cover);
    while (covers.size > KEPT_COVERS) covers.delete(covers.keys().next().value!);
    return cover;
  }

  /** A tile's picture: kept, or read, drawn and settled now. Null where the map has no tile there. */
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
      const bytes = await bytesOf(zoom, x, y);
      if (!bytes) return null;
      const layers = readVectorTile(bytes, LAYERS, isGround);
      let urban: Uint8Array | null = null;
      if (coverZoom != null) {
        const above = Math.min(zoom, coverZoom);
        const across = 2 ** (zoom - above);
        const cover = await coverOf(above, Math.floor(x / across), Math.floor(y / across));
        if (cover) urban = drawOver(cover.features, cover.extent, across, x % across, y % across);
      }
      picture = drawClutter(
        { landuse: layers.get("landuse"), water: layers.get("water"), buildings: layers.get("buildings") },
        hemmedCells(zoom, y),
        urban,
      );
      // Tiles of open country and of sea are many, and one picture does for them all.
      if (picture.every((code) => code === CLUTTER_OPEN)) picture = EMPTY;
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
      const now = installed();
      if (now !== keptFor) {
        kept.clear();
        covers.clear();
        sought.clear();
        coverZoom = undefined;
        keptFor = now;
      }
      const count = lons.length;
      if (coverZoom == null && count > 0) {
        // Found once, it is the map's; not found, it may only be that this part of the map (open sea, an island) has
        // none, so it is looked for again from far enough away, and not otherwise.
        const from = tileOf(lons[0]!, lats[0]!, SOUGHT_ZOOM).map(Math.floor).join("/");
        if (!sought.has(from)) {
          const found = await findCoverZoom(lons, lats, basemap.minzoom, basemap.maxzoom);
          // Another request may have changed the maps while this one looked.
          if (installed() === now) {
            if (found === null) sought.add(from);
            // Pictures settled without it are not kept beside pictures settled with it.
            else kept.clear();
            coverZoom = found;
          }
        }
      }
      const wanted = ZOOMS.find((each) => stepMeters <= each.stepMeters)?.zoom ?? FAR_ZOOM;
      const zoom = Math.max(basemap.minzoom, Math.min(wanted, basemap.maxzoom));
      const scale = 2 ** zoom;
      // Each position's tile (by its place in `needed`) and its cell in that tile's picture.
      const slot = new Int32Array(count);
      const cell = new Int32Array(count);
      const needed: Array<{ x: number; y: number }> = [];
      const slots = new Map<number, number>();
      let lastTile = -1;
      let lastSlot = -1;
      for (let index = 0; index < count; index += 1) {
        // As `tileOf`, written out: this is done for every one of a range's 800,000 positions.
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

/** A position in tiles of a zoom, across and down, held to the world's edge: the whole part is its tile. */
function tileOf(lon: number, lat: number, zoom: number): [number, number] {
  const scale = 2 ** zoom;
  const latitude = Math.max(-85.05, Math.min(85.05, lat)) * DEG;
  const wx = ((lon + 180) / 360) * scale;
  const wy = ((1 - Math.log(Math.tan(latitude) + 1 / Math.cos(latitude)) / Math.PI) / 2) * scale;
  const edge = scale - 1e-9;
  return [Math.min(edge, Math.max(0, wx)), Math.min(edge, Math.max(0, wy))];
}
