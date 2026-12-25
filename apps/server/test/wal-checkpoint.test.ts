/**
 * The server's connection makes no checkpoint once it is up: a worker copies the write-ahead log into the database
 * (core/wal-checkpoint.ts, outpost-g1h3). On a Raspberry Pi the server's thread was found syncing the database file
 * itself while a country's places were checked for duplicates after their install, and the log grew to 2.6 GB because
 * the small writes made while a worker copied it meant it was never used from its start again. With copies taking
 * seconds, a job's progress every half second kept it from being used from its start again during a 44-minute
 * duplicate check; and the safety net, SQLite's own checkpoint on the server's connection, then held its thread 50 s.
 */
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import {
  betweenWrites,
  checkpointerState,
  checkpointNow,
  checkpointTuning,
  logPages,
  workerCheckpoints,
  writesHeldBack,
} from "../src/core/wal-checkpoint.ts";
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
    // And the duplicate check's reads, made in a worker (layers/duplicates.ts), never on the server's connection.
    const prepared: string[] = [];
    const prepare = sqlite.prepare.bind(sqlite);
    sqlite.prepare = ((source: string) => {
      prepared.push(source);
      return prepare(source);
    }) as typeof sqlite.prepare;
    // Whether SQLite's own checkpoint was ever on, and the longest the log grew, looked at every few milliseconds;
    // and, as a job's progress and the downloads' figures are on a Pi while a worker copies, a small write now and then.
    const autocheckpoint = new Set<number>();
    let longest = 0;
    const note = sqlite.prepare(
      "INSERT INTO library_meta (key, value) VALUES ('test.note', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    );
    const watch = setInterval(() => {
      autocheckpoint.add(Number(pragma("wal_autocheckpoint", { simple: true })));
      longest = Math.max(longest, logPages(file)?.pages ?? 0);
      // Kept for later, as they are, while the server's writes are held back for the last of a copy.
      if (!writesHeldBack()) note.run(String(Date.now()));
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
      sqlite.prepare = prepare;
    }
    expect(asked).toEqual([]);
    expect(prepared.filter((source) => /duplicate_marks|json_extract\(props, '\$\.wikidata'\) AS q/.test(source))).toEqual([]);
    expect([...autocheckpoint]).toEqual([0]);
    expect(checkpointerState(sqlite)).toMatchObject({ warnings: 0 });
    expect(checkpointerState(sqlite)!.made).toBeGreaterThan(madeBefore);
    // Used from its start again after each copy: before, the writes made during the copies kept it growing, to over
    // 20,000 pages at this size.
    expect(longest).toBeLessThan(4 * checkpointTuning.frames);
  }, 120_000);

  /** Records anything asked of the server's connection that copies the log, and what its own checkpoint was set to. */
  function watchConnection(sqlite: Database.Database) {
    const asked: string[] = [];
    const autocheckpoint = new Set<number>();
    const pragma = sqlite.pragma.bind(sqlite);
    const exec = sqlite.exec.bind(sqlite);
    sqlite.pragma = ((source: string, options?: { simple?: boolean }) => {
      if (/wal_checkpoint|optimize|wal_autocheckpoint\s*=/i.test(source)) asked.push(source);
      return pragma(source, options);
    }) as typeof sqlite.pragma;
    sqlite.exec = ((source: string) => {
      if (/checkpoint|vacuum/i.test(source)) asked.push(source);
      return exec(source);
    }) as typeof sqlite.exec;
    const timer = setInterval(() => autocheckpoint.add(Number(pragma("wal_autocheckpoint", { simple: true }))), 5);
    return {
      asked,
      autocheckpoint,
      stop() {
        clearInterval(timer);
        sqlite.pragma = pragma;
        sqlite.exec = exec;
      },
    };
  }

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("is used from its start again when copies are slow and a job's progress is written between, its writes held back for the last of each copy", async () => {
    // As on a Raspberry Pi's card: each copy ends long after it began, more written meanwhile by the job's progress
    // (every half second) than the next copy can finish before more comes. Before, the log was never used from its
    // start again and only grew.
    checkpointTuning.frames = 64;
    checkpointTuning.quietMs = 1e9;
    checkpointTuning.passDelayMs = 600;
    app = await createTestApp();
    const { sqlite } = app.ctx;
    const file = path.join(app.ctx.config.dataDir, "outpost.db");
    const watching = watchConnection(sqlite);
    let longest = 0;
    let restarts = 0;
    let before = 0;
    const watch = setInterval(() => {
      const pages = logPages(file)?.pages ?? 0;
      if (pages < before) restarts += 1;
      before = pages;
      // What the server's start left in it is not this test's.
      if (restarts > 0) longest = Math.max(longest, pages);
    }, 2);
    const row = sqlite.prepare(
      "INSERT INTO library_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    );
    let n = 0;
    const turn = sqlite.transaction(() => {
      for (let i = 0; i < 10; i += 1) row.run(`test.turn.${n++ % 500}`, "x".repeat(3_000));
    });
    app.ctx.jobs.register("test.long-writer", {
      queue: "import",
      access: "anyone",
      run: async (run) => {
        // Progress told by a timer, as a download's or a hash's is, whether or not the turns are waiting.
        let told = 0;
        const telling = setInterval(() => {
          told += 1;
          run.progress({ current: told, message: "Checking for duplicates" });
        }, 50);
        try {
          for (const until = Date.now() + 6_000; Date.now() < until; ) {
            turn();
            await betweenWrites(sqlite);
          }
        } finally {
          clearInterval(telling);
        }
        return {};
      },
    });
    try {
      app.ctx.jobs.enqueue("test.long-writer", {}, { title: "Writing in turns" });
      await app.ctx.jobs.whenIdle(30_000);
    } finally {
      clearInterval(watch);
      watching.stop();
    }
    expect(watching.asked).toEqual([]);
    expect([...watching.autocheckpoint]).toEqual([0]);
    expect(checkpointerState(sqlite)!.holds).toBeGreaterThan(0);
    expect(restarts).toBeGreaterThan(1);
    expect(longest).toBeLessThan(4 * checkpointTuning.frames);
  }, 60_000);

  it("is copied by a worker, never by SQLite's own checkpoint on the server's connection, should it grow past its limit", async () => {
    // No copy by size or by quiet: the log only grows, as it did on the Pi, until it passes its limit.
    checkpointTuning.frames = 1e9;
    checkpointTuning.quietMs = 1e9;
    checkpointTuning.hardFrames = 300;
    checkpointTuning.truncateFrom = 300;
    checkpointTuning.tickMs = 10;
    app = await createTestApp();
    const { sqlite } = app.ctx;
    const file = path.join(app.ctx.config.dataDir, "outpost.db");
    const watching = watchConnection(sqlite);
    const note = sqlite.prepare("INSERT INTO library_meta (key, value) VALUES (?, ?)");
    let n = 0;
    try {
      expect(Number(sqlite.pragma("wal_autocheckpoint", { simple: true }))).toBe(0);
      while ((logPages(file)?.pages ?? 0) < 400) {
        note.run(`test.grow.${n++}`, "x".repeat(3_000));
        if (n % 50 === 0) await wait(1);
      }
      // Said, and copied by the worker; being long, cut back to nothing while the server's writes were held back.
      for (let tries = 0; (logPages(file)?.pages ?? 0) >= 300 && tries < 500; tries += 1) await wait(10);
      expect(checkpointerState(sqlite)).toMatchObject({ warnings: 1 });
      expect(checkpointerState(sqlite)!.holds).toBeGreaterThan(0);
      // Cut back, not left at the 400 pages it held for the server's next write to cut back.
      expect(fs.statSync(`${file}-wal`).size).toBeLessThan(100 * 4_096);
      note.run(`test.grow.${n++}`, "x");
      expect(logPages(file)!.pages).toBeLessThan(100);
    } finally {
      watching.stop();
    }
    expect(watching.asked).toEqual([]);
    expect([...watching.autocheckpoint]).toEqual([0]);
  }, 60_000);

  /** The log's header: its checkpoint sequence and salts, which SQLite renews when a write starts the log again (https://sqlite.org/walformat.html). */
  function logHeader(file: string): string {
    const header = Buffer.alloc(24);
    const fd = fs.openSync(`${file}-wal`, "r");
    try {
      fs.readSync(fd, header, 0, 24, 0);
    } finally {
      fs.closeSync(fd);
    }
    return [12, 16, 20].map((offset) => header.readUInt32BE(offset)).join(":");
  }

  it("is started again by the worker once all of it is copied, so that the server's next write does not sync it", async () => {
    // The first write after a copy of all the log starts it again from its beginning: it writes a new header and, with
    // `synchronous = NORMAL`, syncs the log before going on (sqlite3WalFrames, `syncHeader`), on the thread that wrote.
    // On a Raspberry Pi's card busy with a check of stored backups, the server's thread was caught in that sync for up
    // to 7.4 s (outpost-epcw). Before, the worker left that first write to the server.
    checkpointTuning.frames = 1e9;
    checkpointTuning.quietMs = 1e9;
    app = await createTestApp();
    const { sqlite } = app.ctx;
    const file = path.join(app.ctx.config.dataDir, "outpost.db");
    const watching = watchConnection(sqlite);
    const row = sqlite.prepare(
      "INSERT INTO library_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    );
    try {
      for (let round = 0; round < 3; round += 1) {
        for (let i = 0; i < 20; i += 1) row.run(`test.start.${i}`, "x".repeat(3_000));
        const written = logHeader(file);
        await checkpointNow(sqlite);
        // Started again, by the worker: a new header, and nothing in the log but the worker's own small write.
        const copied = logHeader(file);
        expect(copied).not.toBe(written);
        expect(logPages(file)!.pages).toBeLessThanOrEqual(2);
        expect(workerCheckpoints.last).toMatchObject({ whole: true, held: true, restarted: true });
        // The server's write goes on in the log as the worker started it: no new header, so no sync on its thread.
        row.run("test.after", String(round));
        expect(logHeader(file)).toBe(copied);
      }
    } finally {
      watching.stop();
    }
    expect(watching.asked).toEqual([]);
    expect(writesHeldBack()).toBe(false);
    // Nothing of the database changed by it.
    expect((sqlite.prepare("SELECT value FROM library_meta WHERE key = 'test.after'").get() as { value: string }).value).toBe("2");
  }, 60_000);

  it("is not copied for a small remainder left quiet, so that the log is not started again for every few pages written", async () => {
    checkpointTuning.quietMs = 50;
    checkpointTuning.tickMs = 10;
    app = await createTestApp();
    const { sqlite } = app.ctx;
    const file = path.join(app.ctx.config.dataDir, "outpost.db");
    await checkpointNow(sqlite);
    const made = checkpointerState(sqlite)!.made;
    sqlite.prepare("INSERT INTO library_meta (key, value) VALUES ('test.small', 'x')").run();
    await wait(300);
    // Left in the log (SQLite reads it there, a crash keeps it, closing the server copies it), not copied every 10 s.
    expect(checkpointerState(sqlite)!.made).toBe(made);
    expect(logPages(file)!.pending).toBeGreaterThan(0);
    // A remainder of `quietFrames` or more is still copied once quiet.
    checkpointTuning.quietFrames = 1;
    await wait(300);
    expect(checkpointerState(sqlite)!.made).toBeGreaterThan(made);
  }, 30_000);
});
