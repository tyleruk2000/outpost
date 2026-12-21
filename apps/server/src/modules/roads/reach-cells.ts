/**
 * Where a road network's own data is: the cells of a grid its roads pass through, worked out
 * from its junctions and the shape of its roads when it is built (and once, from its file,
 * for a network built before). Kept in the network's stats.
 *
 * A point belongs to the file that actually holds it, where the country outlines Outpost
 * carries (core/geo/borders.ts) and a provider's extract differ: an enclave the simplified
 * outlines give the country round it, or an area the outlines give one country while a kept
 * extract for another holds its roads. Outpost says nothing about where borders are: it finds
 * the file with the data. The outlines' answer stands unless a kept file of that country exists
 * and does not hold the point while another's does; a country with no kept file stays the
 * answer, so a person is told what to add.
 */
import type { RoadNetworkData } from "./build.ts";

export interface ReachCells {
  /** The grid's corner and size: west, south, cell size in degrees, columns, rows. */
  west: number;
  south: number;
  step: number;
  cols: number;
  rows: number;
  /** One bit a cell, row by row from the south-west, as base64. */
  bits: string;
}

/** About 1 km a side: a point in a cell a road passes through is held. */
const FINEST_STEP = 0.01;
/**
 * The coarsest cells that may overrule the outlines: about 1.5 km north to south. A region so
 * large that its grid is coarser (Canada's comes to about 4.6 km, Russia's 9 km) is left to them.
 */
export const FINE_ENOUGH = 0.0135;
/** A grid of at most this many cells (256 kB of bits), however large the region: Belgium's is about 1 km, France's about 1.2 km. */
const MOST_CELLS = 1 << 21;

type Shapes = Pick<RoadNetworkData, "nodeLat" | "nodeLon" | "edgeFrom" | "edgeTo" | "shapeStart" | "shape" | "edgeCrossing">;

/**
 * The cells a network's roads pass through, along each road and not only at its junctions (a long straight road
 * keeps no points between its ends). Ferries and shuttles are left out: the sea they cross holds no roads. Null for
 * no roads.
 */
export function reachCellsOf(data: Shapes): ReachCells | null {
  let west = Number.POSITIVE_INFINITY;
  let south = Number.POSITIVE_INFINITY;
  let east = Number.NEGATIVE_INFINITY;
  let north = Number.NEGATIVE_INFINITY;
  /** Each road's line, edge by edge: its start, its shape points, its end, in degrees. */
  const lines = (visit: (lats: number[], lons: number[]) => void) => {
    for (let e = 0; e < data.edgeFrom.length; e += 1) {
      if ((data.edgeCrossing[e] ?? -1) >= 0) continue;
      const a = data.edgeFrom[e]!;
      const b = data.edgeTo[e]!;
      const lats = [data.nodeLat[a]! * 1e-7];
      const lons = [data.nodeLon[a]! * 1e-7];
      for (let s = data.shapeStart[e]!; s < data.shapeStart[e + 1]!; s += 1) {
        lats.push(data.shape[2 * s]! * 1e-7);
        lons.push(data.shape[2 * s + 1]! * 1e-7);
      }
      lats.push(data.nodeLat[b]! * 1e-7);
      lons.push(data.nodeLon[b]! * 1e-7);
      visit(lats, lons);
    }
  };
  lines((lats, lons) => {
    for (let i = 0; i < lats.length; i += 1) {
      if (lats[i]! < south) south = lats[i]!;
      if (lats[i]! > north) north = lats[i]!;
      if (lons[i]! < west) west = lons[i]!;
      if (lons[i]! > east) east = lons[i]!;
    }
  });
  if (!(west <= east && south <= north)) return null;
  const step = Math.max(FINEST_STEP, Math.sqrt(((east - west) * (north - south)) / MOST_CELLS));
  const cols = Math.floor((east - west) / step) + 1;
  const rows = Math.floor((north - south) / step) + 1;
  const bits = new Uint8Array(Math.ceil((cols * rows) / 8));
  const mark = (lat: number, lon: number) => {
    const col = Math.max(0, Math.min(cols - 1, Math.floor((lon - west) / step)));
    const row = Math.max(0, Math.min(rows - 1, Math.floor((lat - south) / step)));
    const at = row * cols + col;
    bits[at >> 3]! |= 1 << (at & 7);
  };
  lines((lats, lons) => {
    mark(lats[0]!, lons[0]!);
    for (let i = 1; i < lats.length; i += 1) {
      // Every half cell along the piece, so no cell it passes through is skipped.
      const pieces = Math.ceil(Math.max(Math.abs(lats[i]! - lats[i - 1]!), Math.abs(lons[i]! - lons[i - 1]!)) / (step / 2));
      for (let k = 1; k <= pieces; k += 1) {
        mark(lats[i - 1]! + ((lats[i]! - lats[i - 1]!) * k) / pieces, lons[i - 1]! + ((lons[i]! - lons[i - 1]!) * k) / pieces);
      }
    }
  });
  const round = (value: number) => Math.round(value * 1e7) / 1e7;
  return { west: round(west), south: round(south), step, cols, rows, bits: Buffer.from(bits).toString("base64") };
}

const decoded = new WeakMap<ReachCells, Uint8Array>();
function bitsOf(cells: ReachCells): Uint8Array {
  let bits = decoded.get(cells);
  if (!bits) {
    bits = new Uint8Array(Buffer.from(cells.bits, "base64"));
    decoded.set(cells, bits);
  }
  return bits;
}

export function isReachCells(value: unknown): value is ReachCells {
  const cells = value as ReachCells | null;
  return (
    typeof cells === "object" &&
    cells !== null &&
    [cells.west, cells.south, cells.step, cells.cols, cells.rows].every(Number.isFinite) &&
    cells.step > 0 &&
    typeof cells.bits === "string"
  );
}

/**
 * Whether a network's roads pass through the point's own cell (`around` 0), or one within
 * `around` cells of it (how near a route's point must be to roads to be reached by them).
 */
export function reachHolds(cells: ReachCells, lat: number, lon: number, around = 0): boolean {
  const col = Math.floor((lon - cells.west) / cells.step);
  const row = Math.floor((lat - cells.south) / cells.step);
  if (col < -around || row < -around || col >= cells.cols + around || row >= cells.rows + around) return false;
  const bits = bitsOf(cells);
  for (let r = row - around; r <= row + around; r += 1) {
    if (r < 0 || r >= cells.rows) continue;
    for (let c = col - around; c <= col + around; c += 1) {
      if (c < 0 || c >= cells.cols) continue;
      const at = r * cells.cols + c;
      if ((bits[at >> 3]! >> (at & 7)) & 1) return true;
    }
  }
  return false;
}

const M_PER_DEGREE = 111_320;

/** Whether a network's roads pass through a cell any part of which is within `meters` of the point. */
export function reachWithin(cells: ReachCells, lat: number, lon: number, meters: number): boolean {
  const perLon = M_PER_DEGREE * Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const row = Math.floor((lat - cells.south) / cells.step);
  const span = Math.ceil(meters / M_PER_DEGREE / cells.step);
  const bits = bitsOf(cells);
  for (let r = Math.max(0, row - span); r <= Math.min(cells.rows - 1, row + span); r += 1) {
    // North to south, from the point to the nearer edge of this row of cells.
    const south = cells.south + r * cells.step;
    const dy = lat < south ? (south - lat) * M_PER_DEGREE : lat > south + cells.step ? (lat - south - cells.step) * M_PER_DEGREE : 0;
    if (dy > meters) continue;
    const across = Math.sqrt(meters * meters - dy * dy) / perLon;
    const first = Math.max(0, Math.floor((lon - across - cells.west) / cells.step));
    const last = Math.min(cells.cols - 1, Math.floor((lon + across - cells.west) / cells.step));
    for (let c = first; c <= last; c += 1) {
      const at = r * cells.cols + c;
      if ((bits[at >> 3]! >> (at & 7)) & 1) return true;
    }
  }
  return false;
}

/** A file with roads, as far as finding a point's file goes: whose roads they are, and where they are. */
export interface FileReach {
  country: string | null;
  cells: ReachCells | null;
}

/**
 * The country whose kept file holds a point. The outlines' answer (`lookedUp`) stands when:
 * the point is at sea by them; that country has no kept file (it is the one to add); one of
 * its files holds the point, or cannot say where its roads are. Only when its files exist and
 * none holds the point's own cell while another country's does is that other country given.
 */
export function countryByFiles(lat: number, lon: number, lookedUp: string | null, files: readonly FileReach[]): string | null {
  if (!lookedUp) return lookedUp;
  const own = files.filter((file) => file.country === lookedUp);
  if (own.length === 0) return lookedUp;
  // A file whose cells are too coarse to say where its roads are (a very large region) cannot overrule the outlines.
  const fine = (file: FileReach): file is FileReach & { cells: ReachCells } => file.cells !== null && file.cells.step <= FINE_ENOUGH;
  if (own.some((file) => !fine(file) || reachHolds(file.cells, lat, lon))) return lookedUp;
  const other = files.find((file) => file.country && file.country !== lookedUp && fine(file) && reachHolds(file.cells, lat, lon));
  return other?.country ?? lookedUp;
}
