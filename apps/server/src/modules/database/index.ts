/**
 * The database itself, for the Storage screen: where the file is and how big, what is in
 * it, what state it is in, and two things that look after it.
 *
 * Everything Outpost keeps that is not a file is in one SQLite file in the data
 * directory. This module only looks at that file and, when asked, checks it or rewrites
 * it without its unused pages. It owns no table.
 *
 * Three rules shape it:
 *
 *  - Opening the screen is cheap. `GET /api/database` reads the file's size, a few
 *    numbers from its header and some small tables. What needs every page read (the
 *    counts and where the bytes go) is worked out in a worker thread on a connection of
 *    its own, kept with the time it was worked out, and only worked out again when asked.
 *  - Checking is harmless: it reads, in a worker, as a job, and anyone may start one.
 *  - Reclaiming space (VACUUM) holds the database's write lock until it has finished.
 *    It is refused while any work is running, and while it runs other work waits, a
 *    backup cannot take its copy, and every request that would change something is
 *    refused with a message saying why. It cuts across what everyone else on the network
 *    is doing, so it follows the rule restarting Outpost follows: accepted from the
 *    computer Outpost runs on, or from anywhere with OUTPOST_ALLOW_REMOTE_ERASE.
 */
import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type { DatabaseCheck, DatabaseContents, DatabaseStatus, DatabaseVacuum } from "@outpost/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { AppError, conflict } from "../../core/errors.ts";
import { type JobRow, PermanentJobError, toJobDto } from "../../core/jobs.ts";
import { migrationsDir, workerUrl } from "../../core/paths.ts";
import { SPACE_RESERVE_BYTES } from "../../core/space-reserve.ts";
import { endWhenLoaded, SQLITE_LOADED } from "../../core/sqlite-worker.ts";
import { assertBackupRight, backupRight } from "../backup/right.ts";
import type { WorkerTask } from "./database.worker.ts";
import { ERASING_TABLE, type EraseResult } from "./erase.ts";
import { hasDbstat } from "./inspect.ts";

const QUEUE = "database";
const SUBJECT = "database";
export const CHECK_JOB = "database.check";
export const VACUUM_JOB = "database.vacuum";
export const REBUILD_SEARCH_JOB = "database.rebuild-search";
export const ERASE_JOB = "database.erase";
const ERASE_SUBJECT = "database-erase";
/**
 * In `library_meta` from when erasing freed space is asked for until an erase has finished:
 * a failed one (the disk full) or a stop part-way leaves it set, so the erase is tried again
 * on the next start and `erasing()` goes on saying so meanwhile.
 */
const ERASE_OWED_KEY = "database.eraseOwed";
/** How long after an erase failed it is tried again while the server runs. */
const ERASE_RETRY_MS = 15 * 60_000;

interface ErasePayload extends Record<string, unknown> {
  mergeIndex: boolean;
  /** A key in `library_meta` set once this has been done, with its tries counted beside it (`<key>.attempts`). */
  once?: string;
}

export interface DiskSpace {
  freeBytes: number;
  totalBytes: number;
  /** The device the folder is on, to tell whether two folders share a drive. */
  device: number;
}

export interface DatabaseService {
  /** Why nothing can be written to the database now (space is being reclaimed), or null. */
  busy(): string | null;
  /** What the Storage screen shows of the database; the device's status screen reads it too. */
  status(request: Parameters<typeof backupRight>[0]): Promise<DatabaseStatus>;
  /**
   * Runs `copy`, which takes a copy of the database (a backup's snapshot), unless space
   * is being reclaimed; reclaiming is refused while a copy is being taken.
   */
  whileCopying<T>(copy: () => Promise<T>): Promise<T>;
  /** Tests say how much room a folder's drive has. */
  setSpace(measure: ((dir: string) => Promise<DiskSpace | undefined>) | undefined): void;
  /** Tests hold a reclaim after it has stopped other work and before it starts rewriting. */
  setBeforeVacuum(hook: (() => Promise<void>) | undefined): void;
  /** Tests shorten how long a reclaim waits for changes under way to finish. */
  setDrainWait(ms: number | undefined): void;
  /**
   * Queues erasing freed space (and, with `mergeIndex`, merging the search index first) as a job
   * run in the worker; one already waiting that does as much is returned instead.
   */
  erase(options: { mergeIndex: boolean; title?: string; once?: string }): JobRow;
  /** Whether erasing is queued or under way, or was asked for and has not yet finished. */
  erasing(): boolean;
  /** Tests make an erase fail before it starts, as a full disk does. */
  setBeforeErase(hook: (() => void) | undefined): void;
  /** Rewrites a copy of the database (a backup's snapshot) without its unused space, in the worker. */
  compactCopy(file: string): Promise<void>;
}

declare module "../../core/context.ts" {
  interface Services {
    database: DatabaseService;
  }
}

const BUSY =
  "Outpost is reclaiming unused space in its database, and nothing can be changed until that has finished. Try again in a moment; the Storage screen shows when it is done.";

/** How long a reclaim waits for changes already under way (an upload, a reply being written) before it gives up. */
const DRAIN_WAIT_MS = 30_000;

/**
 * Methods that only read, on every path: WebDAV's PROPFIND and REPORT (the address book
 * for phones under /dav/) read as GET does.
 */
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS", "PROPFIND", "REPORT"]);

async function measureSpace(dir: string): Promise<DiskSpace | undefined> {
  try {
    const [stats, info] = await Promise.all([fs.promises.statfs(dir), fs.promises.stat(dir)]);
    return { freeBytes: stats.bavail * stats.bsize, totalBytes: stats.blocks * stats.bsize, device: info.dev };
  } catch {
    return undefined;
  }
}

/**
 * The folder SQLite writes its temporary files to on this system, found as SQLite finds
 * it on Unix: SQLITE_TMPDIR, TMPDIR, then /var/tmp, /usr/tmp and /tmp, the first that is
 * a folder it may write in. VACUUM builds the rewritten database there first.
 */
function sqliteTempDir(): string | undefined {
  if (process.platform === "win32") return process.env.TEMP ?? process.env.TMP;
  const candidates = [process.env.SQLITE_TMPDIR, process.env.TMPDIR, "/var/tmp", "/usr/tmp", "/tmp"];
  for (const dir of candidates) {
    if (!dir) continue;
    try {
      if (!fs.statSync(dir).isDirectory()) continue;
      fs.accessSync(dir, fs.constants.W_OK | fs.constants.X_OK);
      return dir;
    } catch {
      // Not usable; SQLite would try the next one too.
    }
  }
  return undefined;
}

/** How many layout steps this version of Outpost has, from the list drizzle keeps beside them. */
function knownMigrations(): number {
  try {
    const journal = JSON.parse(fs.readFileSync(path.join(migrationsDir, "meta", "_journal.json"), "utf8")) as { entries: unknown[] };
    return journal.entries.length;
  } catch {
    return 0;
  }
}

function runInWorker<T>(task: WorkerTask, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl(new URL("./database.worker.ts", import.meta.url), "database"), { workerData: task });
    // Never while better-sqlite3 loads in it, which would abort the server (core/sqlite-worker.ts).
    const end = endWhenLoaded(worker, task.file);
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", stop);
      end();
      finish();
    };
    // A check stops when SQLite next hands control back, which is when the check is done;
    // its answer is then thrown away. A rewrite is never stopped part way (see the job).
    const stop = () => settle(() => reject(signal?.reason instanceof Error ? signal.reason : new Error("Stopped")));
    signal?.addEventListener("abort", stop, { once: true });
    worker.on("message", (message: { ok: true; result: T } | { ok: false; message: string } | typeof SQLITE_LOADED) => {
      if (message === SQLITE_LOADED) return;
      settle(() => (message.ok ? resolve(message.result) : reject(new Error(message.message))));
    });
    worker.once("error", (error) => settle(() => reject(error)));
    worker.once("exit", (code) => settle(() => reject(new Error(`The database worker stopped unexpectedly (${code}).`))));
  });
}

export async function registerDatabase(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { dataDir } = ctx.config;
  const file = path.join(dataDir, "outpost.db");
  const known = knownMigrations();
  const dbstat = hasDbstat(ctx.sqlite);
  const version = (ctx.sqlite.prepare("SELECT sqlite_version() AS v").get() as { v: string }).v;

  let space = measureSpace;
  let beforeVacuum: (() => Promise<void>) | undefined;
  let beforeErase: (() => void) | undefined;
  /** Erasing was asked for and its record could not be written (the disk full): kept here until an erase finishes. */
  let eraseOwedHere = false;
  let eraseRetry: NodeJS.Timeout | undefined;
  let contents: DatabaseContents | null = null;
  let measuring: Promise<void> | null = null;
  let vacuuming = false;
  let copying = 0;
  let drainWait = DRAIN_WAIT_MS;
  /** Requests that may write, from when they arrive until their answer has gone or the connection closed. */
  const inFlight = new Map<object, string>();
  let closed = false;
  /** Stops a measure in flight when the server stops. */
  const stopMeasuring = new AbortController();

  const changed = () => ctx.events.publish({ type: "database.changed" });
  const metaOf = (key: string) =>
    (ctx.sqlite.prepare("SELECT value FROM library_meta WHERE key = ?").pluck().get(key) as string | undefined) ?? null;
  const setMeta = (key: string, value: string) =>
    ctx.sqlite
      .prepare("INSERT INTO library_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, value);

  /** Works out the contents in the worker, once at a time. */
  function measure(): Promise<void> {
    if (measuring) return measuring;
    measuring = runInWorker<DatabaseContents>({ task: "contents", file }, stopMeasuring.signal)
      .then((result) => {
        contents = result;
      })
      .catch((error) => {
        if (!closed) ctx.log.warn({ err: error }, "the database's contents could not be worked out");
      })
      .finally(() => {
        measuring = null;
        if (!closed) changed();
      });
    return measuring;
  }

  function databaseJobs(): JobRow[] {
    return ctx.jobs.findBySubject(SUBJECT);
  }
  const activeJob = (): JobRow | undefined =>
    databaseJobs()
      .filter((job) => job.state === "queued" || job.state === "running" || job.state === "paused")
      .at(-1);
  function lastResult<T>(type: string): T | null {
    const done = databaseJobs()
      .filter((job) => job.type === type && job.state === "succeeded" && job.result)
      .at(-1);
    return (done?.result as T | undefined) ?? null;
  }

  /**
   * Changes that are being made outside any job: a request that may write (an upload
   * still arriving, a form being saved, on any path, /api/ or /dav/), and a reply the
   * model is writing, which is stored as it goes and when it ends.
   */
  function writesUnderWay(exceptRequest?: object): string[] {
    const found = new Set<string>();
    for (const [request, label] of inFlight) if (request !== exceptRequest) found.add(label);
    if (ctx.services.answers?.status().busy) found.add("The model is writing a reply");
    return [...found];
  }

  /** Work that refuses a reclaim at once: anything running but the reclaim itself, and a backup's copy. */
  function otherWork(except?: string): string[] {
    const titles = ctx.jobs
      .list({ states: ["running"], limit: 50 })
      .filter((job) => job.id !== except)
      .map((job) => job.title);
    if (copying > 0) titles.push("A backup is copying the database");
    return titles;
  }

  /** Work that must finish before space can be reclaimed: other work, and changes under way. */
  function waitingFor(except?: string, exceptRequest?: object): string[] {
    return [...otherWork(except), ...writesUnderWay(exceptRequest)];
  }

  async function room(usedBytes: number) {
    const disk = await space(dataDir);
    const tempDir = sqliteTempDir();
    const temp = tempDir ? await space(tempDir) : undefined;
    // VACUUM writes the rewritten database to a temporary file, then copies it back
    // through the write-ahead log: two copies of what is in use, on whichever drives
    // those are, besides the file itself, which keeps its size until the end.
    const sameDrive = !temp || !disk || temp.device === disk.device;
    const neededBytes = (sameDrive ? 2 * usedBytes : usedBytes) + SPACE_RESERVE_BYTES;
    const tempNeededBytes = sameDrive ? null : usedBytes;
    const enoughRoom =
      (disk === undefined || disk.freeBytes >= neededBytes) && (tempNeededBytes === null || (temp?.freeBytes ?? 0) >= tempNeededBytes);
    return { disk, neededBytes, tempNeededBytes, tempFreeBytes: sameDrive ? null : (temp?.freeBytes ?? null), enoughRoom };
  }

  const fileSize = async (name: string) => (await fs.promises.stat(name).catch(() => undefined))?.size ?? 0;

  async function status(request: Parameters<typeof backupRight>[0]): Promise<DatabaseStatus> {
    const pageSize = ctx.sqlite.pragma("page_size", { simple: true }) as number;
    const pages = ctx.sqlite.pragma("page_count", { simple: true }) as number;
    const unusedPages = ctx.sqlite.pragma("freelist_count", { simple: true }) as number;
    const journalMode = String(ctx.sqlite.pragma("journal_mode", { simple: true }));
    const applied = ctx.sqlite.prepare("SELECT count(*) AS n, max(created_at) AS last FROM __drizzle_migrations").get() as {
      n: number;
      last: number | null;
    };
    const [bytes, walBytes, place] = await Promise.all([fileSize(file), fileSize(`${file}-wal`), room((pages - unusedPages) * pageSize)]);
    const active = activeJob();
    return {
      file: { path: file, bytes, walBytes, pageSize, pages, unusedPages, unusedBytes: unusedPages * pageSize },
      disk: {
        freeBytes: place.disk?.freeBytes ?? null,
        totalBytes: place.disk?.totalBytes ?? null,
        low: place.disk !== undefined && place.disk.freeBytes < SPACE_RESERVE_BYTES,
        reserveBytes: SPACE_RESERVE_BYTES,
      },
      sqlite: { version, journalMode, dbstat },
      schema: {
        applied: applied.n,
        known,
        lastAppliedAt: applied.last === null ? null : Number(applied.last),
        state: applied.n === known ? "current" : applied.n < known ? "behind" : "ahead",
      },
      backup: ctx.services.backups.last(),
      contents,
      measuring: measuring !== null,
      lastCheck: lastResult<DatabaseCheck>(CHECK_JOB),
      lastVacuum: lastResult<DatabaseVacuum>(VACUUM_JOB),
      active: active ? toJobDto(active) : null,
      reclaim: {
        neededBytes: place.neededBytes,
        tempNeededBytes: place.tempNeededBytes,
        tempFreeBytes: place.tempFreeBytes,
        enoughRoom: place.enoughRoom,
        waitingFor: waitingFor(active?.state === "running" ? active.id : undefined),
        right: backupRight(request, ctx),
      },
    };
  }

  // ── Jobs ──

  ctx.jobs.register<{ kind: "quick" | "full" }>(CHECK_JOB, {
    queue: QUEUE,
    access: "anyone",
    async run(run) {
      run.progress({ message: run.payload.kind === "quick" ? "Reading every page" : "Reading every page and every index" });
      const result = await runInWorker<DatabaseCheck>({ task: "check", file, kind: run.payload.kind }, run.signal);
      if (!result.ok) run.log.warn({ problems: result.problems }, "the database check found problems");
      return result as unknown as Record<string, unknown>;
    },
    onSettled: changed,
  });

  // The search index is built from the passages, which are built from people's notes and files: building it again
  // loses nothing. It holds the write lock while it runs (a few seconds for a large library on a Raspberry Pi).
  ctx.jobs.register<Record<string, never>>(REBUILD_SEARCH_JOB, {
    queue: QUEUE,
    access: "anyone",
    async run(run) {
      run.progress({ message: "Building the search index again from the passages" });
      const started = performance.now();
      ctx.sqlite.transaction(() => {
        ctx.sqlite.exec("INSERT INTO chunks_fts(chunks_fts) VALUES ('rebuild')");
        ctx.sqlite.exec("INSERT INTO chunks_words(chunks_words) VALUES ('rebuild')");
      })();
      // Checked again at once, so that what the screen says of the last check is true now.
      ctx.jobs.enqueue(CHECK_JOB, { kind: "full" }, { title: "Check the database fully", subject: SUBJECT });
      return { milliseconds: Math.round(performance.now() - started) };
    },
    onSettled: changed,
  });

  ctx.jobs.register<Record<string, never>>(VACUUM_JOB, {
    queue: QUEUE,
    access: (origin) => assertBackupRight(origin, ctx, "Reclaiming unused space in the database"),
    async run(run) {
      // Nothing else starts from here on; anything already running must finish first.
      ctx.jobs.holdFor(QUEUE, BUSY);
      try {
        const busy = otherWork(run.job.id);
        if (busy.length > 0) throw new PermanentJobError(`Space was not reclaimed, because other work started first: ${busy.join("; ")}.`);
        // From here a new change is refused with the reason; one already under way is
        // let finish, for a while, rather than broken by the lock.
        vacuuming = true;
        try {
          const deadline = Date.now() + drainWait;
          for (let left = writesUnderWay(); left.length > 0; left = writesUnderWay()) {
            if (Date.now() >= deadline) {
              throw new PermanentJobError(
                `Space was not reclaimed, because this was still under way after ${Math.max(1, Math.round(drainWait / 1000))} seconds: ${left.join("; ")}. Nothing was changed; try again when it has finished.`,
              );
            }
            run.signal.throwIfAborted();
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        } catch (error) {
          vacuuming = false;
          throw error;
        }
        const pageSize = ctx.sqlite.pragma("page_size", { simple: true }) as number;
        const used =
          ((ctx.sqlite.pragma("page_count", { simple: true }) as number) -
            (ctx.sqlite.pragma("freelist_count", { simple: true }) as number)) *
          pageSize;
        const place = await room(used);
        if (!place.enoughRoom) {
          vacuuming = false;
          throw new PermanentJobError("Space was not reclaimed, because the drive no longer has room for it.");
        }
        run.progress({ message: "Rewriting the database without its unused pages" });
        // While the rewrite holds the write lock, a write from this thread would wait
        // here, holding up every request, and then fail. It fails at once instead.
        ctx.sqlite.pragma("busy_timeout = 0");
        try {
          await beforeVacuum?.();
          run.signal.throwIfAborted();
          // Not given the job's signal: stopped part way, the rewrite would be undone and
          // the time lost. If the server stops meanwhile, the rewrite ends with the
          // process and SQLite rolls it back from the log on the next start; nothing but
          // the time is lost.
          const result = await runInWorker<Omit<DatabaseVacuum, "at">>({ task: "vacuum", file });
          return { ...result, at: Date.now() };
        } finally {
          ctx.sqlite.pragma("busy_timeout = 5000");
          vacuuming = false;
        }
      } finally {
        ctx.jobs.release();
      }
    },
    onSettled(job) {
      changed();
      if (job.state === "succeeded" && !closed) void measure();
    },
  });

  // While the rewrite runs, a request that would change something is refused, in words
  // for a person, before it reaches a route that would fail on the locked database: on
  // every path, not only /api/. Otherwise it is counted until its answer has gone, so
  // that a reclaim waits for it.
  app.addHook("onRequest", async (request, reply) => {
    if (READ_METHODS.has(request.method)) return;
    if (vacuuming) throw conflict(BUSY);
    inFlight.set(
      request,
      `A change sent to Outpost (${request.method} ${(request.routeOptions?.url ?? request.url.split("?")[0])!.slice(0, 80)})`,
    );
    reply.raw.once("close", () => inFlight.delete(request));
  });
  app.addHook("onResponse", async (request) => {
    inFlight.delete(request);
  });

  ctx.onClose.push(() => {
    closed = true;
    stopMeasuring.abort();
    if (eraseRetry) clearTimeout(eraseRetry);
  });

  const eraseOwed = () => {
    if (eraseOwedHere) return true;
    try {
      return metaOf(ERASE_OWED_KEY) !== null;
    } catch {
      return false;
    }
  };
  const eraseJobActive = (except?: string) =>
    ctx.jobs
      .findBySubject(ERASE_SUBJECT)
      .some((job) => job.id !== except && (job.state === "queued" || job.state === "running" || job.state === "paused"));

  ctx.services.database = {
    busy: () => (vacuuming || ctx.jobs.holding ? BUSY : null),
    status,
    async whileCopying(copy) {
      if (vacuuming || ctx.jobs.holding) throw conflict(BUSY);
      copying += 1;
      try {
        return await copy();
      } finally {
        copying -= 1;
      }
    },
    setSpace(measureFn) {
      space = measureFn ?? measureSpace;
    },
    setBeforeVacuum(hook) {
      beforeVacuum = hook;
    },
    setDrainWait(ms) {
      drainWait = ms ?? DRAIN_WAIT_MS;
    },
    erase({ mergeIndex, title, once }) {
      if (!once) {
        // Noted first: with the disk full the job may not be written, and the note says erasing is still owed.
        eraseOwedHere = true;
        try {
          setMeta(ERASE_OWED_KEY, String(Date.now()));
          eraseOwedHere = false;
        } catch (error) {
          ctx.log.warn({ err: error }, "could not note that freed space is still to be erased; it is kept in memory");
        }
      }
      const waiting = ctx.jobs
        .findBySubject(ERASE_SUBJECT)
        .find(
          (job) =>
            (job.state === "queued" || job.state === "paused") && (!mergeIndex || (job.payload as unknown as ErasePayload).mergeIndex),
        );
      if (waiting) return waiting;
      return ctx.jobs.enqueue<ErasePayload>(
        ERASE_JOB,
        { mergeIndex, ...(once ? { once } : {}) },
        { title: title ?? "Erasing freed space in the database", subject: ERASE_SUBJECT },
      );
    },
    erasing: () => eraseJobActive() || eraseOwed(),
    setBeforeErase(hook) {
      beforeErase = hook;
    },
    async compactCopy(copy) {
      await runInWorker({ task: "vacuum", file: copy });
    },
  };

  // Erasing runs in the worker, a step at a time, so that the server keeps answering (modules/database/erase.ts).
  ctx.jobs.register<ErasePayload>(ERASE_JOB, {
    queue: QUEUE,
    access: "anyone",
    async run(run) {
      const { once } = run.payload;
      if (once) {
        const tries = Number(metaOf(`${once}.attempts`) ?? 0) + 1;
        setMeta(`${once}.attempts`, String(tries));
      }
      beforeErase?.();
      run.progress({ message: run.payload.mergeIndex ? "Merging the search index and erasing freed space" : "Erasing freed space" });
      const result = await runInWorker<EraseResult>({ task: "erase", file, mergeIndex: run.payload.mergeIndex });
      if (once) setMeta(once, "1");
      if (!result.logEmptied) ctx.services.search.emptyLogSoon();
      return {
        ...result,
        message: result.logEmptied
          ? "Freed space in the database was written over with zeros."
          : "Freed space in the database was written over with zeros. Something was reading the database, so the last of the old pages leave its write-ahead log a little later.",
      };
    },
    onSettled(job) {
      if (job.state === "succeeded") {
        // Every free page is zeros now; what was asked for later is still waiting, and keeps it owed.
        if (!eraseJobActive(job.id)) {
          eraseOwedHere = false;
          ctx.sqlite.prepare("DELETE FROM library_meta WHERE key = ?").run(ERASE_OWED_KEY);
        }
        return;
      }
      if (job.state !== "failed" || closed || !eraseOwed() || eraseRetry) return;
      // Failed (the disk full, say): still owed, so tried again in a while, and at the next start.
      eraseRetry = setTimeout(() => {
        eraseRetry = undefined;
        if (closed || eraseJobActive() || !eraseOwed()) return;
        try {
          ctx.services.database.erase({ mergeIndex: false });
        } catch (error) {
          ctx.log.warn({ err: error }, "erasing freed space could not be queued again");
        }
      }, ERASE_RETRY_MS);
      eraseRetry.unref();
    },
  });

  // At start: a stop part-way through an erase leaves its table of zeros, which holds the free
  // pages it had reached (so that Reclaim finds no unused space), and the rest not yet erased.
  // The table goes, and an erase that did not finish is queued again.
  const leftover = ctx.sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (?, 'outpost_erasing_now')")
    .pluck()
    .all(ERASING_TABLE) as string[];
  for (const name of leftover) ctx.sqlite.exec(`DROP TABLE IF EXISTS "${name}"`);
  if ((leftover.length > 0 || eraseOwed()) && !eraseJobActive()) {
    ctx.services.database.erase({ mergeIndex: false, title: "Erasing freed space in the database, carried on" });
  }

  // ── Routes ──

  app.get("/api/database", async (request): Promise<DatabaseStatus> => {
    // Worked out once after the server starts, the first time anyone looks; after that only when asked.
    if (!contents && !measuring) void measure();
    return status(request);
  });

  app.post("/api/database/contents", async (request): Promise<DatabaseStatus> => {
    void measure();
    return status(request);
  });

  const checkBody = z.object({ kind: z.enum(["quick", "full"]).default("quick") }).strict();
  app.post("/api/database/check", async (request) => {
    const { kind } = checkBody.parse(request.body ?? {});
    if (activeJob()) throw conflict("The database is already being checked or tidied. Wait for that to finish.");
    const job = ctx.jobs.enqueue(
      CHECK_JOB,
      { kind },
      { title: kind === "quick" ? "Check the database" : "Check the database fully", subject: SUBJECT },
    );
    return { job: toJobDto(job) };
  });

  app.post("/api/database/rebuild-search-index", async () => {
    if (activeJob()) throw conflict("The database is already being checked or tidied. Wait for that to finish.");
    const job = ctx.jobs.enqueue(REBUILD_SEARCH_JOB, {}, { title: "Build the search index again", subject: SUBJECT });
    return { job: toJobDto(job) };
  });

  app.post("/api/database/reclaim", async (request) => {
    ctx.jobs.assertMay(VACUUM_JOB, {}, request);
    if (activeJob()) throw conflict("The database is already being checked or tidied. Wait for that to finish.");
    const now = await status(request);
    if (now.file.unusedPages === 0) throw conflict("There is no unused space in the database to reclaim.");
    if (!now.reclaim.enoughRoom) {
      throw new AppError(
        "insufficient_space",
        "The drive the database is on does not have room to rewrite it. Free some space there first; the Storage screen says how much is needed.",
        { requiredBytes: now.reclaim.neededBytes, freeBytes: now.disk.freeBytes },
      );
    }
    const waiting = waitingFor(undefined, request);
    if (waiting.length > 0) {
      throw conflict(`Space can be reclaimed once this has finished, or been paused: ${waiting.join("; ")}.`, {
        waitingFor: waiting,
      });
    }
    const job = ctx.jobs.enqueue(VACUUM_JOB, {}, { title: "Reclaim unused space in the database", subject: SUBJECT });
    return { job: toJobDto(job) };
  });
}
