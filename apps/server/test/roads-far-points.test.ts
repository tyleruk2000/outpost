/**
 * A point of a route far from any main road is not "outside" the roads kept (outpost-b64a).
 * With the United Kingdom's roads kept, Ben Macdui, Inverie in Knoydart, Cape Wrath and St Kilda
 * were said to be outside them, because they are more than a few kilometres from a main road.
 * The whole country's own file holds every point the outlines give the country; any other file
 * (a part of a country, a person's own) holds what lies within its roads' reach, and "part"
 * still means a part of the country that is not kept.
 *
 * The roads are a few made-up main roads near the real ones; positions are the real places'.
 */
import fs from "node:fs";
import path from "node:path";
import type { RoadCoverageResponse } from "@outpost/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { roadNetworks } from "../src/db/schema.ts";
import { coverageOf } from "../src/modules/roads/coverage.ts";
import { buildPbf } from "./fixtures/layers/builders.ts";
import { CHAMONIX, greatBritain } from "./fixtures/roads/channel-trip.ts";
import { cellsOf, type LatLon, road } from "./fixtures/roads/lines.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const LONDON = { lat: 51.5074, lon: -0.1278 };
const BEN_MACDUI = { lat: 57.0704, lon: -3.6691 };
const INVERIE = { lat: 57.0379, lon: -5.6836 };
const CAPE_WRATH = { lat: 58.6255, lon: -4.999 };
const ST_KILDA = { lat: 57.8136, lon: -8.57 };
const DARTMOOR = { lat: 50.62, lon: -3.95 };
const HUGH_TOWN = { lat: 49.9145, lon: -6.3133 };
const EDINBURGH = { lat: 55.9533, lon: -3.1883 };
const DUMFRIES = { lat: 55.07, lon: -3.605 };
const CARLISLE = { lat: 54.8925, lon: -2.9329 };
const BELFAST = { lat: 54.5973, lon: -5.9301 };

const PERTH = { lat: 56.396, lon: -3.437 };
const GRETNA = { lat: 54.995, lon: -3.065 };
const EXETER = { lat: 50.7184, lon: -3.5339 };
const PLYMOUTH = { lat: 50.3755, lon: -4.1427 };

/** England's main roads, as a file of England alone: up to the border at Gretna and at Berwick, and down to Plymouth past Dartmoor. */
const ENGLAND = [
  road(LONDON, { lat: 52.48, lon: -1.9 }, { lat: 53.48, lon: -2.24 }, CARLISLE, GRETNA),
  road({ lat: 53.48, lon: -2.24 }, { lat: 54.97, lon: -1.61 }, { lat: 55.77, lon: -2.0 }),
  road(LONDON, { lat: 51.45, lon: -2.59 }, EXETER, { lat: 50.55, lon: -3.75 }, PLYMOUTH),
  road(EXETER, { lat: 50.73, lon: -4.0 }, { lat: 50.64, lon: -4.36 }),
];
/** Scotland's: on from Gretna to Dumfries, and to Edinburgh and Perth; the A9 and the A93 round the Cairngorms; the A830 to Mallaig; the A838 to Durness; the Uists and Harris. */
const SCOTLAND = [
  road(GRETNA, DUMFRIES),
  road(CARLISLE, EDINBURGH, PERTH),
  road(
    PERTH,
    { lat: 56.7, lon: -3.73 },
    { lat: 56.77, lon: -3.85 },
    { lat: 56.93, lon: -4.24 },
    { lat: 57.06, lon: -4.12 },
    { lat: 57.08, lon: -4.05 },
    { lat: 57.19, lon: -3.83 },
    { lat: 57.48, lon: -4.22 },
  ),
  road(PERTH, { lat: 56.59, lon: -3.34 }, { lat: 56.82, lon: -3.46 }, { lat: 57.006, lon: -3.397 }, { lat: 57.05, lon: -3.04 }),
  road({ lat: 56.82, lon: -5.1 }, { lat: 56.87, lon: -5.44 }, { lat: 56.91, lon: -5.84 }, { lat: 57.004, lon: -5.83 }),
  road({ lat: 58.02, lon: -4.4 }, { lat: 58.37, lon: -5.02 }, { lat: 58.43, lon: -5.06 }, { lat: 58.567, lon: -4.745 }),
  road({ lat: 57.6, lon: -7.16 }, { lat: 57.56, lon: -7.45 }),
  road({ lat: 57.77, lon: -7.02 }, { lat: 57.9, lon: -6.8 }),
];
/** Hugh Town's own streets on St Mary's, Scilly, and Belfast's. */
const SCILLY = [road({ lat: 49.912, lon: -6.32 }, { lat: 49.93, lon: -6.28 })];
const ULSTER = [road(BELFAST, { lat: 54.6, lon: -6.2 })];

const network = (name: string, roads: LatLon[][], extra: { whole?: boolean; northernIreland?: boolean; country?: string } = {}) => ({
  name,
  country: extra.country ?? "GB",
  bbox: null,
  available: true,
  dataDate: "2026-11-20",
  northernIreland: extra.northernIreland ?? false,
  whole: extra.whole ?? false,
  cells: cellsOf(roads),
});

const UK_ROADS = [...ENGLAND, ...SCOTLAND, ...SCILLY, ...ULSTER];
const states = (coverage: RoadCoverageResponse) => coverage.countries.map((c) => [c.code, c.name, c.state, c.parts]);
const regionOf = () => "united-kingdom";

describe("a route's point far from any main road", () => {
  const wholeUk = network("United Kingdom", UK_ROADS, { whole: true, northernIreland: true });
  const ownUk = network("United Kingdom", UK_ROADS, { northernIreland: true });

  it("is held by the whole country's own file, however far it is from a main road", () => {
    for (const far of [BEN_MACDUI, INVERIE, CAPE_WRATH, ST_KILDA, DARTMOOR, HUGH_TOWN]) {
      expect(states(coverageOf([far, LONDON], [wholeUk], [], regionOf)), JSON.stringify(far)).toEqual([
        ["GB", "United Kingdom", "ready", []],
      ]);
    }
    // Northern Ireland too, the United Kingdom's file reaching it.
    expect(states(coverageOf([LONDON, BELFAST], [wholeUk], [], regionOf))).toEqual([["GB", "United Kingdom", "ready", []]]);
  });

  it("is held by a file of a person's own where its roads lie round it, a mountain or a sea loch away", () => {
    for (const far of [BEN_MACDUI, INVERIE, CAPE_WRATH, DARTMOOR, HUGH_TOWN]) {
      expect(states(coverageOf([far, LONDON], [ownUk], [], regionOf)), JSON.stringify(far)).toEqual([
        ["GB", "United Kingdom", "ready", []],
      ]);
    }
    // Not known to be the whole country, and 70 km out to sea from its roads: beyond them, as the router finds too.
    expect(states(coverageOf([ST_KILDA, LONDON], [ownUk], [], regionOf))).toEqual([["GB", "United Kingdom", "part", ["United Kingdom"]]]);
  });

  it("is outside a file of a part of the country when it is beyond that part", () => {
    const england = network("England", [...ENGLAND, ...SCILLY]);
    expect(states(coverageOf([LONDON, CARLISLE], [england], [], regionOf))).toEqual([["GB", "Great Britain", "ready", []]]);
    expect(states(coverageOf([LONDON, DARTMOOR], [england], [], regionOf))).toEqual([["GB", "Great Britain", "ready", []]]);
    for (const beyond of [EDINBURGH, DUMFRIES, BEN_MACDUI]) {
      expect(states(coverageOf([LONDON, beyond], [england], [], regionOf)), JSON.stringify(beyond)).toEqual([
        ["GB", "United Kingdom", "part", ["England"]],
      ]);
    }
  });

  it("still leaves Northern Ireland uncovered by Great Britain's roads, whole or not", () => {
    const britain = network("Great Britain", [...ENGLAND, ...SCOTLAND, ...SCILLY], { whole: true });
    expect(states(coverageOf([LONDON, BELFAST], [britain], [], regionOf))).toEqual([["GB", "United Kingdom", "part", ["Great Britain"]]]);
    expect(states(coverageOf([LONDON, BEN_MACDUI], [britain], [], regionOf))).toEqual([["GB", "Great Britain", "ready", []]]);
  });
});

describe("kept road networks and a far point", () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  const location = () => app.ctx.services.storage.getDefault();
  const install = async (file: string, body: Buffer, name: string, country: string) => {
    fs.mkdirSync(path.join(location().path, "maps"), { recursive: true });
    fs.writeFileSync(path.join(location().path, "maps", file), body);
    const started = await app.api("POST", "/api/roads/networks", { locationId: location().id, relPath: `maps/${file}`, name, country });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    await app.ctx.jobs.whenIdle();
  };
  const pbfOf = (roads: LatLon[][]) => {
    let id = 1;
    const nodes: Array<LatLon & { id: number }> = [];
    const ways = roads.map((line, index) => ({
      id: index + 1,
      refs: line.map((point) => {
        nodes.push({ id, ...point });
        return id++;
      }),
      tags: { highway: "primary", ref: `A${index + 1}` },
    }));
    return buildPbf({ nodes, ways, relations: [], timestamp: Date.UTC(2026, 10, 20) / 1000 });
  };
  const coverage = async (points: LatLon[]) => (await app.api("POST", "/api/roads/coverage", { points })).body as RoadCoverageResponse;
  const removeAll = async () => {
    for (const row of app.ctx.db.select().from(roadNetworks).all()) await app.ctx.services.roads!.remove(row.id);
  };

  it("takes London as within a person's own file whose roads are 20 km south of it", async () => {
    // The end-to-end tests' made-up Great Britain: the M25 from Leatherhead eastwards, and the M20 to Folkestone.
    await install("gb-test.osm.pbf", greatBritain(), "Great Britain (test)", "GB");
    expect(states(await coverage([LONDON, CHAMONIX]))).toEqual([
      ["GB", "Great Britain", "ready", []],
      ["FR", "France", "missing", []],
    ]);
    await removeAll();
  });

  it("knows a network from Geofabrik's region for the whole country, and holds every point of it", async () => {
    await install("britain.osm.pbf", pbfOf([...ENGLAND, ...SCOTLAND]), "United Kingdom", "GB");
    const [row] = app.ctx.db.select().from(roadNetworks).all();
    // A file of one's own, not known to be whole: St Kilda is 70 km out to sea from its roads.
    expect((await coverage([ST_KILDA, LONDON])).countries[0]).toMatchObject({ code: "GB", state: "part" });
    expect((await coverage([BEN_MACDUI, LONDON])).countries[0]).toMatchObject({ code: "GB", state: "ready" });

    // Geofabrik's list, as kept on this device once read, and the network made from its region for the whole country.
    const kept = path.join(app.ctx.config.dataDir, "reference", "geofabrik-index.json");
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    const region = (id: string, depth: number, parent: string | null) => ({
      id,
      name: id,
      country: "GB",
      parent,
      depth,
      pbf: `https://download.geofabrik.de/europe/${id}-latest.osm.pbf`,
    });
    fs.writeFileSync(
      kept,
      JSON.stringify({
        readAt: Date.now(),
        source: "https://download.geofabrik.de/index-v1-nogeom.json",
        regions: [region("united-kingdom", 0, null), region("england", 1, "united-kingdom")],
      }),
    );
    // A part of the country, by its region: still by its roads.
    app.ctx.db.update(roadNetworks).set({ regionId: "england" }).where(eq(roadNetworks.id, row!.id)).run();
    expect((await coverage([ST_KILDA, LONDON])).countries[0]).toMatchObject({ code: "GB", state: "part" });
    app.ctx.db.update(roadNetworks).set({ regionId: "united-kingdom" }).where(eq(roadNetworks.id, row!.id)).run();
    expect((await coverage([ST_KILDA, LONDON])).countries[0]).toMatchObject({ code: "GB", state: "ready", parts: [] });

    // Planning from there: the router joins a point only within 40 km of a main road. It says so, and does not ask for
    // roads that are kept already.
    const planned = await app.api("POST", "/api/roads/route", { points: [{ ...ST_KILDA, name: "St Kilda" }, LONDON] });
    expect(planned.status).toBe(400);
    expect(planned.body.error.message).toMatch(/St Kilda.+more than 40 km from any main road kept for United Kingdom/);
    expect(planned.body.error.message).not.toMatch(/only .+ kept|Add roads/);
    expect(planned.body.error.details.far).toEqual([expect.objectContaining({ index: 0, country: null })]);
    await removeAll();
    fs.rmSync(kept);
  });
});
