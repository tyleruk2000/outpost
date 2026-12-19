/**
 * Heights for the streets service made from installed terrain (streets/hgt.ts, heights-convert.ts): the .hgt files
 * Valhalla reads, checked against grounds whose height is known everywhere. Nothing of Valhalla is needed.
 */
import fs from "node:fs";
import path from "node:path";
import type { ElevationSampler } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { Compression, TileType } from "../src/modules/maps/pmtiles/header.ts";
import { areaOfCountry, areaOfFile } from "../src/modules/streets/heights.ts";
import { convertHeights } from "../src/modules/streets/heights-convert.ts";
import { makeHeightsInWorker } from "../src/modules/streets/heights-host.ts";
import { cellsFor, HGT_BYTES, HGT_DIM, HGT_NO_DATA, hgtName, hgtRelPath, readHgt, writeHgt } from "../src/modules/streets/hgt.ts";
import { buildPbf } from "./fixtures/layers/builders.ts";
import { buildArchive } from "./fixtures/maps/archive.ts";
import { type Ground, groundTiles, positionOf, worldOf } from "./fixtures/maps/terrain.ts";
import { tempDir } from "./temp.ts";

/** A reading of heights from a rule, as the terrain's own reading gives them: NaN where the rule knows none. */
function samplerOf(rule: (lat: number, lon: number) => number | null): ElevationSampler {
  const grid: ElevationSampler["sampleGrid"] = async (lons, lats) => {
    const heights = new Float32Array(lons.length);
    for (let index = 0; index < lons.length; index += 1) heights[index] = rule(lats[index]!, lons[index]!) ?? Number.NaN;
    return { heights, finestCellMeters: 30, coarsestCellMeters: 30 };
  };
  return {
    sampleGrid: grid,
    sample: async () => [],
    sampleWithCells: async () => ({ heights: [], cells: [] }),
  };
}

describe("the names of the squares", () => {
  it("are those of the south-west corner, in a folder for the latitude", () => {
    expect(hgtName({ lat: 51, lon: -1 })).toBe("N51W001.hgt");
    expect(hgtRelPath({ lat: 51, lon: -1 })).toBe("N51/N51W001.hgt");
    expect(hgtRelPath({ lat: -34, lon: 151 })).toBe("S34/S34E151.hgt");
    expect(hgtRelPath({ lat: 0, lon: 0 })).toBe("N00/N00E000.hgt");
    expect(hgtRelPath({ lat: -1, lon: -180 })).toBe("S01/S01W180.hgt");
  });

  it("are the squares that hold some of the build and some of the terrain, each once", () => {
    // Surrey and Kent, with terrain for all of Great Britain: two rows of three squares, from the north-west.
    expect(cellsFor([[-1.5, 50.8, 0.3, 51.9]], [[-8, 49, 2, 61]]).map(hgtName)).toEqual([
      "N51W002.hgt",
      "N51W001.hgt",
      "N51E000.hgt",
      "N50W002.hgt",
      "N50W001.hgt",
      "N50E000.hgt",
    ]);
    // Terrain for a part of it only: the squares the terrain is in.
    expect(cellsFor([[-8, 49, 2, 61]], [[-4.3, 52.9, -3.7, 53.1]]).map(hgtName)).toEqual([
      "N53W005.hgt",
      "N53W004.hgt",
      "N52W005.hgt",
      "N52W004.hgt",
    ]);
    // A box that ends on a whole degree stays out of the next square; two terrains over the same square count once.
    expect(
      cellsFor(
        [[-1, 51, 0, 52]],
        [
          [-8, 49, 2, 61],
          [-2, 50, 1, 53],
        ],
      ).map(hgtName),
    ).toEqual(["N51W001.hgt"]);
    // Terrain elsewhere, or none: no squares.
    expect(cellsFor([[-1, 51, 0, 52]], [[10, 40, 12, 42]])).toEqual([]);
    expect(cellsFor([[-1, 51, 0, 52]], [])).toEqual([]);
  });
});

describe("the area of a build", () => {
  it("is the box its source file says it covers, and is not known for a file that does not say or is not one", async () => {
    const dir = tempDir("outpost-hgt-area-");
    const node = { id: 1, lat: 51.2, lon: 0.5 };
    const says = path.join(dir, "kent.osm.pbf");
    fs.writeFileSync(says, buildPbf({ nodes: [node], ways: [], relations: [], bbox: [0.03, 50.9, 1.46, 51.5] }));
    const box = (await areaOfFile(says))!;
    expect(box.map((edge) => Math.round(edge * 1e6) / 1e6)).toEqual([0.03, 50.9, 1.46, 51.5]);
    // West of Greenwich and south of the equator, as written.
    fs.writeFileSync(says, buildPbf({ nodes: [node], ways: [], relations: [], bbox: [-9.41, -1.5, 2.05, 61.06] }));
    expect((await areaOfFile(says))!.map((edge) => Math.round(edge * 1e6) / 1e6)).toEqual([-9.41, -1.5, 2.05, 61.06]);
    const silent = path.join(dir, "silent.osm.pbf");
    fs.writeFileSync(silent, buildPbf({ nodes: [node], ways: [], relations: [] }));
    expect(await areaOfFile(silent)).toBeNull();
    fs.writeFileSync(silent, Buffer.alloc(16));
    expect(await areaOfFile(silent)).toBeNull();
    expect(await areaOfFile(path.join(dir, "not-there.osm.pbf"))).toBeNull();
    // A file that says nothing is taken by its country's box; one of no known country has none.
    expect(areaOfCountry("gb")).toEqual(areaOfCountry("GB"));
    expect(areaOfCountry("GB")![1]).toBeLessThan(51);
    expect(areaOfCountry(null)).toBeNull();
    expect(areaOfCountry("ZZ")).toBeNull();
  });
});

describe("one square written as a .hgt file", () => {
  const cell = { lat: 53, lon: -4 };
  /** A slope rising a kilometre to the north and half a kilometre to the east across the square, from 100 m. */
  const slope = (lat: number, lon: number) => 100 + 1000 * (lat - 53) + 500 * (lon + 4);

  it("is 3,601 by 3,601 heights from the north-west corner, high byte first, whole metres", async () => {
    const dir = tempDir("outpost-hgt-");
    const made = await writeHgt(samplerOf(slope), cell, dir);
    expect(made).toMatchObject({ written: true, known: 1, highest: 1600, lowest: 100 });
    const file = fs.readFileSync(path.join(dir, "N53/N53W004.hgt"));
    expect(file.length).toBe(HGT_BYTES);
    expect(file.length).toBe(25_934_402);
    // The first height is the north-west corner (54° N, 4° W), the last the south-east (53° N, 3° W).
    expect(file.readInt16BE(0)).toBe(1100);
    expect(file.readInt16BE((HGT_DIM - 1) * 2)).toBe(1600);
    expect(file.readInt16BE(HGT_DIM * (HGT_DIM - 1) * 2)).toBe(100);
    expect(file.readInt16BE(HGT_BYTES - 2)).toBe(600);
    // High byte first: 1100 is 0x044C.
    expect([file[0], file[1]]).toEqual([0x04, 0x4c]);
    // Read as Valhalla reads it, anywhere in the square, within the rounding to whole metres.
    for (const [lat, lon] of [
      [53.5, -3.5],
      [53.123, -3.987],
      [53.999, -3.001],
      [53, -4],
    ] as const) {
      expect(Math.abs(readHgt(file, cell, lat, lon)! - slope(lat, lon))).toBeLessThanOrEqual(0.6);
    }
    expect(fs.readdirSync(path.join(dir, "N53"))).toEqual(["N53W004.hgt"]);
  });

  it("marks what the terrain does not know, and keeps depths below the sea as they are", async () => {
    const dir = tempDir("outpost-hgt-");
    // Terrain for the eastern half only; the south of it a sea floor 12 m down.
    const half = (lat: number, lon: number) => (lon < -3.5 ? null : lat < 53.25 ? -12 : 250);
    const made = await writeHgt(samplerOf(half), cell, dir);
    expect(made.written).toBe(true);
    expect(made.known).toBeGreaterThan(0.49);
    expect(made.known).toBeLessThan(0.51);
    const file = fs.readFileSync(path.join(dir, "N53/N53W004.hgt"));
    expect(file.readInt16BE(0)).toBe(HGT_NO_DATA);
    expect(readHgt(file, cell, 53.5, -3.9)).toBeNull();
    expect(readHgt(file, cell, 53.5, -3.2)).toBe(250);
    expect(readHgt(file, cell, 53.1, -3.2)).toBe(-12);
  });

  it("is left out, with nothing behind, where there is no terrain or none of it is above the sea", async () => {
    const dir = tempDir("outpost-hgt-");
    expect(
      (
        await writeHgt(
          samplerOf(() => null),
          cell,
          dir,
        )
      ).written,
    ).toBe(false);
    expect(
      (
        await writeHgt(
          samplerOf(() => 0),
          cell,
          dir,
        )
      ).written,
    ).toBe(false);
    expect(
      (
        await writeHgt(
          samplerOf(() => -40),
          cell,
          dir,
        )
      ).written,
    ).toBe(false);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("stops when told to, leaving no part of a file", async () => {
    const dir = tempDir("outpost-hgt-");
    const stop = new AbortController();
    let asked = 0;
    const sampler = samplerOf((lat, lon) => {
      asked += 1;
      if (asked === 500_000) stop.abort(new DOMException("Stopped.", "AbortError"));
      return slope(lat, lon);
    });
    await expect(writeHgt(sampler, cell, dir, stop.signal)).rejects.toThrow("Stopped.");
    expect(fs.readdirSync(path.join(dir, "N53"))).toEqual([]);
  });
});

describe("heights read from installed terrain archives", () => {
  /** A hill on a plain: 80 m all round, a hill 400 m higher at 53.4° N, 3.6° W, about 5 km across. */
  const hill: Ground = (worldX, worldY) => {
    const { lat, lon } = positionOf(worldX, worldY);
    return 80 + 400 * Math.exp(-(((lat - 53.4) / 0.03) ** 2) - ((lon + 3.6) / 0.05) ** 2);
  };
  const BOX: [number, number, number, number] = [-3.95, 53.15, -3.25, 53.65];

  function archive(dir: string) {
    const built = buildArchive({
      tiles: groundTiles(hill, { minZoom: 11, maxZoom: 11, bbox: BOX, size: 128 }),
      bounds: BOX,
      tileType: TileType.Png,
      tileCompression: Compression.None,
    });
    const file = path.join(dir, "hill.pmtiles");
    fs.writeFileSync(file, built.bytes);
    return { path: file, bounds: BOX, minZoom: 11, maxZoom: 11 };
  }

  it("match the ground they were made from, and say nothing where the terrain ends", async () => {
    const dir = tempDir("outpost-hgt-archive-");
    const out = path.join(dir, "elevation");
    const seen: Array<[number, number]> = [];
    const result = await convertHeights(
      {
        archives: [archive(dir)],
        // The hill's square, and the one west of it, which the terrain does not reach.
        cells: [
          { lat: 53, lon: -4 },
          { lat: 53, lon: -5 },
        ],
        dir: out,
      },
      (done, total) => seen.push([done, total]),
    );
    expect(result).toEqual({ written: ["N53/N53W004.hgt"], skipped: 1 });
    expect(seen).toEqual([
      [1, 2],
      [2, 2],
    ]);
    const file = fs.readFileSync(path.join(out, "N53/N53W004.hgt"));
    expect(file.length).toBe(HGT_BYTES);
    const cell = { lat: 53, lon: -4 };
    // The top, the flank and the plain: the terrain's cells are about 46 m here and the file's about 30 m.
    for (const [lat, lon] of [
      [53.4, -3.6],
      [53.42, -3.63],
      [53.38, -3.55],
      [53.2, -3.3],
      [53.6, -3.9],
    ] as const) {
      const truth = hill(...worldOf(lat, lon));
      expect(Math.abs(readHgt(file, cell, lat, lon)! - truth)).toBeLessThan(4);
    }
    expect(readHgt(file, cell, 53.4, -3.6)!).toBeGreaterThan(470);
    // Outside the terrain's box: not known, never a made-up height.
    expect(readHgt(file, cell, 53.9, -3.6)).toBeNull();
    expect(readHgt(file, cell, 53.05, -3.1)).toBeNull();
    expect(fs.existsSync(path.join(out, "N53/N53W005.hgt"))).toBe(false);
  }, 60_000);

  it("are made the same in a process of their own, which stops when the task is cancelled", async () => {
    const dir = tempDir("outpost-hgt-worker-");
    const request = { archives: [archive(dir)], cells: [{ lat: 53, lon: -4 }], dir: path.join(dir, "elevation") };
    const seen: Array<[number, number]> = [];
    const result = await makeHeightsInWorker(request, { progress: (done, total) => seen.push([done, total]) });
    expect(result).toEqual({ written: ["N53/N53W004.hgt"], skipped: 0 });
    expect(seen).toEqual([[1, 1]]);
    const file = fs.readFileSync(path.join(request.dir, "N53/N53W004.hgt"));
    expect(Math.abs(readHgt(file, { lat: 53, lon: -4 }, 53.4, -3.6)! - hill(...worldOf(53.4, -3.6)))).toBeLessThan(4);

    const stop = new AbortController();
    const stopped = makeHeightsInWorker({ ...request, dir: path.join(dir, "stopped") }, { signal: stop.signal });
    setTimeout(() => stop.abort(new DOMException("Stopped.", "AbortError")), 300);
    await expect(stopped).rejects.toThrow("Stopped.");
    expect(fs.existsSync(path.join(dir, "stopped", "N53/N53W004.hgt"))).toBe(false);
  }, 120_000);
});
