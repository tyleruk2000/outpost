/**
 * Erasing what an encrypting save removes from the database: freed pages written over with zeros, passages taken out
 * of the full-text index with its erasing on, and the write-ahead log emptied once a reader lets it be
 * (`SearchService.scrubbing`).
 */
import type { AppContext } from "../../core/context.ts";
import { emptyLog } from "../database/erase.ts";

/** Freed space an encrypting save writes over at once, on the server's thread; more goes to a job. */
const ERASE_INLINE_BYTES = 16 * 1024 * 1024;
/** How long apart the write-ahead log is tried again when a reader kept it from being emptied. */
const EMPTY_LOG_WAITS_MS = [250, 1000, 2000, 5000, 10_000, 30_000, 60_000, 120_000, 300_000];

export interface Erasing {
  /** Runs `work` with whatever it deletes erased. */
  erasing<T>(work: () => T): T;
  scrubbing<T>(work: () => T): T;
  erasePending(): boolean;
  emptyLogSoon(): void;
  setEraseInlineBytes(bytes: number | undefined): void;
}

export function createErasing(ctx: AppContext): Erasing {
  const { sqlite } = ctx;

  let eraseInlineBytes = ERASE_INLINE_BYTES;

  /**
   * Writes zeros over every page on the database's free list, when there is little of it
   * (`eraseInlineBytes`). SQLite has no command for it, so the pages are taken into use by a
   * blob of zeros, which SQLite writes into them, and freed again. More than that is left to a
   * `database.erase` job, which does the same in the worker a step at a time (database/erase.ts).
   */
  function eraseFreePages(): void {
    const free = () => Number(sqlite.pragma("freelist_count", { simple: true }));
    if (free() === 0) return;
    const pageSize = Number(sqlite.pragma("page_size", { simple: true }));
    if (free() * pageSize <= eraseInlineBytes) {
      try {
        sqlite.transaction(() => {
          sqlite.exec("DROP TABLE IF EXISTS outpost_erasing_now; CREATE TABLE outpost_erasing_now (zeros BLOB)");
          const fill = sqlite.prepare("INSERT INTO outpost_erasing_now (zeros) VALUES (zeroblob(?))");
          for (let left = free(), rounds = 0; left > 0 && rounds < 1000; left = free(), rounds += 1) fill.run(left * pageSize);
          sqlite.exec("DROP TABLE outpost_erasing_now");
        })();
        return;
      } catch (error) {
        // The zeros did not fit (the disk full): undone, and left to the job, which takes the pages a step at a time
        // and is tried again until it has finished. What was saved stays saved.
        ctx.log.warn({ err: error }, "freed space could not be erased at once; it is left to a task");
      }
    }
    try {
      ctx.services.database.erase({ mergeIndex: false });
    } catch (error) {
      ctx.log.warn({ err: error }, "erasing freed space could not be queued; it is tried at the next start");
    }
  }

  /** Whether the log could not be emptied after the last erasing save, and is being tried again. */
  let logPending = false;
  let logTimer: NodeJS.Timeout | undefined;
  let logClosed = false;
  ctx.onClose.push(() => {
    logClosed = true;
    if (logTimer) clearTimeout(logTimer);
  });
  /**
   * Empties the log once, if nothing keeps it from that. Never waits holding the write lock for a reader (which
   * would hold up this thread and every other writer for the busy timeout): kept busy, it says so and is tried later.
   */
  function emptyLogNow(): boolean {
    try {
      return emptyLog(sqlite, [0]);
    } catch {
      return false;
    }
  }
  function emptyLogSoon(): void {
    if (emptyLogNow()) {
      logPending = false;
      return;
    }
    logPending = true;
    if (logTimer) return;
    let attempt = 0;
    const next = () => {
      if (logClosed) return;
      const wait = EMPTY_LOG_WAITS_MS[attempt];
      if (wait === undefined) {
        logTimer = undefined;
        ctx.log.warn(
          "Something kept reading the database for over eight minutes, so the write-ahead log still holds what an encrypting save removed. It is folded in and emptied at the next erasing save or restart.",
        );
        return;
      }
      attempt += 1;
      logTimer = setTimeout(() => {
        if (logClosed) return;
        if (emptyLogNow()) {
          logPending = false;
          logTimer = undefined;
          return;
        }
        next();
      }, wait);
      logTimer.unref();
    };
    ctx.log.warn("Something was reading the database, so the write-ahead log is emptied once it has finished.");
    next();
  }

  /** How many saves are erasing as they go: the settings are turned on by the first and back by the last. */
  let erasingDepth = 0;
  const indexSecureDelete = (on: boolean) => {
    // Written out, not bound: the index only takes this setting as a whole number, and a bound number arrives as a real.
    // Both indexes: the keyword index, and the words as written that "Did you mean" chooses from.
    for (const index of ["chunks_fts", "chunks_words"]) {
      sqlite.exec(`INSERT INTO ${index}(${index}, rank) VALUES('secure-delete', ${on ? 1 : 0})`);
    }
  };
  /** Runs `work` with whatever it deletes erased: freed pages zeroed, passages taken out of the index rather than marked gone. */
  function erasing<T>(work: () => T): T {
    if (erasingDepth > 0) return work();
    const secureDeleteWas = Number(sqlite.pragma("secure_delete", { simple: true }));
    sqlite.pragma("secure_delete = ON");
    indexSecureDelete(true);
    erasingDepth += 1;
    try {
      return work();
    } finally {
      erasingDepth -= 1;
      // Put back: erasing costs more than unlinking, and what cannot be encrypted does not need it.
      try {
        indexSecureDelete(false);
      } catch (error) {
        ctx.log.error({ err: error }, "the search index's erasing could not be turned off again");
      }
      sqlite.pragma(`secure_delete = ${secureDeleteWas === 1 ? "ON" : secureDeleteWas === 2 ? "FAST" : "OFF"}`);
    }
  }

  return {
    erasing,
    scrubbing(work) {
      try {
        return erasing(() => {
          const result = work();
          eraseFreePages();
          return result;
        });
      } finally {
        // The log still holds the old pages until it is folded in and emptied; a reader can keep it from that for a while.
        emptyLogSoon();
      }
    },

    erasePending: () => logPending || ctx.services.database.erasing(),
    emptyLogSoon,
    setEraseInlineBytes(bytes) {
      eraseInlineBytes = bytes ?? ERASE_INLINE_BYTES;
    },
  };
}
