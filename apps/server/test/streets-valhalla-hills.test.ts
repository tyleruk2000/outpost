/**
 * Hills in a walking and cycling build against a real streets service: the sidecar image
 * (docker/valhalla, `outpost-valhalla:local` unless OUTPOST_TEST_VALHALLA_IMAGE says otherwise)
 * started here with Docker, building twice from a made-up village round a made-up hill: once with
 * no terrain installed (as every build was before), once with terrain installed, so that Outpost
 * makes heights from it and the service builds with them. Nothing reaches the internet: the image
 * must already be built (`docker build -t outpost-valhalla:local docker/valhalla`), the streets
 * and the ground are made here, and the service's configuration is read to see that it names
 * nowhere to fetch heights from.
 *
 * The ground: flat at 20 m but for one hill 200 m high, about 2 km across west to east and
 * narrower north to south, at 53.40° N, 3.60° W. The streets: Hill Road straight over the top
 * from West End to East End (5.3 km, up to 17% steep), with a short lane off it every 660 m, and
 * Valley Road round the south of the hill (5.8 km, nearly flat).
 *
 * What it settles, and prints as a table to copy into docs/development/street-routes-measurements.md:
 *  - built without heights, a walk and a ride go straight over the hill (the shorter way);
 *    built with heights and asked with `use_hills`, they go round it;
 *  - whether the service's own time counts the hills (client.ts, VALHALLA_TIMES_HILLS): the same
 *    walk and ride up to the top, asked of both builds;
 *  - the walk on streets beside Outpost's own walk over the terrain (the walking reach).
 *
 * Off unless OUTPOST_TEST_VALHALLA=1 (it needs Docker, and takes a few minutes), and not run as
 * root (streets-valhalla.test.ts covers Outpost and the service as different users).
 *
 *   OUTPOST_TEST_VALHALLA=1 pnpm --filter @outpost/server exec vitest run test/streets-valhalla-hills.test.ts
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { StreetsEstimate, StreetsRouteResult, StreetsStatusResponse, WalkReach } from "@outpost/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Compression, TileType } from "../src/modules/maps/pmtiles/header.ts";
import { USE_HILLS, VALHALLA_TIMES_HILLS } from "../src/modules/streets/client.ts";
import { waitFor } from "./fixtures/downloads/file-server.ts";
import { buildPbf, type PbfNode, type PbfWay } from "./fixtures/layers/builders.ts";
import { buildArchive } from "./fixtures/maps/archive.ts";
import { type Ground, groundTiles, positionOf } from "./fixtures/maps/terrain.ts";
import { freePort } from "./free-port.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const enabled = process.env.OUTPOST_TEST_VALHALLA === "1" && process.getuid?.() !== 0;
const IMAGE = process.env.OUTPOST_TEST_VALHALLA_IMAGE ?? "outpost-valhalla:local";

const LAT = 53.4;
const WEST = { lat: LAT, lon: -3.64, name: "West End" };
const EAST = { lat: LAT, lon: -3.56, name: "East End" };
const TOP = { lat: LAT, lon: -3.6, name: "Hill Top" };
const hill: Ground = (worldX, worldY) => {
  const { lat, lon } = positionOf(worldX, worldY);
  return 20 + 200 * Math.exp(-(((lon + 3.6) / 0.015) ** 2) - ((lat - LAT) / 0.006) ** 2);
};
const TERRAIN_BOX: [number, number, number, number] = [-3.7, 53.34, -3.5, 53.46];

/** The village: Hill Road over the top in eight stretches, each ending at a lane; Valley Road round the south. */
function village(): Buffer {
  const nodes: PbfNode[] = [];
  const ways: PbfWay[] = [];
  const street = (name: string) => ({ highway: "residential", name });
  // Hill Road: nodes 1 to 9, every 0.01° of longitude; a lane north from each but the ends.
  for (let index = 0; index < 9; index += 1) {
    nodes.push({ id: 1 + index, lat: LAT, lon: -3.64 + index * 0.01 });
    if (index > 0) ways.push({ id: 100 + index, refs: [index, index + 1], tags: street("Hill Road") });
    if (index > 0 && index < 8) {
      nodes.push({ id: 20 + index, lat: LAT + 0.001, lon: -3.64 + index * 0.01 });
      ways.push({ id: 200 + index, refs: [1 + index, 20 + index], tags: street(`Lane ${index}`) });
    }
  }
  // Valley Road: from West End south-east to the foot of the hill, 1.1 km south of the top, and back up to East End.
  nodes.push({ id: 31, lat: 53.395, lon: -3.62 }, { id: 32, lat: 53.39, lon: -3.6 }, { id: 33, lat: 53.395, lon: -3.58 });
  ways.push({ id: 300, refs: [1, 31, 32, 33, 9], tags: street("Valley Road") });
  return buildPbf({
    nodes: nodes.sort((a, b) => a.id - b.id),
    ways: ways.sort((a, b) => a.id - b.id),
    relations: [],
    timestamp: Date.parse("2026-12-01T21:00:00Z") / 1000,
    // As Geofabrik's files say what they cover: the heights are made for the squares of this box, not the country's.
    bbox: [-3.7, 53.3, -3.5, 53.5],
  });
}

describe.skipIf(!enabled)("a real streets service, built without and with hills", () => {
  let app: TestApp;
  let dir: string;
  let container = "";
  let port = 0;
  const measured: Array<[what: string, value: string]> = [];
  const note = (what: string, value: string) => measured.push([what, value]);

  beforeAll(async () => {
    dir = fs.realpathSync(tempDir("outpost-valhalla-hills-"));
    const tiles = path.join(dir, "tiles");
    fs.mkdirSync(path.join(dir, "storage"), { recursive: true });
    port = await freePort();
    const name = `outpost-hills-check-${port}`;
    execFileSync("docker", [
      "run",
      "-d",
      "--rm",
      "--name",
      name,
      "-e",
      `OUTPOST_UID=${process.getuid?.() ?? 1000}`,
      "-e",
      `OUTPOST_GID=${process.getgid?.() ?? 1000}`,
      "-e",
      "VALHALLA_HOME=/tiles",
      "-e",
      "VALHALLA_MIN_AVAILABLE_MB=200",
      "-p",
      `127.0.0.1:${port}:8002`,
      "-v",
      `${tiles}:/tiles`,
      "-v",
      `${dir}:${dir}`,
      IMAGE,
      "serve",
    ]);
    container = name;
    await waitFor(() => fs.existsSync(path.join(tiles, "status.json")), "the streets service to start", 30_000);
    app = await createTestApp(
      { OUTPOST_VALHALLA_URL: `http://127.0.0.1:${port}`, OUTPOST_VALHALLA_DIR: tiles, OUTPOST_STORAGE_ROOTS: path.join(dir, "storage") },
      dir,
    );
    const location = app.ctx.services.storage.getDefault();
    const relPath = "collections/country-files/hill-village.osm.pbf";
    fs.mkdirSync(path.join(location.path, "collections/country-files"), { recursive: true });
    fs.writeFileSync(path.join(location.path, relPath), village());
    await app.ctx.services.collections.create({
      kind: "extract",
      title: "Country file: Hill village",
      locationId: location.id,
      relPath,
      sizeBytes: fs.statSync(path.join(location.path, relPath)).size,
      meta: {
        countryFile: {
          regionId: "europe/great-britain/wales",
          name: "Hill village",
          country: "GB",
          dataDate: "2026-12-01",
          fileName: "hill-village.osm.pbf",
          sourceUrl: "http://stand-in/",
          md5: null,
        },
      },
    } as never);
  }, 60_000);

  afterAll(async () => {
    if (measured.length > 0) {
      const width = Math.max(...measured.map(([what]) => what.length));
      console.info(
        `\nHills in a build, against Valhalla (${IMAGE}):\n${measured.map(([what, value]) => `  ${what.padEnd(width)}  ${value}`).join("\n")}\n`,
      );
    }
    await app?.close();
    if (container) {
      try {
        execFileSync("docker", ["exec", container, "sh", "-c", "rm -rf /tiles/* /tiles/.[!.]*"], { stdio: "ignore" });
      } catch {
        // A service that has stopped leaves its files for the run's own clean-up.
      }
      execFileSync("docker", ["rm", "-f", container], { stdio: "ignore" });
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const status = async () => (await app.api("GET", "/api/streets/status")).body as StreetsStatusResponse;
  const route = async (from: typeof WEST, to: typeof WEST, mode: "walk" | "cycle") => {
    const { status: code, body } = await app.api("POST", "/api/streets/route", { points: [from, to], mode });
    expect(code).toBe(200);
    return body as StreetsRouteResult;
  };
  /** The service's own answer, as it gives it: its time and length, with the options Outpost would send. */
  async function raw(from: typeof WEST, to: typeof WEST, costing: "pedestrian" | "bicycle", hills: boolean) {
    const response = await fetch(`http://127.0.0.1:${port}/route`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        locations: [from, to].map((p) => ({ lat: p.lat, lon: p.lon, type: "break" })),
        costing,
        costing_options: { [costing]: { use_ferry: 0, ...(hills ? { use_hills: USE_HILLS[costing] } : {}) } },
        units: "kilometers",
      }),
    });
    expect(response.status).toBe(200);
    const { trip } = (await response.json()) as { trip: { summary: { time: number; length: number } } };
    return { seconds: trip.summary.time, km: trip.summary.length };
  }
  async function build() {
    const location = app.ctx.services.storage.getDefault();
    const began = Date.now();
    const { status: code, body } = await app.api("POST", "/api/streets/tiles", {
      regions: ["europe/great-britain/wales"],
      workLocationId: location.id,
    });
    expect(code).toBe(200);
    await waitFor(() => ["succeeded", "failed"].includes(app.ctx.jobs.get(body.jobId)?.state ?? ""), "the build", 240_000);
    expect(app.ctx.jobs.get(body.jobId)!.error).toBeNull();
    await waitFor(async () => (await status()).state === "ready", "the streets to be served", 30_000);
    // Nothing of the build is left on the storage location: its working files and its heights are gone.
    expect(fs.existsSync(path.join(location.path, "outpost-streets-work", "build"))).toBe(false);
    expect(fs.existsSync(path.join(location.path, "outpost-streets-work", "elevation"))).toBe(false);
    return Date.now() - began;
  }
  const config = () =>
    JSON.parse(execFileSync("docker", ["exec", container, "cat", "/tiles/current/valhalla.json"]).toString()) as {
      additional_data?: Record<string, unknown>;
    };

  const flat: Record<string, { seconds: number; km: number }> = {};

  it("built with no terrain, goes straight over the hill, and says hills are not in the build", async () => {
    const estimate = (await app.api("POST", "/api/streets/tiles/estimate", { regions: ["europe/great-britain/wales"] }))
      .body as StreetsEstimate;
    expect(estimate.hills).toMatchObject({ included: false });
    note("build without heights", `${((await build()) / 1000).toFixed(0)} s`);
    const s = await status();
    expect(s.tileset!.hills).toBeNull();
    expect(s.tileset!.hillsNote).toMatch(/^Hills are not in this build/);
    const walk = await route(WEST, EAST, "walk");
    // Hill Road: 5.3 km. Valley Road would be 5.8 km.
    expect(walk.summary.distanceM).toBeGreaterThan(5_200);
    expect(walk.summary.distanceM).toBeLessThan(5_500);
    expect(walk.streets!.lines.map((line) => line.text).join(" ")).toMatch(/Hill Road/);
    expect(walk.hills).toBeNull();
    note(
      "flat build, walk West End to East End",
      `${(walk.summary.distanceM / 1000).toFixed(2)} km, ${Math.round(walk.summary.durationS / 60)} min, over Hill Road`,
    );
    for (const costing of ["pedestrian", "bicycle"] as const) {
      flat[`${costing} up`] = await raw(WEST, TOP, costing, false);
      flat[`${costing} over`] = await raw(WEST, EAST, costing, false);
    }
    expect(JSON.stringify(config().additional_data ?? {})).not.toMatch(/https?:/);
  }, 300_000);

  it("built with terrain installed, makes its heights from it and goes round the hill", async () => {
    const archive = buildArchive({
      tiles: groundTiles(hill, { minZoom: 12, maxZoom: 12, bbox: TERRAIN_BOX, size: 256 }),
      bounds: TERRAIN_BOX,
      tileType: TileType.Png,
      tileCompression: Compression.None,
    });
    const location = app.ctx.services.storage.getDefault();
    fs.mkdirSync(path.join(location.path, "imports"), { recursive: true });
    fs.writeFileSync(path.join(location.path, "imports/hill.pmtiles"), archive.bytes);
    const imported = await app.api("POST", "/api/maps/import", {
      locationId: location.id,
      relPath: "imports/hill.pmtiles",
      name: "Hill (terrain)",
      tileType: "terrain",
    });
    expect(imported.status).toBe(200);
    // Terrain added after the build: the time counts the hill, the way does not, and the screen says to build again.
    expect((await status()).tileset!.hillsNote).toMatch(/Hills and heights are installed now: build walking and cycling again/);
    const before = await route(WEST, EAST, "walk");
    expect(before.hills!.climbM).toBeGreaterThan(150);
    expect(before.warnings.join(" ")).toMatch(/chosen as if the ground were flat/);
    note(
      "flat build with terrain added, walk",
      `${Math.round(before.summary.durationS / 60)} min re-timed (${Math.round(before.hills!.flatDurationS! / 60)} on the flat), climb ${before.hills!.climbM} m`,
    );

    const estimate = (await app.api("POST", "/api/streets/tiles/estimate", { regions: ["europe/great-britain/wales"] }))
      .body as StreetsEstimate;
    expect(estimate.hills).toMatchObject({ included: true, squares: 1, terrain: ["Hill (terrain)"] });
    note("build with heights (one square made first)", `${((await build()) / 1000).toFixed(0)} s`);
    const s = await status();
    expect(s.tileset!.hills).toEqual({ terrain: ["Hill (terrain)"], squares: 1 });
    expect(s.tileset!.hillsNote).toMatch(/^Hills are in this build/);
    // Served with no heights folder, and nowhere named to fetch any from.
    const served = config().additional_data ?? {};
    expect(served.elevation ?? "").toBe("");
    expect(JSON.stringify(served)).not.toMatch(/https?:/);

    for (const mode of ["walk", "cycle"] as const) {
      const round = await route(WEST, EAST, mode);
      note(
        `hills build, ${mode} West End to East End`,
        `${(round.summary.distanceM / 1000).toFixed(2)} km, ${Math.round(round.summary.durationS / 60)} min, climb ${round.hills!.climbM} m, by ${/Valley Road/.test(round.streets!.lines.map((l) => l.text).join(" ")) ? "Valley Road" : "Hill Road"}`,
      );
      // Valley Road: 5.8 km, and a fraction of the climb.
      expect(round.streets!.lines.map((line) => line.text).join(" ")).toMatch(/Valley Road/);
      expect(round.summary.distanceM).toBeGreaterThan(5_600);
      expect(round.hills!.climbM).toBeLessThan(before.hills!.climbM / 3);
      expect(round.hills!.chosenWithHills).toBe(true);
      expect(round.warnings).toContain("The way was chosen with the hills in mind: a gentler way is taken where it costs little.");
    }
  }, 300_000);

  it("the service's own time counts the hills for a ride and not for a walk, as Outpost takes it", async () => {
    // Up Hill Road to the top, the only sensible way there in either build: 2.65 km, 200 m up.
    for (const [costing, mode] of [
      ["pedestrian", "walk"],
      ["bicycle", "cycle"],
    ] as const) {
      const now = await raw(WEST, TOP, costing, true);
      const was = flat[`${costing} up`]!;
      expect(Math.abs(now.km - was.km)).toBeLessThan(0.05);
      const ratio = now.seconds / was.seconds;
      note(
        `${costing} up to the top, the service's own time`,
        `${was.seconds.toFixed(0)} s without heights, ${now.seconds.toFixed(0)} s with (×${ratio.toFixed(2)})`,
      );
      // If either fails, VALHALLA_TIMES_HILLS in client.ts is wrong for that way of travelling: put it right there.
      if (VALHALLA_TIMES_HILLS[mode]) expect(ratio).toBeGreaterThan(1.15);
      else expect(Math.abs(ratio - 1)).toBeLessThan(0.02);
    }
    const walk = await route(WEST, TOP, "walk");
    const ride = await route(WEST, TOP, "cycle");
    note("walk up to the top, as Outpost says it", `${Math.round(walk.summary.durationS / 60)} min, climb ${walk.hills!.climbM} m`);
    note("ride up to the top, as Outpost says it", `${Math.round(ride.summary.durationS / 60)} min, climb ${ride.hills!.climbM} m`);
    expect(walk.hills!.climbM).toBeGreaterThan(150);
    // A walk up 200 m in 2.65 km takes well over its 31 minutes on the flat, counted once.
    expect(walk.summary.durationS).toBeGreaterThan(walk.hills!.flatDurationS! * 1.2);
    expect(walk.summary.durationS).toBeLessThan(walk.hills!.flatDurationS! * 2.5);
    expect(ride.hills!.flatDurationS).toBeNull();
  }, 120_000);

  it("a walk up the hill on streets takes about what Outpost's own walk over the terrain does", async () => {
    const streets = await route(WEST, TOP, "walk");
    const { status: code, body } = await app.api("GET", `/api/maps/walk-reach?at=${WEST.lat},${WEST.lon}&minutes=240`);
    expect(code).toBe(200);
    const reach = body as WalkReach;
    expect(reach.coverage).not.toBe("none");
    const grid = Buffer.from(reach.minutesGrid, "base64");
    const half = (reach.size - 1) / 2;
    const metresPerDegree = (6_371_008.8 * Math.PI) / 180;
    const column = Math.round(half + ((TOP.lon - WEST.lon) * Math.cos((WEST.lat * Math.PI) / 180) * metresPerDegree) / reach.cellMeters);
    const row = Math.round(half - ((TOP.lat - WEST.lat) * metresPerDegree) / reach.cellMeters);
    const overTerrain = grid[row * reach.size + column]!;
    note(
      "walk West End to Hill Top",
      `${Math.round(streets.summary.durationS / 60)} min on streets (hills counted); ${overTerrain === 255 ? "not reached in 4 hours" : `${overTerrain} min`} by Outpost's walk over the terrain (${reach.paths ? "with paths" : "all off-path, at three fifths of the pace"})`,
    );
    expect(overTerrain).not.toBe(255);
    // The same hill by the same rule (Tobler's): the walk over open ground is slower (no path), but not out of all proportion.
    const onStreets = streets.summary.durationS / 60;
    expect(overTerrain).toBeGreaterThan(onStreets * 0.8);
    expect(overTerrain).toBeLessThan(onStreets * 2.5);
  }, 120_000);
});
