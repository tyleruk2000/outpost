/**
 * A large write's copy from the write-ahead log into the database, made in a worker.
 *
 * SQLite copies the log into the database (a checkpoint) by itself when a transaction
 * commits and the log has grown past 1,000 pages, in the call that committed: on the
 * server's thread. After one large transaction (a country's set of nearby places made
 * visible at once, 523,614 records: 173 MB of log) that copy took 0.3 s on a Mac's SSD and
 * longer on a Raspberry Pi's SD card, during which nothing else was answered (outpost-g1h3).
 *
 * `withCheckpointApart` turns the automatic checkpoint off on the server's connection for
 * the work given, then has a worker, on a connection of its own, make the checkpoint
 * (PASSIVE, so that it waits for nobody), and only then turns the automatic one back on.
 * What is committed is committed either way: a checkpoint only moves it from one file to
 * the other, and a crash before it is made leaves the log for SQLite to read next time.
 * Calls that overlap share one: the last to end starts the worker. Long work that writes
 * as it goes calls `checkpointWhileApart` now and then, and the commits of its turns copy
 * nothing on the server's thread: on a Mac a commit that also copied the log took up to
 * 0.5 s while a country's set was removed, against 0.17 s without (outpost-g1h3).
 */
import { Worker } from "node:worker_threads";
import type Database from "better-sqlite3";
import { workerUrl } from "./paths.ts";
import { endWhenLoaded, SQLITE_LOADED } from "./sqlite-worker.ts";

interface Held {
  count: number;
  /** The connection's own setting, put back at the end. */
  pages: number;
}
const held = new WeakMap<Database.Database, Held>();

type Outcome = { log: number; checkpointed: number } | { error: string } | null;
let last: Outcome = null;
/** What the last checkpoint made in a worker did: pages in the log and pages copied, or why it was not made. For tests and measurement. */
export const workerCheckpoints = {
  get last() {
    return last;
  },
};

export async function withCheckpointApart<T>(sqlite: Database.Database, file: string, work: () => T | Promise<T>): Promise<T> {
  // Only a log on disk has a checkpoint to move.
  if (file === ":memory:" || String(sqlite.pragma("journal_mode", { simple: true })) !== "wal") return await work();
  let state = held.get(sqlite);
  if (!state) {
    state = { count: 0, pages: Number(sqlite.pragma("wal_autocheckpoint", { simple: true })) };
    held.set(sqlite, state);
    sqlite.pragma("wal_autocheckpoint = 0");
  }
  state.count += 1;
  try {
    return await work();
  } finally {
    state.count -= 1;
    if (state.count === 0) {
      try {
        last = await checkpointInWorker(file);
      } catch (error) {
        // Not made apart: the next commit on the server's connection makes it, as before.
        last = { error: error instanceof Error ? error.message : String(error) };
      }
      // Another call may have started while the worker ran: it has the checkpoint off again, and ends it itself.
      if (state.count === 0) {
        held.delete(sqlite);
        if (sqlite.open) sqlite.pragma(`wal_autocheckpoint = ${state.pages}`);
      }
    }
  }
}

/**
 * Within `withCheckpointApart`, during long work that goes on writing (a country's set read in, or removed, a turn at a
 * time): has a worker copy what the log holds so far into the database now, and waits for it, so that the log does not
 * grow without end while SQLite's own checkpoint is off. The server's thread goes on answering meanwhile; outside
 * `withCheckpointApart` it does nothing, as SQLite's own checkpoint is on.
 */
export async function checkpointWhileApart(sqlite: Database.Database, file: string): Promise<void> {
  if (!held.has(sqlite)) return;
  try {
    last = await checkpointInWorker(file);
  } catch (error) {
    last = { error: error instanceof Error ? error.message : String(error) };
  }
}

function checkpointInWorker(file: string): Promise<{ log: number; checkpointed: number }> {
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
      (message: { ok: true; log: number; checkpointed: number } | { ok: false; message: string } | typeof SQLITE_LOADED) => {
        if (message === SQLITE_LOADED) return;
        settle(() => (message.ok ? resolve({ log: message.log, checkpointed: message.checkpointed }) : reject(new Error(message.message))));
      },
    );
    worker.once("error", (error) => settle(() => reject(error)));
    worker.once("exit", (code) => settle(() => reject(new Error(`The checkpoint worker stopped unexpectedly (${code}).`))));
  });
}
