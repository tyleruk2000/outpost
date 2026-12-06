/**
 * Where a road network's own data is: the cells of a grid its roads pass through, worked out
 * from its junctions and the shape of its roads when it is built (and once, from its file,
 * for a network built before). Kept in the network's stats.
 *
 * A point belongs to whichever file actually holds it. The country outlines Outpost carries
 * (layers/borders.ts) are for when no file is there to ask: a provider draws its extracts its
 * own way, and an enclave (Baarle-Hertog, Belgian, inside the Netherlands) or an area the
 * outlines give one country while the provider's extract for another holds its roads
 * (Geofabrik's Ukraine holds Crimea's) would otherwise send a person to download a file that
 * does not have the roads. Outpost says nothing about where borders are: it finds the file
 * with the data.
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

/** About 5 km a side: a point within a cell of a road is held. */
const FINEST_STEP = 0.05;
/** A grid of at most this many cells (128 kB of bits), however large the region. */
const MOST_CELLS = 1 << 20;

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

/** Whether a network's roads pass through the point's cell or one next to it. */
export function reachHolds(cells: ReachCells, lat: number, lon: number): boolean {
  const col = Math.floor((lon - cells.west) / cells.step);
  const row = Math.floor((lat - cells.south) / cells.step);
  if (col < -1 || row < -1 || col > cells.cols || row > cells.rows) return false;
  const bits = bitsOf(cells);
  for (let r = row - 1; r <= row + 1; r += 1) {
    if (r < 0 || r >= cells.rows) continue;
    for (let c = col - 1; c <= col + 1; c += 1) {
      if (c < 0 || c >= cells.cols) continue;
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
 * The country whose file holds a point: the outlines' answer when one of that country's files
 * holds it (or no file says where its roads are); else the country of a file that does hold
 * it; else the outlines' answer, as before (a country with no file yet).
 */
export function countryByFiles(lat: number, lon: number, lookedUp: string | null, files: readonly FileReach[]): string | null {
  const holding = files.filter((file) => file.country && file.cells && reachHolds(file.cells, lat, lon));
  if (holding.length === 0) return lookedUp;
  if (lookedUp && holding.some((file) => file.country === lookedUp)) return lookedUp;
  // A file that cannot say where its roads are may hold the point too: then the outlines are not overruled.
  if (lookedUp && files.some((file) => file.country === lookedUp && !file.cells)) return lookedUp;
  return holding[0]!.country;
}
