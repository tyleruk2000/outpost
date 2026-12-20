/**
 * A job that ends while something else holds the database's write lock for longer than
 * the server waits for it (seen on a Raspberry Pi with an SD card: the start-up erase pass
 * held it, `roads.reach` finished meanwhile, and its row said "running" until a restart,
 * which kept Reclaim refused). How a job ended is never lost: it is written once the lock
 * clears, the queue goes on, and progress that could not be written does not fail the job.
 *
 * The test database's busy timeout is cut to 50 ms so that holding the lock for a few
 * hundred milliseconds is "longer than the server waits".
 */
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { emptyLog } from "../src/modules/database/erase.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const apps: TestApp[] = [];
const holders: Array<InstanceType<typeof Database>> = [];
afterEach(async () => {
  for (const holder of holders.splice(0)) if (holder.open) holder.close();
  for (const app of apps.splice(0)) await app.close();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean, ms = 3000) {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await sleep(10);
  }
}

async function lockedApp() {
  const app = await createTestApp({}, undefined, { voacapData: false });
  apps.push(app);
  await app.ctx.jobs.whenIdle();
  app.ctx.sqlite.pragma("busy_timeout = 50");
  const file = path.join(app.ctx.config.dataDir, "outpost.db");
  /** Another connection, as the erase pass in the database worker is: holds the write lock until `release`. */
  const hold = () => {
    const holder = new Database(file);
    holders.push(holder);
    holder.exec("BEGIN IMMEDIATE");
    return () => {
      holder.exec("COMMIT");
      holder.close();
    };
  };
  return { app, hold, file };
}

describe("a job that ends while the database's write lock is held elsewhere", () => {
  it("is recorded as succeeded once the lock clears, and Reclaim no longer waits for it", async () => {
    const { app, hold } = await lockedApp();
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    app.ctx.jobs.register("test.locked-end", {
      queue: "import",
      access: "anyone",
      run: async (run) => {
        run.progress({ current: 1, total: 3, message: "Reading" });
        await gate;
        // Long enough after the last write that this progress is written at once: with the lock held, it cannot be.
        await sleep(600);
        run.progress({ current: 2, stage: "Writing down what was found" });
        return { networks: 2 };
      },
    });
    app.ctx.jobs.register("test.after", { queue: "import", access: "anyone", run: async () => ({ ok: true }) });
    const job = app.ctx.jobs.enqueue("test.locked-end", {}, { title: "Finding where each road network's roads are" });
    await until(() => app.ctx.jobs.get(job.id)?.state === "running");

    const release = hold();
    finish();
    await sleep(1000);
    // Still held: the end is not written yet, and the row says what it said.
    expect(app.ctx.jobs.get(job.id)?.state).toBe("running");
    release();

    await app.ctx.jobs.whenIdle(10_000);
    const ended = app.ctx.jobs.get(job.id)!;
    expect(ended).toMatchObject({ state: "succeeded", result: { networks: 2 }, error: null });
    expect(ended.finishedAt).toEqual(expect.any(Number));
    const status = await app.api("GET", "/api/database");
    expect(status.body.reclaim.waitingFor).toEqual([]);

    // The queue was not left occupied: the next job on it runs.
    const after = app.ctx.jobs.enqueue("test.after", {}, { title: "After" });
    await app.ctx.jobs.whenIdle(5000);
    expect(app.ctx.jobs.get(after.id)?.state).toBe("succeeded");
  });

  it("starts a job queued while the lock is held once it clears, rather than losing its slot", async () => {
    const { app, hold } = await lockedApp();
    let ran = 0;
    app.ctx.jobs.register("test.locked-start", {
      queue: "import",
      access: "anyone",
      run: async () => {
        ran += 1;
        return { ok: true };
      },
    });
    // Queued (its row written) before the lock is taken, in the same turn: its start is what cannot be written.
    const job = app.ctx.jobs.enqueue("test.locked-start", {}, { title: "Started under the lock" });
    const release = hold();
    await sleep(500);
    expect(app.ctx.jobs.get(job.id)?.state).toBe("queued");
    release();
    await until(() => app.ctx.jobs.get(job.id)?.state === "succeeded", 10_000);
    expect(ran).toBe(1);
  });

  it("records a failure as a failure, not as the lock's error", async () => {
    const { app, hold } = await lockedApp();
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    app.ctx.jobs.register("test.locked-fail", {
      queue: "import",
      access: "anyone",
      run: async () => {
        await gate;
        throw new Error("The file could not be read");
      },
    });
    const job = app.ctx.jobs.enqueue("test.locked-fail", {}, { title: "Fails" });
    await until(() => app.ctx.jobs.get(job.id)?.state === "running");
    const release = hold();
    finish();
    await sleep(300);
    release();
    await app.ctx.jobs.whenIdle(10_000);
    expect(app.ctx.jobs.get(job.id)).toMatchObject({ state: "failed", error: "The file could not be read" });
  });
});

describe("emptying the write-ahead log after an erase", () => {
  it("does not hold the write lock waiting for a reader", async () => {
    const { app, file } = await lockedApp();
    app.ctx.sqlite.prepare("INSERT INTO library_meta (key, value) VALUES ('test.a', '1')").run();
    // A reader on a snapshot older than the end of the log keeps a full checkpoint from finishing.
    const reader = new Database(file);
    holders.push(reader);
    reader.exec("BEGIN");
    reader.prepare("SELECT count(*) FROM library_meta").get();
    app.ctx.sqlite.prepare("INSERT INTO library_meta (key, value) VALUES ('test.b', '1')").run();

    const eraser = new Database(file);
    holders.push(eraser);
    eraser.pragma("busy_timeout = 10000");
    const started = performance.now();
    expect(emptyLog(eraser, [0])).toBe(false);
    // It gives up at once, not after its connection's busy timeout spent holding the lock. The clock's
    // time, because waiting for a lock is not work this thread's CPU time would show: one second against ten.
    expect(performance.now() - started).toBeLessThan(1000);
    // And it leaves the connection's own busy timeout as it was.
    expect(eraser.pragma("busy_timeout", { simple: true })).toBe(10000);
    reader.exec("COMMIT");
    expect(emptyLog(eraser, [0])).toBe(true);
  });
});
