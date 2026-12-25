/**
 * Joining a point to the road network through the grid of nodes (outpost-4re0): across the 180° meridian, where a
 * point at 179.99° E and a road at 179.99° W are 1 km apart (Taveuni, Chukotka, the Aleutians), and far north, where a
 * cell is narrower than the search took it to be and part of the 40 km round a point in Svalbard was never looked at.
 */
import { describe, expect, it } from "vitest";
import { cellOf, meters, nearbyInGrid } from "../src/modules/roads/graph.ts";
import { SNAP_WITHIN_M } from "../src/modules/roads/route.ts";

/** A grid of nodes at these places, as the graph keeps it: sorted by cell. */
function gridOf(points: Array<[lat: number, lon: number]>) {
  const order = points.map((point, node) => ({ node, cell: cellOf(point[0], point[1]) })).sort((a, b) => a.cell - b.cell);
  return {
    grid: { nodes: Uint32Array.from(order, (entry) => entry.node), cells: Float64Array.from(order, (entry) => entry.cell) },
    lat: Float64Array.from(points, (point) => point[0]),
    lon: Float64Array.from(points, (point) => point[1]),
  };
}

const near = (points: Array<[number, number]>, lat: number, lon: number, withinM = SNAP_WITHIN_M) => {
  const { grid, lat: lats, lon: lons } = gridOf(points);
  return nearbyInGrid(grid, lats, lons, lat, lon, withinM, () => true, 5);
};

describe("joining a point to the nearest road", () => {
  it("finds a road on the other side of the 180° meridian, either way", () => {
    const east: [number, number] = [-16.8, 179.995];
    const west: [number, number] = [-16.8, -179.995];
    expect(meters(...east, ...west)).toBeLessThan(1_100);
    expect(near([west], ...east).map((hit) => hit.node)).toEqual([0]);
    expect(near([east], ...west).map((hit) => hit.node)).toEqual([0]);
    // Further along: 30 km across it, in the Aleutians.
    expect(near([[52, -179.8]], 52, 179.8).map((hit) => hit.node)).toEqual([0]);
    // A point on the meridian itself, at 180° and at −180°.
    expect(near([[60, 179.99]], 60, 180)).toHaveLength(1);
    expect(near([[60, 179.99]], 60, -180)).toHaveLength(1);
    expect(cellOf(60, 180)).toBe(cellOf(60, -180));
  });

  it("looks the whole 40 km round a point far north, where cells are narrow", () => {
    for (const lat of [78, 80, 82, 84]) {
      // A road due east and one due west, each 38 km away along the parallel.
      const dLon = 38_000 / (111_195 * Math.cos((lat * Math.PI) / 180));
      const points: Array<[number, number]> = [
        [lat, 15 + dLon],
        [lat, 15 - dLon],
      ];
      for (const point of points) expect(meters(lat, 15, ...point)).toBeLessThan(SNAP_WITHIN_M);
      expect(
        near(points, lat, 15)
          .map((hit) => hit.node)
          .sort(),
        `${lat}° N`,
      ).toEqual([0, 1]);
    }
  });

  it("still finds nothing beyond the distance, and the nearest first", () => {
    expect(near([[80, 25]], 80, 15)).toEqual([]);
    const hits = near(
      [
        [51.5, -0.1],
        [51.5005, -0.1],
        [51.49, -0.1],
      ],
      51.5,
      -0.1,
    );
    expect(hits.map((hit) => hit.node)).toEqual([0, 1, 2]);
  });
});
