/**
 * Routes on a portable drive: a road network held at home, ticked, is copied into the drive's own data folder with
 * its record, so that the drive's Outpost plans a drive with no connection. Networks are built here from small
 * road files of the tests' own; nothing reaches the internet.
 */
import fs from "node:fs";
import path from "node:path";
import { FAT32_LIMIT, type RoadNetworksResponse } from "@outpost/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { driveFileSystem } from "../src/modules/portable/file-system.ts";
import { cachePath } from "../src/modules/portable/runtimes.ts";
import { franceNorth, greatBritain, LEATHERHEAD } from "./fixtures/roads/channel-trip.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function bundle(): string {
  const dir = tempDir("outpost-portable-roads-");
  fs.mkdirSync(path.join(dir, "server"), { recursive: true });
  fs.writeFileSync(path.join(dir, "server", "outpost.mjs"), "console.log('outpost')\n");
  return dir;
}

async function setup() {
  const app = await createTestApp({ OUTPOST_APP_DIR: bundle() });
  cleanups.push(() => app.close());
  const runtime = cachePath(app.ctx.config.dataDir, process.version, "linux-x64");
  fs.mkdirSync(path.dirname(runtime), { recursive: true });
  fs.writeFileSync(runtime, "runtime for linux-x64");
  // Two road networks at home, built as a person's own road files are.
  const location = app.ctx.services.storage.getDefault();
  fs.mkdirSync(path.join(location.path, "maps"), { recursive: true });
  for (const [name, body, country] of [
    ["gb", greatBritain(), "GB"],
    ["france-north", franceNorth(), "FR"],
  ] as const) {
    fs.writeFileSync(path.join(location.path, "maps", `${name}.osm.pbf`), body);
    const started = await app.api("POST", "/api/roads/networks", {
      locationId: location.id,
      relPath: `maps/${name}.osm.pbf`,
      name,
      country,
    });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
  }
  await app.ctx.jobs.whenIdle();
  const { networks } = (await app.api<RoadNetworksResponse>("GET", "/api/roads/networks")).body;
  const gb = networks.find((network) => network.name === "gb")!;
  const france = networks.find((network) => network.name === "france-north")!;
  expect(gb.available && france.available).toBe(true);
  const drive = path.join(app.dir, "storage", "usb", "Outpost");
  fs.mkdirSync(path.dirname(drive), { recursive: true });
  return { app, gb, france, drive };
}

const request = (drive: string, roadNetworkIds: string[], extra: Record<string, unknown> = {}) => ({
  targetPath: drive,
  platforms: ["linux-x64"],
  collectionIds: [],
  documents: "none",
  roadNetworkIds,
  ...extra,
});

async function build(app: TestApp, body: Record<string, unknown>) {
  const started = await app.api("POST", "/api/portable/build", body);
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  await app.ctx.jobs.whenIdle();
  return (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
}

function readDrive<T>(drive: string, read: (db: InstanceType<typeof Database>) => T): T {
  const db = new Database(path.join(drive, "data/outpost.db"), { readonly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

const networksOn = (drive: string) =>
  readDrive(drive, (db) => db.prepare("SELECT id, name, rel_path AS rel, extract FROM road_networks ORDER BY name").all()) as Array<{
    id: string;
    name: string;
    rel: string;
    extract: string;
  }>;

describe("routes on a portable drive", () => {
  it("takes none unless ticked, and copies a ticked network's file and record into the drive's data folder", async () => {
    const { app, gb, france, drive } = await setup();
    expect((await build(app, request(drive, []))).state).toBe("succeeded");
    expect(networksOn(drive)).toEqual([]);
    expect(fs.existsSync(path.join(drive, "data/roads"))).toBe(false);

    const plan = (await app.api("POST", "/api/portable/plan", request(drive, [gb.id], { replaceExisting: true }))).body;
    expect(plan.problems).toEqual([]);
    expect(plan.roads).toEqual([{ id: gb.id, name: "gb", bytes: gb.sizeBytes, alreadyOnDrive: false }]);
    const job = await build(app, request(drive, [gb.id], { replaceExisting: true }));
    expect(job.state, job.error).toBe("succeeded");

    const home = path.join(app.ctx.config.dataDir, "roads", `${gb.id}.roads`);
    expect(fs.readdirSync(path.join(drive, "data/roads"))).toEqual([`${gb.id}.roads`]);
    expect(fs.readFileSync(path.join(drive, "data/roads", `${gb.id}.roads`)).equals(fs.readFileSync(home))).toBe(true);
    // Its record alone, and the source file it was built from (which stays at home) not recorded as kept.
    const rows = networksOn(drive);
    expect(rows.map((row) => [row.id, row.name, row.rel])).toEqual([[gb.id, "gb", `roads/${gb.id}.roads`]]);
    expect(JSON.parse(rows[0]!.extract)).toMatchObject({ kept: false, locationId: null, relPath: null, collectionId: null });
    expect(rows.some((row) => row.id === france.id)).toBe(false);
    // Home's own are as they were.
    expect(
      (await app.api<RoadNetworksResponse>("GET", "/api/roads/networks")).body.networks.map((n) => [n.name, n.available, n.extract.kept]),
    ).toEqual([
      ["france-north", true, true],
      ["gb", true, true],
    ]);
  });

  it("plans a drive from the drive's own Outpost", async () => {
    const { app, gb, drive } = await setup();
    expect((await build(app, request(drive, [gb.id]))).state).toBe("succeeded");
    const { buildApp } = await import("../src/app.ts");
    const { loadConfig } = await import("../src/config.ts");
    const portable = await buildApp(
      loadConfig({
        NODE_ENV: "test",
        OUTPOST_PORTABLE: "true",
        OUTPOST_DATA_DIR: path.join(drive, "data"),
        OUTPOST_STORAGE_ROOTS: path.join(drive, "library"),
        OUTPOST_WEB_DIR: path.join(drive, "app/web"),
        OUTPOST_CATALOG_DIR: path.join(app.dir, "catalog"),
        OUTPOST_ALLOW_PRIVATE_DOWNLOADS: "true",
      }),
    );
    await portable.app.ready();
    cleanups.push(() => portable.app.close());
    const call = async (method: "GET" | "POST", url: string, payload?: unknown) =>
      portable.app.inject({ method, url, payload: payload as never, headers: { host: "localhost", "x-outpost-request": "1" } });
    const listed = (await call("GET", "/api/roads/networks")).json() as RoadNetworksResponse;
    expect(listed.networks.map((network) => [network.name, network.available, network.extract.kept])).toEqual([["gb", true, false]]);
    // A route between two places on its roads, found from the file on the drive.
    const route = await call("POST", "/api/roads/route", { points: [LEATHERHEAD, { lat: 51.1279, lon: 1.3134, name: "Dover" }] });
    expect(route.statusCode, route.body).toBe(200);
    expect((route.json() as { legs: unknown[] }).legs.length).toBeGreaterThan(0);
  });

  it("does not write a network again that the drive holds unchanged, nor keep it twice, when the drive is updated", async () => {
    const { app, gb, france, drive } = await setup();
    expect((await build(app, request(drive, [gb.id]))).state).toBe("succeeded");
    const onDrive = path.join(drive, "data/roads", `${gb.id}.roads`);
    const first = fs.statSync(onDrive);

    const body = request(drive, [gb.id, france.id], { replaceExisting: true });
    const plan = (await app.api("POST", "/api/portable/plan", body)).body;
    expect(plan.roads).toEqual([
      { id: france.id, name: "france-north", bytes: france.sizeBytes, alreadyOnDrive: false },
      { id: gb.id, name: "gb", bytes: gb.sizeBytes, alreadyOnDrive: true },
    ]);
    const job = await build(app, body);
    expect(job.state, job.error).toBe("succeeded");
    // The very file, moved into the new data folder: the same inode, and gone from the copy set aside.
    expect(fs.statSync(onDrive).ino).toBe(first.ino);
    expect(fs.readdirSync(path.join(drive, "data/roads")).sort()).toEqual([`${france.id}.roads`, `${gb.id}.roads`].sort());
    const earlier = fs.readdirSync(drive).filter((name) => name.startsWith("data-before-update-"));
    expect(earlier).toHaveLength(1);
    expect(fs.existsSync(path.join(drive, earlier[0]!, "roads", `${gb.id}.roads`))).toBe(false);
    // Everything else of the earlier copy is as it was.
    expect(fs.existsSync(path.join(drive, earlier[0]!, "outpost.db"))).toBe(true);
    expect(networksOn(drive).map((row) => row.name)).toEqual(["france-north", "gb"]);

    // Unticked at the next update: it leaves the drive's data, and stays only in the copy set aside.
    expect((await build(app, request(drive, [france.id], { replaceExisting: true }))).state).toBe("succeeded");
    expect(fs.readdirSync(path.join(drive, "data/roads"))).toEqual([`${france.id}.roads`]);
    expect(networksOn(drive).map((row) => row.name)).toEqual(["france-north"]);
  });

  it("follows no link left on the drive where a network is held", async () => {
    const { app, gb, drive } = await setup();
    expect((await build(app, request(drive, [gb.id]))).state).toBe("succeeded");
    const onDrive = path.join(drive, "data/roads", `${gb.id}.roads`);
    const home = path.join(app.ctx.config.dataDir, "roads", `${gb.id}.roads`);
    // The drive's file replaced by a link to home's own.
    fs.rmSync(onDrive);
    fs.symlinkSync(home, onDrive);
    const plan = (await app.api("POST", "/api/portable/plan", request(drive, [gb.id], { replaceExisting: true }))).body;
    expect(plan.roads[0].alreadyOnDrive).toBe(false);
    expect((await build(app, request(drive, [gb.id], { replaceExisting: true }))).state).toBe("succeeded");
    expect(fs.lstatSync(onDrive).isFile()).toBe(true);
    expect(fs.existsSync(home)).toBe(true);
  });

  it("refuses a network that is gone or whose file is missing, and one a FAT32 drive cannot hold, in words", async () => {
    const { app, gb, france, drive } = await setup();
    const problemsOf = async (ids: string[]) => (await app.api("POST", "/api/portable/plan", request(drive, ids))).body.problems;
    expect(await problemsOf(["no-such-network"])).toEqual(["One of the routes chosen is no longer held here. Go back and choose again."]);
    fs.rmSync(path.join(app.ctx.config.dataDir, "roads", `${france.id}.roads`));
    expect(await problemsOf([france.id])).toEqual([
      "“Routes: france-north” cannot be copied: its file is missing from this Outpost’s data folder. Add its routes again under Offline maps.",
    ]);
    expect((await app.api("POST", "/api/portable/build", request(drive, [france.id]))).status).toBe(409);

    // A network of 4 GB or more, by what the file system says of it, on a drive seen to be FAT32.
    vi.spyOn(driveFileSystem, "of").mockResolvedValue("fat");
    const file = path.join(app.ctx.config.dataDir, "roads", `${gb.id}.roads`);
    const lstat = fs.promises.lstat.bind(fs.promises);
    vi.spyOn(fs.promises, "lstat").mockImplementation(async (target, options) => {
      const stat = await lstat(target as string, options as never);
      if (target === file) Object.defineProperty(stat, "size", { value: FAT32_LIMIT + 1 });
      return stat as never;
    });
    expect(await problemsOf([gb.id])).toEqual([
      "“Routes: gb” is 4 GB or larger, and this drive is formatted as FAT32, which cannot hold a file that large. Untick it, or reformat the drive as exFAT.",
    ]);
  });
});
