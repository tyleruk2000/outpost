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

/** `wal_checkpoint(TRUNCATE)` until it is not kept busy by a reader, waiting longer each time; false if it never was. */
export function emptyLog(db: InstanceType<typeof Database>, waits: number[] = [0, 50, 200, 500, 1000, 2000]): boolean {
  for (const wait of waits) {
    if (wait) sleep(wait);
    const [row] = db.pragma("wal_checkpoint(TRUNCATE)") as Array<{ busy: number }>;
    if (!row || row.busy === 0) return true;
  }
  return false;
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
