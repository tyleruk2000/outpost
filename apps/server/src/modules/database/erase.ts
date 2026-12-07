/**
 * Erasing what the database file still holds of things removed from it, away from the
 * server's own thread (in the database worker, `database.worker.ts`), in short steps that
 * each commit, so that the server's own writes wait at most one step and a stop part way
 * loses nothing: the next run carries on from what is there.
 *
 *  - The search index's parts are merged (`mergeIndex`), a little at a time, which drops the
 *    entries that only mark a passage deleted: they hold the words of what was deleted.
 *    Every page that frees is written over with zeros (`secure_delete = ON`).
 *  - Every page on the free list is written over with zeros. SQLite has no command for it:
 *    the pages are taken into use by blobs of zeros, which SQLite writes into them, and
 *    freed again when the blobs' table goes.
 *  - The write-ahead log, which holds the old pages until it is folded in, is emptied.
 */
import Database from "better-sqlite3";

/** Table the free pages are taken into; another name from the one an encrypting save uses inline. */
export const ERASING_TABLE = "outpost_erasing";
const STEP_PAGES = 1024;
const MERGE_PAGES = 256;
const MAX_STEPS = 1_000_000;

export interface EraseResult {
  /** Pages written over with zeros on the free list. */
  zeroedPages: number;
  /** Steps of merging the index. */
  mergeSteps: number;
  /** Whether the write-ahead log could be emptied; false while something kept reading. */
  logEmptied: boolean;
}

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Folds the write-ahead log into the database and empties it, without ever making the
 * server's own writes wait on it for long.
 *
 * A TRUNCATE checkpoint takes the write lock first and then, still holding it, waits (for as
 * long as the connection's busy timeout) for every reader on an older snapshot to finish,
 * copies the log in and syncs. With the erase's busy timeout of 10 seconds and something
 * reading, that held the lock for longer than the server's 5 seconds, and a job's end could
 * not be written (a Raspberry Pi, 7 December 2026). So the log is copied in first with a
 * PASSIVE checkpoint, which takes no write lock and waits for nobody; only the emptying is a
 * TRUNCATE, with no busy wait at all: kept busy, it gives up at once, lets go of the lock,
 * and is tried again after the next wait. Returns false if it never got through.
 */
export function emptyLog(db: InstanceType<typeof Database>, waits: number[] = [0, 50, 200, 500, 1000, 2000]): boolean {
  const busyTimeout = Number(db.pragma("busy_timeout", { simple: true }));
  try {
    for (const wait of waits) {
      if (wait) sleep(wait);
      db.pragma(`busy_timeout = ${busyTimeout}`);
      db.pragma("wal_checkpoint(PASSIVE)");
      db.pragma("busy_timeout = 0");
      const [row] = db.pragma("wal_checkpoint(TRUNCATE)") as Array<{ busy: number }>;
      if (!row || row.busy === 0) return true;
    }
    return false;
  } finally {
    db.pragma(`busy_timeout = ${busyTimeout}`);
  }
}

export function eraseFile(file: string, options: { mergeIndex: boolean }): EraseResult {
  const db = new Database(file, { fileMustExist: true });
  try {
    db.pragma("busy_timeout = 10000");
    db.pragma("secure_delete = ON");
    let mergeSteps = 0;
    if (options.mergeIndex) {
      const total = db.prepare("SELECT total_changes() AS n").pluck();
      for (const index of ["chunks_fts", "chunks_words"]) {
        const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(index);
        if (!exists) continue;
        // A negative amount merges parts of any size, until the index is one part (sqlite.org/fts5.html, "merge").
        const merge = db.prepare(`INSERT INTO ${index}(${index}, rank) VALUES('merge', -${MERGE_PAGES})`);
        for (let step = 0; step < MAX_STEPS; step += 1) {
          const before = total.get() as number;
          merge.run();
          mergeSteps += 1;
          if ((total.get() as number) - before < 2) break;
        }
      }
    }

    const pageSize = Number(db.pragma("page_size", { simple: true }));
    const free = () => Number(db.pragma("freelist_count", { simple: true }));
    db.exec(`CREATE TABLE IF NOT EXISTS ${ERASING_TABLE} (zeros BLOB)`);
    const fill = db.prepare(`INSERT INTO ${ERASING_TABLE} (zeros) VALUES (zeroblob(?))`);
    let zeroedPages = 0;
    for (let step = 0, left = free(); left > 0 && step < MAX_STEPS; step += 1, left = free()) {
      const pages = Math.min(left, STEP_PAGES);
      fill.run(pages * pageSize);
      zeroedPages += pages;
    }
    // The pages it holds are zeros already: freeing them needs no erasing again.
    db.pragma("secure_delete = OFF");
    db.exec(`DROP TABLE ${ERASING_TABLE}`);
    return { zeroedPages, mergeSteps, logEmptied: emptyLog(db) };
  } finally {
    db.close();
  }
}
