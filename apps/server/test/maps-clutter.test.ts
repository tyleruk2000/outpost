/**
 * What stands on the ground, read from the installed map for a radio's reach (`clutter.ts`): a tile's land use drawn
 * into a picture, positions looked up in it, and the reach over an installed map through the API.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  CLUTTER_OPEN,
  CLUTTER_SUBURBAN,
  CLUTTER_TREES,
  CLUTTER_URBAN,
  LANDUSE_CLUTTER,
  RANGE_BEARINGS,
  reachGrid,
  type SightRange,
} from "@outpost/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClutterSampler, drawClutter } from "../src/modules/maps/clutter.ts";
import { Compression, TileType } from "../src/modules/maps/pmtiles/header.ts";
import { bboxToTileRect } from "../src/modules/maps/pmtiles/tiles.ts";
import { readVectorTile } from "../src/modules/maps/vector-tile.ts";
import { buildArchive, type FixtureTile } from "./fixtures/maps/archive.ts";
import { groundTiles, worldOf } from "./fixtures/maps/terrain.ts";
import { type Drawn, encodeTile } from "./fixtures/maps/vector-tile.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const square = (kind: string, x0: number, y0: number, x1: number, y1: number): Drawn => ({
  type: 3,
  properties: { kind },
  points: [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ],
});

describe("a tile's land use as clutter", () => {
  const drawn = (features: Drawn[], cells = 64) => {
    const layer = readVectorTile(encodeTile({ landuse: features }), new Set(["landuse"])).get("landuse")!;
    const picture = drawClutter(layer.features, layer.extent, cells);
    // The kind at a place in tile units (0 to 4096).
    return (x: number, y: number) => picture[Math.floor((y / 4096) * cells) * cells + Math.floor((x / 4096) * cells)];
  };

  it("draws houses, works and woods, a park cut out of the houses round it and a wood in the park, whatever the order", () => {
    const features = [
      square("wood", 1536, 1536, 2048, 2048),
      square("park", 1024, 1024, 3072, 3072),
      square("residential", 0, 0, 4096, 2048),
      square("industrial", 0, 3072, 1024, 4096),
      square("farmland", 2048, 3072, 4096, 4096),
      square("nature_reserve", 0, 0, 4096, 4096),
    ];
    for (const order of [features, [...features].reverse()]) {
      const at = drawn(order);
      expect(at(200, 200)).toBe(CLUTTER_SUBURBAN);
      expect(at(3900, 1900)).toBe(CLUTTER_SUBURBAN);
      // The park, inside the houses and beyond them.
      expect(at(2500, 1500)).toBe(CLUTTER_OPEN);
      expect(at(2500, 2500)).toBe(CLUTTER_OPEN);
      expect(at(1800, 1800)).toBe(CLUTTER_TREES);
      expect(at(500, 3500)).toBe(CLUTTER_URBAN);
      // Fields, a designation over everything, and ground with nothing mapped: open.
      expect(at(3000, 3500)).toBe(CLUTTER_OPEN);
      expect(at(500, 2500)).toBe(CLUTTER_OPEN);
    }
  });

  it("fills to a polygon's edge by cell centres: a slanted edge, a shape off the tile's side, one too small to hold a centre", () => {
    const at = drawn([
      {
        type: 3,
        properties: { kind: "forest" },
        points: [
          [0, 0],
          [4096, 0],
          [0, 4096],
        ],
      },
      square("residential", 3000, 3000, 6000, 6000),
      square("commercial", 2000, 3500, 2010, 3510),
    ]);
    expect(at(1000, 1000)).toBe(CLUTTER_TREES);
    expect(at(1000, 2900)).toBe(CLUTTER_TREES);
    expect(at(2200, 2200)).toBe(CLUTTER_OPEN);
    expect(at(4000, 4000)).toBe(CLUTTER_SUBURBAN);
    expect(at(2900, 3500)).toBe(CLUTTER_OPEN);
    expect(at(2005, 3505)).toBe(CLUTTER_OPEN);
  });

  it("covers the kinds of the installed map that say what stands there, and no designation", () => {
    expect(LANDUSE_CLUTTER.residential).toBe("suburban");
    expect(LANDUSE_CLUTTER.industrial).toBe("urban");
    expect(LANDUSE_CLUTTER.forest).toBe("trees");
    for (const kind of ["nature_reserve", "national_park", "military", "protected_area", "farmland"])
      expect(LANDUSE_CLUTTER[kind], kind).toBeUndefined();
  });
});

/** Made-up ground: houses everywhere east of 4.06° W, a wood in the south-west, at one zoom of the map. */
const AT = { lat: 53, lon: -4.06 };
const BOX: [number, number, number, number] = [-4.5, 52.7, -3.6, 53.3];
function landuseTiles(zoom: number, kindEast = "residential"): FixtureTile[] {
  const rect = bboxToTileRect(BOX, zoom);
  const scale = 2 ** zoom;
  const [edgeX, edgeY] = worldOf(AT.lat - 0.02, AT.lon + 0.004);
  const tiles: FixtureTile[] = [];
  for (let x = rect.minX; x <= rect.maxX; x += 1)
    for (let y = rect.minY; y <= rect.maxY; y += 1) {
      // The edges in this tile's own units, held to a little beyond its sides as a real tile's shapes are.
      const within = (value: number) => Math.round(Math.max(-64, Math.min(4160, value)));
      const east = within((edgeX * scale - x) * 4096);
      const south = within((edgeY * scale - y) * 4096);
      const features: Drawn[] = [];
      if (east < 4160) features.push(square(kindEast, east, -64, 4160, 4160));
      if (east > -64 && south < 4160) features.push(square("wood", -64, south, east, 4160));
      tiles.push({ z: zoom, x, y, data: zlib.gzipSync(encodeTile({ landuse: features })) });
    }
  return tiles;
}

describe("positions looked up in the map", () => {
  const server = (zooms: number[], regions = "a") => {
    const held = new Map<string, Buffer>();
    for (const zoom of zooms) for (const tile of landuseTiles(zoom)) held.set(`${tile.z}/${tile.x}/${tile.y}`, tile.data);
    const asked: string[] = [];
    return {
      asked,
      tiles: {
        async getTile(_type: string, z: number, x: number, y: number) {
          asked.push(`${z}/${x}/${y}`);
          const data = held.get(`${z}/${x}/${y}`);
          return data ? { data, contentType: "application/x-protobuf", contentEncoding: "gzip", etag: "x" } : undefined;
        },
        sources: () =>
          ({ sources: zooms.length ? { basemap: { minzoom: Math.min(...zooms), maxzoom: Math.max(...zooms) } } : {} }) as never,
        regions: () => [{ id: regions, tileType: "vector", installedAt: "1", status: "ready", available: true }] as never,
      },
    };
  };
  const lons = Float64Array.of(AT.lon + 0.05, AT.lon - 0.05, AT.lon - 0.05, AT.lon);
  const lats = Float64Array.of(AT.lat, AT.lat, AT.lat - 0.1, AT.lat);

  it("gives the kind at each: houses east, open west, a wood south-west", async () => {
    const { tiles } = server([10, 11, 12]);
    const sampler = createClutterSampler(tiles);
    for (const step of [10, 50, 100, 250])
      expect(Array.from((await sampler.sampleGrid(lons, lats, step))!), `${step} m`).toEqual([
        CLUTTER_SUBURBAN,
        CLUTTER_OPEN,
        CLUTTER_TREES,
        CLUTTER_OPEN,
      ]);
  });

  it("reads finer tiles for ground read finer, no finer than the map holds, and each tile once", async () => {
    const { tiles, asked } = server([10, 11, 12]);
    const sampler = createClutterSampler(tiles);
    await sampler.sampleGrid(lons, lats, 10);
    expect(new Set(asked.map((key) => key.split("/")[0]))).toEqual(new Set(["12"]));
    const first = asked.length;
    await sampler.sampleGrid(lons, lats, 10);
    expect(asked.length).toBe(first);
    await sampler.sampleGrid(lons, lats, 50);
    await sampler.sampleGrid(lons, lats, 250);
    expect(new Set(asked.map((key) => key.split("/")[0]))).toEqual(new Set(["12", "11", "10"]));
    // A map that stops at zoom 10 is read at zoom 10 for everything.
    const coarse = server([10]);
    const only = createClutterSampler(coarse.tiles);
    expect(Array.from((await only.sampleGrid(lons, lats, 10))!)).toEqual([CLUTTER_SUBURBAN, CLUTTER_OPEN, CLUTTER_TREES, CLUTTER_OPEN]);
    expect(new Set(coarse.asked.map((key) => key.split("/")[0]))).toEqual(new Set(["10"]));
  });

  it("says nothing with no map, or with a map of somewhere else; ground off the map's edge is open", async () => {
    expect(await createClutterSampler(server([]).tiles).sampleGrid(lons, lats, 50)).toBeNull();
    const sampler = createClutterSampler(server([10]).tiles);
    expect(await sampler.sampleGrid(Float64Array.of(10, 11), Float64Array.of(40, 40), 50)).toBeNull();
    expect(Array.from((await sampler.sampleGrid(Float64Array.of(AT.lon + 0.05, 10), Float64Array.of(AT.lat, 40), 50))!)).toEqual([
      CLUTTER_SUBURBAN,
      CLUTTER_OPEN,
    ]);
  });

  it("names the maps installed, and reads again once they change", async () => {
    let regions = "a";
    const { tiles, asked } = server([10]);
    const sampler = createClutterSampler({
      ...tiles,
      regions: () => [{ id: regions, tileType: "vector", installedAt: "1", status: "ready", available: true }] as never,
    });
    const before = sampler.edition();
    await sampler.sampleGrid(lons, lats, 250);
    const first = asked.length;
    regions = "b";
    expect(sampler.edition()).not.toBe(before);
    await sampler.sampleGrid(lons, lats, 250);
    expect(asked.length).toBe(first * 2);
  });

  it("stops when told to", async () => {
    const controller = new AbortController();
    controller.abort(new Error("gone"));
    await expect(createClutterSampler(server([10]).tiles).sampleGrid(lons, lats, 250, controller.signal)).rejects.toThrow("gone");
  });
});

describe("a radio's reach over an installed map", () => {
  let app: TestApp;
  beforeEach(async () => {
    app = await createTestApp();
  });
  afterEach(async () => {
    await app.close();
  });

  async function install(name: string, tiles: FixtureTile[], kind: "terrain" | "vector") {
    const archive = buildArchive({
      tiles,
      bounds: BOX,
      tileType: kind === "terrain" ? TileType.Png : TileType.Mvt,
      tileCompression: kind === "terrain" ? Compression.None : Compression.Gzip,
    });
    const location = app.ctx.services.storage.getDefault();
    const relPath = `imports/${name}.pmtiles`;
    fs.mkdirSync(path.join(location.path, "imports"), { recursive: true });
    fs.writeFileSync(path.join(location.path, relPath), archive.bytes);
    const imported = await app.api("POST", "/api/maps/import", { locationId: location.id, relPath, name, tileType: kind });
    expect(imported.status).toBe(200);
  }
  const rangeOf = (query: string) =>
    app.api<SightRange>("GET", `/api/maps/sight-range?at=${AT.lat},${AT.lon}&aerial=1.5&station=1.5&radio=uhf${query}`);

  it("takes the surroundings from the map once one is installed, says so, and a choice by hand still wins", async () => {
    await install(
      "flat",
      groundTiles(() => 100, { minZoom: 10, maxZoom: 10, bbox: BOX }),
      "terrain",
    );
    // No map yet: open ground, and the answer says none was known.
    const bare = (await rangeOf("")).body;
    expect(bare.reach!.clutter).toBe("none");
    expect(bare.reach).not.toHaveProperty("aerialIn");

    await install("streets", landuseTiles(10), "vector");
    const { status, body } = await rangeOf("");
    expect(status).toBe(200);
    expect(body.reach!.clutter).toBe("map");
    expect(body.reach!.aerialIn).toBe("open");
    expect(body.reach!.places).toBe(0.9);
    expect(body.reach).not.toHaveProperty("surroundings");
    // The line of sight is as it was.
    const { reach: _reach, ...sight } = body;
    const { reach: _bare, ...bareSight } = bare;
    expect(sight).toEqual(bareSight);
    // East, into the houses, it gets less than half as far as west over open ground, where it is as with no map.
    const east = RANGE_BEARINGS / 4;
    const west = (RANGE_BEARINGS * 3) / 4;
    expect(body.reach!.furthestMeters[west]).toBe(bare.reach!.furthestMeters[west]);
    expect(body.reach!.furthestMeters[east]!).toBeGreaterThan(300);
    expect(body.reach!.furthestMeters[east]!).toBeLessThan(bare.reach!.furthestMeters[east]! / 2);
    // South-west there is open ground and then the wood.
    const grid = reachGrid(body)!;
    const bareGrid = reachGrid(bare)!;
    const southWest = (RANGE_BEARINGS * 5) / 8;
    const near = grid.distances.findIndex((meters) => meters >= 1000);
    const inWood = grid.distances.findIndex((meters) => meters >= 4500);
    expect(grid.level(southWest, near)).toBe(bareGrid.level(southWest, near));
    expect(grid.margin(southWest, inWood)).toBeLessThan(bareGrid.margin(southWest, inWood));

    // Chosen by hand: open ground everywhere is the reach with no map, and says it was chosen.
    const open = (await rangeOf("&surroundings=open")).body;
    expect(open.reach).toEqual({ ...bare.reach!, clutter: "hand", surroundings: "open", aerialIn: "open" });
    const town = (await rangeOf("&surroundings=urban")).body;
    expect([town.reach!.clutter, town.reach!.surroundings, town.reach!.aerialIn]).toEqual(["hand", "urban", "urban"]);
    expect(town.reach!.furthestMeters[west]!).toBeLessThan(body.reach!.furthestMeters[west]!);
  });

  it("with the aerial itself among houses says so, and reaches less far every way", async () => {
    await install(
      "flat",
      groundTiles(() => 100, { minZoom: 10, maxZoom: 10, bbox: BOX }),
      "terrain",
    );
    await install("streets", landuseTiles(10), "vector");
    const at = { lat: AT.lat, lon: AT.lon + 0.02 };
    const path = (query: string) => `/api/maps/sight-range?at=${at.lat},${at.lon}&aerial=1.5&station=1.5&radio=uhf${query}`;
    const among = (await app.api<SightRange>("GET", path(""))).body;
    const open = (await app.api<SightRange>("GET", path("&surroundings=open"))).body;
    expect(among.reach!.aerialIn).toBe("suburban");
    for (let b = 0; b < RANGE_BEARINGS; b += 15)
      expect(among.reach!.furthestMeters[b]!, `${b}`).toBeLessThan(open.reach!.furthestMeters[b]!);
    // Into a repeater on a mast at the same place, the mast is clear of the roofs and is not said to stand among them.
    const mast = (await app.api<SightRange>("GET", path("&far=repeater").replace("aerial=1.5", "aerial=12"))).body;
    expect(mast.reach!.clutter).toBe("map");
    expect(mast.reach).not.toHaveProperty("aerialIn");
  });
});
