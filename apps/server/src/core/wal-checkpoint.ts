/**
 * The database's write-ahead log copied into the database (a checkpoint) by a worker, never by the server's thread.
 *
 * SQLite makes a checkpoint by itself when a transaction commits and the log holds 1,000 pages, in the call that
 * committed: on the server's thread, which then waits while the copy is written and the database file synced. On a
 * Raspberry Pi's SD card, in a container whose page cache counts toward its 1 GiB, that sync waited for everything
 * else being written to the card, and health checks waited up to 9.5 s while a country's places were checked for
 * duplicates after their install (outpost-g1h3): the server's connection had its own checkpoint off only while the
 * places were read in, and on again for everything after.
 *
 * So once the server is up (`startCheckpointer`), its connection never makes a checkpoint. A timer looks at the log
 * every second, in the wal-index (the -shm file, whose header SQLite documents in its file format): when the log
 * holds `frames` pages not yet copied, or has held some unchanged for `quietMs`, a worker on a connection of its own
 * copies them (PASSIVE, waiting for nobody). Long work that writes calls `betweenWrites` at its turns, which has the
 * copy made then and waits for it, and pauses a while after a write or a copy that waited long for the disk, so that
 * the card's queue drains and the server's reads get their turn; on a fast disk nothing waits that long.
 *
 * A checkpoint only moves what is committed from one file to the other: a crash before it is made leaves the log for
 * SQLite to read at the next start, as before. Closing the server's connection at shutdown copies what is left.
 *
 * The log is used again from its start (it does not grow) only by the first write after a checkpoint that copied all
 * of it. A write made while a worker copied (a job's progress, say) meant the copy was never all of it, and on the Pi
 * the log grew to 2.6 GB while England's places were read in (outpost-g1h3). The worker therefore copies again, at
 * once, what was written while it copied, until nothing more was. Should the log still grow past `hardFrames`, or
 * the worker fail three times running, SQLite's own checkpoint is let make it on the server's connection until the
 * log is used from its start again (or a worker succeeds): a log that grows without end is worse than a pause.
 */
import fs from "node:fs";
import os from "node:os";
import { Worker } from "node:worker_threads";
import type Database from "better-sqlite3";
import { yieldToEventLoop } from "./event-loop.ts";
import { workerUrl } from "./paths.ts";
import { endWhenLoaded, SQLITE_LOADED } from "./sqlite-worker.ts";

/** How the checkpointer decides; changed only by tests, before the server starts. */
export const checkpointTuning = {
  /** Pages in the log not yet copied that start a copy: 16 MiB of 4 KiB pages, a quarter of `journal_size_limit`. */
  frames: 4_096,
  /** Pages in the log, copied or not, past which it is taken not to be used from its start again (see above). */
  hardFrames: 32_768,
  /** A remainder smaller than `frames` is copied once the log has not changed for this long. */
  quietMs: 10_000,
  /** How often the log is looked at. */
  tickMs: 1_000,
  /** A write or copy that waited this long for the disk is followed by a pause. */
  paceFromMs: 100,
  /** The pause, as a share of that wait, and at most. */
  paceShare: 0.5,
  paceMaxMs: 2_000,
};

/** SQLite's own default, put back on the server's connection when a worker cannot make the checkpoint. */
const SQLITE_AUTOCHECKPOINT = 1_000;
const FAILURES_BEFORE_FALLBACK = 3;

type Outcome = { log: number; checkpointed: number; passes: number } | { error: string } | null;
let last: Outcome = null;
/** What the last checkpoint made in a worker did: pages in the log and pages copied, or why it was not made. For tests and measurement. */
export const workerCheckpoints = {
  get last() {
    return last;
  },
};

interface Checkpointer {
  sqlite: Database.Database;
  file: string;
  timer: NodeJS.Timeout;
  running: Promise<void> | null;
  next: Promise<void> | null;
  stopped: boolean;
  failures: number;
  /** SQLite's own checkpoint is on again for now (see above), and why. */
  fallback: "failing" | "growing" | null;
  /** The log's pages when it was found growing: fewer later means it has been used from its start again. */
  grownTo: number;
  pending: number;
  pendingSince: number;
  made: number;
  /**
   * Until when no copy is started for the log's size: the last could not copy all of it (a reader still needs what is
   * left, or the worker failed), and another at once would do no better.
   */
  heldOffUntil: number;
  warn: (message: string) => void;
}
const checkpointers = new WeakMap<Database.Database, Checkpointer>();

/**
 * The log's pages, and those not yet copied into the database, from the wal-index header (https://sqlite.org/walformat.html:
 * mxFrame at byte 16, nBackfill at byte 96, in the machine's byte order). Null when there is no wal-index to read.
 */
export function logPages(file: string): { pages: number; pending: number } | null {
  let fd: number | undefined;
  try {
    fd = fs.openSync(`${file}-shm`, "r");
    const header = Buffer.alloc(100);
    if (fs.readSync(fd, header, 0, 100, 0) < 100) return null;
    const read = (offset: number) => (os.endianness() === "LE" ? header.readUInt32LE(offset) : header.readUInt32BE(offset));
    const pages = read(16);
    const copied = read(96);
    return { pages, pending: copied <= pages ? pages - copied : pages };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * From now on the server's connection makes no checkpoint: a worker does, as described above. Does nothing for a
 * database in memory or without its write-ahead log. Returns what stops it, waiting for a copy under way.
 */
export function startCheckpointer(
  sqlite: Database.Database,
  file: string,
  warn: (message: string) => void = () => {},
): () => Promise<void> {
  if (file === ":memory:" || checkpointers.has(sqlite)) return async () => {};
  if (String(sqlite.pragma("journal_mode", { simple: true })) !== "wal" || logPages(file) === null) return async () => {};
  sqlite.pragma("wal_autocheckpoint = 0");
  const checkpointer: Checkpointer = {
    sqlite,
    file,
    timer: setInterval(() => tick(checkpointer), checkpointTuning.tickMs),
    running: null,
    next: null,
    stopped: false,
    failures: 0,
    fallback: null,
    grownTo: 0,
    pending: 0,
    pendingSince: Date.now(),
    made: 0,
    heldOffUntil: 0,
    warn,
  };
  checkpointer.timer.unref();
  checkpointers.set(sqlite, checkpointer);
  return async () => {
    checkpointer.stopped = true;
    clearInterval(checkpointer.timer);
    await checkpointer.next;
    await checkpointer.running;
    checkpointers.delete(sqlite);
  };
}

/** For tests: whether the server's connection has its checkpoints made apart, how many have been made, and whether SQLite's own is on again. */
export function checkpointerState(sqlite: Database.Database): { made: number; fallback: string | null } | null {
  const checkpointer = checkpointers.get(sqlite);
  return checkpointer ? { made: checkpointer.made, fallback: checkpointer.fallback } : null;
}

function tick(checkpointer: Checkpointer): void {
  if (checkpointer.stopped) return;
  const log = logPages(checkpointer.file);
  if (!log) return;
  const now = Date.now();
  if (log.pending !== checkpointer.pending) {
    checkpointer.pending = log.pending;
    checkpointer.pendingSince = now;
  }
  const { sqlite } = checkpointer;
  if (checkpointer.fallback === "growing" && log.pages < checkpointer.grownTo && sqlite.open) {
    // Used from its start again: the worker makes the checkpoints once more.
    sqlite.pragma("wal_autocheckpoint = 0");
    checkpointer.fallback = null;
  } else if (checkpointer.fallback === null && log.pages >= checkpointTuning.hardFrames && sqlite.open) {
    checkpointer.warn(
      `The database's write-ahead log holds ${log.pages} pages and is not being used from its start again; SQLite's own checkpoint makes the next copy.`,
    );
    sqlite.pragma(`wal_autocheckpoint = ${SQLITE_AUTOCHECKPOINT}`);
    checkpointer.fallback = "growing";
    checkpointer.grownTo = log.pages;
  }
  const quiet = log.pending > 0 && now - checkpointer.pendingSince >= checkpointTuning.quietMs;
  if (quiet || (log.pending >= checkpointTuning.frames && now >= checkpointer.heldOffUntil)) {
    // Not again for a quiet log until it has been quiet as long once more.
    checkpointer.pendingSince = now;
    void checkpointNow(sqlite);
  }
}

/**
 * Has a worker copy the log into the database now, and resolves once it has. A call while one is under way waits for
 * it and then for one more, which copies what was written meanwhile; calls that overlap share that one.
 */
export function checkpointNow(sqlite: Database.Database): Promise<void> {
  const checkpointer = checkpointers.get(sqlite);
  if (!checkpointer || checkpointer.stopped) return Promise.resolve();
  if (checkpointer.next) return checkpointer.next;
  if (checkpointer.running) {
    const next = checkpointer.running.then(() => {
      checkpointer.next = null;
      return checkpointer.stopped ? undefined : run(checkpointer);
    });
    checkpointer.next = next;
    return next;
  }
  return run(checkpointer);
}

function run(checkpointer: Checkpointer): Promise<void> {
  const made = (async () => {
    try {
      last = await checkpointInWorker(checkpointer.file);
      checkpointer.heldOffUntil = last.checkpointed < last.log ? Date.now() + checkpointTuning.quietMs : 0;
      checkpointer.failures = 0;
      if (checkpointer.fallback === "failing" && checkpointer.sqlite.open) {
        checkpointer.sqlite.pragma("wal_autocheckpoint = 0");
        checkpointer.fallback = null;
      }
    } catch (error) {
      last = { error: error instanceof Error ? error.message : String(error) };
      checkpointer.failures += 1;
      checkpointer.heldOffUntil = Date.now() + checkpointTuning.quietMs;
      if (checkpointer.failures >= FAILURES_BEFORE_FALLBACK && checkpointer.fallback === null && checkpointer.sqlite.open) {
        checkpointer.warn(
          `The database's log could not be copied in a worker (${last.error}); SQLite's own checkpoint makes the copies for now.`,
        );
        checkpointer.sqlite.pragma(`wal_autocheckpoint = ${SQLITE_AUTOCHECKPOINT}`);
        checkpointer.fallback = "failing";
      }
    } finally {
      checkpointer.made += 1;
    }
  })();
  const running = made.finally(() => {
    if (checkpointer.running === running) checkpointer.running = null;
  });
  checkpointer.running = running;
  return running;
}

/** Runs `write` and says how long it waited, for the disk or anything else: its time by the clock less this thread's own work. */
export function measureWait<T>(write: () => T): { value: T; waitedMs: number } {
  const cpu = process.threadCpuUsage();
  const started = performance.now();
  const value = write();
  const used = process.threadCpuUsage(cpu);
  return { value, waitedMs: Math.max(0, performance.now() - started - (used.user + used.system) / 1000) };
}

const paceFor = (ms: number) =>
  ms < checkpointTuning.paceFromMs ? 0 : Math.min(checkpointTuning.paceMaxMs, Math.round(ms * checkpointTuning.paceShare));

/**
 * Between two turns of long work that writes on the server's connection (a set of places read in, checked or removed):
 * when the log holds `frames` pages not yet copied, has a worker copy them now and waits, the work's writing stopped
 * meanwhile; then pauses in proportion to how long the copy took, or the last write waited (`waitedMs`), when that
 * was long. Otherwise lets the server's other requests through and goes on.
 */
export async function betweenWrites(sqlite: Database.Database, waitedMs = 0): Promise<void> {
  let pause = paceFor(waitedMs);
  const checkpointer = checkpointers.get(sqlite);
  if (
    checkpointer &&
    !checkpointer.stopped &&
    Date.now() >= checkpointer.heldOffUntil &&
    (logPages(checkpointer.file)?.pending ?? 0) >= checkpointTuning.frames
  ) {
    const started = performance.now();
    await checkpointNow(sqlite);
    pause = Math.max(pause, paceFor(performance.now() - started));
  }
  if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
  else await yieldToEventLoop();
}

function checkpointInWorker(file: string): Promise<{ log: number; checkpointed: number; passes: number }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl(new URL("./wal-checkpoint.worker.ts", import.meta.url), "wal-checkpoint"), {
      workerData: { file },
    });
    // Never while better-sqlite3 loads in it, which would abort the server (sqlite-worker.ts).
    const end = endWhenLoaded(worker, file);
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      end();
      finish();
    };
    worker.on(
      "message",
      (
        message: { ok: true; log: number; checkpointed: number; passes: number } | { ok: false; message: string } | typeof SQLITE_LOADED,
      ) => {
        if (message === SQLITE_LOADED) return;
        settle(() =>
          message.ok
            ? resolve({ log: message.log, checkpointed: message.checkpointed, passes: message.passes })
            : reject(new Error(message.message)),
        );
      },
    );
    worker.once("error", (error) => settle(() => reject(error)));
    worker.once("exit", (code) => settle(() => reject(new Error(`The checkpoint worker stopped unexpectedly (${code}).`))));
  });
}
