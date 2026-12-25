/**
 * The household book: the wizard's answers kept as a draft (refused over a newer copy),
 * the record of the last book made with its summary, and what the book reads round home
 * from what is held: the nearest help and the places to keep away from in the reference
 * layers, the climate kept for home with the wind's direction, and each journey's straight
 * line with a stop for each day's walking. Nothing reaches the internet.
 */
import fs from "node:fs";
import path from "node:path";
import {
  ANTENNA_PRESETS,
  type BookFacts,
  type BookResponse,
  bookChanges,
  DEFAULT_BOOK_ANSWERS,
  type EmergencyPlanResponse,
  emptyPlanBody,
  walkLine,
  withinDegrees,
} from "@outpost/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { householdBook, weatherCache, weatherPlaces } from "../src/db/schema.ts";
import { Compression, TileType } from "../src/modules/maps/pmtiles/header.ts";
import { buildArchive } from "./fixtures/maps/archive.ts";
import { createTestApp, storeBinderRecord, type TestApp } from "./helpers.ts";

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp({}, undefined, { voacapData: false });
});
afterAll(async () => {
  await app.close();
});

async function ok<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await app.api<T>(method, url, body);
  if (response.status !== 200) throw new Error(`${method} ${url}: ${response.status} ${JSON.stringify(response.body)}`);
  return response.body;
}

describe("walking a straight line", () => {
  it("takes Tobler's 5 km/h on level ground and ends each day where the hours run out", () => {
    // 30 km of level ground, sampled every kilometre.
    const level = walkLine(Array(31).fill(100), 1000, 1, 3);
    expect(level.hours).toBeCloseTo(30 / (6 * Math.exp(-3.5 * 0.05)), 6);
    expect(level.stopsAt).toHaveLength(1);
    expect(level.stopsAt[0]).toBeCloseTo(3 * 6 * Math.exp(-3.5 * 0.05) * 1000, 0);
  });

  it("is slower uphill, slower again at half the pace, and has no stop at the very end", () => {
    const climb = Array.from({ length: 11 }, (_, index) => index * 100);
    expect(walkLine(climb, 1000, 1, 8).hours).toBeGreaterThan(walkLine(Array(11).fill(0), 1000, 1, 8).hours);
    const half = walkLine(Array(11).fill(0), 1000, 0.5, 8);
    expect(half.hours).toBeCloseTo(2 * walkLine(Array(11).fill(0), 1000, 1, 8).hours, 6);
    // Exactly two days of walking: one stop, not two.
    const twoDays = walkLine(Array(11).fill(0), 1000, 1, walkLine(Array(11).fill(0), 1000, 1, 8).hours / 2);
    expect(twoDays.stopsAt).toHaveLength(1);
  });
});

describe("what changed since the last book", () => {
  it("lists the lines added and taken out of each section both books have", () => {
    expect(bookChanges(null, { people: ["Ana"] })).toEqual([]);
    expect(
      bookChanges({ people: ["Ana", "Sam"], water: ["9 litres"], notes: ["2 pages"] }, { people: ["Ana", "Kit"], water: ["9 litres"] }),
    ).toEqual([{ section: "people", added: ["Kit"], removed: ["Sam"] }]);
  });

  it("knows a site upwind of home from the wind's direction", () => {
    expect(withinDegrees(250, 246)).toBe(true);
    expect(withinDegrees(10, 350)).toBe(true);
    expect(withinDegrees(66, 246)).toBe(false);
  });
});

describe("the book's answers", () => {
  it("are the defaults before they are saved, and are kept as a draft", async () => {
    const first = await ok<BookResponse>("GET", "/api/household-book");
    expect(first).toMatchObject({ answers: DEFAULT_BOOK_ANSWERS, answersAt: null, made: null, stale: [] });
    expect(Object.keys(first.fingerprints).sort()).toEqual([
      "answers",
      "comms",
      "contacts",
      "maps",
      "medical",
      "places",
      "plans",
      "radio",
      "repeaters",
      "routes",
      "supplies",
    ]);
    const saved = await ok<BookResponse>("PUT", "/api/household-book", {
      ...DEFAULT_BOOK_ANSWERS,
      householdName: "The Rowans",
      days: 7,
      vehicles: [{ id: "v1", name: "The van", rangeKm: 600, seats: 3, note: "" }],
      baseAnswersAt: null,
    });
    expect(saved.answers.householdName).toBe("The Rowans");
    expect(saved.answers.vehicles[0]).toMatchObject({ name: "The van", rangeKm: 600 });
    expect(saved.answersAt).toBeGreaterThan(0);

    // Saved over a copy older than the one kept: refused, and nothing is lost.
    const stale = await app.api("PUT", "/api/household-book", { ...saved.answers, days: 2, baseAnswersAt: saved.answersAt! - 1 });
    expect(stale.status).toBe(409);
    expect((await ok<BookResponse>("GET", "/api/household-book")).answers.days).toBe(7);
  });

  it("refuses what makes no sense, saying what to do", async () => {
    const bad = await app.api("PUT", "/api/household-book", { ...DEFAULT_BOOK_ANSWERS, emergencyNumber: "call mum" });
    expect(bad.status).toBe(400);
    const unnamed = await app.api("PUT", "/api/household-book", {
      ...DEFAULT_BOOK_ANSWERS,
      destinations: [{ id: "d1", name: " ", markerId: null, contactId: null, note: "" }],
    });
    expect(unnamed.status).toBe(400);
  });

  it("records the book made with its summary, and is counted and erased with the household's papers", async () => {
    const made = await ok<BookResponse>("POST", "/api/household-book/made", {
      pages: 40,
      sections: ["people", "water"],
      summary: { people: ["Ana"], water: ["21 litres for 7 days"] },
    });
    expect(made.made).toMatchObject({ pages: 40, summary: { people: ["Ana"] } });
    expect(made.answers.householdName).toBe("The Rowans");
    expect(made.stale).toEqual([]);
    expect(app.ctx.services.householdPapers.book.count()).toBe(1);
  });

  it("says what changed since the book was made, a deletion included", async () => {
    const marker = await ok<{ marker: { id: string } }>("POST", "/api/maps/markers", { name: "Shed", lat: 54, lon: -2 });
    const before = await ok<BookResponse>("GET", "/api/household-book");
    expect(before.stale).toContain("places");
    await ok("POST", "/api/household-book/made", { pages: 41, sections: ["people"], summary: {}, fingerprints: before.fingerprints });
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual([]);
    await ok("DELETE", `/api/maps/markers/${marker.marker.id}`);
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["places"]);
    const saved = await ok<BookResponse>("GET", "/api/household-book");
    await ok("PUT", "/api/household-book", { ...saved.answers, days: 5, baseAnswersAt: saved.answersAt });
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["answers", "places"]);
  });

  it("says the book is older than the plans when a plan is added, changed or deleted", async () => {
    const madeNow = async () => {
      const now = await ok<BookResponse>("GET", "/api/household-book");
      await ok("POST", "/api/household-book/made", { pages: 41, sections: ["situations"], summary: {}, fingerprints: now.fingerprints });
      expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual([]);
    };
    const plan = {
      name: "Street party",
      kind: "other",
      kindText: "",
      templateId: null,
      emergencyNumber: "999",
      reviewEveryDays: 180,
      body: emptyPlanBody(),
    };
    await madeNow();
    const added = await ok<EmergencyPlanResponse>("POST", "/api/emergency-plans", plan);
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["plans"]);
    await madeNow();
    await ok("PUT", `/api/emergency-plans/${added.plan.id}`, { ...plan, name: "Street party, changed" });
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["plans"]);
    await madeNow();
    await ok("DELETE", `/api/emergency-plans/${added.plan.id}`);
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["plans"]);
  });

  it("says a book with radio frequencies is older than the repeaters when one is added, changed or removed", async () => {
    const madeNow = async (sections: string[]) => {
      const now = await ok<BookResponse>("GET", "/api/household-book");
      await ok("POST", "/api/household-book/made", { pages: 41, sections, summary: {}, fingerprints: now.fingerprints });
      expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual([]);
    };
    await madeNow(["frequencies"]);
    const added = await ok<{ repeater: { id: string; updatedAt: number } }>("POST", "/api/repeaters", {
      callsign: "QZ3HAND",
      outputHz: 145_725_000,
      lat: 54.4,
      lon: -2.9,
    });
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["repeaters"]);
    await madeNow(["frequencies"]);
    await ok("PATCH", `/api/repeaters/${added.repeater.id}`, { callsign: "QZ3HAND", outputHz: 145_737_500, lat: 54.4, lon: -2.9 });
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["repeaters"]);
    await madeNow(["frequencies"]);
    await ok("DELETE", `/api/repeaters/${added.repeater.id}`);
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["repeaters"]);
    // A book without the frequencies has no repeaters in it to be old.
    await madeNow(["situations"]);
    await ok("POST", "/api/repeaters", { callsign: "QZ3MORE", outputHz: 145_600_000, lat: 54.4, lon: -2.9 });
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual([]);
  });

  it("says the book is older than the radio plans when one is added, changed or deleted", async () => {
    const madeNow = async () => {
      const now = await ok<BookResponse>("GET", "/api/household-book");
      await ok("POST", "/api/household-book/made", { pages: 41, sections: ["radio-plans"], summary: {}, fingerprints: now.fingerprints });
      expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual([]);
    };
    const station = (id: string, lat: number) => ({
      id,
      name: id,
      lat,
      lon: -1,
      powerWatts: 10,
      antenna: ANTENNA_PRESETS[0]!.spec,
      antennaName: "",
      noise: "residential",
    });
    const plan = {
      name: "Family net",
      notes: "",
      stations: [station("home", 51.5), station("gran", 54.4)],
      date: "2026-11-16",
      fromUtc: 8,
      toUtc: 17,
      bands: ["40m"],
      mode: "ssb",
      requiredSnrDb: null,
      referenceBandwidthHz: null,
      solar: { source: "table" },
      links: [],
    };
    await madeNow();
    const added = await ok<{ plan: { id: string; updatedAt: number } }>("POST", "/api/radio/communication-plans", plan);
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["radio"]);
    await madeNow();
    await ok("PATCH", `/api/radio/communication-plans/${added.plan.id}`, {
      ...plan,
      name: "Family net, changed",
      baseUpdatedAt: added.plan.updatedAt,
    });
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["radio"]);
    await madeNow();
    await ok("DELETE", `/api/radio/communication-plans/${added.plan.id}`);
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["radio"]);
  });

  it("keeps which radio plans go in the book", async () => {
    const saved = await ok<BookResponse>("GET", "/api/household-book");
    expect(saved.answers.radioPlanChoice).toBe("all");
    const some = await ok<BookResponse>("PUT", "/api/household-book", {
      ...saved.answers,
      radioPlanChoice: "some",
      radioPlanIds: ["rp1"],
      baseAnswersAt: saved.answersAt,
    });
    expect(some.answers).toMatchObject({ radioPlanChoice: "some", radioPlanIds: ["rp1"] });
    expect((await app.api("PUT", "/api/household-book", { ...some.answers, radioPlanChoice: "most" })).status).toBe(400);
    await ok("PUT", "/api/household-book", { ...some.answers, radioPlanChoice: "all", radioPlanIds: [], baseAnswersAt: some.answersAt });
  });

  it("keeps how many repeaters go on each map, every one until told otherwise", async () => {
    const saved = await ok<BookResponse>("GET", "/api/household-book");
    expect(saved.answers.repeaterMapMost).toBeNull();
    const fewer = await ok<BookResponse>("PUT", "/api/household-book", {
      ...saved.answers,
      repeaterMapMost: 3,
      baseAnswersAt: saved.answersAt,
    });
    expect(fewer.answers.repeaterMapMost).toBe(3);
    // Only the choices the book offers: the nearest 4, 3 or 2, or all.
    for (const most of [0, 1, 5, 8, 2.5]) {
      expect((await app.api("PUT", "/api/household-book", { ...fewer.answers, repeaterMapMost: most })).status, String(most)).toBe(400);
    }
    await ok("PUT", "/api/household-book", { ...fewer.answers, repeaterMapMost: null, baseAnswersAt: fewer.answersAt });
  });

  it("keeps where the repeaters' reach takes its surroundings from, the installed map until told otherwise", async () => {
    const saved = await ok<BookResponse>("GET", "/api/household-book");
    expect(saved.answers.repeaterAmong).toBe("map");
    const town = await ok<BookResponse>("PUT", "/api/household-book", {
      ...saved.answers,
      repeaterAmong: "urban",
      baseAnswersAt: saved.answersAt,
    });
    expect(town.answers.repeaterAmong).toBe("urban");
    expect((await ok<BookResponse>("GET", "/api/household-book")).answers.repeaterAmong).toBe("urban");
    for (const among of ["city", "", null, 2]) {
      const { status } = await app.api("PUT", "/api/household-book", { ...town.answers, repeaterAmong: among });
      expect(status, String(among)).toBe(400);
    }
    // Open ground can be chosen, and stays chosen.
    const open = await ok<BookResponse>("PUT", "/api/household-book", { ...town.answers, repeaterAmong: "open" });
    expect(open.answers.repeaterAmong).toBe("open");
    // A page loaded before the map could be read sends the surroundings it knew: a town is kept, open ground is the map's.
    const { repeaterAmong: _among, ...older } = town.answers;
    const kept = await ok<BookResponse>("PUT", "/api/household-book", { ...older, repeaterSurroundings: "urban" });
    expect(kept.answers.repeaterAmong).toBe("urban");
    const fromOpen = await ok<BookResponse>("PUT", "/api/household-book", { ...older, repeaterSurroundings: "open" });
    expect(fromOpen.answers.repeaterAmong).toBe("map");
    expect(fromOpen.answers).not.toHaveProperty("repeaterSurroundings");
  });

  it("keeps which plans go in the book", async () => {
    const saved = await ok<BookResponse>("GET", "/api/household-book");
    expect(saved.answers.planChoice).toBe("all");
    const some = await ok<BookResponse>("PUT", "/api/household-book", {
      ...saved.answers,
      planChoice: "some",
      planIds: ["p1"],
      baseAnswersAt: saved.answersAt,
    });
    expect(some.answers).toMatchObject({ planChoice: "some", planIds: ["p1"] });
    expect((await app.api("PUT", "/api/household-book", { ...some.answers, planChoice: "most" })).status).toBe(400);
  });
});

describe("what the book reads round home", () => {
  it("says there is no home until one is marked", async () => {
    const facts = await ok<BookFacts>("GET", "/api/household-book/facts");
    expect(facts.home).toBeNull();
  });

  it("finds the nearest help, the places to keep away from, the wind kept for home and the journey with its stops", async () => {
    const home = (await ok<{ marker: { id: string } }>("POST", "/api/maps/markers", { name: "Home", lat: 51.5, lon: -1, icon: "home" }))
      .marker;
    const gran = (await ok<{ marker: { id: string } }>("POST", "/api/maps/markers", { name: "Gran's", lat: 51.5, lon: -1.6 })).marker;

    const location = app.ctx.services.storage.getDefault();
    const root = app.ctx.services.storage.resolve(location.id, "");
    fs.mkdirSync(path.join(root, "imports"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "imports/near-home.csv"),
      [
        "name,lat,lon,layer,kind,country,provenance,publisher,license,accuracy",
        "Town Hospital,51.52,-1,hospitals,amenity=hospital,GB,public-record,Example,ODbL,To the building",
        "Far Hospital,52.3,-1,hospitals,amenity=hospital,GB,public-record,Example,ODbL,To the building",
        "Old Reactor,51.5,-1.2,nuclear,wikidata:nuclear-power-plant,GB,public-record,Example,CC0,To the site",
        "Midway,51.5,-1.3,towns,ne:populated-place,GB,public-record,Example,Public domain,To the place",
      ].join("\n"),
    );
    const started = await app.api("POST", "/api/reference/imports/from-storage", {
      format: "features-csv",
      locationId: location.id,
      relPath: "imports/near-home.csv",
      title: "Near home",
      options: {},
    });
    expect(started.status).toBe(200);
    await app.ctx.jobs.whenIdle();

    // The climate kept for home, as NASA POWER gives it, with the wind's direction.
    const placeId = "wp-home";
    app.ctx.db
      .insert(weatherPlaces)
      .values({
        id: placeId,
        markerId: home.id,
        name: "Home",
        lat: 51.5,
        lon: -1,
        region: null,
        position: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
      .run();
    const month = { meanC: 5, precipMmPerDay: 2, precipMmMonth: 60, windMs: 5, windFromDeg: 240, sunKwhLevel: 1 };
    app.ctx.db
      .insert(weatherCache)
      .values({
        id: "wc-climate",
        kind: "climate",
        source: "nasa-power",
        placeId,
        fetchedAt: Date.parse("2026-11-01T00:00:00Z"),
        validFrom: null,
        validUntil: null,
        bytes: 100,
        sent: "test",
        data: { service: "NASA POWER", period: "2001 to 2025", months: Array(12).fill(month), windFromDeg: 246 },
      })
      .run();

    const current = await ok<BookResponse>("GET", "/api/household-book");
    await ok<BookResponse>("PUT", "/api/household-book", {
      ...current.answers,
      walkHoursPerDay: 6,
      destinations: [
        { id: "d1", name: "Gran's", markerId: gran.id, contactId: null, note: "" },
        { id: "d2", name: "Nowhere", markerId: null, contactId: null, note: "" },
      ],
      baseAnswersAt: current.answersAt,
    });

    const facts = await ok<BookFacts>("GET", "/api/household-book/facts");
    expect(facts.home).toMatchObject({ name: "Home", lat: 51.5, lon: -1 });

    const hospitals = facts.help.find((group) => group.id === "hospitals")!;
    expect(hospitals.held).toBe(true);
    // The far one is listed too (within 100 km), nearest first.
    expect(hospitals.places.map((place) => place.name)).toEqual(["Town Hospital", "Far Hospital"]);
    expect(hospitals.places[0]!.bearingDegrees).toBe(0);
    // A layer that holds nothing is said to be not held, so the book can say how to get it.
    expect(facts.help.find((group) => group.id === "pharmacies")!.held).toBe(false);
    expect(facts.floodZones).toBeNull();

    const nuclear = facts.keepAway.find((group) => group.id === "nuclear")!;
    expect(nuclear.places[0]).toMatchObject({ name: "Old Reactor" });
    expect(Math.round(nuclear.places[0]!.bearingDegrees)).toBeGreaterThan(260);
    expect(facts.climate?.wind?.fromDegrees).toBe(246);

    // About 41.6 km due west, all level as far as Outpost knows (no terrain here): just under 9 hours at Tobler's pace.
    const journey = facts.journeys[0]!;
    expect(journey.name).toBe("Gran's");
    expect(journey.distanceMeters / 1000).toBeCloseTo(41.6, 0);
    expect(Math.round(journey.bearingDegrees)).toBe(270);
    expect(journey.ground).toBeNull();
    const fit = journey.walks.find((walk) => walk.pace === "standard")!;
    expect(fit.days).toBe(2);
    expect(fit.stops).toHaveLength(1);
    expect(fit.stops[0]!.near).toBe("Midway");
    const slow = journey.walks.find((walk) => walk.pace === "slowest")!;
    expect(slow.hours).toBeCloseTo(fit.hours * 2, 6);
    expect(journey.towns.map((town) => town.name)).toContain("Midway");
    expect(facts.notMeasured).toEqual([{ destinationId: "d2", name: "Nowhere", why: expect.stringMatching(/No saved place/) }]);
    // No route is saved: the journey has the straight line alone.
    expect(journey.route).toBeNull();
  });

  it("gives a journey the route saved from home to its place, and calls a book with journeys older when one changes", async () => {
    const madeNow = async (sections: string[]) => {
      const now = await ok<BookResponse>("GET", "/api/household-book");
      await ok("POST", "/api/household-book/made", { pages: 41, sections, summary: {}, fingerprints: now.fingerprints });
      expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual([]);
    };
    const homeId = app.ctx.services.maps.annotations.listMarkers().find((marker) => marker.name === "Home")!.id;
    const drive = (name: string, from: unknown, to: unknown, line: Array<[number, number]>) => ({
      name,
      route: {
        legs: [],
        summary: { distanceM: 47_000, durationS: 2_700, countries: ["GB"], crossings: [] },
        geometry: { type: "MultiLineString", coordinates: [line] },
        snapped: [],
        warnings: [],
        credit: { line: "Test roads" },
        request: { points: [from, to] },
        plannedAt: Date.now(),
        networks: [],
      },
    });
    await madeNow(["journeys"]);
    // One from somewhere else to the same place, and one from home: only the second is the journey's.
    await ok(
      "POST",
      "/api/roads/routes",
      drive("From the coast", { lat: 50.8, lon: -1.1 }, { lat: 51.5, lon: -1.6 }, [
        [-1.1, 50.8],
        [-1.6, 51.5],
      ]),
    );
    const saved = await ok<{ id: string }>(
      "POST",
      "/api/roads/routes",
      // From the home marker, to a point 300 m from Gran's.
      drive("To Gran's by the A420", { placeId: homeId, name: "Home" }, { lat: 51.5027, lon: -1.6 }, [
        [-1, 51.5],
        [-1.3, 51.56],
        [-1.6, 51.5027],
      ]),
    );
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["routes"]);
    const journey = (await ok<BookFacts>("GET", "/api/household-book/facts")).journeys[0]!;
    expect(journey.route).toEqual({
      id: saved.id,
      name: "To Gran's by the A420",
      mode: "drive",
      distanceM: 47_000,
      durationS: 2_700,
      lines: [
        [
          [-1, 51.5],
          [-1.3, 51.56],
          [-1.6, 51.5027],
        ],
      ],
    });
    // A book with no journeys in it is not older for a route.
    await madeNow(["situations"]);
    await ok("DELETE", `/api/roads/routes/${saved.id}`);
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual([]);
    expect((await ok<BookFacts>("GET", "/api/household-book/facts")).journeys[0]!.route).toBeNull();
  });

  it("calls a book with maps in it older when an offline map or terrain is installed or removed", async () => {
    const madeNow = async (sections: string[]) => {
      const now = await ok<BookResponse>("GET", "/api/household-book");
      await ok("POST", "/api/household-book/made", { pages: 41, sections, summary: {}, fingerprints: now.fingerprints });
      expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual([]);
    };
    const location = app.ctx.services.storage.getDefault();
    const install = async (name: string, tileType: "vector" | "terrain") => {
      const archive = buildArchive({
        tiles: [{ z: 0, x: 0, y: 0, data: Buffer.from(name) }],
        bounds: [-2, 51, 0, 52],
        tileType: tileType === "vector" ? TileType.Mvt : TileType.Png,
        tileCompression: Compression.None,
      });
      const relPath = `imports/${name}.pmtiles`;
      fs.mkdirSync(path.join(location.path, "imports"), { recursive: true });
      fs.writeFileSync(path.join(location.path, relPath), archive.bytes);
      const imported = await app.api("POST", "/api/maps/import", { locationId: location.id, relPath, name, tileType });
      expect(imported.status).toBe(200);
      return app.ctx.services.maps.tiles.regions().find((region) => region.name === name)!;
    };
    for (const sections of [["journeys"], ["places"], ["frequencies"]]) {
      await madeNow(sections);
      const region = await install(`map-for-${sections[0]}`, "vector");
      expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["maps"]);
      await madeNow(sections);
      await ok("DELETE", `/api/collections/${region.id}`, { deleteFiles: true });
      expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["maps"]);
    }
    await madeNow(["journeys"]);
    await install("hills", "terrain");
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual(["maps"]);
    // A book with no map in it is not older for one.
    await madeNow(["situations", "water"]);
    await install("more-hills", "terrain");
    expect((await ok<BookResponse>("GET", "/api/household-book")).stale).toEqual([]);
  });
});

describe("answers saved before the binder became part of the book", () => {
  it("gain the binder's sections, and keep the sections the household left out", async () => {
    const own = await createTestApp({}, undefined, { voacapData: false });
    try {
      const old = { ...DEFAULT_BOOK_ANSWERS, sections: ["first-minutes", "water"] } as Record<string, unknown>;
      delete old.planChoice;
      delete old.planIds;
      delete old.grabCardSize;
      own.ctx.db.insert(householdBook).values({ id: "household", answers: old, answersAt: 1, made: null }).run();
      const response = await own.api<BookResponse>("GET", "/api/household-book");
      expect(response.body.answers.sections).toEqual([
        "first-minutes",
        "fridge-sheets",
        "places",
        "water",
        "frequencies",
        "supplies",
        "grab-cards",
      ]);
      expect(response.body.answers).toMatchObject({ planChoice: "all", grabCardSize: "wallet", radioPlanChoice: "all" });
    } finally {
      await own.close();
    }
  });

  it("read a number of repeaters on each map that is not one of the choices as all, keeping the rest", async () => {
    const own = await createTestApp({}, undefined, { voacapData: false });
    try {
      const odd = { ...DEFAULT_BOOK_ANSWERS, householdName: "The Allens", repeaterMapMost: 6 };
      own.ctx.db.insert(householdBook).values({ id: "household", answers: odd, answersAt: 1, made: null }).run();
      const response = await own.api<BookResponse>("GET", "/api/household-book");
      expect(response.body.answers).toMatchObject({ householdName: "The Allens", repeaterMapMost: null });
    } finally {
      await own.close();
    }
  });

  it("read answers kept before the map could be read: a town or houses as chosen, open ground or none as the map's own", async () => {
    const own = await createTestApp({}, undefined, { voacapData: false });
    try {
      const { repeaterAmong: _left, ...before } = DEFAULT_BOOK_ANSWERS;
      const kept = async (surroundings: unknown) => {
        const answers = {
          ...before,
          householdName: "The Allens",
          ...(surroundings === undefined ? {} : { repeaterSurroundings: surroundings }),
        };
        own.ctx.db.delete(householdBook).run();
        own.ctx.db
          .insert(householdBook)
          .values({ id: "household", answers: answers as never, answersAt: 1, made: null })
          .run();
        const response = await own.api<BookResponse>("GET", "/api/household-book");
        expect(response.body.answers.householdName).toBe("The Allens");
        expect(response.body.answers).not.toHaveProperty("repeaterSurroundings");
        return response.body.answers.repeaterAmong;
      };
      expect(await kept(undefined)).toBe("map");
      expect(await kept("open")).toBe("map");
      expect(await kept("suburban")).toBe("suburban");
      expect(await kept("urban")).toBe("urban");
      expect(await kept("city")).toBe("map");
    } finally {
      await own.close();
    }
  });

  it("gain the radio plans when saved before they went in, and keep them out once left out", async () => {
    const own = await createTestApp({}, undefined, { voacapData: false });
    try {
      const old = { ...DEFAULT_BOOK_ANSWERS, sections: ["first-minutes", "frequencies"] } as Record<string, unknown>;
      delete old.radioPlanChoice;
      delete old.radioPlanIds;
      own.ctx.db.insert(householdBook).values({ id: "household", answers: old, answersAt: 1, made: null }).run();
      const before = (await own.api<BookResponse>("GET", "/api/household-book")).body;
      expect(before.answers.sections).toEqual(["first-minutes", "frequencies", "radio-plans"]);
      expect(before.answers).toMatchObject({ radioPlanChoice: "all", radioPlanIds: [] });
      const saved = await own.api<BookResponse>("PUT", "/api/household-book", {
        ...before.answers,
        sections: ["first-minutes"],
        baseAnswersAt: before.answersAt,
      });
      expect(saved.body.answers.sections).toEqual(["first-minutes"]);
      expect((await own.api<BookResponse>("GET", "/api/household-book")).body.answers.sections).toEqual(["first-minutes"]);
    } finally {
      await own.close();
    }
  });
});

describe("the old household binder, now part of the book", () => {
  it("stands in for the book of a household with a stored binder and no book, out of date wherever the binder is", async () => {
    const own = await createTestApp({}, undefined, { voacapData: false });
    try {
      const call = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
        const response = await own.api<T>(method, url, body);
        if (response.status !== 200) throw new Error(`${method} ${url}: ${response.status} ${JSON.stringify(response.body)}`);
        return response.body;
      };
      await call("POST", "/api/maps/markers", { name: "Shed", lat: 54, lon: -2 });
      // No book and no binder: nothing made, nothing to stand in.
      expect((await call<BookResponse>("GET", "/api/household-book")).made).toBeNull();
      // The record an Outpost that still made binders left: nothing records one now, and it is still read.
      storeBinderRecord(own, { parts: ["places", "supplies"], contentAt: Date.now(), pages: 9 });
      expect(own.ctx.sqlite.prepare("SELECT count(*) AS n FROM household_book WHERE made IS NOT NULL").get()).toEqual({ n: 0 });
      const before = await call<BookResponse>("GET", "/api/household-book");
      expect(before.made).toEqual({ madeAt: expect.any(Number), pages: 9, sections: [], summary: {}, fromBinder: true });
      expect(before.stale).toEqual([]);
      // The record itself is still readable at its own address.
      expect((await call<{ made: { pages: number } | null }>("GET", "/api/household-binder")).made?.pages).toBe(9);
      await call("POST", "/api/maps/markers", { name: "Gate", lat: 54.1, lon: -2 });
      expect((await call<BookResponse>("GET", "/api/household-book")).stale).toEqual(["plans", "places"]);
      const made = await call<BookResponse>("POST", "/api/household-book/made", { pages: 30, sections: ["places"], summary: {} });
      expect(made.made?.fromBinder).toBeUndefined();
      expect(made.stale).toEqual([]);
    } finally {
      await own.close();
    }
  });
});
