/**
 * What stands on the ground, read from the installed map for a radio's reach (`clutter.ts`): a tile's land use drawn
 * into a picture, the ground the map says nothing about settled, positions looked up in it, and the reach over an
 * installed map through the API. Every place here is made up.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  CLUTTER_OPEN,
  CLUTTER_RULES,
  CLUTTER_SUBURBAN,
  CLUTTER_TREES,
  CLUTTER_URBAN,
  LANDUSE_CLUTTER,
  LANDUSE_OPEN,
  RANGE_BEARINGS,
  reachGrid,
  type SightRange,
} from "@outpost/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClutterSampler, drawClutter, drawOver, hemmedCells } from "../src/modules/maps/clutter.ts";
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
  // Nothing is settled here (no cell is within reach of another): only what the map draws.
  const drawn = (features: Drawn[], cells = 64) => {
    const layer = readVectorTile(encodeTile({ landuse: features }), new Set(["landuse"])).get("landuse")!;
    const picture = drawClutter({ landuse: layer }, 0, null, cells);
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
    // Fields are ground the map says is open; a designation says nothing either way.
    expect(LANDUSE_OPEN).toContain("farmland");
    for (const kind of ["nature_reserve", "military", "residential", "park"]) expect(LANDUSE_OPEN, kind).not.toContain(kind);
  });
});

describe("ground the map says nothing about", () => {
  // A tile of 128 cells of 32 units, each taken as about 25 m, so that 150 m is 6 cells.
  const CELLS = 128;
  const HEMMED = 6;
  const picture = (
    layers: { landuse?: Drawn[]; water?: Drawn[]; buildings?: Drawn[]; roads?: Drawn[] },
    urban: Uint8Array | null = null,
  ) => {
    const read = readVectorTile(
      encodeTile({
        landuse: layers.landuse ?? [],
        water: layers.water ?? [],
        buildings: layers.buildings ?? [],
        roads: layers.roads ?? [],
      }),
      new Set(["landuse", "water", "buildings"]),
    );
    const cells = drawClutter(
      { landuse: read.get("landuse"), water: read.get("water"), buildings: read.get("buildings") },
      HEMMED,
      urban,
      CELLS,
    );
    return {
      at: (x: number, y: number) => cells[Math.floor(y / 32) * CELLS + Math.floor(x / 32)],
      /** How many cells of a kind have their centres in a box of tile units. */
      count(kind: number, x0 = 0, y0 = 0, x1 = 4096, y1 = 4096) {
        let found = 0;
        for (let row = 0; row < CELLS; row += 1)
          for (let column = 0; column < CELLS; column += 1) {
            const [x, y] = [column * 32 + 16, row * 32 + 16];
            if (x > x0 && x < x1 && y > y0 && y < y1 && cells[row * CELLS + column] === kind) found += 1;
          }
        return found;
      },
    };
  };
  // A town of six blocks by six, each 320 units (250 m) of houses, with streets of 64 units (50 m) between that have
  // no land use: from 896 to 3136 each way, 70 cells. `without` leaves blocks out, by column and row.
  const [TOWN_FROM, TOWN_TO, PITCH, BLOCK] = [896, 3136, 384, 320];
  const town = (without: Array<[number, number]> = []) => {
    const blocks: Drawn[] = [];
    for (let column = 0; column < 6; column += 1)
      for (let row = 0; row < 6; row += 1) {
        if (without.some(([c, r]) => c === column && r === row)) continue;
        const [x, y] = [TOWN_FROM + column * PITCH, TOWN_FROM + row * PITCH];
        blocks.push(square("residential", x, y, x + BLOCK, y + BLOCK));
      }
    return blocks;
  };
  // The second street down and the third street across, as boxes.
  const STREET_ACROSS: [number, number, number, number] = [TOWN_FROM, TOWN_FROM + 2 * PITCH - 64, TOWN_TO, TOWN_FROM + 2 * PITCH];
  const STREET_DOWN: [number, number, number, number] = [TOWN_FROM + 3 * PITCH - 64, 0, TOWN_FROM + 3 * PITCH, 4096];

  it("takes the streets between a town's blocks of houses as houses, and nothing outside the town", () => {
    const drawn = picture({ landuse: town() });
    // As the map draws it, over a quarter of the town is streets with no land use.
    expect(70 * 70 - 36 * 100).toBe(1300);
    // Settled, all of it is houses but the mouths of the streets at the town's edge, which have open ground before them.
    const inside = drawn.count(CLUTTER_SUBURBAN, TOWN_FROM, TOWN_FROM, TOWN_TO, TOWN_TO);
    expect(inside).toBeGreaterThan(70 * 70 * 0.97);
    const deep = 5 * 32;
    expect(drawn.count(CLUTTER_SUBURBAN, TOWN_FROM + deep, TOWN_FROM + deep, TOWN_TO - deep, TOWN_TO - deep)).toBe(60 * 60);
    expect(drawn.at(TOWN_FROM + PITCH - 32, 2000)).toBe(CLUTTER_SUBURBAN);
    // The town has not grown: not one cell outside it is houses, and the ground beside it is open.
    expect(drawn.count(CLUTTER_SUBURBAN)).toBe(inside);
    expect(drawn.at(TOWN_FROM - 16, 2000)).toBe(CLUTTER_OPEN);
    expect(drawn.at(TOWN_TO + 16, 2000)).toBe(CLUTTER_OPEN);
    expect(drawn.at(200, 200)).toBe(CLUTTER_OPEN);
  });

  it("fills a gap among houses that is 150 m across, and leaves the middle of one 250 m across open", () => {
    // Houses from 1024 to 3072 each way but for a square hole in the middle with no land use.
    const round = (from: number, to: number): Drawn[] => [
      square("residential", 1024, 1024, 3072, from),
      square("residential", 1024, to, 3072, 3072),
      square("residential", 1024, from, from, to),
      square("residential", to, from, 3072, to),
    ];
    const small = picture({ landuse: round(1952, 2144) });
    expect(small.count(CLUTTER_SUBURBAN, 1952, 1952, 2144, 2144)).toBe(36);
    const large = picture({ landuse: round(1888, 2208) });
    expect(large.at(2048 + 16, 2048 + 16)).toBe(CLUTTER_OPEN);
    // Its corners are hemmed in and are houses; the rest of it is not.
    expect(large.at(1888 + 16, 1888 + 16)).toBe(CLUTTER_SUBURBAN);
    expect(large.count(CLUTTER_OPEN, 1888, 1888, 2208, 2208)).toBeGreaterThan(50);
    // So a whole block of a town left without land use, streets and all, stays open where nothing else is drawn on
    // it: only a built-up area of the landcover says otherwise (below). With its buildings drawn, it is houses.
    const [x, y] = [TOWN_FROM + 2 * PITCH, TOWN_FROM + 2 * PITCH];
    expect(picture({ landuse: town([[2, 2]]) }).count(CLUTTER_SUBURBAN, x, y, x + BLOCK, y + BLOCK)).toBe(0);
    const built = picture({ landuse: town([[2, 2]]), buildings: terraces(x, y, x + BLOCK, y + BLOCK) });
    expect(built.count(CLUTTER_SUBURBAN, x, y, x + BLOCK, y + BLOCK)).toBe(100);
  });

  // Rows of buildings as a map of zoom 12 draws a terraced town (back-to-back rows and their yards merged into one
  // shape 25 m deep), across a box, with a street 25 m wide between each: half the ground is under them.
  const terraces = (x0: number, y0: number, x1: number, y1: number): Drawn[] => {
    const rows: Drawn[] = [];
    for (let y = y0; y + 32 <= y1; y += 64) rows.push(square("building", x0, y, x1, y + 32));
    return rows;
  };

  it("takes a small town of which only the buildings are mapped as houses, and nothing outside it", () => {
    // 600 m across, no land use and no built-up area over it: the map says what stands there only by its buildings.
    const [from, to] = [1664, 2432];
    const drawn = picture({ buildings: terraces(from, from, to, to) });
    const ground = (to - from) / 32;
    expect(drawn.count(CLUTTER_SUBURBAN, from, from, to, to)).toBeGreaterThan(ground * ground * 0.5);
    // All of it, buildings and streets, but up to 100 m at its edge (most at the corners), where the ground round it
    // makes up too much of the 150 m.
    const deep = 4 * 32;
    expect(drawn.count(CLUTTER_SUBURBAN, from + deep, from + deep, to - deep, to - deep)).toBe((ground - 8) ** 2);
    expect(drawn.at(2048, 2048 + 48)).toBe(CLUTTER_SUBURBAN);
    // Not one cell outside it.
    expect(drawn.count(CLUTTER_SUBURBAN)).toBe(drawn.count(CLUTTER_SUBURBAN, from, from, to, to));
    expect(drawn.at(from - 16, 2048)).toBe(CLUTTER_OPEN);
    // Its park and the field beside it stay as the map draws them.
    const parked = picture({
      landuse: [square("park", 1920, 1920, 2176, 2176), square("farmland", to, from, to + 600, to)],
      buildings: terraces(from, from, to + 600, to),
    });
    expect(parked.count(CLUTTER_SUBURBAN, 1920, 1920, 2176, 2176)).toBe(0);
    expect(parked.count(CLUTTER_SUBURBAN, to, from, to + 600, to)).toBe(0);
  });

  it("leaves a farm, a row of houses along a country road and a motorway through fields open", () => {
    // A farmyard as zoom 12 draws it, its house and sheds merged into one shape 100 by 75 m, on unlabelled ground.
    const farm = picture({ buildings: [square("building", 1984, 1984, 2112, 2080)], landuse: [square("farmland", 0, 0, 1800, 4096)] });
    expect(farm.count(CLUTTER_SUBURBAN)).toBe(0);
    // Houses both sides of a country road for 600 m, merged across it into a band 75 m wide: the widest that stays open.
    const row = picture({
      buildings: [square("building", 1280, 2016, 2048, 2112)],
      roads: [
        {
          type: 2,
          properties: { kind: "minor_road" },
          points: [
            [0, 2064],
            [4096, 2064],
          ],
        },
      ],
    });
    expect(row.count(CLUTTER_SUBURBAN)).toBe(0);
    expect(row.at(1600, 2064)).toBe(CLUTTER_OPEN);
    // A motorway, its verges unlabelled between the fields, and the bridge over it.
    const motorway = picture({
      landuse: [square("farmland", 0, 0, 2000, 4096), square("farmland", 2096, 0, 4096, 4096)],
      roads: [
        {
          type: 2,
          properties: { kind: "highway" },
          points: [
            [2048, 0],
            [2048, 4096],
          ],
        },
      ],
      buildings: [square("building", 2000, 3000, 2096, 3040)],
    });
    expect(motorway.count(CLUTTER_SUBURBAN)).toBe(0);
  });

  it("leaves open what the map draws as open: a park, a river and a field in the town, and a field beside it", () => {
    const [parkX, parkY] = [TOWN_FROM + 4 * PITCH, TOWN_FROM + 4 * PITCH];
    const plain = picture({ landuse: town() });
    const drawn = picture({
      landuse: [
        ...town(),
        // A park over one block of houses, a field along a street, and a field against the town's east side.
        square("park", parkX, parkY, parkX + BLOCK, parkY + BLOCK),
        square("farmland", ...STREET_ACROSS),
        square("farmland", TOWN_TO, 1500, TOWN_TO + 600, 2500),
      ],
      // A river down another street, from one side of the tile to the other.
      water: [square("river", ...STREET_DOWN)],
    });
    const middle = (box: [number, number, number, number]): [number, number] => [(box[0] + box[2]) / 2 + 100, (box[1] + box[3]) / 2 + 100];
    // Without them the same ground is houses.
    expect(plain.count(CLUTTER_SUBURBAN, ...STREET_ACROSS)).toBeGreaterThan(120);
    expect(plain.at(STREET_DOWN[0] + 16, 2000)).toBe(CLUTTER_SUBURBAN);
    expect(plain.at(...middle([parkX, parkY, parkX, parkY]))).toBe(CLUTTER_SUBURBAN);
    // With them not a cell of the park, the river or the field is.
    expect(drawn.count(CLUTTER_OPEN, parkX, parkY, parkX + BLOCK, parkY + BLOCK)).toBe(100);
    expect(drawn.count(CLUTTER_SUBURBAN, ...STREET_DOWN)).toBe(0);
    // The field along the street, but where the river crosses it and the houses stand on it (fields lie under houses).
    expect(drawn.count(CLUTTER_SUBURBAN, ...STREET_ACROSS)).toBe(0);
    expect(drawn.count(CLUTTER_SUBURBAN, TOWN_TO, 0, 4096, 4096)).toBe(0);
    // The other streets are houses still.
    expect(drawn.at(TOWN_FROM + PITCH - 32, 2000)).toBe(CLUTTER_SUBURBAN);
    expect(drawn.at(1500, TOWN_FROM + 4 * PITCH - 32)).toBe(CLUTTER_SUBURBAN);
  });

  it("does not make a lone village any larger, nor fill in round a works or a wood", () => {
    const village = picture({ landuse: [square("residential", 1600, 1600, 2240, 2240)] });
    expect(village.count(CLUTTER_SUBURBAN)).toBe(400);
    expect(village.at(1584, 1900)).toBe(CLUTTER_OPEN);
    // Two rows of houses with a lane between them are joined, and nothing else is added.
    const lane = picture({ landuse: [square("residential", 1600, 1600, 2240, 1920), square("residential", 1600, 1984, 2240, 2304)] });
    expect(lane.count(CLUTTER_SUBURBAN, 1600, 1600, 2240, 2304)).toBeGreaterThan(400 + 20);
    expect(lane.count(CLUTTER_SUBURBAN)).toBe(lane.count(CLUTTER_SUBURBAN, 1600, 1600, 2240, 2304));
    // A clearing in a wood is a clearing: woods hem nothing in.
    const wood = picture({ landuse: [square("wood", 1000, 1000, 1960, 3000), square("wood", 2024, 1000, 3000, 3000)] });
    expect(wood.count(CLUTTER_SUBURBAN)).toBe(0);
    expect(wood.at(1992, 2000)).toBe(CLUTTER_OPEN);
  });

  it("takes it as houses inside a built-up area of the map's coarse landcover, and as open outside one", () => {
    // The landcover is in a tile three zooms lower: eight of this tile along its side, this one the third across and
    // sixth down, so its ground is 1024 to 1536 across and 2560 to 3072 down in the coarse tile's units.
    const coarse = readVectorTile(
      encodeTile({
        landcover: [
          square("urban_area", 0, 0, 1280, 4096),
          square("forest", 0, 0, 4096, 4096),
          square("urban_area", 1500, 3000, 1600, 3100),
        ],
      }),
      new Set(["landcover"]),
      (properties) => properties.kind === "urban_area",
    ).get("landcover")!;
    const urban = drawOver(coarse.features, coarse.extent, 8, 2, 5, CELLS);
    // The west half of this tile, and a corner in the south-east.
    expect(urban[10 * CELLS + 10]).toBe(1);
    expect(urban[10 * CELLS + 100]).toBe(0);
    expect(urban[120 * CELLS + 124]).toBe(1);
    const layers = {
      landuse: [
        square("park", 400, 400, 800, 800),
        square("farmland", 400, 1200, 800, 1600),
        square("wood", 400, 2000, 800, 2400),
        square("industrial", 3000, 400, 3400, 800),
      ],
      water: [square("water", 1200, 0, 1400, 4096)],
    };
    const drawn = picture(layers, urban);
    // Ground with nothing drawn on it: houses in the west, open in the east.
    expect(drawn.at(100, 100)).toBe(CLUTTER_SUBURBAN);
    expect(drawn.at(1800, 3000)).toBe(CLUTTER_SUBURBAN);
    expect(drawn.at(2500, 2500)).toBe(CLUTTER_OPEN);
    // What the map draws stays as drawn on both sides.
    expect(drawn.at(600, 600)).toBe(CLUTTER_OPEN);
    expect(drawn.at(600, 1400)).toBe(CLUTTER_OPEN);
    expect(drawn.at(1300, 2000)).toBe(CLUTTER_OPEN);
    expect(drawn.at(600, 2200)).toBe(CLUTTER_TREES);
    expect(drawn.at(3200, 600)).toBe(CLUTTER_URBAN);
    // The landcover's forest is not read: nothing becomes trees.
    expect(drawn.count(CLUTTER_TREES)).toBe(picture(layers).count(CLUTTER_TREES));
    // With no landcover the same ground is open.
    expect(picture(layers).at(100, 100)).toBe(CLUTTER_OPEN);
  });

  it("knows how many cells 150 m is: more of them further from the equator and at finer zooms", () => {
    // At zoom 12 a cell on the equator is 38.2 m, and half that at 60° north.
    expect(hemmedCells(12, 2048)).toBeCloseTo(150 / 38.2, 1);
    expect(hemmedCells(11, 1024)).toBeCloseTo(150 / 76.4, 1);
    const sixty = Math.floor(((1 - Math.log(Math.tan(Math.PI / 3) + 2) / Math.PI) / 2) * 4096);
    expect(hemmedCells(12, sixty)).toBeCloseTo(150 / 19.1, 0);
  });
});

/** Made-up ground: houses everywhere east of 4.06° W, a wood in the south-west, at one zoom of the map. */
const AT = { lat: 53, lon: -4.06 };
const BOX: [number, number, number, number] = [-4.5, 52.7, -3.6, 53.3];
/** Made-up landcover: a built-up area over the ground west of the houses, part of the wood included. */
const COVER: [number, number, number, number] = [-4.3, 52.8, -4.1, 53.1];
function landuseTiles(zoom: number, kindEast = "residential", cover = false): FixtureTile[] {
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
      const layers: Record<string, Drawn[]> = { landuse: features };
      if (cover) {
        const [west, north] = worldOf(COVER[3], COVER[0]);
        const [right, bottom] = worldOf(COVER[1], COVER[2]);
        const across = (value: number) => within((value * scale - x) * 4096);
        const down = (value: number) => within((value * scale - y) * 4096);
        layers.landcover = [
          square("urban_area", across(west), down(north), across(right), down(bottom)),
          square("forest", -64, -64, 4160, 4160),
        ];
      }
      tiles.push({ z: zoom, x, y, data: zlib.gzipSync(encodeTile(layers)) });
    }
  return tiles;
}

describe("positions looked up in the map", () => {
  // `coverAt`: the zooms whose tiles also have a landcover layer.
  const server = (zooms: number[], regions = "a", coverAt: number[] = []) => {
    const held = new Map<string, Buffer>();
    for (const zoom of zooms)
      for (const tile of landuseTiles(zoom, "residential", coverAt.includes(zoom))) held.set(`${tile.z}/${tile.x}/${tile.y}`, tile.data);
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
    const zoomsSince = (from: number) => new Set(asked.slice(from).map((key) => key.split("/")[0]));
    await sampler.sampleGrid(lons, lats, 10);
    // The first time, every zoom from 12 down is looked at for a landcover layer (there is none here), at the first,
    // middle and last of the places: three tiles of each at most. Only zoom 12 is read for the ground.
    expect(zoomsSince(0)).toEqual(new Set(["12", "11", "10"]));
    for (const zoom of ["11", "10"]) expect(asked.filter((key) => key.startsWith(`${zoom}/`)).length, zoom).toBeLessThanOrEqual(3);
    const first = asked.length;
    await sampler.sampleGrid(lons, lats, 10);
    expect(asked.length).toBe(first);
    await sampler.sampleGrid(lons, lats, 50);
    expect(zoomsSince(first)).toEqual(new Set(["11"]));
    const second = asked.length;
    await sampler.sampleGrid(lons, lats, 250);
    expect(zoomsSince(second)).toEqual(new Set(["10"]));
    // A map that stops at zoom 10 is read at zoom 10 for everything.
    const coarse = server([10]);
    const only = createClutterSampler(coarse.tiles);
    expect(Array.from((await only.sampleGrid(lons, lats, 10))!)).toEqual([CLUTTER_SUBURBAN, CLUTTER_OPEN, CLUTTER_TREES, CLUTTER_OPEN]);
    expect(new Set(coarse.asked.map((key) => key.split("/")[0]))).toEqual(new Set(["10"]));
  });

  it("takes ground with no land use as houses inside the landcover's built-up area, from the highest zoom that has one", async () => {
    // West of the houses nothing is drawn; the built-up area lies over part of that and part of the wood.
    const inside = { lon: AT.lon - 0.1, lat: AT.lat };
    const outside = { lon: AT.lon - 0.3, lat: AT.lat };
    const wooded = { lon: AT.lon - 0.1, lat: AT.lat - 0.1 };
    const places = [inside, outside, wooded, { lon: AT.lon + 0.05, lat: AT.lat }];
    const at = { lons: Float64Array.from(places.map((each) => each.lon)), lats: Float64Array.from(places.map((each) => each.lat)) };
    const settled = [CLUTTER_SUBURBAN, CLUTTER_OPEN, CLUTTER_TREES, CLUTTER_SUBURBAN];
    // Only in zooms 6 and 7, as in the map Outpost installs; the map has no zoom 8 or 9 at all.
    const low = server([6, 7, 10, 11, 12], "a", [6, 7]);
    const sampler = createClutterSampler(low.tiles);
    for (const step of [10, 50, 250]) expect(Array.from((await sampler.sampleGrid(at.lons, at.lats, step))!), `${step} m`).toEqual(settled);
    // Zoom 7 was found and zoom 6 never asked for; each tile of zoom 7 was read to look and once more for its areas.
    expect(low.asked.some((key) => key.startsWith("6/"))).toBe(false);
    const sevens = low.asked.filter((key) => key.startsWith("7/"));
    expect(sevens.length).toBeGreaterThan(0);
    expect(sevens.length).toBeLessThanOrEqual(new Set(sevens).size * 2);
    // In every zoom, as another map might have it: the tile read is its own landcover.
    const every = createClutterSampler(server([10, 11, 12], "a", [10, 11, 12]).tiles);
    for (const step of [10, 50, 250]) expect(Array.from((await every.sampleGrid(at.lons, at.lats, step))!), `${step} m`).toEqual(settled);
    // In none: the same ground is open, as it was.
    const none = createClutterSampler(server([6, 7, 10, 11, 12]).tiles);
    expect(Array.from((await none.sampleGrid(at.lons, at.lats, 50))!)).toEqual([
      CLUTTER_OPEN,
      CLUTTER_OPEN,
      CLUTTER_TREES,
      CLUTTER_SUBURBAN,
    ]);
  });

  it("reads the buildings of the tiles that carry them: a town of buildings alone is houses at zoom 12 and open at zoom 10", async () => {
    // Rows 25 m deep with streets 25 m wide between, over the whole of every tile of zoom 12; none at zoom 10.
    const rows: Drawn[] = [];
    for (let y = -64; y < 4160; y += 64) rows.push(square("building", -64, y, 4160, y + 32));
    const held = new Map<string, Buffer>();
    for (const zoom of [10, 12]) {
      const rect = bboxToTileRect(BOX, zoom);
      for (let x = rect.minX; x <= rect.maxX; x += 1)
        for (let y = rect.minY; y <= rect.maxY; y += 1)
          held.set(`${zoom}/${x}/${y}`, zlib.gzipSync(encodeTile(zoom === 12 ? { landuse: [], buildings: rows } : { landuse: [] })));
    }
    const sampler = createClutterSampler({
      async getTile(_type: string, z: number, x: number, y: number) {
        const data = held.get(`${z}/${x}/${y}`);
        return data ? { data, contentType: "application/x-protobuf", contentEncoding: "gzip", etag: "x" } : undefined;
      },
      sources: () => ({ sources: { basemap: { minzoom: 10, maxzoom: 12 } } }) as never,
      regions: () => [{ id: "a", tileType: "vector", installedAt: "1", status: "ready", available: true }] as never,
    });
    expect(Array.from((await sampler.sampleGrid(lons, lats, 10))!)).toEqual([
      CLUTTER_SUBURBAN,
      CLUTTER_SUBURBAN,
      CLUTTER_SUBURBAN,
      CLUTTER_SUBURBAN,
    ]);
    expect(Array.from((await sampler.sampleGrid(lons, lats, 250))!)).toEqual([CLUTTER_OPEN, CLUTTER_OPEN, CLUTTER_OPEN, CLUTTER_OPEN]);
  });

  it("looks for the landcover again from far away, where it was not found, and not from nearby", async () => {
    const { tiles, asked } = server([10]);
    const sampler = createClutterSampler(tiles);
    await sampler.sampleGrid(lons, lats, 250);
    const first = asked.length;
    await sampler.sampleGrid(Float64Array.of(AT.lon + 0.06), Float64Array.of(AT.lat), 250);
    expect(asked.length).toBe(first);
    await sampler.sampleGrid(Float64Array.of(AT.lon + 40), Float64Array.of(AT.lat), 250);
    expect(asked.length).toBeGreaterThan(first);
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
    // The rules the map is read by are part of the name, so an answer kept under other rules is not served.
    expect(before.startsWith(`${CLUTTER_RULES}|`)).toBe(true);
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
