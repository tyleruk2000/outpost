/**
 * Hills in a walking and cycling build: heights made from installed terrain before the streets service is asked
 * (streets/tiles.ts, heights.ts), and what Outpost then asks of the service and says to the person. The service is
 * played by the stand-ins of streets.test.ts; the heights are made for real, by the process that makes them on a Pi.
 */
import fs from "node:fs";
import path from "node:path";
import type { MapDataResponse, StreetsEstimate, StreetsReachResult, StreetsRouteResult, StreetsStatusResponse } from "@outpost/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Compression, TileType } from "../src/modules/maps/pmtiles/header.ts";
import { costingOptions, USE_HILLS } from "../src/modules/streets/client.ts";
import { heightsMinutes } from "../src/modules/streets/heights.ts";
import { HGT_BYTES, readHgt } from "../src/modules/streets/hgt.ts";
import { hillsBuildNote, hillsWarnings } from "../src/modules/streets/hills-words.ts";
import { hillsEstimate, streetsHeights, streetsTimings, timeWarning } from "../src/modules/streets/tiles.ts";
import { waitFor } from "./fixtures/downloads/file-server.ts";
import { buildArchive } from "./fixtures/maps/archive.ts";
import { type Ground, groundTiles, worldOf } from "./fixtures/maps/terrain.ts";
import {
  sidecarStatus as anySidecarStatus,
  createValhallaStandIn,
  GB_TILESET,
  type ValhallaStandIn,
  writeSidecarStatus,
} from "./fixtures/streets/valhalla-stand-in.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const LEATHERHEAD = { lat: 51.2965, lon: -0.3303, name: "Leatherhead" };
const BOX_HILL = { lat: 51.2556, lon: -0.3106, name: "Box Hill" };
const KENT = "europe/great-britain/england/kent";

/** The status of a service that builds with heights, as this Outpost's own does. */
const sidecarStatus = (overrides: Record<string, unknown> = {}) => anySidecarStatus({ heights: true, ...overrides });

const timings = { ...streetsTimings };
const heights = { ...streetsHeights };
beforeAll(() => {
  Object.assign(streetsTimings, { followEveryMs: 25, takeWithinMs: 600, stopWithinMs: 300, lostAfterMs: 300, busyEveryMs: 25 });
});
afterAll(() => {
  Object.assign(streetsTimings, timings);
  Object.assign(streetsHeights, heights);
});

/** Ground rising 4% to the south of Leatherhead, towards Box Hill, from 50 m. */
const [, startY] = worldOf(LEATHERHEAD.lat, LEATHERHEAD.lon);
const metresPerWorld = 40_075_016.7 * Math.cos((51.28 * Math.PI) / 180);
const ground: Ground = (_x, y) => Math.max(0, 50 + 0.04 * (y - startY) * metresPerWorld);
const BOX: [number, number, number, number] = [-0.4, 51.22, -0.26, 51.33];

describe("the words for hills in a build", () => {
  it("say what the heights are made from and what they take, or that there is no terrain and what to do", () => {
    const none = hillsEstimate(null);
    expect(none).toMatchObject({ included: false, squares: 0, bytes: 0 });
    expect(none.line).toBe(
      "Hills are not in this build: no hills and heights are installed for this area, so routes are chosen as if the ground were flat. Add hills and heights for the place first, then build, to have them.",
    );
    const some = hillsEstimate({
      cells: new Array(80).fill({ lat: 51, lon: -1 }),
      archives: [],
      terrain: ["Great Britain (terrain)"],
      bytes: 80 * HGT_BYTES,
      minutes: 16,
      key: "k",
    });
    expect(some).toMatchObject({ included: true, squares: 80, minutes: 16, terrain: ["Great Britain (terrain)"] });
    expect(some.line).toBe(
      "Hills are in this build: heights are made first from “Great Britain (terrain)”, with nothing downloaded, so that routes prefer gentler ways. They need up to 2.1 GB more room where the build works, freed afterwards.",
    );
  });

  it("guess the time to make the heights from what a Raspberry Pi 5 took", () => {
    // 22 Dec 2026: the United Kingdom's 132 squares planned were made in about 6 min 50 s (the screen had said 27 minutes).
    expect(heightsMinutes(132)).toBe(7);
    expect(heightsMinutes(1)).toBe(1);
    expect(heightsMinutes(140)).toBe(8);
  });

  it("ask the streets service to mind the hills only where the streets have heights, and never for a drive", () => {
    expect(USE_HILLS).toEqual({ pedestrian: 0.5, bicycle: 0.5 });
    expect(costingOptions("pedestrian", true)).toEqual({ use_ferry: 0, use_hills: 0.5 });
    expect(costingOptions("bicycle", true)).toEqual({ use_ferry: 0, use_hills: 0.5 });
    expect(costingOptions("auto", true)).toEqual({ use_ferry: 0 });
    expect(costingOptions("pedestrian", false)).toEqual({ use_ferry: 0 });
    expect(costingOptions("bicycle", false)).toEqual({ use_ferry: 0 });
  });

  it("say on a route how its way was chosen, and on Offline maps whether hills are in the build", () => {
    const hills = { coverage: "terrain" } as never;
    // Built without heights, no terrain: as it always was, one sentence.
    expect(hillsWarnings("walk", null, false, false)).toEqual([
      "No terrain on this Outpost, so hills aren't counted: the time is at a steady walking pace on the flat, with no stops.",
    ]);
    // Terrain added after the build: the time counts the hills, the way does not.
    expect(hillsWarnings("walk", hills, true, false)).toEqual([
      "The time counts the hills over the installed terrain (Tobler's hiking function), but no stops or rests.",
      "The way itself was chosen as if the ground were flat: hills are not in the walking and cycling built here. Build it again on Offline maps to have them.",
    ]);
    // Built with heights.
    expect(hillsWarnings("walk", hills, true, true)).toEqual([
      "The time counts the hills over the installed terrain (Tobler's hiking function), but no stops or rests.",
      "The way was chosen with the hills in mind: a gentler way is taken where it costs little.",
    ]);
    expect(hillsWarnings("cycle", hills, true, true)).toEqual([
      "The time counts the hills, from the heights walking and cycling were built with, but no stops.",
      "The way was chosen with the hills in mind: a gentler way is taken where it costs little.",
    ]);
    const tileset = { hills: null } as never;
    expect(hillsBuildNote(tileset, false)).toBe(
      "Hills are not in this build: walks and rides are chosen as if the ground were flat. Add hills and heights for the place, then build walking and cycling again, to have them.",
    );
    expect(hillsBuildNote(tileset, true)).toBe(
      "Hills are not in this build: walks and rides are chosen as if the ground were flat. Hills and heights are installed now: build walking and cycling again to have them.",
    );
    expect(hillsBuildNote({ hills: { terrain: ["Surrey hills"], squares: 1 } } as never, true)).toBe(
      "Hills are in this build: walks and rides prefer gentler ways, from the heights of “Surrey hills” when it was built.",
    );
  });
});

describe("a build where terrain is installed", () => {
  let app: TestApp;
  let standIn: ValhallaStandIn;
  let dir: string;
  beforeAll(async () => {
    standIn = await createValhallaStandIn();
    dir = tempDir("outpost-valhalla-hills-");
    writeSidecarStatus(dir, sidecarStatus());
    app = await createTestApp({ OUTPOST_VALHALLA_URL: standIn.url, OUTPOST_VALHALLA_DIR: dir });
    const location = app.ctx.services.storage.getDefault();
    fs.mkdirSync(path.join(location.path, "collections/country-files"), { recursive: true });
    fs.writeFileSync(path.join(location.path, "collections/country-files/kent.osm.pbf"), Buffer.alloc(16));
    await app.ctx.services.collections.create({
      kind: "extract",
      title: "Country file: Kent",
      locationId: location.id,
      relPath: "collections/country-files/kent.osm.pbf",
      sizeBytes: 54_460_111,
      version: "2026-11-22",
      meta: {
        countryFile: {
          regionId: KENT,
          name: "Kent",
          country: "GB",
          dataDate: "2026-11-22",
          fileName: "kent.osm.pbf",
          sourceUrl: "http://stand-in/",
          md5: null,
        },
      },
    } as never);
  });
  afterAll(async () => {
    await app.close();
    await standIn.close();
  });

  const status = async () => (await app.api("GET", "/api/streets/status")).body as StreetsStatusResponse;
  const estimate = async () => (await app.api("POST", "/api/streets/tiles/estimate", { regions: [KENT] })).body as StreetsEstimate;
  const requestFile = () => path.join(dir, "request.json");
  const streetsRow = async () =>
    ((await app.api("GET", "/api/maps/data")).body as MapDataResponse).countries
      .find((c) => c.country === "GB")!
      .rows.flatMap((row) => row.items)
      .find((item) => item.key === "streets:current")!;
  const lastSent = (pathName: string) => standIn.requests.filter((r) => r.path === pathName).at(-1)!.body as Record<string, never>;
  /** Plays the service taking the request and finishing the build, with or without hills in what it built. */
  async function finish(jobId: string, hills: { terrain: string[]; squares: number } | null) {
    fs.renameSync(requestFile(), path.join(dir, "last-request.json"));
    writeSidecarStatus(
      dir,
      sidecarStatus({ state: "ready", id: jobId, name: "Kent", finishedAt: Date.now(), current: { ...GB_TILESET, name: "Kent", hills } }),
    );
    await app.ctx.jobs.whenIdle();
    expect(app.ctx.jobs.get(jobId)!.error).toBeNull();
    expect(app.ctx.jobs.get(jobId)!.state).toBe("succeeded");
  }

  it("without terrain builds as it always did, and says hills are not in it", async () => {
    const before = await estimate();
    expect(before.hills).toMatchObject({ included: false, squares: 0 });
    expect(before.warnings.at(-1)).toMatch(/^Hills are not in this build: no hills and heights are installed for this area/);
    const { body } = await app.api("POST", "/api/streets/tiles", { regions: [KENT] });
    await waitFor(() => fs.existsSync(requestFile()), "the streets service's side", 5_000);
    const request = JSON.parse(fs.readFileSync(requestFile(), "utf8"));
    // Exactly what was asked before hills: nothing of heights.
    expect(Object.keys(request).sort()).toEqual(["extracts", "id", "name", "regions"]);
    expect(fs.existsSync(path.join(dir, "elevation"))).toBe(false);
    await finish(body.jobId, null);
    const s = await status();
    expect(s.tileset!.hills).toBeNull();
    expect(s.tileset!.hillsNote).toMatch(
      /^Hills are not in this build: .* Add hills and heights for the place, then build walking and cycling again/,
    );
    expect((await streetsRow()).note).toBe(s.tileset!.hillsNote);
    // Routes and areas are asked for as before.
    await app.api("POST", "/api/streets/route", { points: [LEATHERHEAD, BOX_HILL], mode: "walk" });
    expect(lastSent("/route").costing_options).toEqual({ pedestrian: { use_ferry: 0 } });
  });

  it("says, once terrain is added, that building again would add the hills", async () => {
    const archive = buildArchive({
      tiles: groundTiles(ground, { minZoom: 12, maxZoom: 12, bbox: BOX, size: 256 }),
      bounds: BOX,
      tileType: TileType.Png,
      tileCompression: Compression.None,
    });
    const location = app.ctx.services.storage.getDefault();
    fs.mkdirSync(path.join(location.path, "imports"), { recursive: true });
    fs.writeFileSync(path.join(location.path, "imports/hills.pmtiles"), archive.bytes);
    const imported = await app.api("POST", "/api/maps/import", {
      locationId: location.id,
      relPath: "imports/hills.pmtiles",
      name: "Surrey hills",
      tileType: "terrain",
    });
    expect(imported.status).toBe(200);
    expect((await status()).tileset!.hillsNote).toMatch(
      /Hills and heights are installed now: build walking and cycling again to have them\.$/,
    );
    const walk = (await app.api("POST", "/api/streets/route", { points: [LEATHERHEAD, BOX_HILL], mode: "walk" }))
      .body as StreetsRouteResult;
    // As before the build knew of hills: the time is put right over the terrain, and the way is said to be the flat one.
    expect(walk.hills).toMatchObject({ coverage: "terrain", chosenWithHills: false });
    expect(walk.warnings).toContain(
      "The way itself was chosen as if the ground were flat: hills are not in the walking and cycling built here. Build it again on Offline maps to have them.",
    );
    expect(lastSent("/route").costing_options).toEqual({ pedestrian: { use_ferry: 0 } });
    const said = await estimate();
    // Kent's file here says nothing of its area, so its country's box is used: the terrain is all in one square of it.
    expect(said.hills).toMatchObject({ included: true, squares: 1, bytes: HGT_BYTES, terrain: ["Surrey hills"] });
    expect(said.warnings.at(-1)).toMatch(/^Hills are in this build: heights are made first from “Surrey hills”, with nothing downloaded/);
    // One time for the whole build, the heights counted in it, and none in the hills' line (outpost-dz4h).
    expect(said.warnings[0]).toBe(timeWarning(said.minutes, said.hills!.minutes));
    expect(said.warnings[0]).toMatch(/with the hills' heights made first \(a guess until it is timed\)/);
    expect(said.warnings.filter((line) => /\bminutes?\b|\bhours?\b/.test(line))).toHaveLength(1);
  });

  it("says in words when there is no room for the heights, and leaves nothing behind", async () => {
    streetsHeights.freeBytes = async () => 20_000_000;
    const { body } = await app.api("POST", "/api/streets/tiles", { regions: [KENT] });
    await app.ctx.jobs.whenIdle();
    streetsHeights.freeBytes = heights.freeBytes;
    const job = app.ctx.jobs.get(body.jobId)!;
    expect(job.state).toBe("failed");
    expect(job.error).toBe(
      "Not enough free space on the streets' own disk (the valhalla-tiles volume): the heights for hills need up to 25.9 MB and the build about 48 bytes more, and 20.0 MB is free. The walking and cycling in use are as they were. Free some space there, or choose another disk under Where it works, then try again.",
    );
    expect(fs.existsSync(requestFile())).toBe(false);
    expect(fs.existsSync(path.join(dir, "elevation"))).toBe(false);
    await app.api("POST", `/api/streets/builds/${body.jobId}/dismiss`);
  });

  it("stops making the heights when the task is cancelled, asks nothing of the service and removes them", async () => {
    let started = false;
    streetsHeights.make = (request, options) =>
      new Promise((_resolve, reject) => {
        fs.mkdirSync(path.join(request.dir, "N51"), { recursive: true });
        fs.writeFileSync(path.join(request.dir, "N51", "N51W001.hgt.part"), "half");
        started = true;
        options.signal?.addEventListener("abort", () => reject(options.signal?.reason));
      });
    const { body } = await app.api("POST", "/api/streets/tiles", { regions: [KENT] });
    await waitFor(() => started, "the heights to be started", 5_000);
    // Shown as building, at its first step, not as waiting.
    expect((await status()).build).toMatchObject({
      jobId: body.jobId,
      state: "building",
      stage: "heights",
      stageLabel: "Making heights from the terrain",
      step: { at: 1, of: 5 },
      message: "Making heights from the terrain: 0 of 1 square",
    });
    app.ctx.jobs.cancel(body.jobId);
    await app.ctx.jobs.whenIdle();
    streetsHeights.make = heights.make;
    expect(app.ctx.jobs.get(body.jobId)!.state).toBe("cancelled");
    expect(fs.existsSync(requestFile())).toBe(false);
    expect(fs.existsSync(path.join(dir, "cancel"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "elevation"))).toBe(false);
  });

  it("makes the heights from the terrain, in the work folder, then asks the service to build with them", async () => {
    const location = app.ctx.services.storage.getDefault();
    const { body } = await app.api("POST", "/api/streets/tiles", { regions: [KENT], workLocationId: location.id });
    const jobId = body.jobId as string;
    await waitFor(() => fs.existsSync(requestFile()), "the heights and the request", 60_000);
    const request = JSON.parse(fs.readFileSync(requestFile(), "utf8"));
    const work = path.join(location.path, "outpost-streets-work");
    expect(request).toMatchObject({ id: jobId, name: "Kent", work, elevation: "work", hills: { terrain: ["Surrey hills"], squares: 1 } });
    // One square, as Valhalla reads it, holding the ground the terrain has; nothing else in the folder but the marker.
    const made = path.join(work, "elevation");
    expect(fs.readdirSync(made).sort()).toEqual(["N51", "heights.json"]);
    expect(fs.readdirSync(path.join(made, "N51"))).toEqual(["N51W001.hgt"]);
    const file = fs.readFileSync(path.join(made, "N51/N51W001.hgt"));
    expect(file.length).toBe(HGT_BYTES);
    for (const at of [LEATHERHEAD, BOX_HILL, { lat: 51.28, lon: -0.35 }]) {
      expect(Math.abs(readHgt(file, { lat: 51, lon: -1 }, at.lat, at.lon)! - ground(...worldOf(at.lat, at.lon)))).toBeLessThan(3);
    }
    // Box Hill is 4.5 km south and 180 m up; outside the terrain's box nothing is made up.
    expect(
      readHgt(file, { lat: 51, lon: -1 }, BOX_HILL.lat, BOX_HILL.lon)! -
        readHgt(file, { lat: 51, lon: -1 }, LEATHERHEAD.lat, LEATHERHEAD.lon)!,
    ).toBeGreaterThan(150);
    expect(readHgt(file, { lat: 51, lon: -1 }, 51.8, -0.9)).toBeNull();
    expect(JSON.parse(fs.readFileSync(path.join(made, "heights.json"), "utf8"))).toMatchObject({
      written: ["N51/N51W001.hgt"],
      skipped: 0,
    });

    // The service builds: the steps are counted with the heights as the first.
    fs.renameSync(requestFile(), path.join(dir, "last-request.json"));
    const startedAt = Date.now();
    writeSidecarStatus(dir, sidecarStatus({ state: "building", id: jobId, name: "Kent", stage: "tiles", startedAt }));
    await waitFor(() => app.ctx.jobs.get(jobId)?.progressMessage?.startsWith("Building walking and cycling") === true, "the build", 10_000);
    expect((await status()).build).toMatchObject({ jobId, state: "building", stage: "tiles", step: { at: 3, of: 5 } });
    // It removes the heights as its build ends (the real one does; Outpost removes what is left when its task ends).
    writeSidecarStatus(
      dir,
      sidecarStatus({
        state: "ready",
        id: jobId,
        name: "Kent",
        startedAt,
        finishedAt: Date.now(),
        current: { ...GB_TILESET, name: "Kent", hills: { terrain: ["Surrey hills"], squares: 1 } },
      }),
    );
    await app.ctx.jobs.whenIdle();
    expect(app.ctx.jobs.get(jobId)!.error).toBeNull();
    expect(app.ctx.jobs.get(jobId)!.state).toBe("succeeded");
    expect(fs.existsSync(made)).toBe(false);
    // The terrain itself is as it was.
    expect(fs.existsSync(path.join(location.path, "imports/hills.pmtiles"))).toBe(true);
  }, 90_000);

  it("makes no heights for a service older than this Outpost, and says to rebuild it", async () => {
    // A service from before heights: its status does not say it builds with them.
    writeSidecarStatus(dir, anySidecarStatus({ current: { ...GB_TILESET, name: "Kent" } }));
    const said = await estimate();
    expect(said.hills).toMatchObject({ included: false, squares: 0 });
    expect(said.warnings.at(-1)).toBe(
      "Hills are not in this build: the walking and cycling service on this device is older than Outpost and cannot use heights. Rebuild and restart it (with Docker: “docker compose --profile routes up -d --build valhalla”), then build, to have them.",
    );
    expect((await status()).tileset!.hillsNote).toMatch(
      /Hills and heights are installed now, but the walking and cycling service on this device is older than Outpost/,
    );
    const { body } = await app.api("POST", "/api/streets/tiles", { regions: [KENT] });
    await waitFor(() => fs.existsSync(requestFile()), "the streets service's side", 5_000);
    expect(Object.keys(JSON.parse(fs.readFileSync(requestFile(), "utf8"))).sort()).toEqual(["extracts", "id", "name", "regions"]);
    expect(fs.existsSync(path.join(dir, "elevation"))).toBe(false);
    // Put back as the build with hills left it, from a service that knows of heights.
    await finish(body.jobId, { terrain: ["Surrey hills"], squares: 1 });
  });

  it("then says hills are in the build, asks for ways that mind them, and does not slow a ride twice", async () => {
    const s = await status();
    expect(s.tileset!.hills).toEqual({ terrain: ["Surrey hills"], squares: 1 });
    expect(s.tileset!.hillsNote).toBe(
      "Hills are in this build: walks and rides prefer gentler ways, from the heights of “Surrey hills” when it was built.",
    );
    expect((await streetsRow()).note).toBe(s.tileset!.hillsNote);

    const walk = (await app.api("POST", "/api/streets/route", { points: [LEATHERHEAD, BOX_HILL], mode: "walk" }))
      .body as StreetsRouteResult;
    expect(lastSent("/route").costing_options).toEqual({ pedestrian: { use_ferry: 0, use_hills: 0.5 } });
    expect(walk.hills).toMatchObject({ coverage: "terrain", chosenWithHills: true });
    // A walk's time from the service is as on the flat, and is still put right over the terrain.
    expect(walk.hills!.flatDurationS).toBeGreaterThan(0);
    expect(walk.summary.durationS).toBeGreaterThan(walk.hills!.flatDurationS! * 1.05);
    expect(walk.hills!.climbM).toBeGreaterThan(150);
    expect(walk.warnings).toContain("The way was chosen with the hills in mind: a gentler way is taken where it costs little.");

    const ride = (await app.api("POST", "/api/streets/route", { points: [LEATHERHEAD, BOX_HILL], mode: "cycle" }))
      .body as StreetsRouteResult;
    const sent = lastSent("/route");
    expect(sent.costing_options).toEqual({ bicycle: { use_ferry: 0, use_hills: 0.5 } });
    // A ride's time from the service already counts the hills: kept to the second, with the climb still read here.
    const recorded = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/streets/cycle.json"), "utf8"));
    expect(ride.summary.durationS).toBe(ride.streets!.lines.reduce((sum, line) => sum + line.durationS, 0));
    expect(Math.abs(ride.summary.durationS - recorded.trip.summary.time)).toBeLessThanOrEqual(ride.streets!.lines.length);
    expect(ride.hills).toMatchObject({ flatDurationS: null, chosenWithHills: true });
    expect(ride.hills!.climbM).toBeGreaterThan(150);
    expect(ride.warnings).toContain("The time counts the hills, from the heights walking and cycling were built with, but no stops.");
    expect(ride.warnings).not.toContain("The time counts the hills over the installed terrain, but no stops.");

    const reach = (await app.api("POST", "/api/streets/reach", { point: LEATHERHEAD, mode: "cycle", minutes: [30] }))
      .body as StreetsReachResult;
    expect(lastSent("/isochrone").costing_options).toEqual({ bicycle: { use_ferry: 0, use_hills: 0.5 } });
    expect(reach.note).toBe("A steady pace with no stops, slower uphill and faster down: real rides take longer.");
    await app.api("POST", "/api/streets/reach", { point: LEATHERHEAD, mode: "drive", minutes: [15] });
    expect(lastSent("/isochrone").costing_options).toEqual({ auto: { use_ferry: 0 } });
  });
});
