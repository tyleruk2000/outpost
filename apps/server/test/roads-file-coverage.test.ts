/**
 * A point belongs to the kept file that actually holds it, where the country outlines and a
 * provider's extract differ (outpost-c6jb): Baarle-Hertog, a Belgian enclave inside the
 * Netherlands that the simplified outlines give the Netherlands. The outlines' answer stands
 * otherwise: a town across a border from the only kept roads (Tourcoing, with Belgium's kept)
 * stays where the outlines put it, so the person is told what to add, and the sea stays sea.
 * The files are fixtures; nothing is said about borders, only which file has the data.
 */
import fs from "node:fs";
import path from "node:path";
import type { MapDataWhereResponse, RoadCoverageResponse } from "@outpost/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { roadNetworks } from "../src/db/schema.ts";
import { countryOfPoint } from "../src/modules/layers/borders.ts";
import { coverageOf } from "../src/modules/roads/coverage.ts";
import { countryByFiles, FINE_ENOUGH, type ReachCells, reachCellsOf, reachHolds } from "../src/modules/roads/reach-cells.ts";
import { REACH_JOB } from "../src/modules/roads/service.ts";
import { buildPbf } from "./fixtures/layers/builders.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const BAARLE_HERTOG = { lat: 51.4386, lon: 4.9256 };
const TURNHOUT = { lat: 51.3227, lon: 4.9447 };
const BREDA = { lat: 51.5719, lon: 4.7683 };
const TILBURG = { lat: 51.5555, lon: 5.0913 };
const BRUSSELS = { lat: 50.85, lon: 4.35 };
const KORTRIJK = { lat: 50.828, lon: 3.265 };
const MENEN = { lat: 50.7969, lon: 3.1215 };
const TOURCOING = { lat: 50.7236, lon: 3.1609 };
const OSTEND = { lat: 51.2154, lon: 2.9286 };
/** At sea off Ostend, further out than the outlines take a point to the nearest coast. */
const OFF_OSTEND = { lat: 51.4, lon: 2.6 };

type LatLon = { lat: number; lon: number };

/** A road as its points, one every ~1 km, from one place to the next. */
function road(...stops: LatLon[]): LatLon[] {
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

/** Belgium's roads: Brussels to Turnhout and on into Baarle-Hertog's own streets, to Menen at the border, and to Ostend. */
const BELGIUM = [
  road(BRUSSELS, TURNHOUT, BAARLE_HERTOG, { lat: 51.4412, lon: 4.9301 }),
  road(BRUSSELS, KORTRIJK, MENEN),
  road(BRUSSELS, OSTEND),
];
/** The Netherlands' roads, round Baarle-Hertog but not through it: Breda to Tilburg. */
const NETHERLANDS = [road(BREDA, TILBURG)];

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
const byOutlines = (point: LatLon) => countryOfPoint(point.lat, point.lon);

describe("which kept file a point belongs to", () => {
  const belgium = { country: "BE", cells: cellsOf(BELGIUM) };
  const netherlands = { country: "NL", cells: cellsOf(NETHERLANDS) };

  it("is what the outlines say for these places, before any file is asked", () => {
    expect(byOutlines(BAARLE_HERTOG)).toBe("NL");
    expect(byOutlines(TOURCOING)).toBe("FR");
    expect(byOutlines(OFF_OSTEND)).toBeNull();
  });

  it("goes to the file that holds an enclave when the outlines' country's file does not", () => {
    expect(countryByFiles(BAARLE_HERTOG.lat, BAARLE_HERTOG.lon, "NL", [belgium, netherlands])).toBe("BE");
    // When the Netherlands' file holds it too, the outlines stand.
    const throughBaarle = { country: "NL", cells: cellsOf([road(BREDA, BAARLE_HERTOG, TILBURG)]) };
    expect(countryByFiles(BAARLE_HERTOG.lat, BAARLE_HERTOG.lon, "NL", [belgium, throughBaarle])).toBe("NL");
    // And when that country's file cannot say where its roads are (built before this was recorded).
    expect(countryByFiles(BAARLE_HERTOG.lat, BAARLE_HERTOG.lon, "NL", [belgium, { country: "NL", cells: null }])).toBe("NL");
  });

  it("stays with the outlines' country when it has no kept file, so it is the one asked for", () => {
    expect(countryByFiles(BAARLE_HERTOG.lat, BAARLE_HERTOG.lon, "NL", [belgium])).toBe("NL");
    // Tourcoing is a few kilometres from Belgium's roads at Menen: still France.
    expect(countryByFiles(TOURCOING.lat, TOURCOING.lon, "FR", [belgium])).toBe("FR");
    // The sea off Ostend is still the sea, even where a file's line (a pier, a quay) reaches it.
    const pier = { country: "BE", cells: cellsOf([road(OSTEND, OFF_OSTEND)]) };
    expect(reachHolds(pier.cells, OFF_OSTEND.lat, OFF_OSTEND.lon)).toBe(true);
    expect(countryByFiles(OFF_OSTEND.lat, OFF_OSTEND.lon, null, [pier])).toBeNull();
  });

  it("leaves the outlines to answer where a file's cells are too coarse to say (a very large region)", () => {
    // Roads across 60 degrees: its grid comes to cells several kilometres a side.
    const wide = {
      country: "XB",
      cells: cellsOf([road({ lat: 10.2, lon: 0 }, { lat: 10.2, lon: 60 }), road({ lat: 0, lon: 30 }, { lat: 40, lon: 30 })]),
    };
    expect(wide.cells.step).toBeGreaterThan(FINE_ENOUGH);
    const xa = { country: "XA", cells: cellsOf([road({ lat: 10, lon: 10 }, { lat: 10, lon: 10.5 })]) };
    expect(reachHolds(wide.cells, 10.2, 11.5)).toBe(true);
    expect(countryByFiles(10.2, 11.5, "XA", [xa, wide])).toBe("XA");
    // And a coarse file of the outlines' own country cannot say it does not hold the point.
    expect(countryByFiles(10.2, 11.5, "XB", [{ ...xa, country: "XC" }, wide])).toBe("XB");
  });

  it("needs a file's roads in the point's own cell, not merely near it", () => {
    // Two made-up countries side by side: XA's file holds roads in its west only, XB's runs along the line between them.
    const xa = { country: "XA", cells: cellsOf([road({ lat: 10, lon: 10 }, { lat: 10, lon: 10.5 })]) };
    const xb = { country: "XB", cells: cellsOf([road({ lat: 10.2, lon: 11 }, { lat: 10.2, lon: 12 })]) };
    // On XB's road, in a place the outlines give XA, where XA's roads are not: XB's file has the data.
    expect(countryByFiles(10.2, 11.5, "XA", [xa, xb])).toBe("XB");
    // Two cells (about 2 km) from XB's road: neither file's roads are there, so the outlines stand.
    expect(countryByFiles(10.22, 11.5, "XA", [xa, xb])).toBe("XA");
    expect(reachHolds(xb.cells, 10.22, 11.5)).toBe(false);
    expect(reachHolds(xb.cells, 10.22, 11.5, 2)).toBe(true);
  });

  it("makes a route's coverage ask for the country whose roads are missing", () => {
    const kept = [network("Belgium", "BE", cellsOf(BELGIUM))];
    const toTourcoing = coverageOf([BRUSSELS, TOURCOING], kept, [], () => null);
    expect(toTourcoing.points).toEqual([{ country: "BE" }, { country: "FR" }]);
    expect(toTourcoing.countries.map((c) => [c.code, c.state])).toEqual([
      ["BE", "ready"],
      ["FR", "missing"],
    ]);
    // Only Belgium kept: Baarle-Hertog asks for the Netherlands, whose file is the one the outlines name.
    expect(coverageOf([TURNHOUT, BAARLE_HERTOG], kept, [], () => null).countries.map((c) => [c.code, c.state])).toEqual([
      ["BE", "ready"],
      ["NL", "missing"],
    ]);
    // Both kept: Baarle-Hertog is covered by the file that holds its roads.
    const both = [...kept, network("Netherlands", "NL", cellsOf(NETHERLANDS))];
    expect(coverageOf([TURNHOUT, BAARLE_HERTOG], both, [], () => null).countries.map((c) => [c.code, c.state])).toEqual([["BE", "ready"]]);
  });

  it("leaves the sea a ferry crosses out of a network's roads", () => {
    const shapes = shapesOf([road({ lat: 51.12, lon: 1.31 }, { lat: 50.97, lon: 1.85 })]);
    shapes.edgeCrossing.fill(0);
    expect(reachCellsOf(shapes)).toBeNull();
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
      tags: { highway: "trunk", ref: `N${index + 1}` },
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
    await build("belgium.osm.pbf", BELGIUM, "Belgium", "BE");
    await build("netherlands.osm.pbf", NETHERLANDS, "Netherlands", "NL");
    for (const row of app.ctx.db.select().from(roadNetworks).all()) expect((row.stats as { reach?: unknown }).reach).toBeTruthy();

    expect((await coverage([TURNHOUT, BAARLE_HERTOG])).countries.map((c) => [c.code, c.state])).toEqual([["BE", "ready"]]);
    expect((await coverage([BRUSSELS, TOURCOING])).countries.map((c) => [c.code, c.state])).toEqual([
      ["BE", "ready"],
      ["FR", "missing"],
    ]);
    // Map data's "where" names the country whose file to add to.
    expect(await where(BAARLE_HERTOG)).toBe("BE");
    expect(await where(TOURCOING)).toBe("FR");
  });

  it("works out once, as a task off the server's thread, where the roads are of networks built before that was recorded", async () => {
    for (const row of app.ctx.db.select().from(roadNetworks).all()) {
      const { reach: _gone, ...stats } = (row.stats ?? {}) as Record<string, unknown>;
      app.ctx.db.update(roadNetworks).set({ stats }).where(eq(roadNetworks.id, row.id)).run();
    }
    // Until then the outlines answer, as they did.
    expect((await coverage([TURNHOUT, BAARLE_HERTOG])).countries.map((c) => c.code)).toEqual(["BE", "NL"]);
    app.ctx.services.roads!.recordReachIfNeeded();
    app.ctx.services.roads!.recordReachIfNeeded();
    await app.ctx.jobs.whenIdle();
    const tasks = app.ctx.jobs.list({ types: [REACH_JOB] });
    expect(tasks.map((task) => [task.state, task.result])).toEqual([["succeeded", { networks: 2 }]]);
    expect((await coverage([TURNHOUT, BAARLE_HERTOG])).countries.map((c) => c.code)).toEqual(["BE"]);
    // Once: nothing is left to record, and no task is queued again.
    app.ctx.services.roads!.recordReachIfNeeded();
    expect(app.ctx.jobs.list({ types: [REACH_JOB] })).toHaveLength(1);
    expect(await app.ctx.services.roads!.recordNorthernIreland()).toBe(0);
  });

  it("tries a network whose file cannot be read once, and again only when the file changes", async () => {
    const [row] = app.ctx.db.select().from(roadNetworks).all();
    const { reach: _gone, ...stats } = (row!.stats ?? {}) as Record<string, unknown>;
    app.ctx.db.update(roadNetworks).set({ stats }).where(eq(roadNetworks.id, row!.id)).run();
    const file = path.join(app.ctx.config.dataDir, row!.relPath);
    const good = fs.readFileSync(file);
    fs.writeFileSync(file, "not a network");
    const tasks = () => app.ctx.jobs.list({ types: [REACH_JOB] }).length;
    const before = tasks();
    app.ctx.services.roads!.recordReachIfNeeded();
    await app.ctx.jobs.whenIdle();
    expect(tasks()).toBe(before + 1);
    // Unchanged: not tried again.
    app.ctx.services.roads!.recordReachIfNeeded();
    expect(tasks()).toBe(before + 1);
    // Put right: tried, and recorded.
    fs.writeFileSync(file, good);
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    app.ctx.services.roads!.recordReachIfNeeded();
    await app.ctx.jobs.whenIdle();
    expect(tasks()).toBe(before + 2);
    const recorded = app.ctx.db.select().from(roadNetworks).where(eq(roadNetworks.id, row!.id)).get();
    expect((recorded!.stats as { reach?: unknown }).reach).toBeTruthy();
  });
});
