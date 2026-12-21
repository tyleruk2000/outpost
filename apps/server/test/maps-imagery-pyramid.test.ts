/**
 * The tile pyramid the aerial and Sentinel builders share (CQ-14): which tiles a piece
 * writes, what is counted, and how the zooms above the pieces are made.
 */
import type { Bbox } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { TILE_SIZE, tileRect, worldPixelToLonLat } from "../src/modules/maps/imagery/projection.ts";
import { type BuildProgress, tilePyramid } from "../src/modules/maps/imagery/pyramid.ts";
import { blank, type Picture } from "../src/modules/maps/imagery/render.ts";
import { countOutputTiles } from "../src/modules/maps/imagery/sentinel.ts";
import { decodeWebpSync, loadWebpDecoder } from "../src/modules/maps/imagery/webp.ts";

/** A box that is exactly the tiles x0…x1, y0…y1 at zoom z, shrunk a hair so that it touches no neighbour. */
function boxOfTiles(z: number, x0: number, y0: number, x1: number, y1: number): Bbox {
  const [west, north] = worldPixelToLonLat(x0 * TILE_SIZE + 1, y0 * TILE_SIZE + 1, z);
  const [east, south] = worldPixelToLonLat((x1 + 1) * TILE_SIZE - 1, (y1 + 1) * TILE_SIZE - 1, z);
  return [west, south, east, north];
}

function filled(side: number, colour: [number, number, number]): Picture {
  const picture = blank(side, side);
  for (let at = 0; at < picture.data.length; at += 4) picture.data.set([...colour, 255], at);
  return picture;
}

function recorder() {
  const tiles = new Map<string, Uint8Array>();
  return {
    tiles,
    writer: {
      async addTile(z: number, x: number, y: number, data: Uint8Array) {
        const key = `${z}/${x}/${y}`;
        if (tiles.has(key)) throw new Error(`${key} written twice`);
        tiles.set(key, data);
      },
    },
  };
}

describe("the tile pyramid of an area", () => {
  it("makes pieces three zooms above the deepest, or at the shallowest zoom when that is nearer", () => {
    const bbox = boxOfTiles(5, 8, 8, 9, 8);
    expect(tilePyramid({ bbox, minZoom: 3, maxZoom: 9, outputTiles: 0 }, recorder().writer)).toMatchObject({ chunkZoom: 6, side: 2048 });
    expect(tilePyramid({ bbox, minZoom: 8, maxZoom: 9, outputTiles: 0 }, recorder().writer)).toMatchObject({ chunkZoom: 8, side: 512 });
  });

  it("gives the part of the area inside a piece, and none for a piece the area does not reach", () => {
    const bbox = boxOfTiles(5, 8, 8, 9, 8);
    const pyramid = tilePyramid({ bbox, minZoom: 4, maxZoom: 6, outputTiles: 0 }, recorder().writer);
    expect(pyramid.chunkZoom).toBe(4);
    const part = pyramid.partOf(4, 4);
    expect(part).not.toBeNull();
    expect(tileRect(part as Bbox, 5)).toEqual({ x0: 8, y0: 8, x1: 9, y1: 8 });
    expect(pyramid.partOf(5, 4)).toBeNull();
    expect(pyramid.partOf(4, 5)).toBeNull();
  });

  it("writes every tile the area touches, once, from its pieces and then from the tiles beneath", async () => {
    await loadWebpDecoder();
    // Two pieces side by side at zoom 5, drawn at zoom 8, with zooms 3 and 4 above them.
    const bbox = boxOfTiles(5, 8, 8, 9, 8);
    const area = { bbox, minZoom: 3, maxZoom: 8, outputTiles: countOutputTiles(bbox, 3, 8) };
    const { tiles, writer } = recorder();
    const progress: BuildProgress[] = [];
    const pyramid = tilePyramid(area, writer, (step) => progress.push(step));
    expect(pyramid).toMatchObject({ chunkZoom: 5, side: 2048 });

    const red: [number, number, number] = [200, 0, 0];
    const blue: [number, number, number] = [0, 0, 200];
    await pyramid.writePiece(filled(2048, red), 8, 8, pyramid.partOf(8, 8) as Bbox, "Making map tiles for part 1 of 2");
    expect(progress.map((step) => step.tilesWritten)).toEqual([64, 80, 84, 85]);
    await pyramid.writePiece(filled(2048, blue), 9, 8, pyramid.partOf(9, 8) as Bbox, "Making map tiles for part 2 of 2");
    const made = await pyramid.finish();

    const expected: string[] = [];
    for (let z = 3; z <= 8; z += 1) {
      const rect = tileRect(bbox, z);
      for (let y = rect.y0; y <= rect.y1; y += 1) for (let x = rect.x0; x <= rect.x1; x += 1) expected.push(`${z}/${x}/${y}`);
    }
    expect([...tiles.keys()].sort()).toEqual(expected.sort());
    expect(made).toBe(area.outputTiles);
    expect(made).toBe(expected.length);
    expect(progress.at(-1)).toEqual({ tilesWritten: made, tilesTotal: area.outputTiles, message: "Finishing" });
    expect(progress.map((step) => step.message)).toEqual([
      ...Array(4).fill("Making map tiles for part 1 of 2"),
      ...Array(4).fill("Making map tiles for part 2 of 2"),
      "Finishing",
    ]);

    // The tile above the two pieces is half one and half the other; nothing is drawn where there was no piece.
    const above = decodeWebpSync(tiles.get("4/4/4") as Uint8Array);
    const pixel = (x: number, y: number) => [...above.data.subarray((y * above.width + x) * 4, (y * above.width + x) * 4 + 4)];
    expect(pixel(10, 10)[3]).toBe(255);
    expect(pixel(10, 10)[0]).toBeGreaterThan(150);
    expect(pixel(200, 10)[2]).toBeGreaterThan(150);
    expect(pixel(10, 200)[3]).toBe(0);
  });

  it("counts a tile with nothing drawn in it, and does not write it", async () => {
    const bbox = boxOfTiles(5, 8, 8, 8, 8);
    const { tiles, writer } = recorder();
    const pyramid = tilePyramid({ bbox, minZoom: 5, maxZoom: 6, outputTiles: 5 }, writer);
    await pyramid.writePiece(blank(512, 512), 8, 8, pyramid.partOf(8, 8) as Bbox, "Making map tiles");
    expect(await pyramid.finish()).toBe(5);
    expect(tiles.size).toBe(0);
  });
});
