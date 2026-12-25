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
 * holds `frames` pages not yet copied, or has held `quietFrames` or more unchanged for `quietMs`, a worker on a
 * connection of its own copies them (PASSIVE, waiting for nobody). Less is left in the log, where SQLite reads it, a
 * crash keeps it and shutdown copies it: a copy of all of it means a sync to start it again (below). Long work that writes calls `betweenWrites` at its turns, which has the
 * copy made then and waits for it, and pauses a while after a write or a copy that waited long for the disk, so that
 * the card's queue drains and the server's reads get their turn; on a fast disk nothing waits that long.
 *
 * A checkpoint only moves what is committed from one file to the other: a crash before it is made leaves the log for
 * SQLite to read at the next start, as before. Closing the server's connection at shutdown copies what is left.
 *
 * The log is used again from its start (it does not grow) only by the first write after a checkpoint that copied all
 * of it. A write made while a worker copied (a job's progress, say) meant the copy was never all of it, and on the Pi
 * the log grew to 2.6 GB while England's places were read in (outpost-g1h3). The worker therefore copies again, at
 * once, what was written while it copied, until nothing more was.
 *
 * On the Pi that was not enough: each copy took seconds (the sync after it waits for the card), a job's progress is
 * written every half second and the duplicate check wrote its marks between, so every pass found more than the last
 * and the log was only ever all copied at moments a write had already followed. It was never used from its start
 * again during a 44-minute duplicate check, and stood at 39,828 pages when removal began (outpost-g1h3). So after
 * its first copies the worker asks the server's thread to hold back its own writes (`writesHeldBack`, true from the
 * moment it asks): the request is taken between two turns of the event loop, when no write of this thread is under
 * way; long work then waits in `betweenWrites`, a job's progress and a download's figures are kept to be written
 * after; and the worker copies the rest with nothing new coming, and lets them go on. Copying takes no lock a writer
 * needs, so a write made all the same (a person's, say) is never kept waiting by it: the copy merely does not catch
 * up, and is tried again. A log longer than `journal_size_limit` is cut back to nothing then (TRUNCATE), which copies
 * nothing more and holds the write lock only for that, rather than left for the server's next write to cut back.
 *
 * The write that starts the log again writes it a new header and, with `synchronous = NORMAL`, syncs it there and
 * then (sqlite3WalFrames, `syncHeader`): the only sync of the log a commit makes. Left to the server's next write,
 * that sync was made on its thread, and with the log copied every time it went quiet, nearly every small write did
 * it; on the Pi, while stored backups were checked, the server's thread waited in it up to 7.4 s (outpost-epcw). So
 * the worker makes that write itself, still holding the server's writes back: `user_version` set to what it is. It
 * holds the write lock while the card syncs, and a write made all the same then waits for it in `busy_timeout`.
 *
 * Should the log still grow past `hardFrames`, the warning says so and a copy is made at once, as above. SQLite's own
 * checkpoint is never let make it on the server's connection again: as removal began on the Pi it did, and held the
 * server's thread 50 s syncing 155 MB into the database. A worker that keeps failing is said once, and tried again.
 */
import { Worker } from "node:worker_threads";
import type Database from "better-sqlite3";
import { yieldToEventLoop } from "./event-loop.ts";
import { workerUrl } from "./paths.ts";
import { endWhenLoaded, SQLITE_LOADED } from "./sqlite-worker.ts";
import { HOLD, logPages } from "./wal-hold.ts";

export { logPages };

/** How the checkpointer decides; changed only by tests, before the server starts. */
export const checkpointTuning = {
  /** Pages in the log not yet copied that start a copy: 16 MiB of 4 KiB pages, a quarter of `journal_size_limit`. */
  frames: 4_096,
  /** Pages in the log, copied or not, past which it is taken not to be used from its start again: said, and copied at once. */
  hardFrames: 32_768,
  /**
   * A remainder smaller than `frames` but of this many pages or more is copied once the log has not changed for
   * `quietMs`. Less is left in the log: each copy of all of it means a sync to start it again (outpost-epcw).
   */
  quietFrames: 1_024,
  quietMs: 10_000,
  /** How often the log is looked at. */
  tickMs: 1_000,
  /** A write or copy that waited this long for the disk is followed by a pause. */
  paceFromMs: 100,
  /** The pause, as a share of that wait, and at most. */
  paceShare: 0.5,
  paceMaxMs: 2_000,
  /** How long the worker waits for the server to hold back its writes, and the longest they are held back. */
  holdWaitMs: 5_000,
  holdMaxMs: 120_000,
  /** Pages from which a log all copied is cut back to nothing; 0 for `journal_size_limit`'s. */
  truncateFrom: 0,
  /** For tests: how long each copy takes beyond its own work, as the sync after it does on a Raspberry Pi's card. */
  passDelayMs: 0,
};

const FAILURES_BEFORE_WARNING = 3;

type Copied = { log: number; checkpointed: number; passes: number; whole: boolean; held: boolean; truncated: boolean; restarted: boolean };
type Outcome = Copied | { error: string } | null;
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
  /** The log is past `hardFrames`, and this has been said; or the worker has failed that often, and this has been said. */
  warnedLong: boolean;
  warnedFailing: boolean;
  pending: number;
  pendingSince: number;
  made: number;
  /** How many times the server's writes were held back for a copy to finish, and how many warnings were given. */
  holds: number;
  warnings: number;
  /** A log this long or longer is cut back to nothing once copied: `journal_size_limit`, in pages. */
  truncateFrom: number;
  /**
   * Until when no copy is started for the log's size: the last could not copy all of it (a reader still needs what is
   * left, or the worker failed), and another at once would do no better.
   */
  heldOffUntil: number;
  /** Until when a log past `hardFrames` is not copied again for being so. */
  longRetryAt: number;
  warn: (message: string) => void;
}
const checkpointers = new WeakMap<Database.Database, Checkpointer>();

/**
 * The server's own writes held back while a worker copies the last of the log, and what waits for them to go on; and
 * the words of the workers under way, each asking to hold them back from the moment it sets `HOLD.asked`.
 */
let holding = 0;
let resume: Array<() => void> = [];
const asking = new Set<Int32Array>();

function wake(): void {
  if (writesHeldBack()) return;
  const waiting = resume;
  resume = [];
  for (const go of waiting) go();
}

/**
 * Whether the server's writes are held back now, for a moment, while a worker copies the last of the log. What can
 * wait (a job's progress, a download's figures) is kept for later rather than written; long work waits in
 * `betweenWrites`. A write made all the same is never refused nor kept waiting: it only means the copy may not finish.
 */
export function writesHeldBack(): boolean {
  if (holding > 0) return true;
  // Asked and not yet answered: nothing that can wait is started before the answer, between the worker's copy and it.
  for (const word of asking) if (Atomics.load(word, 0) === HOLD.asked) return true;
  return false;
}

/** Resolves once the server's writes are no longer held back (at once when they are not). */
export function whenWritesGoOn(): Promise<void> {
  return writesHeldBack() ? new Promise((resolve) => resume.push(resolve)) : Promise.resolve();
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
  const limit = Number(sqlite.pragma("journal_size_limit", { simple: true }));
  const pageSize = Number(sqlite.pragma("page_size", { simple: true })) || 4_096;
  const checkpointer: Checkpointer = {
    sqlite,
    file,
    timer: setInterval(() => tick(checkpointer), checkpointTuning.tickMs),
    running: null,
    next: null,
    stopped: false,
    failures: 0,
    warnedLong: false,
    warnedFailing: false,
    pending: 0,
    pendingSince: Date.now(),
    made: 0,
    holds: 0,
    warnings: 0,
    truncateFrom: limit >= 0 ? Math.max(1, Math.ceil(limit / pageSize)) : 2 ** 31 - 1,
    heldOffUntil: 0,
    longRetryAt: 0,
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

/** For tests: whether the server's connection has its checkpoints made apart; how many were made, held its writes back, or were warned of. */
export function checkpointerState(sqlite: Database.Database): { made: number; holds: number; warnings: number } | null {
  const checkpointer = checkpointers.get(sqlite);
  return checkpointer ? { made: checkpointer.made, holds: checkpointer.holds, warnings: checkpointer.warnings } : null;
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
  // Grown long all the same (written to by what does not stop at `betweenWrites`, or a reader long in the way): said
  // once, and copied now whatever held copies off. Still by the worker, the server's writes held back for its last
  // part: SQLite's own checkpoint, let make it on this thread, held the server's thread 50 s on a Raspberry Pi as a
  // set of places began to be removed, syncing 155 MB into the database (outpost-g1h3).
  const long = log.pages >= checkpointTuning.hardFrames;
  if (long && !checkpointer.warnedLong) {
    checkpointer.warnedLong = true;
    checkpointer.warnings += 1;
    checkpointer.warn(
      `The database's write-ahead log holds ${log.pages} pages and has not been used from its start again; a worker copies it, the server's own writes held back for the last of it.`,
    );
  } else if (!long) checkpointer.warnedLong = false;
  const quiet = log.pending >= Math.max(1, checkpointTuning.quietFrames) && now - checkpointer.pendingSince >= checkpointTuning.quietMs;
  const due = log.pending >= checkpointTuning.frames && now >= checkpointer.heldOffUntil;
  // A long log at once, then again only after a while should it stay long (a reader in the way of every copy).
  const longDue = long && !checkpointer.running && now >= checkpointer.longRetryAt;
  if (longDue) checkpointer.longRetryAt = now + checkpointTuning.quietMs;
  if (quiet || due || longDue) {
    // Not again for a quiet log until it has been quiet as long once more.
    checkpointer.pendingSince = now;
    void checkpointNow(checkpointer.sqlite);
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
      const outcome = await checkpointInWorker(checkpointer);
      last = outcome;
      // So much left that a reader must still need it (not one caught reading for a moment): not again by size for a
      // while, as another at once would do no better. Otherwise again as soon as the log is long enough once more.
      checkpointer.heldOffUntil = outcome.log - outcome.checkpointed >= checkpointTuning.frames ? Date.now() + checkpointTuning.quietMs : 0;
      checkpointer.failures = 0;
      checkpointer.warnedFailing = false;
    } catch (error) {
      last = { error: error instanceof Error ? error.message : String(error) };
      checkpointer.failures += 1;
      checkpointer.heldOffUntil = Date.now() + checkpointTuning.quietMs;
      if (checkpointer.failures >= FAILURES_BEFORE_WARNING && !checkpointer.warnedFailing) {
        // Still never made on the server's thread: the log grows until a worker can copy it, which the warning says.
        checkpointer.warnedFailing = true;
        checkpointer.warnings += 1;
        checkpointer.warn(`The database's log could not be copied in a worker (${last.error}); it is tried again every few seconds.`);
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
  if (writesHeldBack()) {
    const started = performance.now();
    await whenWritesGoOn();
    pause = Math.max(pause, paceFor(performance.now() - started));
  }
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

type WorkerAnswer = ({ ok: true } & Copied) | { ok: false; message: string } | { hold: true } | typeof SQLITE_LOADED;

function checkpointInWorker(checkpointer: Checkpointer): Promise<Copied> {
  const { file } = checkpointer;
  const hold = new Int32Array(new SharedArrayBuffer(4));
  asking.add(hold);
  let holdTimer: NodeJS.Timeout | undefined;
  let holds = false;
  /** The server's writes go on: the worker is told, and what waited for them goes on in turn. */
  const release = () => {
    clearTimeout(holdTimer);
    Atomics.store(hold, 0, HOLD.released);
    Atomics.notify(hold, 0);
    asking.delete(hold);
    if (holds) {
      holds = false;
      holding -= 1;
    }
    wake();
  };
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl(new URL("./wal-checkpoint.worker.ts", import.meta.url), "wal-checkpoint"), {
      workerData: {
        file,
        hold,
        holdWaitMs: checkpointTuning.holdWaitMs,
        truncateFrom: checkpointTuning.truncateFrom || checkpointer.truncateFrom,
        passDelayMs: checkpointTuning.passDelayMs,
      },
    });
    // Never while better-sqlite3 loads in it, which would abort the server (sqlite-worker.ts).
    const end = endWhenLoaded(worker, file);
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      release();
      end();
      finish();
    };
    worker.on("message", (message: WorkerAnswer) => {
      if (message === SQLITE_LOADED) return;
      if ("hold" in message) {
        // Handled between two turns of the event loop, so no write of this thread's is under way: from now on, until
        // released, none of the long work's turns nor any progress is written. Only if the worker still asks.
        if (settled || checkpointer.stopped) {
          // Refused (the server is stopping): the worker is told at once rather than left to wait.
          Atomics.compareExchange(hold, 0, HOLD.asked, HOLD.released);
          Atomics.notify(hold, 0);
          wake();
          return;
        }
        if (Atomics.compareExchange(hold, 0, HOLD.asked, HOLD.held) !== HOLD.asked) return;
        holds = true;
        holding += 1;
        checkpointer.holds += 1;
        Atomics.notify(hold, 0);
        holdTimer = setTimeout(release, checkpointTuning.holdMaxMs);
        holdTimer.unref();
        return;
      }
      settle(() =>
        message.ok
          ? resolve({
              log: message.log,
              checkpointed: message.checkpointed,
              passes: message.passes,
              whole: message.whole,
              held: message.held,
              truncated: message.truncated,
              restarted: message.restarted,
            })
          : reject(new Error(message.message)),
      );
    });
    worker.once("error", (error) => settle(() => reject(error)));
    worker.once("exit", (code) => settle(() => reject(new Error(`The checkpoint worker stopped unexpectedly (${code}).`))));
  });
}
