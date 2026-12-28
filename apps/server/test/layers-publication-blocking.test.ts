/**
 * Installing and removing a large set of nearby places without holding the server's thread
 * (outpost-g1h3). On a Raspberry Pi on 22 December 2026 England's set (523,614 records)
 * installed correctly, but three health checks waited more than ten seconds while it was
 * made visible and checked for duplicates. scripts/bench-places-pack.ts measures the whole
 * size; this is the same work scaled down, through the import route a person uses.
 *
 * The thread's holds are measured in this thread's own working time between two turns of a
 * 5 ms timer, not by the clock, so that a machine busy with other tests does not fail it.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const NOTE = "A footpath across the fields from the lane to the church, stiles at each end, muddy in winter. ".repeat(3).slice(0, 300);
const LAYERS = ["shelters", "hospitals", "emergency", "military", "towns"];

function writeCsv(file: string, count: number, shared: number, seed: number): void {
  let state = seed >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const lines = ["name,lat,lon,layer,kind,country,provenance,publisher,license,accuracy,source_id,notes"];
  for (let i = 0; i < count; i += 1) {
    const id = i < shared ? `shared-${i}` : `own-${seed}-${i}`;
    lines.push(
      `Place ${seed}-${i},${(50.1 + random() * 5.6).toFixed(5)},${(-5.6 + random() * 7.3).toFixed(5)},${LAYERS[i % LAYERS.length]},Test place,GB,public-record,Test,ODbL 1.0,As made up,${id},${NOTE}`,
    );
  }
  fs.writeFileSync(file, `${lines.join("\n")}\n`);
}

/** The longest stretch of this thread's own work between two turns of the event loop, while `work` runs. */
async function longestHold<T>(work: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const threadMs = () => {
    const { user, system } = process.threadCpuUsage();
    return (user + system) / 1000;
  };
  let longest = 0;
  let last = threadMs();
  const ticker = setInterval(() => {
    const now = threadMs();
    longest = Math.max(longest, now - last);
    last = now;
  }, 5);
  try {
    const value = await work();
    return { value, ms: Math.max(longest, threadMs() - last) };
  } finally {
    clearInterval(ticker);
  }
}

async function importPack(server: TestApp, relPath: string, title: string): Promise<string> {
  const location = server.ctx.services.storage.getDefault();
  const started = await server.api("POST", "/api/reference/imports/from-storage", {
    format: "features-csv",
    locationId: location.id,
    relPath,
    title,
    options: {},
  });
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  for (;;) {
    const { job } = (await server.api("GET", `/api/jobs/${started.body.jobId}/detail`)).body;
    if (job.state !== "queued" && job.state !== "running") {
      expect(job.state, job.error).toBe("succeeded");
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const packs = (await server.api("GET", "/api/reference/packs")).body.packs as Array<{ id: string; title: string }>;
  return packs.find((pack) => pack.title === title)!.id;
}

describe("a large set of nearby places", () => {
  it("is made visible at once, by one row and not by rewriting its records, with no checkpoint on the server's connection", async () => {
    app = await createTestApp();
    const root = app.ctx.services.storage.resolve(app.ctx.services.storage.getDefault().id, "");
    fs.mkdirSync(path.join(root, "imports"), { recursive: true });
    writeCsv(path.join(root, "imports/large.csv"), 6_000, 0, 2);
    const store = app.ctx.services.layers.store;
    const publish = store.publish.bind(store);
    const count = (sql: string, ...args: string[]) => (app!.ctx.sqlite.prepare(sql).get(...args) as { n: number }).n;
    const shown = (owner: string) =>
      count(
        "SELECT count(*) AS n FROM reference_features WHERE collection_id = ? AND collection_id NOT IN (SELECT id FROM reference_unpublished)",
        owner,
      );
    const seen: Array<{ autocheckpoint: number; written: number; shown: number; changes: number }> = [];
    store.publish = (owner, replaced) => {
      const before = app!.ctx.sqlite.prepare("SELECT total_changes() AS n").get() as { n: number };
      seen.push({
        autocheckpoint: Number(app!.ctx.sqlite.pragma("wal_autocheckpoint", { simple: true })),
        written: count("SELECT count(*) AS n FROM reference_features WHERE collection_id = ?", owner),
        shown: shown(owner),
        changes: 0,
      });
      publish(owner, replaced);
      seen.at(-1)!.changes = (app!.ctx.sqlite.prepare("SELECT total_changes() AS n").get() as { n: number }).n - before.n;
    };
    const id = await importPack(app, "imports/large.csv", "Large set");
    // All or nothing: every record was written under the set's own id and not shown, and was shown by the one call,
    // which changed one row (the set taken out of reference_unpublished), not 6,000.
    expect(seen).toEqual([{ autocheckpoint: 0, written: 6_000, shown: 0, changes: 1 }]);
    expect(shown(id)).toBe(6_000);
    // Nor afterwards: a worker copies the log into the database (core/wal-checkpoint.ts, test/wal-checkpoint.test.ts).
    expect(Number(app.ctx.sqlite.pragma("wal_autocheckpoint", { simple: true }))).toBe(0);
  });

  it("is never seen half made: records held back when the server stopped are removed at start", async () => {
    const dir = tempDir("outpost-held-");
    app = await createTestApp({}, dir);
    const root = app.ctx.services.storage.resolve(app.ctx.services.storage.getDefault().id, "");
    fs.mkdirSync(path.join(root, "imports"), { recursive: true });
    writeCsv(path.join(root, "imports/older.csv"), 300, 0, 1);
    const older = await importPack(app, "imports/older.csv", "Older set");
    const store = app.ctx.services.layers.store;
    // A set cut off as it was read in, and the installed set as an update leaves it just after publishing: replaced, not
    // yet all taken away.
    store.hold("cut-off");
    const sink = store.sink("cut-off", "import", Date.now());
    await sink.add({
      sourceId: "half",
      layer: "shelters",
      kind: "Test place",
      name: "Half made",
      altNames: "",
      country: "GB",
      lat: 51,
      lon: -1,
      bbox: null,
      geometry: null,
      props: {},
      provenance: "public-infrastructure",
      accuracy: "Test",
      accuracyMeters: null,
      publisher: "Test",
      license: "Test",
      sourceUrl: null,
      publishedAt: null,
    });
    await sink.flush();
    const found = async (q: string) => ((await app!.api("GET", `/api/reference/search?q=${q}`)).body.hits as unknown[]).length;
    expect(await found("Place")).toBeGreaterThan(0);
    expect(await found("Half")).toBe(0);
    store.publish("not-a-set", [older]);
    expect(await found("Place")).toBe(0);
    await app.close();
    app = await createTestApp({}, dir);
    const count = (sql: string) => (app!.ctx.sqlite.prepare(sql).get() as { n: number }).n;
    expect(count("SELECT count(*) AS n FROM reference_features WHERE collection_id IN ('cut-off', 'not-a-set')")).toBe(0);
    expect(count(`SELECT count(*) AS n FROM reference_features WHERE collection_id = '${older}'`)).toBe(0);
    expect(count("SELECT count(*) AS n FROM reference_unpublished")).toBe(0);
  });

  it("is installed, checked for duplicates and removed without holding the server's thread for long", async () => {
    app = await createTestApp();
    const root = app.ctx.services.storage.resolve(app.ctx.services.storage.getDefault().id, "");
    fs.mkdirSync(path.join(root, "imports"), { recursive: true });
    writeCsv(path.join(root, "imports/older.csv"), 3_000, 2_500, 1);
    writeCsv(path.join(root, "imports/large.csv"), 30_000, 2_500, 2);
    await importPack(app, "imports/older.csv", "Older set");

    const installed = await longestHold(() => importPack(app!, "imports/large.csv", "Large set"));
    const pack = (await app.api("GET", "/api/reference/packs")).body.packs.find((entry: { id: string }) => entry.id === installed.value);
    expect(pack).toMatchObject({ records: 30_000, duplicates: 2_500 });
    const removed = await longestHold(async () => {
      expect((await app!.api("DELETE", `/api/reference/packs/${installed.value}`)).status).toBe(200);
      await app!.ctx.jobs.whenIdle();
    });
    // Measured here on an Apple M-series Mac on 24 December 2026, at this size: removing held the thread 77 and 97 ms at a time
    // in batches of 5,000 records, 22 ms in batches of 1,000. Installing held it 59 to 74 ms, most of it the one transaction
    // that makes the set visible, which stays on this thread (see docs/development/pi-only-review.md, M9).
    // A slower machine holds longer in both (a shared runner removed in 67 ms on 28 December 2026), so beyond 50 ms the
    // removal is held against the install on the same machine: well under it in batches of 1,000, over it in 5,000.
    expect(removed.ms, `installing held ${installed.ms} ms`).toBeLessThan(Math.max(50, installed.ms * 0.75));
    expect(installed.ms).toBeLessThan(150);
  }, 60_000);
});
