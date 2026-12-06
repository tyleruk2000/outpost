/**
 * A point belongs to whichever kept file actually holds it, before the country outlines are
 * asked (outpost-c6jb): Baarle-Hertog, a Belgian enclave inside the Netherlands that the
 * simplified outlines give the Netherlands, and Simferopol, which the outlines give Russia
 * while Geofabrik's Ukraine extract holds Crimea's roads. The files here are fixtures shaped
 * like those extracts; nothing is said about borders, only which file has the data.
 */
import fs from "node:fs";
import path from "node:path";
import type { MapDataWhereResponse, RoadCoverageResponse } from "@outpost/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { roadNetworks } from "../src/db/schema.ts";
import { countryOfPoint } from "../src/modules/layers/borders.ts";
import { coverageOf } from "../src/modules/roads/coverage.ts";
import { countryByFiles, type ReachCells, reachCellsOf, reachHolds } from "../src/modules/roads/reach-cells.ts";
import { buildPbf } from "./fixtures/layers/builders.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const SIMFEROPOL = { lat: 44.9521, lon: 34.1024 };
const KYIV = { lat: 50.4501, lon: 30.5234 };
const ROSTOV = { lat: 47.2357, lon: 39.7015 };
const BAARLE_HERTOG = { lat: 51.4386, lon: 4.9256 };
const TURNHOUT = { lat: 51.3227, lon: 4.9447 };
const BREDA = { lat: 51.5719, lon: 4.7683 };

type LatLon = { lat: number; lon: number };

/** A road as its points, one every ~2 km, from one place to the next. */
function road(...stops: LatLon[]): LatLon[] {
  const points: LatLon[] = [];
  for (let i = 0; i + 1 < stops.length; i += 1) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b.lat - a.lat, b.lon - a.lon) / 0.02));
    for (let k = 0; k < n; k += 1) points.push({ lat: a.lat + ((b.lat - a.lat) * k) / n, lon: a.lon + ((b.lon - a.lon) * k) / n });
  }
  points.push(stops.at(-1)!);
  return points;
}

/**
 * Ukraine's extract, as Geofabrik draws it: the road from Kyiv south, and on through Crimea to Simferopol and Yalta,
 * with roads across all of Crimea (one every ~11 km north to south).
 */
const UKRAINE = [
  road(KYIV, { lat: 46.97, lon: 31.99 }, { lat: 46.1, lon: 33.7 }, SIMFEROPOL, { lat: 44.4952, lon: 34.1663 }),
  road(KYIV, { lat: 47.5, lon: 33.0 }, { lat: 46.2, lon: 33.6 }),
  ...Array.from({ length: 18 }, (_, i) => road({ lat: 44.5 + i * 0.1, lon: 32.6 }, { lat: 44.5 + i * 0.1, lon: 36.5 })),
];
/** Belgium's: Turnhout to Baarle-Hertog's own streets. */
const BELGIUM = [road(TURNHOUT, BAARLE_HERTOG, { lat: 51.4412, lon: 4.9301 })];

/** The road network data the cells are worked out from, for roads given as lines of points. */
function shapesOf(roads: LatLon[][]) {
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

const cellsOf = (roads: LatLon[][]) => reachCellsOf(shapesOf(roads)) as ReachCells;

const network = (name: string, country: string, cells: ReachCells | null) => ({
  name,
  country,
  bbox: null,
  available: true,
  dataDate: "2026-11-20",
  cells,
});

describe("the two places the outlines and the files disagree", () => {
  it("are what the outlines alone say", () => {
    expect(countryOfPoint(SIMFEROPOL.lat, SIMFEROPOL.lon)).toBe("RU");
    expect(countryOfPoint(BAARLE_HERTOG.lat, BAARLE_HERTOG.lon)).toBe("NL");
  });

  it("go with the file that holds them", () => {
    const ukraine = { country: "UA", cells: cellsOf(UKRAINE) };
    const belgium = { country: "BE", cells: cellsOf(BELGIUM) };
    expect(countryByFiles(SIMFEROPOL.lat, SIMFEROPOL.lon, "RU", [ukraine, belgium])).toBe("UA");
    expect(countryByFiles(BAARLE_HERTOG.lat, BAARLE_HERTOG.lon, "NL", [ukraine, belgium])).toBe("BE");
    // A point no file holds is where the outlines put it: Rostov is in Ukraine's box, but not in its roads.
    expect(countryByFiles(ROSTOV.lat, ROSTOV.lon, "RU", [ukraine, belgium])).toBe("RU");
    expect(countryByFiles(BREDA.lat, BREDA.lon, "NL", [ukraine, belgium])).toBe("NL");
    // When the outlines' country has a file that holds the point too, the outlines stand.
    const netherlands = { country: "NL", cells: cellsOf([road(BREDA, BAARLE_HERTOG)]) };
    expect(countryByFiles(BAARLE_HERTOG.lat, BAARLE_HERTOG.lon, "NL", [belgium, netherlands])).toBe("NL");
    // And when that country's file cannot say where its roads are (built before this), so do they.
    expect(countryByFiles(BAARLE_HERTOG.lat, BAARLE_HERTOG.lon, "NL", [belgium, { country: "NL", cells: null }])).toBe("NL");
  });

  it("make a route's coverage ask for the file that has the roads, not the one the outlines name", () => {
    const ukraine = network("Ukraine", "UA", cellsOf(UKRAINE));
    const crimea = coverageOf([KYIV, SIMFEROPOL], [ukraine], [], () => null);
    expect(crimea.points).toEqual([{ country: "UA" }, { country: "UA" }]);
    expect(crimea.countries.map((c) => [c.code, c.state])).toEqual([["UA", "ready"]]);
    // On to Rostov, which Ukraine's roads do not reach: that is still asked for.
    const further = coverageOf([SIMFEROPOL, ROSTOV], [ukraine], [], () => null);
    expect(further.countries.find((c) => c.code === "RU")).toMatchObject({ state: "missing" });

    const belgium = network("Belgium", "BE", cellsOf(BELGIUM));
    const baarle = coverageOf([TURNHOUT, BAARLE_HERTOG], [belgium], [], () => null);
    expect(baarle.countries.map((c) => [c.code, c.state])).toEqual([["BE", "ready"]]);
    expect(coverageOf([TURNHOUT, BREDA], [belgium], [], () => null).countries.find((c) => c.code === "NL")).toMatchObject({
      state: "missing",
    });
    // A network that cannot say where its roads are leaves the outlines to answer, as before.
    expect(coverageOf([TURNHOUT, BAARLE_HERTOG], [network("Belgium", "BE", null)], [], () => null).countries.map((c) => c.code)).toEqual([
      "BE",
      "NL",
    ]);
  });

  it("leave the sea a ferry crosses out of a network's roads", () => {
    const shapes = shapesOf([road({ lat: 51.12, lon: 1.31 }, { lat: 50.97, lon: 1.85 })]);
    shapes.edgeCrossing.fill(0);
    expect(reachCellsOf(shapes)).toBeNull();
    const cells = cellsOf([road({ lat: 51.0, lon: 1.0 }, { lat: 51.0, lon: 1.2 })]);
    expect(reachHolds(cells, 51.0, 1.1)).toBe(true);
    expect(reachHolds(cells, 51.3, 1.1)).toBe(false);
  });
});

describe("kept road networks and where a point's file is", () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  const build = async (file: string, roads: LatLon[][], name: string, country: string) => {
    let id = 1;
    const nodes: Array<LatLon & { id: number }> = [];
    const ways = roads.map((line, index) => ({
      id: index + 1,
      refs: line.map((point) => {
        nodes.push({ id, ...point });
        return id++;
      }),
      tags: { highway: "trunk", ref: `M${index + 1}` },
    }));
    const location = app.ctx.services.storage.getDefault();
    fs.mkdirSync(path.join(location.path, "maps"), { recursive: true });
    fs.writeFileSync(
      path.join(location.path, "maps", file),
      buildPbf({ nodes, ways, relations: [], timestamp: Date.UTC(2026, 10, 20) / 1000 }),
    );
    const started = await app.api("POST", "/api/roads/networks", { locationId: location.id, relPath: `maps/${file}`, name, country });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    await app.ctx.jobs.whenIdle();
  };
  const coverage = async (points: LatLon[]) => (await app.api("POST", "/api/roads/coverage", { points })).body as RoadCoverageResponse;
  const where = async (point: LatLon) =>
    ((await app.api("GET", `/api/maps/data/where?lat=${point.lat}&lon=${point.lon}`)).body as MapDataWhereResponse).results[0]?.country;

  it("records where each network's roads are as it is built, and finds a point's file by them", async () => {
    await build("ukraine.osm.pbf", UKRAINE, "Ukraine", "UA");
    await build("belgium.osm.pbf", BELGIUM, "Belgium", "BE");
    for (const row of app.ctx.db.select().from(roadNetworks).all()) expect((row.stats as { reach?: unknown }).reach).toBeTruthy();

    expect((await coverage([KYIV, SIMFEROPOL])).countries.map((c) => [c.code, c.state])).toEqual([["UA", "ready"]]);
    expect((await coverage([TURNHOUT, BAARLE_HERTOG])).countries.map((c) => [c.code, c.state])).toEqual([["BE", "ready"]]);
    // Map data's "where" names the country whose file to add to: the one with the data.
    expect(await where(SIMFEROPOL)).toBe("UA");
    expect(await where(BAARLE_HERTOG)).toBe("BE");
    expect(await where(ROSTOV)).toBe("RU");
  });

  it("works out once, from its file, where the roads are of a network built before that was recorded", async () => {
    for (const row of app.ctx.db.select().from(roadNetworks).all()) {
      const { reach: _gone, ...stats } = (row.stats ?? {}) as Record<string, unknown>;
      app.ctx.db.update(roadNetworks).set({ stats }).where(eq(roadNetworks.id, row.id)).run();
    }
    // Until then the outlines answer, as they did.
    expect((await coverage([KYIV, SIMFEROPOL])).countries.map((c) => c.code)).toEqual(["UA", "RU"]);
    expect(await app.ctx.services.roads!.recordNorthernIreland()).toBe(2);
    expect((await coverage([KYIV, SIMFEROPOL])).countries.map((c) => c.code)).toEqual(["UA"]);
    expect(await app.ctx.services.roads!.recordNorthernIreland()).toBe(0);
  });
});
