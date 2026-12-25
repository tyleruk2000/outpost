/**
 * The server's connection makes no checkpoint once it is up: a worker copies the write-ahead log into the database
 * (core/wal-checkpoint.ts, outpost-g1h3). On a Raspberry Pi the server's thread was found syncing the database file
 * itself while a country's places were checked for duplicates after their install, and the log grew to 2.6 GB because
 * the small writes made while a worker copied it meant it was never used from its start again.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkpointerState, checkpointTuning, logPages } from "../src/core/wal-checkpoint.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

let app: TestApp | undefined;
const tuned = { ...checkpointTuning };
afterEach(async () => {
  await app?.close();
  app = undefined;
  Object.assign(checkpointTuning, tuned);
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
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const packs = (await server.api("GET", "/api/reference/packs")).body.packs as Array<{ id: string; title: string }>;
  return packs.find((pack) => pack.title === title)!.id;
}

describe("the database's write-ahead log", () => {
  it("is never copied by the server's connection while a large set is installed, checked and removed, and stays bounded", async () => {
    // Scaled down: a copy every 256 pages rather than every 4,096, for a set of 12,000 rather than 523,614.
    checkpointTuning.frames = 256;
    app = await createTestApp();
    const { sqlite } = app.ctx;
    const file = path.join(app.ctx.config.dataDir, "outpost.db");
    const root = app.ctx.services.storage.resolve(app.ctx.services.storage.getDefault().id, "");
    fs.mkdirSync(path.join(root, "imports"), { recursive: true });
    writeCsv(path.join(root, "imports/older.csv"), 2_000, 1_500, 1);
    writeCsv(path.join(root, "imports/large.csv"), 12_000, 1_500, 2);
    await importPack(app, "imports/older.csv", "Older set");

    // Anything asked of the server's connection that copies the log.
    const asked: string[] = [];
    const pragma = sqlite.pragma.bind(sqlite);
    sqlite.pragma = ((source: string, options?: { simple?: boolean }) => {
      if (/checkpoint\s*\(|optimize/i.test(source)) asked.push(source);
      return pragma(source, options);
    }) as typeof sqlite.pragma;
    const exec = sqlite.exec.bind(sqlite);
    sqlite.exec = ((source: string) => {
      if (/checkpoint|vacuum/i.test(source)) asked.push(source);
      return exec(source);
    }) as typeof sqlite.exec;
    // Whether SQLite's own checkpoint was ever on, and the longest the log grew, looked at every few milliseconds;
    // and, as a job's progress and the downloads' rows do on a Pi while a worker copies, a small write now and then.
    const autocheckpoint = new Set<number>();
    let longest = 0;
    const note = sqlite.prepare(
      "INSERT INTO library_meta (key, value) VALUES ('test.note', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    );
    const watch = setInterval(() => {
      autocheckpoint.add(Number(pragma("wal_autocheckpoint", { simple: true })));
      longest = Math.max(longest, logPages(file)?.pages ?? 0);
      note.run(String(Date.now()));
    }, 2);
    const madeBefore = checkpointerState(sqlite)!.made;
    try {
      const id = await importPack(app, "imports/large.csv", "Large set");
      const pack = (await app.api("GET", "/api/reference/packs")).body.packs.find((entry: { id: string }) => entry.id === id);
      expect(pack).toMatchObject({ records: 12_000, duplicates: 1_500 });
      expect((await app.api("DELETE", `/api/reference/packs/${id}`)).status).toBe(200);
      await app.ctx.jobs.whenIdle();
    } finally {
      clearInterval(watch);
      sqlite.pragma = pragma;
      sqlite.exec = exec;
    }
    expect(asked).toEqual([]);
    expect([...autocheckpoint]).toEqual([0]);
    expect(checkpointerState(sqlite)).toMatchObject({ fallback: null });
    expect(checkpointerState(sqlite)!.made).toBeGreaterThan(madeBefore);
    // Used from its start again after each copy: before, the writes made during the copies kept it growing, to over
    // 20,000 pages at this size.
    expect(longest).toBeLessThan(4 * checkpointTuning.frames);
  }, 120_000);

  it("is let be copied by SQLite's own checkpoint should it grow past its limit, and by the worker again once it is used from its start", async () => {
    // No copy by size or by quiet: the log only grows, as it would if a worker could never copy all of it.
    checkpointTuning.frames = 1e9;
    checkpointTuning.quietMs = 1e9;
    checkpointTuning.hardFrames = 300;
    checkpointTuning.tickMs = 10;
    app = await createTestApp();
    const { sqlite } = app.ctx;
    const file = path.join(app.ctx.config.dataDir, "outpost.db");
    expect(Number(sqlite.pragma("wal_autocheckpoint", { simple: true }))).toBe(0);
    const note = sqlite.prepare("INSERT INTO library_meta (key, value) VALUES (?, ?)");
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    let n = 0;
    while ((logPages(file)?.pages ?? 0) < 400) {
      note.run(`test.grow.${n++}`, "x".repeat(3_000));
      if (n % 50 === 0) await wait(1);
    }
    await wait(50);
    expect(checkpointerState(sqlite)).toMatchObject({ fallback: "growing" });
    expect(Number(sqlite.pragma("wal_autocheckpoint", { simple: true }))).toBe(1000);
    // SQLite's own copies it once it holds 1,000 pages; the next write uses it from its start.
    while ((logPages(file)?.pages ?? 0) >= 300) {
      note.run(`test.grow.${n++}`, "x".repeat(3_000));
      if (n % 50 === 0) await wait(1);
    }
    await wait(50);
    expect(checkpointerState(sqlite)).toMatchObject({ fallback: null });
    expect(Number(sqlite.pragma("wal_autocheckpoint", { simple: true }))).toBe(0);
  }, 60_000);
});
