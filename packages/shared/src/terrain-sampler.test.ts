import { describe, expect, it } from "vitest";
import { createTileSampler, type HeightTile, type TerrainExtent, terrainCellMeters } from "./terrain-sampler.ts";

/** The tiles at zoom z that touch a box. */
function touches(box: readonly [number, number, number, number], z: number, x: number, y: number): boolean {
  const scale = 2 ** z;
  const column = (lon: number) => Math.floor(((lon + 180) / 360) * scale);
  const row = (lat: number) =>
    Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * scale);
  return x >= column(box[0]) && x <= column(box[2]) && y >= row(box[3]) && y <= row(box[1]);
}

/** Flat ground, its height the zoom it was read from times ten, so that a reading says which zoom it came from. */
const tileAt = (z: number): HeightTile => ({ size: 4, heights: new Float32Array(16).fill(z * 10) });

describe("heights where terrain of different detail is held in different places", () => {
  // A: detailed terrain, to zoom 12. B: a large area kept with less, to zoom 8.
  const A = [0, 0, 1, 1] as const;
  const B = [10, 10, 11, 11] as const;
  const extent = (parts: boolean): TerrainExtent => ({
    minzoom: 0,
    maxzoom: 12,
    bounds: [0, 0, 11, 11],
    ...(parts
      ? {
          parts: [
            { bounds: A, maxzoom: 12 },
            { bounds: B, maxzoom: 8 },
          ],
        }
      : {}),
  });
  const sampler = (parts = true) =>
    createTileSampler({
      terrain: () => extent(parts),
      getTile: async (z, x, y) => ((z <= 12 && touches(A, z, x, y)) || (z <= 8 && touches(B, z, x, y)) ? tileAt(z) : null),
    });

  it("reads the coarser place from its own finest zoom, whatever finer terrain is held elsewhere", async () => {
    const { heights, cells } = await sampler().sampleWithCells([[10.5, 10.5]], 10);
    expect(heights).toEqual([80]);
    expect(cells[0]).toBeCloseTo(terrainCellMeters(8, 10.5, 4), 0);
  });

  it("still reads the detailed place in detail, and leaves the ground between them unknown", async () => {
    expect(await sampler().sample([[0.5, 0.5]], 10)).toEqual([120]);
    expect(await sampler().sample([[5, 5]], 10)).toEqual([null]);
  });
});
