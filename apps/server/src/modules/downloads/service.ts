/**
 * The download manager.
 *
 * A download is a row in `downloads` plus one job that does the work. The job layer
 * provides queueing, concurrency, retries with backoff and survival across restarts;
 * this module adds what is specific to bringing a large file onto a drive:
 *
 *   fetch to "<name>.part"  →  verify the checksum  →  rename into place  →  install
 *
 * The file only ever has its final name once it is complete and verified, and it only
 * keeps that name if installing it worked. Everything before that can be interrupted
 * (pause, a dropped connection, an unplugged drive, a restart) and continues later
 * from the partial file.
 *
 * This file is the manager: what is shared between runs, keeping each row in step with its
 * job, and what a person can ask of a download. A row and its history are in `rows.ts`,
 * one run of the job in `run.ts`, and what the Downloads screen reads in `reading.ts`.
 */
import fs from "node:fs";
import path from "node:path";
import type { ContentKind, JobDto } from "@outpost/shared";
import { and, count, desc, eq, inArray, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest, conflict, messageOf } from "../../core/errors.ts";
import { entryExists } from "../../core/fs-safe.ts";
import { sha256File } from "../../core/hashing.ts";
import { createHttpClient } from "../../core/http.ts";
import { newId } from "../../core/ids.ts";
import type { JobRow } from "../../core/jobs.ts";
import { RateLimiter } from "../../core/throttle.ts";
import { writesHeldBack } from "../../core/wal-checkpoint.ts";
import { WrittenRecord } from "../../core/written.ts";
import { downloads } from "../../db/schema.ts";
import { createHttpFetcher } from "./http-fetcher.ts";
import { createDownloadReading } from "./reading.ts";
import { createDownloadRows, type DownloadState, hasKeptFile, keptByChoice, type Live } from "./rows.ts";
import {
  type ActiveRun,
  createDownloadRun,
  fileSize,
  type JobPayload,
  OFFLINE_GAVE_UP_MESSAGE,
  OFFLINE_MESSAGE,
  PART_SUFFIX,
} from "./run.ts";
import type { DownloadKind, DownloadRow, DownloadsService, Fetcher, Installer, StartDownload } from "./types.ts";

export const DOWNLOAD_JOB = "download.run";
export { OFFLINE_GAVE_UP_MESSAGE, OFFLINE_MESSAGE, PART_SUFFIX };

/** Which kind of content (Storage, "Where new things go") a download of each kind is. */
const CONTENT_KIND_OF: Record<DownloadKind, ContentKind | null> = {
  zim: "collections",
  file: "collections",
  map: "maps",
  terrain: "terrain",
  places: "places",
  dataset: "layers",
  extract: "layers",
  document: "documents",
  model: null,
};

const ACTIVE_STATES: DownloadState[] = ["queued", "running", "verifying", "paused"];
const isActive = (state: DownloadState) => ACTIVE_STATES.includes(state);
const EVERY_STATE: DownloadState[] = [...ACTIVE_STATES, "failed", "cancelled", "completed"];
/** What the Downloads screen calls history. */
const FINISHED: DownloadState[] = ["completed", "cancelled"];

const startSchema = z.object({
  kind: z.enum(["zim", "map", "terrain", "places", "file", "model", "document", "dataset", "extract"]),
  title: z.string().trim().min(1).max(300),
  url: z.string().min(1).max(4000),
  locationId: z.string().min(1).optional(),
  relPath: z.string().min(1).max(1000),
  sizeBytes: z.number().int().nonnegative().optional(),
  maxBytes: z.number().int().positive().optional(),
  sha256: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "A SHA-256 checksum is 64 hexadecimal characters.")
    .optional(),
  md5: z
    .string()
    .regex(/^[0-9a-fA-F]{32}$/, "An MD5 checksum is 32 hexadecimal characters.")
    .optional(),
  catalogEntryId: z.string().min(1).optional(),
  fetcher: z.string().min(1).optional(),
  allowedHosts: z.array(z.string().min(1)).optional(),
  everyHop: z.boolean().optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
  note: z.string().max(1000).optional(),
});

export function createDownloadsService(ctx: AppContext): DownloadsService {
  const { db } = ctx;
  const { storage, settings } = ctx.services;
  const client = createHttpClient({ allowPrivate: ctx.config.allowPrivateDownloads });
  const fetchers = new Map<string, Fetcher>([["http", createHttpFetcher(client)]]);
  const installers = new Map<DownloadKind, Installer>();
  /** Installers that take only the downloads they recognise, tried before the kind's own installer. */
  const claimed: Array<{ kind: DownloadKind; owns: (download: DownloadRow) => boolean; installer: Installer }> = [];
  const completedListeners: Array<(download: DownloadRow) => void | Promise<void>> = [];
  const live = new Map<string, Live>();
  const running = new Map<string, ActiveRun>();
  /**
   * What each download wrote, as it arrived, for as long as it is unfinished and the server runs: held against
   * what the storage gives back when the file is checked (`core/written.ts`).
   */
  const written = new Map<string, WrittenRecord>();
  const writtenFor = (id: string): WrittenRecord => {
    let record = written.get(id);
    if (!record) {
      record = new WrittenRecord();
      written.set(id, record);
    }
    return record;
  };
  /** What was asked for while a paused transfer was still winding down. */
  const afterUnwind = new Map<string, "resume" | "cancel">();
  let closed = false;

  /** One limit shared by every transfer, set from Settings. */
  const limiter = new RateLimiter();
  const applyLimit = () => limiter.setLimit(settings.get("downloads.rateLimitKbps") * 1000);
  applyLimit();
  settings.onChange(applyLimit);

  // ── Rows ──

  const rows = createDownloadRows(ctx, live);
  const { get, requireRow, locationName, toDto, write } = rows;

  /** Writes the in-memory progress of a running transfer to its row and to the browser. */
  function flush(id: string): void {
    const state = live.get(id);
    const row = state && !closed ? get(id) : undefined;
    if (!state || !row) return;
    state.lastFlush = Date.now();
    // A transfer gone quiet, or a file being installed, is told to the browser every few seconds; its row is written
    // only when its figures have moved. On a Raspberry Pi's card each write while a set of places was installed was
    // one more wait for the card (outpost-g1h3).
    // Nor while a worker copies the last of the database's log (core/wal-checkpoint.ts): the browser is told what is
    // held in memory, and the row is written at the next flush.
    if ((row.receivedBytes === state.receivedBytes && row.totalBytes === state.totalBytes) || writesHeldBack()) rows.announce(row);
    else write(id, { receivedBytes: state.receivedBytes, totalBytes: state.totalBytes });
  }

  // ── Keeping the row in step with its job ──

  /**
   * The job is the authority on queued / paused / failed / cancelled: retries, and
   * pausing or cancelling from the Jobs screen, all happen there. Whatever the job
   * becomes, the download row follows. "running" is left to the handler below, which
   * knows whether it is fetching or verifying.
   */
  function follow(job: Pick<JobRow, "id" | "state" | "error" | "errorKind" | "attempts" | "finishedAt">, downloadId: string): void {
    const row = get(downloadId);
    if (!row || row.jobId !== job.id) return;
    switch (job.state) {
      case "queued":
        if (row.state !== "queued" || row.error !== job.error) {
          write(row.id, { state: "queued", error: job.error, errorKind: job.errorKind, finishedAt: null, attempts: job.attempts });
        }
        break;
      case "paused":
        if (row.state !== "paused") write(row.id, { state: "paused" });
        break;
      case "failed":
        if (row.state !== "failed") {
          write(row.id, {
            state: "failed",
            // Once the retries are used up, "will resume" would no longer be true.
            error: job.errorKind === "offline" ? OFFLINE_GAVE_UP_MESSAGE : (job.error ?? "The download failed."),
            errorKind: job.errorKind ?? "error",
            finishedAt: job.finishedAt ?? Date.now(),
            attempts: job.attempts,
          });
          // A run the server went down with never gave the file its partial name back: done now.
          void setAside(row.id);
        }
        break;
      case "cancelled":
        if (row.state !== "cancelled") write(row.id, { state: "cancelled", finishedAt: job.finishedAt ?? Date.now() });
        break;
      case "succeeded":
        if (row.state !== "completed") write(row.id, { state: "completed", finishedAt: job.finishedAt ?? Date.now() });
        break;
      default:
        break;
    }
  }

  const downloadIdOf = (subject: string | null | undefined): string | undefined =>
    subject?.startsWith("download:") ? subject.slice("download:".length) : undefined;

  const unsubscribe = ctx.events.subscribe((event) => {
    if (closed) return;
    if (event.type === "job.updated") {
      const job = event.data as JobDto;
      const id = job.type === DOWNLOAD_JOB ? downloadIdOf(job.subject) : undefined;
      if (id && job.state !== "running") follow(job, id);
    } else if (event.type === "storage.changed") {
      onStorageChanged();
    }
  });

  function onStorageChanged(): void {
    // A drive that has gone: stop writing to it now rather than at the next failed write.
    for (const run of running.values()) {
      if (!storage.isAvailable(run.locationId)) run.stop.abort("storage");
    }
    // A drive that is back: carry on with what its disappearance interrupted.
    const waiting = db
      .select()
      .from(downloads)
      .where(and(eq(downloads.state, "failed"), eq(downloads.errorKind, "storage_unavailable")))
      .all();
    for (const row of waiting) {
      if (!storage.isAvailable(row.locationId)) continue;
      service.retry(row.id).catch((error) => {
        // Say why, and stop trying: the next storage check would only fail the same way.
        ctx.log.warn({ err: error, download: row.id }, "could not resume after the drive returned");
        if (closed || !get(row.id)) return;
        write(row.id, {
          error: `The drive is back, but this download could not continue: ${messageOf(error)}`,
          errorKind: error instanceof AppError ? error.code : "error",
        });
      });
    }
  }

  /** Other downloads that have a claim on the same destination (and so on its partial file). */
  function othersAt(locationId: string, relPath: string, exceptId: string | undefined, states: DownloadState[]): DownloadRow[] {
    return db
      .select()
      .from(downloads)
      .where(
        and(
          eq(downloads.locationId, locationId),
          eq(downloads.relPath, relPath),
          inArray(downloads.state, states),
          ne(downloads.id, exceptId ?? ""),
        ),
      )
      .all();
  }

  // ── A file left under its final name ──

  /** Stops a check under way when the server closes. */
  const closing = new AbortController();
  const settingAside = new Map<string, Promise<void>>();

  /**
   * Gives a file its partial name back when its download did not finish and the run could not do so itself: the
   * server stopped (out of memory, a power cut) while the file was being installed, under its final name. Left
   * there, the file belonged to nothing: retrying refused to overwrite it, and removing the download deleted only
   * a partial file that was not there (1.73 GB of England stayed in storage on 21 December 2026). With its partial
   * name back, retrying installs it without fetching again and removing the download deletes it, as after any
   * failed install.
   *
   * Only this download's own file: the one it checked and put in place, by its SHA-256, with no partial file
   * beside it, that no collection and no other download has. Anything else at that name is not touched. And
   * never a file the person chose to keep (`keptByChoice`, where the rule is): that one stays under its own name.
   */
  function setAside(id: string): Promise<void> {
    let pending = settingAside.get(id);
    if (!pending) {
      pending = setAsideNow(id)
        .catch((error) => {
          if (!closed) ctx.log.warn({ err: error, download: id }, "could not set aside the file of a download that did not finish");
        })
        .finally(() => settingAside.delete(id));
      settingAside.set(id, pending);
    }
    return pending;
  }

  async function setAsideNow(id: string): Promise<void> {
    const row = get(id);
    // A kept file stays under its own name, even if the download failed.
    if (!row || keptByChoice(row)) return;
    const own = await ownPlacedFile(id);
    if (own) await fs.promises.rename(own.finalPath, own.partPath);
  }

  /**
   * Where the file of a download that did not finish is, when it is under its final name and is this download's
   * own: the bytes it checked (its SHA-256, read from the file now), with no partial file beside it, and no
   * collection and no other download at that place. Null for anything else, a person's own file of that name
   * included. Reads the whole file.
   */
  async function ownPlacedFile(id: string, installing = false): Promise<{ finalPath: string; partPath: string } | null> {
    const mine = (): DownloadRow | undefined => {
      const row = closed ? undefined : get(id);
      if (installing) return running.has(id) ? row : undefined;
      return row && (row.state === "failed" || row.state === "cancelled") && !running.has(id) ? row : undefined;
    };
    const row = mine();
    if (!row || row.sha256Actual === null || row.collectionId !== null || !storage.isAvailable(row.locationId)) return null;
    const finalPath = await storage.resolveChecked(row.locationId, row.relPath);
    const partPath = `${finalPath}${PART_SUFFIX}`;
    const entry = await fs.promises.lstat(finalPath).catch(() => null);
    if (!entry?.isFile() || (row.totalBytes !== null && entry.size !== row.totalBytes)) return null;
    if (await entryExists(partPath)) return null;
    if (othersAt(row.locationId, row.relPath, id, EVERY_STATE).length > 0) return null;
    if (ctx.services.collections.list().some((held) => held.locationId === row.locationId && held.relPath === row.relPath)) return null;
    if ((await sha256File(finalPath, { signal: closing.signal, fromStorage: true })) !== row.sha256Actual) return null;
    // The file took a while to read: only if nothing has changed since.
    const current = await fs.promises.lstat(finalPath).catch(() => null);
    if (!current || current.dev !== entry.dev || current.ino !== entry.ino || current.ctimeMs !== entry.ctimeMs) return null;
    if (!mine() || (await entryExists(partPath))) return null;
    if (othersAt(row.locationId, row.relPath, id, EVERY_STATE).length > 0) return null;
    if (ctx.services.collections.list().some((held) => held.locationId === row.locationId && held.relPath === row.relPath)) return null;
    return { finalPath, partPath };
  }

  /** Rows left active by the previous process: line them up with what the job layer will do. */
  function recover(): void {
    const rows = db.select().from(downloads).where(inArray(downloads.state, ACTIVE_STATES)).all();
    for (const row of rows) {
      const job = row.jobId ? ctx.jobs.get(row.jobId) : undefined;
      if (!job) {
        write(row.id, {
          state: "failed",
          error: "This download was interrupted and its place in the queue was lost. Remove it and start it again.",
          errorKind: "error",
          finishedAt: Date.now(),
        });
      } else if (job.state === "running") {
        // The job layer queues interrupted jobs again when it starts; the partial file is kept.
        if (row.state !== "queued") write(row.id, { state: "queued" });
      } else {
        follow(job, row.id);
      }
    }
  }

  // ── The job ──

  /** What is left to do when a run ends, however it ended. */
  function ended(id: string): void {
    running.delete(id);
    if (get(id)?.state !== "completed") flush(id);
    live.delete(id);
    const wish = afterUnwind.get(id);
    if (wish) {
      afterUnwind.delete(id);
      // Once the job layer has recorded the pause, do what was asked in the meantime.
      setImmediate(() => {
        if (closed) return;
        try {
          if (wish === "resume") service.resume(id);
          else service.cancel(id);
        } catch (error) {
          ctx.log.warn({ err: error, download: id }, `could not ${wish} after pausing`);
        }
      });
    }
  }

  const { runDownload } = createDownloadRun(ctx, {
    fetchers,
    installers,
    claimed,
    completedListeners,
    live,
    running,
    written,
    writtenFor,
    limiter,
    rows,
    flush,
    ended,
    async discardCancelledFile(id) {
      const own = await ownPlacedFile(id, true);
      if (own) await fs.promises.unlink(own.finalPath);
    },
  });

  ctx.jobs.register<JobPayload>(DOWNLOAD_JOB, {
    queue: "download",
    access: "anyone",
    run: runDownload,
    onSettled(job) {
      const id = downloadIdOf(job.subject);
      if (id && !closed) follow(job, id);
    },
  });

  function enqueue(row: DownloadRow, payload: JobPayload): JobRow {
    return ctx.jobs.enqueue<JobPayload>(DOWNLOAD_JOB, payload, {
      title: `Download ${row.title}`,
      subject: `download:${row.id}`,
      maxAttempts: settings.get("downloads.maxAttempts"),
    });
  }

  // ── The service ──

  const { detail, plan } = createDownloadReading(ctx, { live, limiter, rows });

  const service: DownloadsService = {
    detail,
    plan,
    pauseAll() {
      let count = 0;
      for (const row of db
        .select()
        .from(downloads)
        .where(inArray(downloads.state, ["queued", "running"]))
        .all()) {
        try {
          service.pause(row.id);
          count += 1;
        } catch {
          // It finished or failed in the meantime; nothing to pause.
        }
      }
      return count;
    },
    resumeAll() {
      let count = 0;
      for (const row of db.select().from(downloads).where(eq(downloads.state, "paused")).all()) {
        try {
          service.resume(row.id);
          count += 1;
        } catch {
          // Still winding down from the pause; it will resume when asked again.
        }
      }
      return count;
    },
    get,
    toDto,

    list() {
      return db.select().from(downloads).orderBy(desc(downloads.createdAt), desc(downloads.id)).all();
    },

    unfinished() {
      return db
        .select()
        .from(downloads)
        .where(notInArray(downloads.state, FINISHED))
        .orderBy(desc(downloads.createdAt), desc(downloads.id))
        .all();
    },

    history(offset, limit) {
      const finished = inArray(downloads.state, FINISHED);
      const rows = db
        .select()
        .from(downloads)
        .where(finished)
        .orderBy(desc(sql`coalesce(${downloads.finishedAt}, ${downloads.updatedAt})`), desc(downloads.id))
        .limit(limit)
        .offset(offset)
        .all();
      return { rows, total: db.select({ n: count() }).from(downloads).where(finished).get()?.n ?? 0 };
    },

    async start(raw) {
      const input: StartDownload = startSchema.parse(raw);
      const fetcherName = input.fetcher ?? "http";
      if (!fetchers.has(fetcherName)) throw badRequest(`There is no "${fetcherName}" fetcher.`);
      if (fetcherName === "http") {
        let url: URL;
        try {
          url = new URL(input.url);
        } catch {
          throw badRequest("That download address is not a valid URL.");
        }
        if (url.protocol !== "https:" && url.protocol !== "http:") throw badRequest("Only http and https downloads are supported.");
        if (!input.allowedHosts?.length) throw badRequest("A download must say which hosts it may be fetched from.");
        const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
        if (!input.allowedHosts.some((allowed) => allowed.toLowerCase() === host)) {
          throw new AppError("forbidden", `${host} is not a download source listed in any catalogue manifest.`);
        }
      }

      // Unless one was chosen: where this kind of content is set to go (Storage), or the default.
      const contentKind = CONTENT_KIND_OF[input.kind];
      const location = input.locationId
        ? storage.get(input.locationId)
        : contentKind
          ? storage.defaultFor(contentKind)
          : storage.getDefault();
      // resolve() refuses anything that would land outside the location ("../x").
      const root = storage.resolve(location.id, "");
      const finalPath = await storage.resolveChecked(location.id, input.relPath);
      if (finalPath === root) throw badRequest("A download needs a file name inside the storage location.");
      const relPath = path.relative(root, finalPath).split(path.sep).join("/");
      const partPath = `${finalPath}${PART_SUFFIX}`;

      // lstat, not access: a link that leads nowhere is someone's too, and a download would be written through it.
      if (await entryExists(finalPath)) {
        throw conflict(`"${location.name}" already has a file at ${relPath}. Outpost will not overwrite it.`);
      }
      if (othersAt(location.id, relPath, undefined, ACTIVE_STATES).length > 0) {
        throw conflict("That file is already being downloaded.");
      }
      if (await entryExists(partPath)) {
        if (othersAt(location.id, relPath, undefined, ["failed", "cancelled"]).length > 0) {
          throw conflict(
            "An earlier download of this file was left unfinished. Retry it to continue from where it stopped, or remove it first.",
          );
        }
        // Only a file can be one a download left: anything else there (a link, a folder) is someone else's.
        if (!(await fs.promises.lstat(partPath)).isFile()) {
          throw conflict(`"${location.name}" already has something at ${relPath}${PART_SUFFIX}. Outpost will not overwrite it.`);
        }
        // Left by a download whose record is gone, so nothing can continue it. Resuming
        // from bytes of unknown origin would be wrong; this download starts clean.
        await fs.promises.rm(partPath, { force: true });
      }
      if (input.sizeBytes !== undefined) await storage.assertSpace(location.id, input.sizeBytes);

      const id = newId();
      const now = Date.now();
      // Row and job are created in one synchronous stretch, so the job cannot start
      // before the row it works on exists.
      db.insert(downloads)
        .values({
          id,
          kind: input.kind,
          catalogEntryId: input.catalogEntryId ?? null,
          title: input.title,
          url: input.url,
          locationId: location.id,
          relPath,
          state: "queued",
          totalBytes: input.sizeBytes ?? null,
          sha256Expected: input.sha256?.toLowerCase() ?? null,
          meta: {
            ...(input.meta ?? {}),
            ...(input.md5 ? { md5Expected: input.md5.toLowerCase() } : {}),
            ...(input.maxBytes ? { maxBytes: input.maxBytes } : {}),
            events: [{ at: Date.now(), state: "queued", ...(input.note ? { detail: input.note } : {}) }],
          },
          createdAt: now,
          updatedAt: now,
        })
        .run();
      const job = enqueue(requireRow(id), {
        downloadId: id,
        fetcher: fetcherName,
        allowedHosts: input.allowedHosts,
        ...(input.everyHop ? { everyHop: true } : {}),
      });
      return write(id, { jobId: job.id });
    },

    pause(id) {
      const row = requireRow(id);
      if (row.state === "paused") return row;
      if (!isActive(row.state) || !row.jobId) throw conflict(`This download is ${row.state} and cannot be paused.`);
      ctx.jobs.pause(row.jobId);
      // A running job only records the pause once its transfer has stopped; show it now.
      return write(id, { state: "paused" });
    },

    resume(id) {
      const row = requireRow(id);
      if (row.state !== "paused") throw conflict(`This download is ${row.state}, not paused.`);
      if (running.has(id)) {
        // Still winding down from the pause; start again as soon as it has.
        afterUnwind.set(id, "resume");
        return row;
      }
      if (!row.jobId || !ctx.jobs.get(row.jobId)) throw conflict("This download can no longer be resumed. Start it again.");
      ctx.jobs.resume(row.jobId);
      return write(id, { state: "queued", error: null, errorKind: null });
    },

    cancel(id) {
      const row = requireRow(id);
      if (!isActive(row.state)) throw conflict(`This download is ${row.state} and cannot be cancelled.`);
      if (running.has(id) && row.state === "paused") {
        // The pause has been asked for but the transfer has not stopped yet.
        afterUnwind.set(id, "cancel");
        return row;
      }
      if (row.jobId && ctx.jobs.get(row.jobId)) ctx.jobs.cancel(row.jobId);
      // The partial file stays: retrying continues from it, removing the download deletes it.
      return write(id, { state: "cancelled", finishedAt: Date.now() });
    },

    async retry(id) {
      const row = requireRow(id);
      if (row.state !== "failed" && row.state !== "cancelled") {
        throw conflict(`This download is ${row.state}; only failed or cancelled downloads can be retried.`);
      }
      // Its own file, left under its final name by a stop of the server, is installed from again.
      await setAside(id);
      const finalPath = storage.resolve(row.locationId, row.relPath);
      let inPlace = false;
      if (await entryExists(finalPath)) {
        // A file the person chose to keep is not renamed: where it is this download's own, the run finds it under
        // its own name, checks it again and installs from it there.
        inPlace = keptByChoice(row) && (await ownPlacedFile(id)) !== null;
        if (!inPlace) {
          throw conflict(`"${locationName(row.locationId)}" already has a file at ${row.relPath}. Outpost will not overwrite it.`);
        }
      }
      if (othersAt(row.locationId, row.relPath, id, ACTIVE_STATES).length > 0) {
        throw conflict("That file is already being downloaded.");
      }
      if (row.totalBytes !== null && !inPlace) {
        const have = (await fileSize(`${finalPath}${PART_SUFFIX}`)) ?? 0;
        await storage.assertSpace(row.locationId, Math.max(0, row.totalBytes - have));
      }
      const job = row.jobId ? ctx.jobs.get(row.jobId) : undefined;
      if (!job) throw conflict("This download can no longer be retried. Start it again.");
      let jobId = job.id;
      if (job.state === "failed") ctx.jobs.resume(job.id);
      else jobId = enqueue(row, job.payload as JobPayload).id;
      return write(id, { jobId, state: "queued", error: null, errorKind: null, finishedAt: null });
    },

    async remove(id, options) {
      const row = requireRow(id);
      if (isActive(row.state)) throw conflict("Cancel this download before removing it.");
      if (running.has(id)) throw conflict("This download is still stopping. Try again in a moment.");
      if (options?.deleteKeptFile) {
        // Do not trust a stale or hand-made request. Reading and hashing the file can
        // take a while, so also check the download still refers to the same attempt.
        const own = hasKeptFile(row) ? await ownPlacedFile(id) : null;
        if (!own || get(id)?.updatedAt !== row.updatedAt) {
          throw conflict("Outpost cannot confirm that this file still belongs to the download. Nothing was removed.");
        }
        await fs.promises.unlink(own.finalPath);
      } else if (!hasKeptFile(row)) {
        // A verified kept file has its final name. A .part beside it is not ours.
        // Otherwise remove the partial file, including one left in place by a stop.
        await setAside(id);
        const shared = othersAt(row.locationId, row.relPath, id, [...ACTIVE_STATES, "failed", "cancelled"]).length > 0;
        if (row.state !== "completed" && !shared && storage.isAvailable(row.locationId)) {
          await fs.promises.rm(await storage.resolveChecked(row.locationId, `${row.relPath}${PART_SUFFIX}`), { force: true });
        }
      }
      db.delete(downloads).where(eq(downloads.id, id)).run();
      written.delete(id);
      ctx.events.publish({ type: "download.removed", id });
    },

    registerFetcher(name, fetcher) {
      if (fetchers.has(name)) throw new Error(`A fetcher named "${name}" is already registered.`);
      fetchers.set(name, fetcher);
    },

    registerInstaller(kind, installer, owns) {
      if (owns) {
        claimed.push({ kind, owns, installer });
        return;
      }
      if (installers.has(kind)) throw new Error(`An installer for "${kind}" downloads is already registered.`);
      installers.set(kind, installer);
    },

    onCompleted(listener) {
      completedListeners.push(listener);
    },
  };

  recover();
  ctx.onClose.push(async () => {
    closed = true;
    unsubscribe();
    closing.abort();
    await Promise.allSettled([...settingAside.values()]);
    await client.close();
  });

  return service;
}
