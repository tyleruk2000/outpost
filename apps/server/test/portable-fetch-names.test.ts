/**
 * "Also get for this drive", for place names: a list of place names downloaded from its publisher straight onto a
 * portable drive and read into the drive's own database, and never into home's. A local server stands in for
 * GeoNames; nothing here reaches the internet.
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readGeoNames } from "../src/modules/maps/places.ts";
import { cachePath } from "../src/modules/portable/runtimes.ts";
import { type FileServer, startFileServer } from "./fixtures/downloads/file-server.ts";
import { createOsNamesStandIn, type OsNamesStandIn } from "./fixtures/maps/os-names-sample.ts";
import { buildZip, geonamesLine } from "./fixtures/maps/zip.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const place = (id: number, name: string, country: string, extra: Partial<Parameters<typeof geonamesLine>[0]> = {}) =>
  geonamesLine({
    id,
    name,
    lat: 45 + id / 100,
    lon: 5 + id / 100,
    featureClass: "P",
    featureCode: "PPL",
    country,
    population: 900,
    ...extra,
  });

/** France: three places kept, and a farm that is not. */
const FRANCE = buildZip([
  { name: "readme.txt", content: "GeoNames" },
  {
    name: "FR.txt",
    content: [
      place(1, "Chamonix-Mont-Blanc", "FR", { alternates: "Chamonix" }),
      place(2, "Annecy", "FR", { population: 125_000 }),
      place(3, "Mont Blanc", "FR", { featureClass: "T", featureCode: "MT", elevation: 4808 }),
      place(4, "Ferme du Bois", "FR", { featureClass: "S", featureCode: "FRM" }),
    ].join("\n"),
  },
]);
const WORLD = buildZip([{ name: "cities500.txt", content: [place(10, "Reykjavik", "IS"), place(11, "Wellington", "NZ")].join("\n") }]);
/** Germany's list, held at home already. */
const GERMANY = buildZip([{ name: "DE.txt", content: [place(20, "Garmisch-Partenkirchen", "DE")].join("\n") }]);

function bundle(): string {
  const dir = tempDir("outpost-portable-names-");
  fs.mkdirSync(path.join(dir, "server"), { recursive: true });
  fs.writeFileSync(path.join(dir, "server", "outpost.mjs"), "console.log('outpost')\n");
  return dir;
}

interface Made {
  app: TestApp;
  geonames: FileServer;
  os: OsNamesStandIn;
  drive: string;
}

async function setup(): Promise<Made> {
  const geonames = await startFileServer();
  cleanups.push(() => geonames.close());
  geonames.routes.set("/FR.zip", { body: FRANCE });
  geonames.routes.set("/cities500.zip", { body: WORLD });
  geonames.routes.set("/DE.zip", { body: GERMANY });
  const os = createOsNamesStandIn();
  await os.listen();
  cleanups.push(() => os.close());
  const app = await createTestApp({
    OUTPOST_APP_DIR: bundle(),
    OUTPOST_GEONAMES_URL: `${geonames.origin}/`,
    OUTPOST_OS_DOWNLOADS_URL: os.base,
  });
  cleanups.push(() => app.close());
  const runtime = cachePath(app.ctx.config.dataDir, process.version, "linux-x64");
  fs.mkdirSync(path.dirname(runtime), { recursive: true });
  fs.writeFileSync(runtime, "runtime for linux-x64");
  // One list is held at home already, installed as a person would: the step does not offer it.
  const started = await app.api("POST", "/api/maps/places/datasets", { dataset: "country", country: "DE" });
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  await app.ctx.jobs.whenIdle();
  expect(app.ctx.services.maps.places.datasets().map((dataset) => [dataset.dataset, dataset.count])).toEqual([["DE", 1]]);
  geonames.requests.length = 0;
  const drive = path.join(app.dir, "storage", "usb", "Outpost");
  fs.mkdirSync(path.dirname(drive), { recursive: true });
  return { app, geonames, os, drive };
}

const request = (drive: string, fetchNames: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({
  targetPath: drive,
  platforms: ["linux-x64"],
  collectionIds: [],
  documents: "none",
  fetchNames,
  ...extra,
});

/** What Check size answers for these lists, as the wizard sends it back. */
async function sized(app: TestApp, datasets: string[]): Promise<Array<{ dataset: string; sizeBytes: number }>> {
  const answer = await app.api("POST", "/api/portable/map-sizes", { names: datasets.map((dataset) => ({ dataset })) });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.names.map((item: { dataset: string; sizeBytes: number; error: string | null }) => {
    expect(item.error).toBeNull();
    return { dataset: item.dataset, sizeBytes: item.sizeBytes };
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

/** Everything of home's that place names touch when they are installed there. */
function homeState(app: TestApp) {
  const all = (sql: string) => app.ctx.sqlite.prepare(sql).all();
  return {
    places: all("SELECT id, collection_id, name FROM places ORDER BY id"),
    index: all("SELECT rowid, name FROM places_fts ORDER BY rowid"),
    collections: all("SELECT id, kind, title, updated_at FROM collections ORDER BY id"),
    entities: all("SELECT kind, entity_id FROM search_entities ORDER BY kind, entity_id"),
    downloads: all("SELECT id, state FROM downloads ORDER BY id"),
    zips: [app.ctx.config.dataDir, app.ctx.services.storage.getDefault().path]
      .flatMap((root) => filesUnder(root))
      .filter((file) => /\.zip/.test(file))
      .sort(),
  };
}

const namesOnDrive = (drive: string) => path.join(drive, "library/collections/places");
const placesOf = (drive: string) =>
  readDrive(drive, (db) => (db.prepare("SELECT name FROM places ORDER BY name").all() as Array<{ name: string }>).map((row) => row.name));

/** The drive's own Outpost, started from the drive. */
async function startFromDrive(app: TestApp, drive: string) {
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
  return (url: string) => portable.app.inject({ method: "GET", url, headers: { host: "localhost" } });
}

describe("the one reader of GeoNames place names", () => {
  it("writes only to the database it is handed, and to none when handed none", async () => {
    const dir = tempDir("outpost-names-reader-");
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "FR.zip");
    fs.writeFileSync(file, FRANCE);
    const signal = new AbortController().signal;
    const options = { filePath: file, dataset: "FR", owner: "someone", signal, progress: () => undefined };
    expect(await readGeoNames(null, options)).toEqual({ count: 3, countries: ["FR"] });
    const db = new Database(path.join(dir, "any.db"));
    try {
      db.exec(
        "CREATE TABLE places (id INTEGER PRIMARY KEY, collection_id, geoname_id, name, ascii_name, alt_names, lat, lon, feature_class, feature_code, country, admin1, population, elevation)",
      );
      expect(await readGeoNames(db, options)).toEqual({ count: 3, countries: ["FR"] });
      expect(db.prepare("SELECT collection_id AS owner, name FROM places ORDER BY name").all()).toEqual([
        { owner: "someone", name: "Annecy" },
        { owner: "someone", name: "Chamonix-Mont-Blanc" },
        { owner: "someone", name: "Mont Blanc" },
      ]);
    } finally {
      db.close();
    }
  });
});

describe("getting place names for a drive", () => {
  it("offers the lists home does not hold, and asks GeoNames only when Check size is pressed", async () => {
    const { app, geonames, drive } = await setup();
    const fetchable = (await app.api("GET", "/api/portable/fetchable")).body;
    const offered = new Map<string, Record<string, unknown>>(fetchable.names.map((list: { dataset: string }) => [list.dataset, list]));
    expect(offered.get("cities500")).toEqual({
      dataset: "cities500",
      name: "Towns and cities of the world",
      detail: "Every town of more than 500 people · GeoNames, CC BY 4.0",
      source: "geonames",
      host: "127.0.0.1",
      world: true,
    });
    expect(offered.get("FR")).toMatchObject({ name: "France", source: "geonames", host: "127.0.0.1", world: false });
    // Held at home: copied from there, if wanted.
    expect(offered.has("DE")).toBe(false);

    // Without its size, a list stops the plan: the drive's room could not be checked.
    const unsized = (await app.api("POST", "/api/portable/plan", request(drive, [{ dataset: "FR" }]))).body;
    expect(unsized.problems).toEqual([
      "The size of “Place names: France” has not been checked, so the drive’s free space cannot be. Go back a step and press Check size.",
    ]);
    expect((await app.api("POST", "/api/portable/build", request(drive, [{ dataset: "FR" }]))).status).toBe(409);
    expect(geonames.requests).toEqual([]);

    const sizes = await sized(app, ["FR", "cities500"]);
    expect(sizes).toEqual([
      { dataset: "FR", sizeBytes: FRANCE.length },
      { dataset: "cities500", sizeBytes: WORLD.length },
    ]);
    // The size alone was asked for: nothing of either list was downloaded.
    expect(geonames.requests.map((seen) => [seen.method, seen.path])).toEqual([
      ["HEAD", "/FR.zip"],
      ["HEAD", "/cities500.zip"],
    ]);

    const plan = (await app.api("POST", "/api/portable/plan", request(drive, sizes))).body;
    expect(plan.problems).toEqual([]);
    expect(plan.fetch).toEqual([
      expect.objectContaining({
        entryId: "names:FR",
        title: "Place names: France",
        kind: "places",
        bytes: FRANCE.length,
        sizeIsEstimate: true,
        alreadyOnDrive: false,
        license: "CC BY 4.0",
      }),
      expect.objectContaining({ entryId: "names:cities500", title: "Place names: Towns and cities of the world", kind: "places" }),
    ]);
    expect(plan.needsConnection).toBe(true);
    // The room the rows take in the drive's database is counted with the downloads.
    expect(plan.bytesToWrite).toBeGreaterThanOrEqual((FRANCE.length + WORLD.length) * 9);
    expect(plan.warnings.join(" ")).toMatch(
      /The 2 lists of place names to get for this drive are downloaded from 127\.0\.0\.1 straight onto the drive/,
    );
    expect(plan.warnings.join(" ")).toMatch(/Place names are read into the drive’s own database as it is written/);
    // The plan itself asks no one.
    expect(geonames.requests).toHaveLength(2);
  });

  it("says, list by list, what could not be sized, and refuses what is not a list or is held at home", async () => {
    const { app, geonames, drive } = await setup();
    geonames.routes.set("/FR.zip", { body: FRANCE, headStatus: 503 });
    const answer = (await app.api("POST", "/api/portable/map-sizes", { names: [{ dataset: "FR" }, { dataset: "cities500" }] })).body;
    expect(answer).toEqual({
      items: [],
      names: [
        { dataset: "FR", sizeBytes: null, error: "127.0.0.1 answered 503 for this list. Try again later." },
        { dataset: "cities500", sizeBytes: WORLD.length, error: null },
      ],
    });
    // A list named twice is asked of its publisher once, and answered once.
    const before = geonames.requests.length;
    const twice = (await app.api("POST", "/api/portable/map-sizes", { names: [{ dataset: "cities500" }, { dataset: "cities500" }] })).body;
    expect(twice.names).toEqual([{ dataset: "cities500", sizeBytes: WORLD.length, error: null }]);
    expect(geonames.requests.length - before).toBe(1);
    // An address is never made from what a request says.
    expect((await app.api("POST", "/api/portable/map-sizes", { names: [{ dataset: "../etc" }] })).status).toBe(400);
    expect((await app.api("POST", "/api/portable/map-sizes", { names: [{ dataset: "ZZ" }] })).body.names[0].error).toMatch(
      /not a list of place names Outpost knows/,
    );
    expect((await app.api("POST", "/api/portable/map-sizes", {})).status).toBe(400);

    const problemsOf = async (names: Array<Record<string, unknown>>) =>
      (await app.api("POST", "/api/portable/plan", request(drive, names))).body.problems;
    expect(await problemsOf([{ dataset: "ZZ", sizeBytes: 10 }])).toEqual([
      "One of the lists of place names chosen to get for the drive is not one Outpost knows. Go back and choose again.",
    ]);
    expect(await problemsOf([{ dataset: "DE", sizeBytes: 10 }])).toEqual([
      "“Place names: Germany” is already here at home. Tick it under collections and maps to copy it instead.",
    ]);
  });

  it("reads the list into the drive's database and leaves home's database and disk exactly as they were", async () => {
    const { app, geonames, drive } = await setup();
    const before = homeState(app);
    expect(before.places).toHaveLength(1);

    const job = await build(app, request(drive, await sized(app, ["FR", "cities500"])));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched).toEqual([
      { entryId: "names:FR", title: "Place names: France", state: "fetched", bytes: FRANCE.length },
      { entryId: "names:cities500", title: "Place names: Towns and cities of the world", state: "fetched", bytes: WORLD.length },
    ]);
    // Each zip is whole in the folder home keeps its kind in, and nothing of the work is left beside it.
    expect(fs.readdirSync(namesOnDrive(drive)).sort()).toEqual(["FR.zip", "cities500.zip"]);
    expect(fs.readFileSync(path.join(namesOnDrive(drive), "FR.zip")).equals(FRANCE)).toBe(true);
    expect(geonames.requests.filter((seen) => seen.method === "GET").map((seen) => seen.path)).toEqual(["/FR.zip", "/cities500.zip"]);

    readDrive(drive, (db) => {
      const rows = db
        .prepare(
          "SELECT id, kind, title, description, catalog_entry_id AS entry, rel_path AS rel, status, publisher, license, meta FROM collections ORDER BY title",
        )
        .all() as Array<{ id: string; meta: string }>;
      // As home's own installer records the same download; home's own list (Germany) was not ticked, and is not here.
      expect(rows.map((row) => ({ ...row, id: undefined, meta: undefined }))).toEqual([
        expect.objectContaining({
          kind: "places",
          title: "Place names: FR in detail",
          description: "3 places for offline search",
          entry: null,
          rel: "collections/places/FR.zip",
          status: "installed",
          publisher: "GeoNames",
          license: "CC BY 4.0",
        }),
        expect.objectContaining({
          kind: "places",
          title: "Place names: towns and cities of the world",
          description: "2 places for offline search",
          rel: "collections/places/cities500.zip",
        }),
      ]);
      expect(JSON.parse(rows[0]!.meta)).toMatchObject({ places: { countries: ["FR"], count: 3 }, dataset: "FR", fetchedForDrive: true });
      // Every row belongs to its list's record, and the farm was left out as at home.
      expect(db.prepare("SELECT collection_id AS owner, name FROM places ORDER BY name").all()).toEqual([
        { owner: rows[0]!.id, name: "Annecy" },
        { owner: rows[0]!.id, name: "Chamonix-Mont-Blanc" },
        { owner: rows[0]!.id, name: "Mont Blanc" },
        { owner: rows[1]!.id, name: "Reykjavik" },
        { owner: rows[1]!.id, name: "Wellington" },
      ]);
      // The full-text index followed: an alternate name finds its place, and home's Garmisch is not in it.
      const found = (word: string) =>
        (
          db.prepare("SELECT p.name FROM places_fts f JOIN places p ON p.id = f.rowid WHERE places_fts MATCH ?").all(word) as Array<{
            name: string;
          }>
        ).map((row) => row.name);
      expect(found("chamonix")).toEqual(["Chamonix-Mont-Blanc"]);
      expect(found("garmisch")).toEqual([]);
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
    });

    // Home: not a row, not an index entry, not a record, not a download, not a file more or less than before.
    expect(homeState(app)).toEqual(before);
    expect(app.ctx.services.maps.places.search("Chamonix").places).toEqual([]);
  });

  it("never gives the reader home's database", async () => {
    const { app, drive } = await setup();
    // Every statement prepared on home's database while the drive is written: none may be an insert into places.
    const prepared: string[] = [];
    const prepare = app.ctx.sqlite.prepare.bind(app.ctx.sqlite);
    vi.spyOn(app.ctx.sqlite, "prepare").mockImplementation((sql: string) => {
      prepared.push(sql);
      return prepare(sql);
    });
    const changesBefore = (app.ctx.sqlite.prepare("SELECT max(id) AS id FROM places").get() as { id: number }).id;
    expect((await build(app, request(drive, await sized(app, ["FR"])))).state).toBe("succeeded");
    expect(prepared.filter((sql) => /INSERT\s+INTO\s+places\b|UPDATE\s+places\b|DELETE\s+FROM\s+places\b/i.test(sql))).toEqual([]);
    expect((app.ctx.sqlite.prepare("SELECT max(id) AS id FROM places").get() as { id: number }).id).toBe(changesBefore);
    expect(placesOf(drive)).toEqual(["Annecy", "Chamonix-Mont-Blanc", "Mont Blanc"]);
  });

  it("starts from the drive with its places found by name", async () => {
    const { app, drive } = await setup();
    expect((await build(app, request(drive, await sized(app, ["FR"])))).state).toBe("succeeded");
    const get = await startFromDrive(app, drive);
    const search = (await get("/api/maps/places?q=Chamonix")).json() as { places: Array<{ name: string; country: string }> };
    expect(search.places.map((found) => [found.name, found.country])).toEqual([["Chamonix-Mont-Blanc", "FR"]]);
    // Listed as home lists its own, and still there after the drive's Outpost has cleared rows without an owner.
    const datasets = (await get("/api/maps/places/datasets")).json() as { datasets: Array<Record<string, unknown>> };
    expect(datasets.datasets).toEqual([
      expect.objectContaining({ name: "Place names: FR in detail", dataset: "FR", count: 3, source: "geonames", available: true }),
    ]);
    expect(placesOf(drive)).toHaveLength(3);
  });

  it("removes what is not a list of place names, says so, and finishes the drive from the rest", async () => {
    const { app, geonames, drive } = await setup();
    const sizes = await sized(app, ["FR", "cities500"]);
    // Not a zip at all, of the size the publisher gave.
    geonames.routes.set("/FR.zip", { body: Buffer.alloc(FRANCE.length, 7) });
    const job = await build(app, request(drive, sizes));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched).toEqual([
      {
        entryId: "names:FR",
        title: "Place names: France",
        state: "failed",
        bytes: 0,
        error: expect.stringMatching(
          /^What was sent for “Place names: France” is not a list of place names, so it was removed from the drive\./,
        ),
      },
      expect.objectContaining({ entryId: "names:cities500", state: "fetched" }),
    ]);
    expect(fs.readdirSync(namesOnDrive(drive))).toEqual(["cities500.zip"]);
    expect(placesOf(drive)).toEqual(["Reykjavik", "Wellington"]);
    expect(readDrive(drive, (db) => db.prepare("SELECT count(*) AS n FROM collections").get())).toEqual({ n: 1 });
  });

  it("stops a list that comes larger than its publisher said, and checks the drive's free space in words", async () => {
    const { app, geonames, drive } = await setup();
    const sizes = await sized(app, ["FR"]);
    geonames.routes.set("/FR.zip", { body: Buffer.concat([FRANCE, Buffer.alloc(3 * 1024 * 1024)]) });
    const job = await build(app, request(drive, sizes));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched[0]).toMatchObject({ state: "failed", error: expect.stringMatching(/more than this download can be/) });
    expect(fs.readdirSync(namesOnDrive(drive))).toEqual([]);

    // A drive with too little room: said before anything is written.
    const real = fs.promises.statfs.bind(fs.promises);
    vi.spyOn(fs.promises, "statfs").mockImplementation(async (target, options) => {
      const stats = await real(target as string, options as never);
      return String(target).startsWith(path.dirname(drive)) ? { ...stats, bavail: 1, bsize: 4096 } : stats;
    });
    const plan = (await app.api("POST", "/api/portable/plan", request(drive, sizes, { replaceExisting: true }))).body;
    expect(plan.enoughSpace).toBe(false);
    expect(plan.problems).toContain("The drive does not have enough free space for this selection.");
  });

  it("reads a kept list again when the drive is updated, and drops from its library what is unticked", async () => {
    const { app, geonames, drive } = await setup();
    expect((await build(app, request(drive, await sized(app, ["FR", "cities500"])))).state).toBe("succeeded");
    const inspection = (await app.api("GET", `/api/portable/inspect?path=${encodeURIComponent(drive)}`)).body;
    expect(inspection.fetched).toEqual([
      {
        entryId: "names:FR",
        names: { dataset: "FR" },
        title: "Place names: France",
        sizeBytes: FRANCE.length,
        kind: "places",
        licenseNote: null,
      },
      expect.objectContaining({ entryId: "names:cities500", names: { dataset: "cities500" } }),
    ]);
    geonames.requests.length = 0;

    // Updated with France kept (no size needed: it is on the drive) and the world's towns unticked.
    const plan = (await app.api("POST", "/api/portable/plan", request(drive, [{ dataset: "FR" }], { replaceExisting: true }))).body;
    expect(plan.problems).toEqual([]);
    expect(plan.fetch).toEqual([expect.objectContaining({ entryId: "names:FR", alreadyOnDrive: true, bytes: FRANCE.length })]);
    const job = await build(app, request(drive, [{ dataset: "FR" }], { replaceExisting: true }));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched).toEqual([{ entryId: "names:FR", title: "Place names: France", state: "kept", bytes: FRANCE.length }]);
    // Nothing was asked of anyone: the rows were read from the zip on the drive.
    expect(geonames.requests).toEqual([]);
    expect(placesOf(drive)).toEqual(["Annecy", "Chamonix-Mont-Blanc", "Mont Blanc"]);
    // The unticked zip stays on the drive, out of its library.
    expect(fs.readdirSync(namesOnDrive(drive)).sort()).toEqual(["FR.zip", "cities500.zip"]);
    expect(readDrive(drive, (db) => db.prepare("SELECT title FROM collections").all())).toEqual([{ title: "Place names: FR in detail" }]);
  });

  it("does not read a zip that was changed on the drive since it was downloaded, and says so", async () => {
    const { app, drive } = await setup();
    expect((await build(app, request(drive, await sized(app, ["FR"])))).state).toBe("succeeded");
    // Another list put at its name, of the very same length.
    const other = Buffer.from(FRANCE);
    other[other.length - 1] = other[other.length - 1]! ^ 0xff;
    fs.writeFileSync(path.join(namesOnDrive(drive), "FR.zip"), other);
    const job = await build(app, request(drive, [{ dataset: "FR" }], { replaceExisting: true }));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched).toEqual([
      {
        entryId: "names:FR",
        title: "Place names: France",
        state: "failed",
        bytes: 0,
        error: expect.stringMatching(
          /could not be read into the drive’s place search\. Its file on the drive is not the one that was downloaded/,
        ),
      },
    ]);
    // Not in the drive's library or its search; the file itself is a person's now, and stays.
    expect(placesOf(drive)).toEqual([]);
    expect(readDrive(drive, (db) => db.prepare("SELECT count(*) AS n FROM collections").get())).toEqual({ n: 0 });
    expect(readDrive(drive, (db) => db.prepare("SELECT count(*) AS n FROM search_entities WHERE kind = 'collection'").get())).toEqual({
      n: 0,
    });
    expect(fs.readFileSync(path.join(namesOnDrive(drive), "FR.zip")).equals(other)).toBe(true);
    expect(job.result.collections).toBe(0);
  });

  it("lists a list once when it is copied from home, however it is also asked for", async () => {
    const { app, geonames, drive } = await setup();
    const held = app.ctx.services.collections.list({ kind: "places" })[0]!;
    const body = request(drive, [{ dataset: "DE", sizeBytes: GERMANY.length }], { collectionIds: [held.id] });
    const plan = (await app.api("POST", "/api/portable/plan", body)).body;
    expect(plan.problems).toEqual([]);
    expect(plan.fetch).toEqual([]);
    expect((await build(app, body)).state).toBe("succeeded");
    expect(geonames.requests).toEqual([]);
    // Copied with its rows, as a list held at home always was.
    expect(placesOf(drive)).toEqual(["Garmisch-Partenkirchen"]);
  });
});

const OS = { dataset: "os-open-names" };
const OS_FILE = "os-open-names-2026-10.zip";
const fileRequests = (os: OsNamesStandIn) => os.requests.filter((seen) => seen.includes("/os-files/"));

describe("getting OS Open Names for a drive", () => {
  it("asks Ordnance Survey only on Check size and on Write, and reads the edition into the drive's database alone", async () => {
    const { app, os, drive } = await setup();
    const offered = (await app.api("GET", "/api/portable/fetchable")).body.names.find(
      (list: { dataset: string }) => list.dataset === OS.dataset,
    );
    expect(offered).toEqual({
      dataset: "os-open-names",
      name: "Great Britain (OS Open Names)",
      detail: "Every road, village, hill and postcode · Ordnance Survey, Open Government Licence",
      source: "os",
      host: "127.0.0.1",
      world: false,
    });
    expect(os.requests).toEqual([]);
    const before = homeState(app);

    const sizes = await sized(app, [OS.dataset]);
    expect(sizes).toEqual([{ dataset: "os-open-names", sizeBytes: os.zip.length }]);
    // The product's details and its list of downloads: nothing of the file.
    expect(os.requests).toEqual(["GET /os-downloads/products/OpenNames", "GET /os-downloads/products/OpenNames/downloads"]);
    const plan = (await app.api("POST", "/api/portable/plan", request(drive, sizes))).body;
    expect(plan.problems).toEqual([]);
    expect(plan.fetch).toEqual([
      expect.objectContaining({ entryId: "names:os-open-names", title: "Place names: Great Britain (OS Open Names)", kind: "places" }),
    ]);
    expect(plan.warnings.join(" ")).toMatch(/Ordnance Survey’s is checked against the checksum it publishes\./);
    expect(os.requests).toHaveLength(2);

    const job = await build(app, request(drive, sizes));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched).toEqual([
      { entryId: "names:os-open-names", title: "Place names: Great Britain (OS Open Names)", state: "fetched", bytes: os.zip.length },
    ]);
    expect(fs.readdirSync(namesOnDrive(drive))).toEqual([OS_FILE]);
    expect(fs.readFileSync(path.join(namesOnDrive(drive), OS_FILE)).equals(os.zip)).toBe(true);

    readDrive(drive, (db) => {
      const row = db
        .prepare("SELECT id, title, description, publisher, attribution, version, rel_path AS rel, meta FROM collections")
        .get() as Record<string, string>;
      expect(row).toMatchObject({
        title: "Place names for Great Britain (OS Open Names, October 2026)",
        publisher: "Ordnance Survey",
        version: "2026-10",
        rel: `collections/places/${OS_FILE}`,
      });
      expect(row.attribution).toMatch(/Contains OS data © Crown copyright and database right/i);
      const meta = JSON.parse(row.meta!);
      expect(meta).toMatchObject({ dataset: "os-open-names", edition: "2026-10", roads: true, places: { countries: ["GB"] } });
      const count = (db.prepare("SELECT count(*) AS n FROM places WHERE collection_id = ?").get(row.id) as { n: number }).n;
      expect(count).toBe(meta.places.count);
      expect(row.description).toBe(`${count} places, roads and postcodes in Great Britain, October 2026 edition`);
      expect((db.prepare("SELECT count(*) AS n FROM places").get() as { n: number }).n).toBe(count);
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
    });
    // Home: exactly as it was.
    expect(homeState(app)).toEqual(before);

    // And the drive's own Outpost finds a postcode and a village with it, and lists it as OS's.
    const get = await startFromDrive(app, drive);
    const found = async (q: string) =>
      ((await get(`/api/maps/places?q=${encodeURIComponent(q)}`)).json() as { places: Array<{ name: string }> }).places.map(
        (each) => each.name,
      );
    expect(await found("LA22 9DB")).toContain("LA22 9DB");
    expect(await found("Grasmere")).toContain("Grasmere");
    const datasets = (await get("/api/maps/places/datasets")).json() as { datasets: Array<Record<string, unknown>> };
    expect(datasets.datasets).toEqual([
      expect.objectContaining({ dataset: "os-open-names", source: "os", edition: "2026-10", roads: true }),
    ]);
  });

  it("removes a file that does not match Ordnance Survey's checksum, and says so", async () => {
    const { app, os, drive } = await setup();
    const sizes = await sized(app, [OS.dataset]);
    os.wrongMd5 = true;
    const job = await build(app, request(drive, sizes));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched).toEqual([
      expect.objectContaining({
        state: "failed",
        error: expect.stringMatching(
          /so it was removed from the drive\. It does not match the checksum Ordnance Survey publishes for it\.$/,
        ),
      }),
    ]);
    expect(fs.readdirSync(namesOnDrive(drive))).toEqual([]);
    expect(placesOf(drive)).toEqual([]);
  });

  it("continues a partial file of the same edition, and lets one of an earlier edition go", async () => {
    const { app, os, drive } = await setup();
    const sizes = await sized(app, [OS.dataset]);
    // A drive whose first write was stopped part-way through the download.
    expect((await build(app, request(drive, []))).state).toBe("succeeded");
    fs.mkdirSync(namesOnDrive(drive), { recursive: true });
    const strand = (edition: string, bytes: Buffer) => {
      fs.writeFileSync(path.join(namesOnDrive(drive), `${OS_FILE}.part`), bytes);
      fs.writeFileSync(
        path.join(namesOnDrive(drive), `${OS_FILE}.fetch.json`),
        JSON.stringify({
          format: "outpost-drive-fetch",
          entryId: "names:os-open-names",
          url: `${os.base}products/OpenNames/downloads?area=GB&format=CSV&redirect`,
          sha256: null,
          sizeBytes: os.zip.length,
          etag: null,
          lastModified: null,
          meta: { edition },
        }),
      );
      os.requests.length = 0;
    };
    // Another edition's bytes, at the same address: never joined to this edition's.
    strand("2026-07", Buffer.alloc(1000, 9));
    const first = await build(app, request(drive, sizes, { replaceExisting: true }));
    expect(first.state, first.error).toBe("succeeded");
    expect(first.result.fetched[0]).toMatchObject({ state: "fetched" });
    expect(fileRequests(os)).toEqual(["GET /os-files/OpenNames/2026-10/opname_csv_gb.zip"]);
    expect(fs.readFileSync(path.join(namesOnDrive(drive), OS_FILE)).equals(os.zip)).toBe(true);

    // The same edition's first thousand bytes: carried on from there.
    fs.rmSync(path.join(namesOnDrive(drive), OS_FILE));
    fs.rmSync(path.join(drive, "library/.outpost-fetched.json"));
    strand("2026-10", os.zip.subarray(0, 1000));
    const second = await build(app, request(drive, sizes, { replaceExisting: true }));
    expect(second.state, second.error).toBe("succeeded");
    expect(second.result.fetched[0]).toMatchObject({ state: "fetched" });
    expect(fileRequests(os)).toEqual(["GET /os-files/OpenNames/2026-10/opname_csv_gb.zip bytes=1000-"]);
    expect(fs.readFileSync(path.join(namesOnDrive(drive), OS_FILE)).equals(os.zip)).toBe(true);
    expect(placesOf(drive)).toContain("Grasmere");
  });

  it("says so when Ordnance Survey cannot say what it offers, on Check size", async () => {
    const { app, os } = await setup();
    await os.close();
    const answer = (await app.api("POST", "/api/portable/map-sizes", { names: [OS] })).body;
    expect(answer.names).toEqual([{ dataset: "os-open-names", sizeBytes: null, error: expect.stringMatching(/Ordnance Survey/) }]);
  });
});
