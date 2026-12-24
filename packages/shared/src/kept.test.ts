import { describe, expect, it } from "vitest";
import { countRectTiles, tileRect } from "./kept.ts";

describe("the tiles a kept area takes", () => {
  it("takes no tile beyond a box whose east or south edge lies exactly on a tile edge", () => {
    // Greenwich and the equator are tile edges at every zoom; 90° E is one from zoom 2.
    expect(tileRect([0, 0, 90, 66.513], 2)).toEqual({ z: 2, minX: 2, minY: 1, maxX: 2, maxY: 1 });
    expect(tileRect([-10, 0, 0, 10], 5)).toEqual({ z: 5, minX: 15, minY: 15, maxX: 15, maxY: 15 });
    expect(countRectTiles([tileRect([-10, 0, 0, 10], 5)])).toBe(1);
    // A little past the edge still takes the next tile; a box of no width still takes one.
    expect(tileRect([-10, -0.01, 0.01, 10], 5)).toEqual({ z: 5, minX: 15, minY: 15, maxX: 16, maxY: 16 });
    expect(tileRect([0, 0, 0, 0], 5)).toEqual({ z: 5, minX: 16, minY: 16, maxX: 16, maxY: 16 });
  });
});
