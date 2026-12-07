/**
 * Made-up roads as lines of points, and the network data and cells (reach-cells.ts) worked out
 * from them, for the tests of where a kept network's roads are.
 */
import { type ReachCells, reachCellsOf } from "../../../src/modules/roads/reach-cells.ts";

export type LatLon = { lat: number; lon: number };

/** A road as its points, one every ~1 km, from one place to the next. */
export function road(...stops: LatLon[]): LatLon[] {
  const points: LatLon[] = [];
  for (let i = 0; i + 1 < stops.length; i += 1) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b.lat - a.lat, b.lon - a.lon) / 0.01));
    for (let k = 0; k < n; k += 1) points.push({ lat: a.lat + ((b.lat - a.lat) * k) / n, lon: a.lon + ((b.lon - a.lon) * k) / n });
  }
  points.push(stops.at(-1)!);
  return points;
}

/** The road network data the cells are worked out from, for roads given as lines of points. */
export function shapesOf(roads: LatLon[][]) {
  const nodeLat: number[] = [];
  const nodeLon: number[] = [];
  const edgeFrom: number[] = [];
  const edgeTo: number[] = [];
  for (const line of roads) {
    const first = nodeLat.length;
    for (const point of line) {
      nodeLat.push(Math.round(point.lat * 1e7));
      nodeLon.push(Math.round(point.lon * 1e7));
    }
    for (let i = first; i + 1 < nodeLat.length; i += 1) {
      edgeFrom.push(i);
      edgeTo.push(i + 1);
    }
  }
  return {
    nodeLat: Int32Array.from(nodeLat),
    nodeLon: Int32Array.from(nodeLon),
    edgeFrom: Uint32Array.from(edgeFrom),
    edgeTo: Uint32Array.from(edgeTo),
    shapeStart: new Uint32Array(edgeFrom.length + 1),
    shape: new Int32Array(0),
    edgeCrossing: new Int32Array(edgeFrom.length).fill(-1),
  };
}

export const cellsOf = (roads: LatLon[][]) => reachCellsOf(shapesOf(roads)) as ReachCells;
