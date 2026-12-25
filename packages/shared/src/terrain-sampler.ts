/**
 * Heights from terrain tiles: the one reading of them that the server uses for a route's
 * heights, a point's height and a viewshed, and that a phone uses for the same out of
 * reach of the server, from the terrain tiles it kept. Where the tiles come from is the
 * caller's (`getTile`): the server's installed archives, or the phone's own storage.
 *
 * Terrain tiles are images whose colours are heights ("Terrarium" encoding: red × 256 +
 * green + blue ÷ 256 − 32768 metres). Nothing here downloads anything: where no tile is
 * had, the height is not known.
 */
import type { DecodedImage } from "./webp-lossless.ts";

const DEG = Math.PI / 180;
const EARTH_CIRCUMFERENCE = 40_075_016.686;
/** Beyond this the Web Mercator map, and so every tile, ends. */
const MAX_LATITUDE = 85.0511;
/** Decoded tiles kept while one request is answered (about 1 MB each at 512 px). */
const MAX_DECODED_TILES = 24;
/** Tiles coarser than this (pixels of 100 m and more) are only read for a line sampled that coarsely. */
const COARSEST_USEFUL_ZOOM = 9;
/** Nothing on Earth is outside this range; a value beyond it is a hole in the data. */
const LOWEST = -11_500;
const HIGHEST = 9_000;

export interface ElevationSampler {
  /**
   * The height in metres at each [longitude, latitude], or null where no terrain covers
   * it. `spacingMeters` is how far apart the positions are: a long line sampled coarsely
   * is read from coarser tiles, so it never touches thousands of them.
   */
  sample(positions: ReadonlyArray<readonly [lon: number, lat: number]>, spacingMeters: number): Promise<Array<number | null>>;
  /** The same, and for each position the width in metres of one cell of the tile its height was read from. */
  sampleWithCells(positions: ReadonlyArray<readonly [lon: number, lat: number]>, spacingMeters: number): Promise<SampledHeights>;
  /**
   * The same for many positions given as two arrays (a viewshed): heights are NaN where none is known, and the widths
   * of the cells read are summed up as the finest and the coarsest. Neighbours in the arrays should be neighbours on
   * the ground, so that each tile is decoded once. With a signal, it stops with the signal's reason once aborted,
   * between one tile and the next.
   */
  sampleGrid(lons: Float64Array, lats: Float64Array, spacingMeters: number, signal?: StopSignal): Promise<GridHeights>;
}

/**
 * What an AbortSignal offers that the readings use, written out here because this package uses no Node or browser
 * types: an AbortSignal from either is one.
 */
export interface StopSignal {
  readonly aborted: boolean;
  /** Throws the reason it was aborted with, once it is. */
  throwIfAborted(): void;
}

export interface GridHeights {
  heights: Float32Array;
  finestCellMeters: number | null;
  coarsestCellMeters: number | null;
}

export interface SampledHeights {
  heights: Array<number | null>;
  cells: Array<number | null>;
}

export interface HeightTile {
  size: number;
  heights: Float32Array;
}

/** What is known of the terrain: its zooms and the box it covers. */
export interface TerrainExtent {
  minzoom: number;
  maxzoom: number;
  bounds: readonly [number, number, number, number];
  /**
   * Each set of terrain held, when there are several: its box and the zooms it holds (`minzoom` is the whole's when not
   * given). A place is read from the sets whose boxes hold it, the most detailed first, each from the zoom nearest the
   * detail asked for that the set holds, so that what one set holds never changes how another is read: a set kept with
   * less detail is read from its own finest zoom, and a set holding only fine zooms (an import of zoom 12 alone) is read
   * at those, not at coarser zooms that only another set has. With several, a place in none of their boxes has no
   * terrain, as a place outside `bounds` has none, so that what is known of a place does not depend on what else is held.
   */
  parts?: ReadonlyArray<TerrainPart>;
}

/** One set of terrain held: the box it covers and the zooms it holds. */
export interface TerrainPart {
  bounds: readonly [number, number, number, number];
  minzoom?: number;
  maxzoom: number;
}

/** Zooms there can be tiles at. */
const ZOOMS = 25;

/**
 * The zooms to read a place from, in the order tried, for the sets that hold it: the most detailed set first, and
 * within each set the zoom nearest `wanted` that it holds (no finer than it has, and no coarser than its coarsest),
 * then its finer zooms (a tile missing there may be held finer), then its coarser ones, but only so far: a pixel a
 * kilometre wide says nothing useful about the height of a point on a hillside. Exported for the tests.
 */
export function zoomOrder(sets: ReadonlyArray<{ minzoom: number; maxzoom: number }>, wanted: number): number[] {
  const order: number[] = [];
  const add = (z: number) => {
    if (z >= 0 && z < ZOOMS && !order.includes(z)) order.push(z);
  };
  const finestFirst = [...sets].sort((a, b) => b.maxzoom - a.maxzoom || b.minzoom - a.minzoom);
  for (const { minzoom, maxzoom } of finestFirst) {
    const start = Math.min(maxzoom, Math.max(minzoom, wanted));
    add(start);
    for (let z = start + 1; z <= maxzoom; z += 1) add(z);
    const lowest = Math.max(minzoom, Math.min(start - 2, COARSEST_USEFUL_ZOOM));
    for (let z = start - 1; z >= lowest; z -= 1) add(z);
  }
  return order;
}

/** Width in metres of one cell of a terrain tile at a zoom and latitude. Outpost's terrain has tiles 512 cells across. */
export function terrainCellMeters(zoom: number, latitude: number, tileSize = 512): number {
  return (EARTH_CIRCUMFERENCE * Math.max(0.01, Math.cos(latitude * DEG))) / (tileSize * 2 ** zoom);
}

/** Turns a tile image into heights. */
export function terrariumHeights(image: DecodedImage): HeightTile | null {
  if (image.width !== image.height) return null;
  const heights = new Float32Array(image.argb.length);
  for (let index = 0; index < heights.length; index += 1) {
    const pixel = image.argb[index]!;
    const height = ((pixel >>> 16) & 0xff) * 256 + ((pixel >>> 8) & 0xff) + (pixel & 0xff) / 256 - 32768;
    // A transparent pixel, or a height that cannot be, marks a place the data does not cover.
    heights[index] = pixel >>> 24 === 0 || height < LOWEST || height > HIGHEST ? Number.NaN : height;
  }
  return { size: image.width, heights };
}

/** A height between pixel centres, weighted by how near each of the four around it is. */
function interpolate(tile: HeightTile, u: number, v: number): number | null {
  const last = tile.size - 1;
  const x = Math.min(last, Math.max(0, u * tile.size - 0.5));
  const y = Math.min(last, Math.max(0, v * tile.size - 0.5));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(last, x0 + 1);
  const y1 = Math.min(last, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const at = (column: number, row: number) => tile.heights[row * tile.size + column]!;
  const top = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
  const bottom = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
  const height = top * (1 - fy) + bottom * fy;
  return Number.isNaN(height) ? null : Math.round(height * 10) / 10;
}

export interface TileHeightSource {
  /** The terrain there is now, or null with none. */
  terrain(): TerrainExtent | null;
  /** One tile's heights, or null where there is none (or it cannot be read: a gap, not a failure). */
  getTile(z: number, x: number, y: number): Promise<HeightTile | null>;
  /** Called after each tile decoded: the server lets other requests have a turn. */
  pause?: () => Promise<void>;
}

/** A sampler over any source of terrain tiles. */
export function createTileSampler(source: TileHeightSource): ElevationSampler {
  async function read(
    count: number,
    lonAt: (index: number) => number,
    latAt: (index: number) => number,
    spacingMeters: number,
    signal?: StopSignal,
  ): Promise<{ heights: Float32Array; cells: Float32Array }> {
    const heights = new Float32Array(count).fill(Number.NaN);
    const cells = new Float32Array(count).fill(Number.NaN);
    const terrain = source.terrain();
    if (!terrain || count === 0) return { heights, cells };
    const [west, south, east, north] = terrain.bounds;

    // Tiles fine enough that a pixel is about half the spacing.
    const middle = latAt(count >> 1);
    const wanted = Math.ceil(Math.log2(terrainCellMeters(0, middle) / Math.max(1, spacingMeters / 2)));
    const everywhere = zoomOrder([terrain], wanted);
    // Held as several sets: each place from the sets whose boxes hold it (`zoomOrder`), and a place in none of them is
    // not read, as a place outside `bounds` is not, so that what is known of a place is the same whatever else is held.
    const parts = (terrain.parts ?? []).map((part) => ({
      bounds: part.bounds,
      minzoom: part.minzoom ?? terrain.minzoom,
      maxzoom: part.maxzoom,
    }));
    const several = parts.length > 1;
    // Where every set holds the same zooms, a place in any of them is read in the same order.
    const alike = parts.every((part) => part.minzoom === terrain.minzoom && part.maxzoom === terrain.maxzoom);
    const nowhere: number[] = [];
    /**
     * The order for each combination of sets that hold a place, keyed by which of them do: as a number, one bit a set,
     * since a viewshed asks for 800,000 places; as text past the 52 sets a number holds exactly.
     */
    const orders = new Map<number | string, number[]>();
    const holds = (bounds: readonly [number, number, number, number], lon: number, lat: number) =>
      lon >= bounds[0] && lon <= bounds[2] && lat >= bounds[1] && lat <= bounds[3];
    const zoomsAt = (lon: number, lat: number): number[] => {
      if (!several) return everywhere;
      let key: number | string = 0;
      for (let index = 0; index < parts.length; index += 1) {
        const held = holds(parts[index]!.bounds, lon, lat);
        if (parts.length <= 52) {
          if (held) key = (key as number) + 2 ** index;
        } else key = `${key}${held ? 1 : 0}`;
      }
      let order = orders.get(key);
      if (!order) {
        const holding = parts.filter((part) => holds(part.bounds, lon, lat));
        order = holding.length === 0 ? nowhere : alike ? everywhere : zoomOrder(holding, wanted);
        orders.set(key, order);
      }
      return order;
    };

    /** Decoded tiles, least recently used first; null for a tile that is not there. */
    const cache = new Map<string, HeightTile | null>();
    let decoded = 0;
    const load = async (key: string, z: number, x: number, y: number): Promise<HeightTile | null> => {
      signal?.throwIfAborted();
      let tile: HeightTile | null = null;
      try {
        tile = await source.getTile(z, x, y);
      } catch {
        tile = null;
      }
      cache.set(key, tile);
      if (tile) {
        decoded += 1;
        await source.pause?.();
      }
      for (const [oldest, value] of cache) {
        if (decoded <= MAX_DECODED_TILES) break;
        if (!value || oldest === key) continue;
        cache.delete(oldest);
        decoded -= 1;
      }
      return tile;
    };
    // The tile the last position fell on at each zoom: compared as numbers, since most positions fall on the same tile
    // as the one before, and making its key for each of a viewshed's 800,000 positions was a tenth of the time it took.
    // Kept for every zoom, not only the last, so that a zoom tried and not found costs no key either.
    const lastX = new Float64Array(ZOOMS).fill(-1);
    const lastY = new Float64Array(ZOOMS).fill(-1);
    const lastTile: Array<HeightTile | null> = new Array(ZOOMS).fill(null);

    for (let index = 0; index < count; index += 1) {
      const lon = lonAt(index);
      const lat = latAt(index);
      if (!(lon >= west && lon <= east && lat >= south && lat <= north && Math.abs(lat) < MAX_LATITUDE)) continue;
      const worldX = (lon + 180) / 360;
      const worldY = (1 - Math.log(Math.tan(lat * DEG) + 1 / Math.cos(lat * DEG)) / Math.PI) / 2;
      // The detailed tile may not exist here (another region, kept or downloaded with less detail).
      const order = zoomsAt(lon, lat);
      for (let step = 0; step < order.length; step += 1) {
        const z = order[step]!;
        const scale = 2 ** z;
        const x = Math.min(scale - 1, Math.floor(worldX * scale));
        const y = Math.min(scale - 1, Math.floor(worldY * scale));
        let tile: HeightTile | null;
        if (x === lastX[z] && y === lastY[z]) tile = lastTile[z] ?? null;
        else {
          const key = `${z}/${x}/${y}`;
          const cached = cache.get(key);
          if (cached !== undefined) {
            cache.delete(key);
            cache.set(key, cached);
            tile = cached;
          } else tile = await load(key, z, x, y);
          lastX[z] = x;
          lastY[z] = y;
          lastTile[z] = tile;
        }
        if (!tile) continue;
        const height = interpolate(tile, worldX * scale - x, worldY * scale - y);
        if (height === null) continue;
        heights[index] = height;
        cells[index] = terrainCellMeters(z, lat, tile.size);
        break;
      }
    }
    return { heights, cells };
  }

  const sampler: ElevationSampler = {
    async sample(positions, spacingMeters) {
      return (await sampler.sampleWithCells(positions, spacingMeters)).heights;
    },
    async sampleWithCells(positions, spacingMeters) {
      const { heights, cells } = await read(
        positions.length,
        (index) => positions[index]![0],
        (index) => positions[index]![1],
        spacingMeters,
      );
      const known = (value: number) => (Number.isNaN(value) ? null : value);
      return { heights: Array.from(heights, known), cells: Array.from(cells, known) };
    },
    async sampleGrid(lons, lats, spacingMeters, signal) {
      const { heights, cells } = await read(
        lons.length,
        (index) => lons[index]!,
        (index) => lats[index]!,
        spacingMeters,
        signal,
      );
      let finest = Number.POSITIVE_INFINITY;
      let coarsest = 0;
      for (const cell of cells) {
        if (Number.isNaN(cell)) continue;
        if (cell < finest) finest = cell;
        if (cell > coarsest) coarsest = cell;
      }
      return { heights, finestCellMeters: coarsest > 0 ? finest : null, coarsestCellMeters: coarsest > 0 ? coarsest : null };
    },
  };
  return sampler;
}

/** The height at one point from the finest terrain there is, as the readout under the map gives it. */
export async function pointHeightFrom(sampler: ElevationSampler, at: { lat: number; lon: number }) {
  const { heights, cells } = await sampler.sampleWithCells([[at.lon, at.lat]], 1);
  const height = heights[0] ?? null;
  const cell = cells[0] ?? null;
  return { at, heightMeters: height, cellMeters: height === null || cell === null ? null : Math.round(cell * 10) / 10 };
}
