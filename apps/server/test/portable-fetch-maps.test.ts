/**
 * "Also get for this drive", for maps: the map of a ready-made area and its hills and heights, cut from the map
 * source straight onto a portable drive and never kept at home. Local servers stand in for the map sources, and a
 * list of areas of the test's own for Outpost's; nothing here reaches the internet.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FAT32_LIMIT } from "@outpost/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PermanentJobError } from "../src/core/jobs.ts";
import { TileType } from "../src/modules/maps/pmtiles/header.ts";
import { LocalArchive } from "../src/modules/maps/pmtiles/reader.ts";
import { fetchMapOne, mapKey } from "../src/modules/portable/fetch-map.ts";
import { cachePath } from "../src/modules/portable/runtimes.ts";
import { waitFor } from "./fixtures/downloads/file-server.ts";
import {
  type ByteServer,
  buildArchive,
  dropTileDataAfter,
  type Fixture,
  fakeTile,
  serveBytes,
  worldTiles,
} from "./fixtures/maps/archive.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const TESTLAND: [number, number, number, number] = [-20, 20, 60, 70];
const AREAS = [
  { id: "testland", name: "Testland", group: "Test areas", bbox: TESTLAND, recommendedMaxZoom: 6 },
  { id: "otherland", name: "Otherland", group: "Test areas", bbox: [0, 0, 40, 40], recommendedMaxZoom: 5 },
  { id: "homeland", name: "Homeland", group: "At home", bbox: [-10, -10, 10, 10], recommendedMaxZoom: 3 },
];

/** A planet whose every tile says which archive it came from. */
const labelled = (label: string, maxZoom: number) =>
  worldTiles(maxZoom, () => false).map((tile) => ({ ...tile, data: fakeTile(`${label}:${tile.z}/${tile.x}/${tile.y}`) }));

function bundle(): string {
  const dir = tempDir("outpost-portable-maps-");
  fs.mkdirSync(path.join(dir, "server"), { recursive: true });
  fs.writeFileSync(path.join(dir, "server", "outpost.mjs"), "console.log('outpost')\n");
  return dir;
}

interface Made {
  app: TestApp;
  planet: Fixture;
  heights: Fixture;
  mapSource: ByteServer;
  terrainSource: ByteServer;
  drive: string;
  location: { id: string; path: string };
}

/** Points an Outpost at the local map sources: no test is ever left looking at the real ones. */
function configure(app: TestApp, mapSource: ByteServer, terrainSource: ByteServer): void {
  app.ctx.services.settings.update({
    "maps.tileSource": mapSource.url.replace("planet.pmtiles", "20261115.pmtiles"),
    "maps.terrainSource": terrainSource.url,
  });
}

async function setup(): Promise<Made> {
  const planet = buildArchive({ tiles: labelled("planet", 6), metadata: { name: "Planet" }, rootBudget: 300, minLeafSize: 64 });
  const heights = buildArchive({ tiles: labelled("heights", 5), tileType: TileType.Png, rootBudget: 300, minLeafSize: 64 });
  const mapSource = await serveBytes(planet.bytes);
  const terrainSource = await serveBytes(heights.bytes);
  cleanups.push(
    () => mapSource.close(),
    () => terrainSource.close(),
  );
  // Outpost's list of ready-made areas, as a deployment's own catalogue folder gives it.
  const dir = tempDir("outpost-test-");
  fs.mkdirSync(path.join(dir, "catalog"), { recursive: true });
  fs.writeFileSync(path.join(dir, "catalog", "map-regions.json"), JSON.stringify({ regions: AREAS }));
  const app = await createTestApp({ OUTPOST_APP_DIR: bundle() }, dir);
  cleanups.push(() => app.close());
  configure(app, mapSource, terrainSource);
  const runtime = cachePath(app.ctx.config.dataDir, process.version, "linux-x64");
  fs.mkdirSync(path.dirname(runtime), { recursive: true });
  fs.writeFileSync(runtime, "runtime for linux-x64");
  // One area's map is held at home already: the step does not offer it.
  const location = app.ctx.services.storage.getDefault();
  const atHome = buildArchive({ tiles: labelled("home", 3), bounds: [-10, -10, 10, 10] });
  fs.mkdirSync(path.join(location.path, "collections/maps"), { recursive: true });
  fs.writeFileSync(path.join(location.path, "collections/maps/homeland-20261101.pmtiles"), atHome.bytes);
  await app.ctx.services.collections.create({
    kind: "map",
    title: "Homeland",
    locationId: location.id,
    relPath: "collections/maps/homeland-20261101.pmtiles",
    meta: { map: { bounds: [-10, -10, 10, 10], minZoom: 0, maxZoom: 3, tileType: "vector", format: "pmtiles" }, regionId: "homeland" },
  });
  const drive = path.join(app.dir, "storage", "usb", "Outpost");
  fs.mkdirSync(path.dirname(drive), { recursive: true });
  return { app, planet, heights, mapSource, terrainSource, drive, location };
}

const MAP = { regionId: "testland", part: "map" };
const HILLS = { regionId: "testland", part: "terrain" };

const request = (drive: string, fetchMaps: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({
  targetPath: drive,
  platforms: ["linux-x64"],
  collectionIds: [],
  documents: "none",
  fetchMaps,
  ...extra,
});

/** What Check size answers for these parts, as the wizard sends it back. */
async function sized(app: TestApp, items: Array<Record<string, unknown>>): Promise<Array<Record<string, unknown>>> {
  const answer = await app.api("POST", "/api/portable/map-sizes", { items });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.items.map((item: { regionId: string; part: string; sizeBytes: number; error: string | null }) => {
    expect(item.error).toBeNull();
    return { regionId: item.regionId, part: item.part, sizeBytes: item.sizeBytes };
  });
}

async function build(app: TestApp, body: Record<string, unknown>) {
  const started = await app.api("POST", "/api/portable/build", body);
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  await app.ctx.jobs.whenIdle();
  return (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
}

function filesUnder(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) filesUnder(full, found);
    else found.push(full);
  }
  return found;
}

function readDrive<T>(drive: string, read: (db: InstanceType<typeof Database>) => T): T {
  const db = new Database(path.join(drive, "data/outpost.db"), { readonly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

const tileData = (source: ByteServer, fixture: Fixture) =>
  source.requests.filter((range) => range && range[0] >= fixture.header.tileDataOffset);
const mapsOnDrive = (drive: string) => path.join(drive, "library/collections/maps");
const MAP_FILE = "testland-20261115.pmtiles";

describe("getting a map for a drive", () => {
  it("offers the areas home does not hold, and asks the map source only when Check size is pressed", async () => {
    const { app, mapSource, terrainSource, drive } = await setup();
    const fetchable = (await app.api("GET", "/api/portable/fetchable")).body;
    expect(fetchable.maps.sources).toEqual({ map: "127.0.0.1", terrain: "127.0.0.1" });
    expect(fetchable.maps.groups).toEqual([
      {
        name: "Test areas",
        areas: [
          { regionId: "testland", name: "Testland", maxZoom: 6, parts: ["map", "terrain"] },
          { regionId: "otherland", name: "Otherland", maxZoom: 5, parts: ["map", "terrain"] },
        ],
      },
      // Its map is at home (copied from there, if wanted); its hills and heights are not.
      { name: "At home", areas: [{ regionId: "homeland", name: "Homeland", maxZoom: 3, parts: ["terrain"] }] },
    ]);
    expect(fetchable.notOffered.join(" ")).toMatch(/Street names, nearby places, routes that are not held here/);

    // Without its size, a map stops the plan: the drive's room could not be checked.
    const unsized = (await app.api("POST", "/api/portable/plan", request(drive, [MAP]))).body;
    expect(unsized.problems).toEqual([
      "The size of “Testland” has not been checked, so the drive’s free space cannot be. Go back a step and press Check size.",
    ]);
    expect((await app.api("POST", "/api/portable/build", request(drive, [MAP]))).status).toBe(409);
    // Nothing so far has asked anyone anything.
    expect(mapSource.requests).toEqual([]);
    expect(terrainSource.requests).toEqual([]);

    const sizes = await sized(app, [MAP, HILLS]);
    expect(mapSource.requests.length).toBeGreaterThan(0);
    expect(terrainSource.requests.length).toBeGreaterThan(0);
    // The size is the one Offline maps would give for the same area, and nothing of the map itself was fetched.
    const estimate = (await app.api("POST", "/api/maps/estimate", { bbox: TESTLAND, maxZoom: 6 })).body;
    expect(sizes[0]).toEqual({ ...MAP, sizeBytes: estimate.sizeBytes });
    expect(sizes[1]!.sizeBytes).toBeGreaterThan(0);

    const asked = [mapSource.requests.length, terrainSource.requests.length];
    const plan = (await app.api("POST", "/api/portable/plan", request(drive, sizes))).body;
    expect(plan.problems).toEqual([]);
    expect(plan.fetch).toEqual([
      expect.objectContaining({
        entryId: "map:testland",
        title: "Testland",
        kind: "map",
        bytes: sizes[0]!.sizeBytes,
        sizeIsEstimate: true,
        alreadyOnDrive: false,
        partialBytes: 0,
      }),
      expect.objectContaining({
        entryId: "terrain:testland",
        title: "Testland: hills and heights",
        kind: "terrain",
        bytes: sizes[1]!.sizeBytes,
      }),
    ]);
    expect(plan.needsConnection).toBe(true);
    expect(plan.bytesToWrite).toBeGreaterThanOrEqual((sizes[0]!.sizeBytes as number) + (sizes[1]!.sizeBytes as number));
    expect(plan.warnings.join(" ")).toMatch(
      /The 2 maps to get for this drive are cut from the map source \(127\.0\.0\.1\).*No checksum is published/,
    );
    // The plan itself asks no one.
    expect([mapSource.requests.length, terrainSource.requests.length]).toEqual(asked);
  });

  it("asks a source once for a part named more than once, and answers for it once", async () => {
    // What one of each costs, on an Outpost that has asked nothing yet.
    const plain = await setup();
    const once = await sized(plain.app, [MAP, HILLS]);
    const asked = [plain.mapSource.requests.length, plain.terrainSource.requests.length];
    expect(asked.every((count) => count > 0)).toBe(true);
    // The same, each named several times, on another that has asked nothing yet.
    const { app, mapSource, terrainSource } = await setup();
    const answer = (await app.api("POST", "/api/portable/map-sizes", { items: [MAP, HILLS, MAP, MAP, HILLS] })).body;
    expect(answer.items).toEqual(once.map((item) => ({ ...item, error: null })));
    expect([mapSource.requests.length, terrainSource.requests.length]).toEqual(asked);
  });

  it("says, area by area, what the source could not answer", async () => {
    const { app, terrainSource } = await setup();
    terrainSource.failWith = 403;
    const answer = (await app.api("POST", "/api/portable/map-sizes", { items: [MAP, HILLS, { regionId: "nowhere", part: "map" }] })).body;
    expect(answer.items).toEqual([
      { ...MAP, sizeBytes: expect.any(Number), error: null },
      { ...HILLS, sizeBytes: null, error: expect.stringMatching(/refused the request/) },
      { regionId: "nowhere", part: "map", sizeBytes: null, error: expect.stringMatching(/no longer in Outpost’s list of areas/) },
    ]);
    expect((await app.api("POST", "/api/portable/map-sizes", { items: [{ regionId: "testland", part: "roads" }] })).status).toBe(400);
  });

  it("refuses what is no longer an area, what home holds, and hills and heights with no source set", async () => {
    const { app, drive } = await setup();
    const problemsOf = async (maps: Array<Record<string, unknown>>) =>
      (await app.api("POST", "/api/portable/plan", request(drive, maps))).body.problems;
    expect(await problemsOf([{ regionId: "nowhere", part: "map", sizeBytes: 10 }])).toEqual([
      "One of the maps chosen to get for the drive is no longer in Outpost’s list of areas. Go back and choose again.",
    ]);
    expect(await problemsOf([{ regionId: "homeland", part: "map", sizeBytes: 10 }])).toEqual([
      "“Homeland” is already here at home. Tick it under collections and maps to copy it instead.",
    ]);
    app.ctx.services.settings.update({ "maps.terrainSource": "" });
    expect((await app.api("GET", "/api/portable/fetchable")).body.maps.groups[0].areas[0].parts).toEqual(["map"]);
    expect(await problemsOf([{ ...HILLS, sizeBytes: 10 }])).toEqual([
      "No source of hills and heights is set (Settings, Maps), so “Testland: hills and heights” cannot be got.",
    ]);
  });

  it("puts the map and its hills and heights on the drive, listed there, and leaves home's disk and database as they were", async () => {
    const { app, planet, drive, location, mapSource } = await setup();
    const home = app.ctx.sqlite;
    const count = (sql: string) => (home.prepare(sql).get() as { n: number }).n;
    const counts = () => ({
      collections: count("SELECT count(*) AS n FROM collections"),
      entities: count("SELECT count(*) AS n FROM search_entities"),
      downloads: count("SELECT count(*) AS n FROM downloads"),
    });
    const before = counts();
    const mapFilesAtHome = () =>
      [app.ctx.config.dataDir, location.path].flatMap((root) => filesUnder(root)).filter((file) => /pmtiles/.test(file));
    const heldBefore = mapFilesAtHome();

    const sizes = await sized(app, [MAP, HILLS]);
    const job = await build(app, request(drive, sizes));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched).toEqual([
      { entryId: "map:testland", title: "Testland", state: "fetched", bytes: sizes[0]!.sizeBytes },
      { entryId: "terrain:testland", title: "Testland: hills and heights", state: "fetched", bytes: sizes[1]!.sizeBytes },
    ]);
    // Each is one whole archive in the folder home keeps its kind in, and nothing of the work is left beside it.
    expect(fs.readdirSync(mapsOnDrive(drive))).toEqual([MAP_FILE]);
    expect(fs.readdirSync(path.join(drive, "library/collections/terrain")).length).toBe(1);
    const archive = await LocalArchive.open(path.join(mapsOnDrive(drive), MAP_FILE));
    try {
      expect(archive.header.tileType).toBe(TileType.Mvt);
      expect(archive.header.maxZoom).toBe(6);
      // A tile inside the area is the planet's own, byte for byte.
      const tile = await archive.getTile(4, 9, 5);
      expect(tile && Buffer.from(tile).equals(planet.tiles.get("4/9/5")!)).toBe(true);
    } finally {
      await archive.close();
    }
    expect(tileData(mapSource, planet).length).toBeGreaterThanOrEqual(3);

    readDrive(drive, (db) => {
      const rows = db
        .prepare(
          "SELECT kind, title, catalog_entry_id AS entry, rel_path AS rel, status, category, version, sha256, meta FROM collections ORDER BY kind",
        )
        .all() as Array<{ meta: string; sha256: string; rel: string }>;
      expect(rows.map((row) => ({ ...row, meta: undefined, sha256: undefined, rel: undefined }))).toEqual([
        expect.objectContaining({
          kind: "map",
          title: "Testland",
          entry: null,
          status: "installed",
          category: "Maps",
          version: "20261115",
        }),
        expect.objectContaining({ kind: "terrain", title: "Testland (terrain)", entry: null, status: "installed" }),
      ]);
      expect(rows[0]!.rel).toBe(`collections/maps/${MAP_FILE}`);
      expect(rows[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
      // As home's own installer records a map: read from the archive, with the area it is.
      expect(JSON.parse(rows[0]!.meta)).toMatchObject({
        map: { tileType: "vector", format: "pmtiles", minZoom: 0, maxZoom: 6, sourceBuild: "20261115" },
        regionId: "testland",
      });
      expect(JSON.parse(rows[1]!.meta)).toMatchObject({ map: { tileType: "terrain", format: "pmtiles" }, regionId: "testland" });
      expect(db.prepare("SELECT count(*) AS n FROM search_entities WHERE kind = 'collection' AND title = 'Testland'").get()).toEqual({
        n: 1,
      });
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
    });

    // Home: no record, no index entry, no download, no file.
    expect(counts()).toEqual(before);
    expect(mapFilesAtHome()).toEqual(heldBefore);
    expect(app.ctx.services.collections.list({ kind: "map" }).map((row) => row.title)).toEqual(["Homeland"]);
    expect(app.ctx.services.collections.list({ kind: "terrain" })).toEqual([]);
  });

  it("starts from the drive with the map drawn from it", async () => {
    const { app, planet, drive } = await setup();
    expect((await build(app, request(drive, await sized(app, [MAP, HILLS])))).state).toBe("succeeded");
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
    const get = (url: string) => portable.app.inject({ method: "GET", url, headers: { host: "localhost" } });
    const overview = (await get("/api/maps/overview")).json() as { regions: Array<{ name: string; tileType: string; available: boolean }> };
    expect(overview.regions.map((region) => [region.name, region.tileType, region.available])).toEqual([
      ["Testland", "vector", true],
      ["Testland (terrain)", "terrain", true],
    ]);
    // The drive's own Outpost serves a tile of it, and its list of areas knows the area is held.
    const tile = await get("/api/maps/tiles/4/9/5.mvt");
    expect(tile.statusCode).toBe(200);
    expect(tile.rawPayload.equals(planet.tiles.get("4/9/5")!)).toBe(true);
    expect((await get("/api/maps/terrain/3/4/2.png")).statusCode).toBe(200);
    const groups = (await get("/api/maps/regions")).json() as { groups: Array<{ regions: Array<{ id: string; installed: boolean }> }> };
    expect(groups.groups.flatMap((group) => group.regions).find((region) => region.id === "testland")?.installed).toBe(true);
    // And it lists what it holds under Offline maps, as home lists its own.
    const collections = (await get("/api/collections")).json() as { collections: Array<{ kind: string; locationAvailable: boolean }> };
    expect(collections.collections.map((item) => [item.kind, item.locationAvailable]).sort()).toEqual([
      ["map", true],
      ["terrain", true],
    ]);
  });

  it("reports a part that fails, and finishes a usable drive with the rest", async () => {
    const { app, drive, terrainSource } = await setup();
    const sizes = await sized(app, [MAP, HILLS]);
    // The source of hills and heights refuses from here on.
    terrainSource.failWith = 403;
    app.ctx.services.settings.update({ "maps.terrainSource": terrainSource.url.replace("planet", "planet-2") });
    const job = await build(app, request(drive, sizes));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched).toEqual([
      expect.objectContaining({ entryId: "map:testland", state: "fetched" }),
      expect.objectContaining({ entryId: "terrain:testland", state: "failed", error: expect.stringMatching(/refused the request/) }),
    ]);
    expect(job.progress.message).toBe("Drive is ready, without Testland: hills and heights");
    expect(fs.existsSync(path.join(drive, "outpost-portable.json"))).toBe(true);
    readDrive(drive, (db) => expect(db.prepare("SELECT kind FROM collections").all()).toEqual([{ kind: "map" }]));
    expect(JSON.stringify((await app.api("GET", `/api/jobs/${job.id}/detail`)).body)).toMatch(/Could not get Testland: hills and heights/);
  });

  it("checks the drive's free space and FAT32's file size before it starts, by the size the source gave", async () => {
    const { app, drive } = await setup();
    const huge = (await app.api("POST", "/api/portable/plan", request(drive, [{ ...MAP, sizeBytes: 6 * 1024 ** 4 }]))).body;
    expect(huge.enoughSpace).toBe(false);
    expect(huge.problems).toContain("The drive does not have enough free space for this selection.");
    expect((await app.api("POST", "/api/portable/build", request(drive, [{ ...MAP, sizeBytes: 6 * 1024 ** 4 }]))).status).toBe(409);

    const statfs = fs.promises.statfs;
    vi.spyOn(fs.promises, "statfs").mockImplementation((async (folder: fs.PathLike) => ({
      ...(await statfs(folder)),
      type: 0x4d44,
      bavail: 2 ** 28,
      bsize: 4096,
    })) as typeof fs.promises.statfs);
    const fat = (await app.api("POST", "/api/portable/plan", request(drive, [{ ...MAP, sizeBytes: FAT32_LIMIT + 1 }]))).body;
    expect(fat.fileSystem).toBe("fat");
    expect(fat.problems).toEqual([
      "“Testland” is 4 GB or larger, and this drive is formatted as FAT32, which cannot hold a file that large. Untick it, or reformat the drive as exFAT.",
    ]);
  });

  it("checks the drive's room again by what the source says once it is writing, and says so in words", async () => {
    const { app, drive } = await setup();
    const sizes = await sized(app, [MAP]);
    // Room for everything while it is planned; none to spare where the map goes once the write has reached it.
    const statfs = fs.promises.statfs;
    vi.spyOn(fs.promises, "statfs").mockImplementation((async (folder: fs.PathLike) => {
      const real = await statfs(folder);
      return String(folder).endsWith(path.join("collections", "maps")) ? { ...real, bavail: 16, bsize: 4096 } : real;
    }) as typeof fs.promises.statfs);
    const job = await build(app, request(drive, sizes));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched).toEqual([
      expect.objectContaining({
        entryId: "map:testland",
        state: "failed",
        error: "There is not enough free space on the drive for “Testland”. Free some space or choose less.",
      }),
    ]);
    // Nothing of it was written.
    expect(fs.readdirSync(mapsOnDrive(drive))).toEqual([]);
  });

  it("refuses at Write a map a FAT32 drive cannot hold, before anything is made on the drive", async () => {
    const library = path.join(tempDir("outpost-drive-"), "library");
    fs.mkdirSync(library);
    const refused = await fetchMapOne({
      library,
      map: { key: mapKey("testland", "map"), regionId: "testland", part: "map", name: "Testland", bbox: TESTLAND, maxZoom: 6 },
      plan: async () => ({
        source: { url: "http://127.0.0.1:9/20261115.pmtiles", build: "20261115", followsNewest: false, host: "127.0.0.1" },
        request: { bbox: TESTLAND, minZoom: 0, maxZoom: 6 },
        summary: { sizeBytes: FAT32_LIMIT + 1, tileCount: 1, requests: 1, minZoom: 0, maxZoom: 6 },
      }),
      fetcher: async () => {
        throw new Error("nothing is fetched");
      },
      fileSystem: "fat",
      signal: new AbortController().signal,
      throttle: async () => undefined,
      check: async () => undefined,
      progress: () => undefined,
      placed: async () => undefined,
    }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(PermanentJobError);
    expect((refused as Error).message).toBe(
      "“Testland” is 4 GB or larger, and this drive is formatted as FAT32, which cannot hold a file that large. Reformat the drive as exFAT to take it.",
    );
    expect(fs.readdirSync(library)).toEqual([]);
  });

  it("never replaces a file already on the drive, and follows no link on the drive out of it", async () => {
    const { app, planet, drive } = await setup();
    expect((await build(app, request(drive, []))).state).toBe("succeeded");
    // A file of the person's own where the map would go.
    fs.mkdirSync(mapsOnDrive(drive), { recursive: true });
    fs.writeFileSync(path.join(mapsOnDrive(drive), MAP_FILE), "my own map");
    // And where the hills and heights go, a link that leads off the drive.
    const outside = tempDir("outpost-outside-");
    fs.symlinkSync(outside, path.join(drive, "library/collections/terrain"));
    const job = await build(app, request(drive, await sized(app, [MAP, HILLS]), { replaceExisting: true }));
    expect(job.state, job.error).toBe("succeeded");
    expect(fs.readFileSync(path.join(mapsOnDrive(drive), MAP_FILE), "utf8")).toBe("my own map");
    const taken = path.join(mapsOnDrive(drive), "testland-20261115_2.pmtiles");
    expect(fs.statSync(taken).size).toBeGreaterThan(planet.header.tileDataOffset);
    expect(job.result.fetched).toEqual([
      expect.objectContaining({ entryId: "map:testland", state: "fetched" }),
      expect.objectContaining({
        entryId: "terrain:testland",
        state: "failed",
        error: expect.stringMatching(/a link that leads outside the drive/),
      }),
    ]);
    expect(fs.readdirSync(outside)).toEqual([]);
    readDrive(drive, (db) =>
      expect(db.prepare("SELECT rel_path AS r FROM collections").all()).toEqual([{ r: "collections/maps/testland-20261115_2.pmtiles" }]),
    );
  });

  it("follows no link left where its working files go", async () => {
    const { app, drive } = await setup();
    expect((await build(app, request(drive, []))).state).toBe("succeeded");
    const outside = path.join(tempDir("outpost-outside-"), "elsewhere");
    fs.mkdirSync(mapsOnDrive(drive), { recursive: true });
    fs.symlinkSync(outside, path.join(mapsOnDrive(drive), `${MAP_FILE}.part.head`));
    const job = await build(app, request(drive, await sized(app, [MAP]), { replaceExisting: true }));
    expect(job.result.fetched).toEqual([
      expect.objectContaining({
        state: "failed",
        error: "Something on the drive has been replaced by a link where “Testland” goes, so it was not downloaded.",
      }),
    ]);
    expect(fs.existsSync(outside)).toBe(false);
  });

  it("can be cancelled, and continues from what is on the drive when written again", async () => {
    const { app, planet, drive, mapSource } = await setup();
    const sizes = await sized(app, [MAP]);
    const whole = (await app.api("POST", "/api/maps/estimate", { bbox: TESTLAND, maxZoom: 6 })).body.requests as number;
    expect(whole).toBeGreaterThanOrEqual(3);
    // The connection is cut from the second request for tiles on, so the write stops part-way and waits to try again.
    mapSource.intercept = dropTileDataAfter(planet.header.tileDataOffset, 1);
    const started = await app.api("POST", "/api/portable/build", request(drive, sizes));
    const id = started.body.job.id as string;
    await waitFor(
      () => (app.ctx.jobs.get(id)?.attempts ?? 0) >= 1 && app.ctx.jobs.get(id)?.state === "queued",
      "a retry to be queued",
      15_000,
    );
    expect((await app.api("POST", `/api/jobs/${id}/cancel`)).status).toBe(200);
    await app.ctx.jobs.whenIdle();
    expect(app.ctx.jobs.get(id)?.state).toBe("cancelled");
    // What was cut is on the drive, with what is needed to carry on; no whole map is there to be taken for one.
    const left = fs.readdirSync(mapsOnDrive(drive)).sort();
    expect(left).toEqual([
      `${MAP_FILE}.fetch.json`,
      `${MAP_FILE}.part`,
      `${MAP_FILE}.part.head`,
      `${MAP_FILE}.part.plan.json`,
      `${MAP_FILE}.part.progress.json`,
    ]);
    expect(fs.existsSync(path.join(drive, "outpost-portable.json"))).toBe(false);

    const plan = (await app.api("POST", "/api/portable/plan", request(drive, sizes))).body;
    expect(plan.problems).toEqual([]);
    expect(plan.fetch[0].partialBytes).toBeGreaterThan(0);
    mapSource.intercept = null;
    mapSource.requests.length = 0;
    const job = await build(app, request(drive, sizes));
    expect(job.state, job.error).toBe("succeeded");
    // Only what was missing is asked for again.
    expect(tileData(mapSource, planet).length).toBe(whole - 1);
    expect(fs.readdirSync(mapsOnDrive(drive))).toEqual([MAP_FILE]);
    const archive = await LocalArchive.open(path.join(mapsOnDrive(drive), MAP_FILE));
    const tile = await archive.getTile(4, 9, 5);
    await archive.close();
    expect(tile && Buffer.from(tile).equals(planet.tiles.get("4/9/5")!)).toBe(true);
  }, 30_000);

  it("tries a dropped connection again from where it stopped, and carries on after a restart", async () => {
    const first = await setup();
    const sizes = await sized(first.app, [MAP]);
    const whole = (await first.app.api("POST", "/api/maps/estimate", { bbox: TESTLAND, maxZoom: 6 })).body.requests as number;
    first.mapSource.intercept = dropTileDataAfter(first.planet.header.tileDataOffset, 1);
    const started = await first.app.api("POST", "/api/portable/build", request(first.drive, sizes));
    const id = started.body.job.id as string;
    await waitFor(
      () => (first.app.ctx.jobs.get(id)?.attempts ?? 0) >= 1 && first.app.ctx.jobs.get(id)?.state === "queued",
      "a retry",
      15_000,
    );
    // Stopped as the server stops, its folder kept; the connection is back by the time it starts again.
    await first.app.app.close();
    first.mapSource.intercept = null;
    first.mapSource.requests.length = 0;

    const again = await createTestApp({ OUTPOST_APP_DIR: first.app.ctx.config.appBundleDir }, first.app.dir);
    cleanups.push(() => again.close());
    await waitFor(() => fs.existsSync(path.join(first.drive, "outpost-portable.json")), "the drive to be finished", 20_000);
    await again.ctx.jobs.whenIdle();
    const job = again.ctx.jobs.list({ types: ["portable.build"], limit: 1 })[0]!;
    expect(job.state, job.error ?? "").toBe("succeeded");
    expect(tileData(first.mapSource, first.planet).length).toBe(whole - 1);
    expect(fs.readdirSync(mapsOnDrive(first.drive))).toEqual([MAP_FILE]);
    readDrive(first.drive, (db) =>
      expect(db.prepare("SELECT kind, title FROM collections").all()).toEqual([{ kind: "map", title: "Testland" }]),
    );
  }, 40_000);

  it("says so when the drive is pulled out, and carries on with Try again once it is back", async () => {
    const { app, planet, drive, mapSource } = await setup();
    const sizes = await sized(app, [MAP]);
    mapSource.intercept = dropTileDataAfter(planet.header.tileDataOffset, 1);
    const started = await app.api("POST", "/api/portable/build", request(drive, sizes));
    const id = started.body.job.id as string;
    await waitFor(
      () => (app.ctx.jobs.get(id)?.attempts ?? 0) >= 1 && app.ctx.jobs.get(id)?.state === "queued",
      "a retry to be queued",
      15_000,
    );
    // Pulled out before it is tried again: the drive's folder is no longer where it was.
    const away = `${drive}-away`;
    fs.renameSync(drive, away);
    await waitFor(() => app.ctx.jobs.get(id)?.state === "failed", "the retry to be refused", 15_000);
    expect(app.ctx.jobs.get(id)?.errorKind).toBe("storage_unavailable");

    fs.renameSync(away, drive);
    mapSource.intercept = null;
    expect((await app.api("POST", `/api/jobs/${id}/resume`)).status).toBe(200);
    await waitFor(() => app.ctx.jobs.get(id)?.state === "succeeded", "the write to finish", 15_000);
    expect(fs.readdirSync(mapsOnDrive(drive))).toEqual([MAP_FILE]);
  }, 40_000);

  it("starts a map again from the newest build when the one it began from has been replaced, asking for no address the drive gives", async () => {
    const { app, planet, drive, mapSource, terrainSource } = await setup();
    const sizes = await sized(app, [MAP]);
    mapSource.intercept = dropTileDataAfter(planet.header.tileDataOffset, 1);
    const started = await app.api("POST", "/api/portable/build", request(drive, sizes));
    const id = started.body.job.id as string;
    await waitFor(
      () => (app.ctx.jobs.get(id)?.attempts ?? 0) >= 1 && app.ctx.jobs.get(id)?.state === "queued",
      "a retry to be queued",
      15_000,
    );
    await app.api("POST", `/api/jobs/${id}/cancel`);
    await app.ctx.jobs.whenIdle();
    // The note on the drive is changed to name another address, and the next day's build is the newest.
    const note = path.join(mapsOnDrive(drive), `${MAP_FILE}.fetch.json`);
    const elsewhere = await serveBytes(planet.bytes);
    cleanups.push(() => elsewhere.close());
    fs.writeFileSync(note, JSON.stringify({ ...JSON.parse(fs.readFileSync(note, "utf8")), url: elsewhere.url }));
    mapSource.intercept = null;
    app.ctx.services.settings.update({
      "maps.tileSource": mapSource.url.replace("planet.pmtiles", "20261116.pmtiles"),
      "maps.terrainSource": terrainSource.url,
    });
    const job = await build(app, request(drive, await sized(app, [MAP])));
    expect(job.state, job.error).toBe("succeeded");
    expect(elsewhere.requests).toEqual([]);
    // The partial files of the earlier build went with it; the map is the newest build's, whole.
    expect(fs.readdirSync(mapsOnDrive(drive))).toEqual(["testland-20261116.pmtiles"]);
    readDrive(drive, (db) => expect(db.prepare("SELECT version FROM collections").all()).toEqual([{ version: "20261116" }]));
  }, 30_000);

  describe("stopped between putting a map in place and noting it", () => {
    /** As a crash leaves it: the map in place, its note (with its checksum) still beside it, and the drive's list without it. */
    const strand = (drive: string, body: Buffer | null, source: ByteServer) => {
      const file = path.join(mapsOnDrive(drive), MAP_FILE);
      const whole = fs.readFileSync(file);
      if (body) fs.writeFileSync(file, body);
      fs.writeFileSync(path.join(drive, "library/.outpost-fetched.json"), JSON.stringify({ format: "outpost-drive-fetched", items: [] }));
      fs.writeFileSync(
        `${file}.fetch.json`,
        JSON.stringify({
          format: "outpost-drive-fetch",
          entryId: "map:testland",
          url: source.url.replace("planet.pmtiles", "20261115.pmtiles"),
          sha256: createHash("sha256").update(whole).digest("hex"),
          sizeBytes: whole.length,
          etag: null,
          lastModified: null,
          meta: { sourceBuild: "20261115" },
        }),
      );
    };

    it("takes the map as got when it is whole and matches, without cutting it again", async () => {
      const { app, planet, drive, mapSource } = await setup();
      const sizes = await sized(app, [MAP]);
      expect((await build(app, request(drive, sizes))).state).toBe("succeeded");
      strand(drive, null, mapSource);
      mapSource.requests.length = 0;
      const job = await build(app, request(drive, sizes, { replaceExisting: true }));
      expect(job.state, job.error).toBe("succeeded");
      expect(job.result.fetched).toEqual([expect.objectContaining({ entryId: "map:testland", state: "fetched" })]);
      expect(tileData(mapSource, planet)).toEqual([]);
      expect(fs.readdirSync(mapsOnDrive(drive))).toEqual([MAP_FILE]);
      readDrive(drive, (db) =>
        expect(db.prepare("SELECT rel_path AS r, version AS v FROM collections").all()).toEqual([
          { r: `collections/maps/${MAP_FILE}`, v: "20261115" },
        ]),
      );
    });

    it("lets a note go whose file does not match, and cuts the map beside the file without touching it", async () => {
      const { app, drive, mapSource } = await setup();
      const sizes = await sized(app, [MAP]);
      expect((await build(app, request(drive, sizes))).state).toBe("succeeded");
      strand(drive, Buffer.from("something else at the map's name"), mapSource);
      const job = await build(app, request(drive, sizes, { replaceExisting: true }));
      expect(job.state, job.error).toBe("succeeded");
      expect(fs.readFileSync(path.join(mapsOnDrive(drive), MAP_FILE), "utf8")).toBe("something else at the map's name");
      expect(fs.readdirSync(mapsOnDrive(drive)).sort()).toEqual([MAP_FILE, "testland-20261115_2.pmtiles"]);
      readDrive(drive, (db) =>
        expect(db.prepare("SELECT rel_path AS r FROM collections").all()).toEqual([{ r: "collections/maps/testland-20261115_2.pmtiles" }]),
      );
    });
  });

  it("keeps what it got before when the drive is updated, drops from the library what is unticked, and removes a partial no longer wanted", async () => {
    const { app, planet, drive, mapSource, terrainSource } = await setup();
    expect((await build(app, request(drive, await sized(app, [MAP, HILLS])))).state).toBe("succeeded");
    const inspected = (await app.api("GET", `/api/portable/inspect?path=${encodeURIComponent(drive)}`)).body;
    expect(inspected.fetched).toEqual([
      { entryId: "map:testland", map: MAP, title: "Testland", sizeBytes: expect.any(Number), kind: "map", licenseNote: null },
      {
        entryId: "terrain:testland",
        map: HILLS,
        title: "Testland: hills and heights",
        sizeBytes: expect.any(Number),
        kind: "terrain",
        licenseNote: null,
      },
    ]);

    // Updated with both ticked, as the wizard ticks them: kept, with no size to check and nothing asked of anyone.
    const asked = [mapSource.requests.length, terrainSource.requests.length];
    const plan = (await app.api("POST", "/api/portable/plan", request(drive, [MAP, HILLS], { replaceExisting: true }))).body;
    expect(plan.problems).toEqual([]);
    expect(plan.fetch.map((item: { alreadyOnDrive: boolean }) => item.alreadyOnDrive)).toEqual([true, true]);
    expect(plan.needsConnection).toBe(false);
    const kept = await build(app, request(drive, [MAP, HILLS], { replaceExisting: true }));
    expect(kept.state, kept.error).toBe("succeeded");
    expect(kept.result.fetched.map((item: { state: string }) => item.state)).toEqual(["kept", "kept"]);
    expect([mapSource.requests.length, terrainSource.requests.length]).toEqual(asked);
    readDrive(drive, (db) => expect(db.prepare("SELECT count(*) AS n FROM collections").get()).toEqual({ n: 2 }));

    // A second area is started and stopped; then the drive is written without it, and without the hills and heights.
    const other = await sized(app, [{ regionId: "otherland", part: "map" }]);
    mapSource.intercept = dropTileDataAfter(planet.header.tileDataOffset, 0);
    const started = await app.api("POST", "/api/portable/build", request(drive, [MAP, ...other], { replaceExisting: true }));
    const id = started.body.job.id as string;
    await waitFor(
      () => (app.ctx.jobs.get(id)?.attempts ?? 0) >= 1 && app.ctx.jobs.get(id)?.state === "queued",
      "a retry to be queued",
      15_000,
    );
    await app.api("POST", `/api/jobs/${id}/cancel`);
    await app.ctx.jobs.whenIdle();
    expect(fs.readdirSync(mapsOnDrive(drive)).some((name) => name.startsWith("otherland-") && name.endsWith(".part.plan.json"))).toBe(true);
    mapSource.intercept = null;
    const without = await build(app, request(drive, [MAP], { replaceExisting: true }));
    expect(without.state, without.error).toBe("succeeded");
    // The partial was Outpost's own and only took room; the hills and heights stay on the drive, out of its library.
    expect(fs.readdirSync(mapsOnDrive(drive))).toEqual([MAP_FILE]);
    expect(fs.readdirSync(path.join(drive, "library/collections/terrain")).length).toBe(1);
    readDrive(drive, (db) => expect(db.prepare("SELECT kind FROM collections").all()).toEqual([{ kind: "map" }]));
    const after = (await app.api("GET", `/api/portable/inspect?path=${encodeURIComponent(drive)}`)).body;
    expect(after.fetched.map((item: { entryId: string }) => item.entryId)).toEqual(["map:testland", "terrain:testland"]);
  }, 40_000);

  it("lists an area once when its map is copied from home, however it is also asked for", async () => {
    const { app, drive, mapSource } = await setup();
    const homeland = app.ctx.services.collections.list({ kind: "map" })[0]!;
    const body = request(drive, [{ regionId: "homeland", part: "map", sizeBytes: 10 }], { collectionIds: [homeland.id] });
    const plan = (await app.api("POST", "/api/portable/plan", body)).body;
    expect(plan.problems).toEqual([]);
    expect(plan.fetch).toEqual([]);
    const job = await build(app, body);
    expect(job.state, job.error).toBe("succeeded");
    expect(mapSource.requests).toEqual([]);
    readDrive(drive, (db) => expect(db.prepare("SELECT kind, title FROM collections").all()).toEqual([{ kind: "map", title: "Homeland" }]));
  });
});
