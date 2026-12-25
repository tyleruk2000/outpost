/** Copies the database's write-ahead log into the database away from the server's thread (see `wal-checkpoint.ts`). */
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { loadSqliteFirst } from "./sqlite-worker.ts";
import { HOLD } from "./wal-hold.ts";

/**
 * Copies made at most before the server's own writes are held back, and after. A copy that finds the log as long as
 * the one before it copied had nothing more to copy: the log is then all in the database, and the next write uses it
 * from its start (wal-checkpoint.ts). Two before: the first copies the bulk, and if more came while it did, more will
 * come while the next does; held back sooner, they are held back for less.
 */
const PASSES_BEFORE = 2;
const PASSES_HELD = 4;

type Result = { busy: number; log: number; checkpointed: number };

const { file, hold, holdWaitMs, truncateFrom, passDelayMs } = workerData as {
  file: string;
  /** Shared with the host (wal-hold.ts): `HOLD.asked` is set here, `HOLD.held` and `HOLD.released` there. */
  hold: Int32Array;
  /** How long to wait for the host to hold back its writes. */
  holdWaitMs: number;
  /** A log of this many pages or more is cut back to nothing once it is all copied (TRUNCATE), not left at its size. */
  truncateFrom: number;
  /** For tests (see `passive`). */
  passDelayMs: number;
};

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

try {
  // Before anything else, so that the host never ends this worker while the addon loads (sqlite-worker.ts).
  loadSqliteFirst(Database, parentPort);
  const db = new Database(file, { fileMustExist: true });
  // For tests, a copy as slow as on a Raspberry Pi's card, whose sync after it took seconds: it copies what the log
  // held when it began (a reader on a second connection keeps it to that), and ends `passDelayMs` later with what was
  // written meanwhile still to copy, saying, as a slow copy does, that it copied all it found.
  const slow = passDelayMs > 0 ? new Database(file, { fileMustExist: true }) : null;
  const passive = (): Result => {
    if (!slow) return (db.pragma("wal_checkpoint(PASSIVE)") as Result[])[0]!;
    slow.exec("BEGIN");
    slow.prepare("SELECT count(*) FROM sqlite_schema").get();
    sleep(passDelayMs);
    const [row] = db.pragma("wal_checkpoint(PASSIVE)") as Result[];
    slow.exec("COMMIT");
    return { busy: row!.busy, log: row!.checkpointed, checkpointed: row!.checkpointed };
  };
  /**
   * PASSIVE copies, waiting for nobody and taking no lock a writer needs, until one finds nothing new to copy (`whole`:
   * all the log is in the database) or one could not copy all it found (a reader still needs the rest), at most `most`.
   */
  const copy = (most: number): { result: Result; passes: number; whole: boolean } => {
    let result: Result = { busy: 0, log: 0, checkpointed: 0 };
    let passes = 0;
    for (let before = -1; passes < most; ) {
      result = passive();
      passes += 1;
      if (result.busy !== 0 || result.checkpointed < result.log) return { result, passes, whole: false };
      // Nothing written since the last, or the log already used from its start again by a write since.
      if (result.log <= before) return { result, passes, whole: true };
      before = result.log;
    }
    return { result, passes, whole: false };
  };
  try {
    let { result, passes, whole } = copy(PASSES_BEFORE);
    let held = false;
    let truncated = false;
    // Written to while it copied, every pass, as on a Raspberry Pi's card it always was (a job's progress every half
    // second, a copy taking seconds): the log was all copied only at moments a write had already followed, and was
    // never used from its start again (outpost-g1h3). So the server holds back its own writes, at a moment none is
    // under way on its thread, and what is left is copied with nothing new coming. A long log is held for too, to be
    // cut back below.
    // Asked too when a reader was in the way: that may have been the server's own thread, reading in the middle of a
    // turn of long work, and with its writes held back it reads nothing older than what is copied.
    if (!whole || result.log >= truncateFrom) {
      Atomics.store(hold, 0, HOLD.asked);
      parentPort?.postMessage({ hold: true });
      Atomics.wait(hold, 0, HOLD.asked, holdWaitMs);
      // Not answered in time (the server's thread busy): asked no more, so that it never holds back after this is done.
      if (Atomics.compareExchange(hold, 0, HOLD.asked, HOLD.released) === HOLD.held) {
        held = true;
        if (!whole) {
          const again = copy(PASSES_HELD);
          result = again.result;
          passes += again.passes;
          whole = again.whole;
        }
      }
    }
    // A long log is cut back to nothing while the server's writes are still held back: left to the server's thread,
    // its next write would cut it back to `journal_size_limit` itself. All of it is in the database by now, so this
    // copies nothing, and holds the write lock only as long as that takes, waiting a moment at most for a reader.
    if (held && whole && result.log >= truncateFrom && Atomics.load(hold, 0) === HOLD.held) {
      db.pragma("busy_timeout = 100");
      const [row] = db.pragma("wal_checkpoint(TRUNCATE)") as Result[];
      truncated = row?.busy === 0;
    }
    parentPort?.postMessage({ ok: true, log: result.log, checkpointed: result.checkpointed, passes, whole, held, truncated });
  } finally {
    slow?.close();
    db.close();
  }
} catch (error) {
  parentPort?.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) });
}
