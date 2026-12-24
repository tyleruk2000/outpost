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
import { workerCheckpoints } from "../src/core/wal-checkpoint.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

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
  it("is made visible at once, with the log copied into the database by a worker, not by the server's thread", async () => {
    app = await createTestApp();
    const root = app.ctx.services.storage.resolve(app.ctx.services.storage.getDefault().id, "");
    fs.mkdirSync(path.join(root, "imports"), { recursive: true });
    writeCsv(path.join(root, "imports/large.csv"), 6_000, 0, 2);
    const store = app.ctx.services.layers.store;
    const adopt = store.adopt.bind(store);
    const seen: Array<{ autocheckpoint: number; visible: number; pending: number }> = [];
    store.adopt = (from, to, replaced) => {
      const count = (sql: string, ...args: string[]) => (app!.ctx.sqlite.prepare(sql).get(...args) as { n: number }).n;
      seen.push({
        autocheckpoint: Number(app!.ctx.sqlite.pragma("wal_autocheckpoint", { simple: true })),
        visible: count("SELECT count(*) AS n FROM reference_features WHERE collection_id = ?", to),
        pending: count("SELECT count(*) AS n FROM reference_features WHERE collection_id = ?", from),
      });
      adopt(from, to, replaced);
    };
    await importPack(app, "imports/large.csv", "Large set");
    // All or nothing: every record waited under its pending owner, and was handed over in the one call.
    expect(seen).toEqual([{ autocheckpoint: 0, visible: 0, pending: 6_000 }]);
    const made = workerCheckpoints.last;
    expect(made && "checkpointed" in made && made.checkpointed > 0, JSON.stringify(made)).toBe(true);
    // The server's own connection checkpoints by itself again afterwards.
    expect(Number(app.ctx.sqlite.pragma("wal_autocheckpoint", { simple: true }))).toBe(1000);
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
    expect(removed.ms).toBeLessThan(50);
    expect(installed.ms).toBeLessThan(150);
  }, 60_000);
});
