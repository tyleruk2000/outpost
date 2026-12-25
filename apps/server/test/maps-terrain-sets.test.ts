/**
 * Terrain held as several sets, as a real deployment holds it (a world set at low detail and finer sets for a country
 * or an area, or sets for places side by side): each place is read from the sets that hold it, so that what one set
 * holds never changes how another is read (outpost-cpo8). Checked through everything that reads heights: a range, a
 * line of sight, a walk, a point's height and the heights made for the streets service.
 */
import fs from "node:fs";
import path from "node:path";
import { maxSightDistanceMeters, type PointHeight, type SightRange, type TerrainProfile, type WalkReach } from "@outpost/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Compression, TileType } from "../src/modules/maps/pmtiles/header.ts";
import { archiveSampler } from "../src/modules/streets/heights-convert.ts";
import { buildArchive, type FixtureTile } from "./fixtures/maps/archive.ts";
import { type Ground, groundTiles, positionOf } from "./fixtures/maps/terrain.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

type Box = [number, number, number, number];

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
});
afterEach(async () => {
  await app.close();
});

/** Installs a terrain archive the way a person would: a file on a storage location, imported. */
async function installTerrain(name: string, tiles: FixtureTile[], bounds: Box) {
  const archive = buildArchive({ tiles, bounds, tileType: TileType.Png, tileCompression: Compression.None });
  const location = app.ctx.services.storage.getDefault();
  const relPath = `imports/${name}.pmtiles`;
  fs.mkdirSync(path.join(location.path, "imports"), { recursive: true });
  fs.writeFileSync(path.join(location.path, relPath), archive.bytes);
  const imported = await app.api("POST", "/api/maps/import", { locationId: location.id, relPath, name, tileType: "terrain" });
  expect(imported.status).toBe(200);
}

/** A plain at 100 m with one ridge along 4° W, 400 m high and about 1.3 km wide, as in maps-sight-range.test.ts. */
const ridgeGround: Ground = (worldX, worldY) => 100 + 400 * Math.exp(-(((positionOf(worldX, worldY).lon + 4) / 0.02) ** 2));
const RIDGE: Box = [-4.4, 52.8, -3.7, 53.2];
/** The ridge's terrain at zoom 12 alone, as an import of one zoom is. */
const ridgeAlone = () => installTerrain("ridge", groundTiles(ridgeGround, { minZoom: 12, maxZoom: 12, bbox: RIDGE }), RIDGE);
/** Terrain for another place, far from the ridge, with many zooms. */
const ELSEWHERE: Box = [-2.5, 50.5, -2.3, 50.7];
const elsewhere = () =>
  installTerrain(
    "elsewhere",
    groundTiles(() => 40, { minZoom: 6, maxZoom: 12, bbox: ELSEWHERE }),
    ELSEWHERE,
  );
/** A coarse set round the ridge and well beyond it, to zoom 8: a world set's detail. */
const WIDE: Box = [-7, 51, -1, 55];
const wide = () =>
  installTerrain(
    "wide",
    groundTiles(() => 100, { minZoom: 0, maxZoom: 8, bbox: WIDE }),
    WIDE,
  );

const AT = { lat: 53, lon: -4.06 };
const rangeOf = async () =>
  (await app.api<SightRange>("GET", `/api/maps/sight-range?at=${AT.lat},${AT.lon}&aerial=10&station=1.5&radio=vhf&far=repeater`)).body;
const towards = (range: SightRange, bearing: number) => range.bearings.find((entry) => entry.bearingDeg === bearing)!;

describe("a repeater's estimated range with several sets of terrain", () => {
  it("is the same with another set installed for another place as with its own set alone (outpost-cpo8)", async () => {
    await ridgeAlone();
    const alone = await rangeOf();
    expect(Math.abs(alone.typicalMeters! - maxSightDistanceMeters(10, 1.5))).toBeLessThan(400);
    await elsewhere();
    const both = await rangeOf();
    // Read from the same tiles, so the same answer, bearing for bearing; only the finest zoom installed differs.
    expect(both.bearings).toEqual(alone.bearings);
    expect(both.seen).toBe(alone.seen);
    expect(both.typicalMeters).toBe(alone.typicalMeters);
    expect(both.reach).toEqual(alone.reach);
    expect(both.terrain).toEqual({ ...alone.terrain, installedMaxZoom: 12 });
  });

  it("over a world set at low detail, reads the finer set where it is held and the world set beyond it", async () => {
    await ridgeAlone();
    await wide();
    const range = await rangeOf();
    // East, the ridge 4 km away still stops the sight at its crest: read in the ridge set's detail, not the world's.
    const east = towards(range, 90);
    expect(east.furthestMeters).toBeGreaterThan(3000);
    expect(east.furthestMeters).toBeLessThan(5000);
    expect(east.limit).toBe("sight");
    // Over the plain to the horizon; and past the ridge set's box the wide set goes on, so terrain no longer runs out.
    for (const bearing of [270, 0, 180]) {
      const plain = towards(range, bearing);
      expect(Math.abs(plain.furthestMeters - maxSightDistanceMeters(10, 1.5)), `bearing ${bearing}`).toBeLessThan(400);
      expect(plain.limit).toBe("sight");
      expect(plain.unknownFromMeters).toBeNull();
    }
    // The finest cells are the ridge set's (zoom 12 of 64-cell tiles: about 92 m at 53° N), the coarsest the wide set's (zoom 8: about 1.5 km).
    expect(range.terrain!.finestCellMeters).toBeLessThan(100);
    expect(range.terrain!.coarsestCellMeters).toBeGreaterThan(1000);
  });
});

describe("other readings of the ground with several sets of terrain", () => {
  it("a line of sight across the ridge reads it from the ridge set, whatever else is installed", async () => {
    // A long line, 107 km: its samples are far enough apart (26 m) to ask for tiles coarser than the set's one zoom.
    const LONG: Box = [-4.9, 52.9, -3.2, 53.1];
    await installTerrain("long ridge", groundTiles(ridgeGround, { minZoom: 12, maxZoom: 12, bbox: LONG }), LONG);
    const profile = async () => (await app.api<TerrainProfile>("GET", `/api/maps/terrain-profile?from=53,-4.85&to=53,-3.25`)).body;
    const alone = await profile();
    expect(alone.coverage).toBe("terrain");
    expect(alone.stepMeters).toBeGreaterThan(25);
    expect(Math.max(...alone.heights.map((height) => height ?? 0))).toBeGreaterThan(450);
    await elsewhere();
    const both = await profile();
    expect(both.coverage).toBe("terrain");
    expect(both.heights).toEqual(alone.heights);
    expect(both.gaps).toEqual([]);
  });

  it("a long walk reads the ridge set, whatever else is installed", async () => {
    await ridgeAlone();
    const walk = async () => (await app.api<WalkReach>("GET", `/api/maps/walk-reach?at=${AT.lat},${AT.lon}&minutes=240`)).body;
    const alone = await walk();
    expect(alone.coverage).toBe("terrain");
    await elsewhere();
    const both = await walk();
    expect(both.coverage).toBe("terrain");
    expect(both.minutesGrid).toBe(alone.minutesGrid);
    expect(both.furthestMeters).toBe(alone.furthestMeters);
  }, 60_000);

  it("a point's height comes from the finest set that holds it", async () => {
    await ridgeAlone();
    await wide();
    await elsewhere();
    const at = async (lat: number, lon: number) => (await app.api<PointHeight>("GET", `/api/maps/height?at=${lat},${lon}`)).body;
    const crest = await at(53, -4);
    expect(crest.heightMeters).toBeGreaterThan(480);
    expect(crest.cellMeters).toBeLessThan(100);
    const beyond = await at(53, -5.5);
    expect(beyond.heightMeters).toBeCloseTo(100, 0);
    expect(beyond.cellMeters).toBeGreaterThan(1000);
    expect((await at(40, 10)).heightMeters).toBeNull();
  });
});

describe("heights for the streets service from several terrain archives", () => {
  function archiveOf(dir: string, name: string, ground: Ground, minZoom: number, maxZoom: number, bounds: Box) {
    const built = buildArchive({
      tiles: groundTiles(ground, { minZoom, maxZoom, bbox: bounds }),
      bounds,
      tileType: TileType.Png,
      tileCompression: Compression.None,
    });
    const file = path.join(dir, `${name}.pmtiles`);
    fs.writeFileSync(file, built.bytes);
    return { path: file, bounds, minZoom, maxZoom };
  }

  it("read each archive where it is held: one zoom alone, and a coarse one round it", async () => {
    const dir = tempDir("outpost-terrain-sets-");
    const ridge = archiveOf(dir, "ridge", ridgeGround, 12, 12, RIDGE);
    const other = archiveOf(dir, "elsewhere", () => 40, 6, 12, ELSEWHERE);
    const coarse = archiveOf(dir, "wide", () => 70, 0, 8, WIDE);
    // Most detailed first, as the streets service gives them.
    const { sampler, close } = await archiveSampler([ridge, other, coarse]);
    try {
      // At the spacing the .hgt files are made at (60 m).
      const { heights, finestCellMeters } = await sampler.sampleGrid(Float64Array.of(-4, -4.2, -5.5), Float64Array.of(53, 53, 53), 60);
      expect(heights[0]).toBeGreaterThan(480);
      expect(heights[1]).toBeCloseTo(100, 0);
      // Beyond the ridge set, the coarse set's ground, not a gap.
      expect(heights[2]).toBeCloseTo(70, 0);
      expect(finestCellMeters).toBeLessThan(100);
    } finally {
      await close();
    }
  });
});
