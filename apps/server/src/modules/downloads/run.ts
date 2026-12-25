/**
 * One run of a download's job:
 *
 *   fetch to "<name>.part"  →  verify the checksum  →  rename into place  →  install
 *
 * and, when something stops it, the error the job should record. The manager
 * (service.ts) holds what is shared between runs and hands it in; what is left to do
 * when a run ends, however it ended, is the manager's (`ended`).
 */
import fs from "node:fs";
import path from "node:path";
import { formatBytes } from "@outpost/shared";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { AppError, classifyNetworkError } from "../../core/errors.ts";
import { entryExists, pathExists, placeWithoutReplacing } from "../../core/fs-safe.ts";
import { hashFile, sha256File } from "../../core/hashing.ts";
import { type JobRun, PermanentJobError } from "../../core/jobs.ts";
import type { RateLimiter } from "../../core/throttle.ts";
import type { WrittenRecord } from "../../core/written.ts";
import type { downloads } from "../../db/schema.ts";
import { type DownloadRows, type DownloadState, keptByChoice, type Live, QUIET_MS, text } from "./rows.ts";
import type { DownloadKind, DownloadRow, Fetcher, InstallContext, Installer, InstallMeta } from "./types.ts";

export const PART_SUFFIX = ".part";

/** How often in one run a file may be put right after the storage lost part of it, before the storage is called at fault. */
const MAX_STORAGE_REPAIRS = 2;
/** How often in one run a file that does not match its published checksum is fetched again from the start, before the download fails. */
const MAX_CHECKSUM_REFETCHES = 1;

export const OFFLINE_MESSAGE = "No connection. This download will resume when the network is back.";
export const OFFLINE_GAVE_UP_MESSAGE =
  "No connection. Outpost has stopped trying for now. Choose Retry when the network is back; the part already downloaded is kept.";

/** Progress reaches the database and the browser at most this often per download. */
const PUBLISH_INTERVAL_MS = 500;
/** Speed is averaged over this long, so the figure is steady but still current. */
const SPEED_WINDOW_MS = 5_000;

export interface JobPayload extends Record<string, unknown> {
  downloadId: string;
  fetcher: string;
  allowedHosts?: string[];
  everyHop?: boolean;
}

const HISTORY_INTERVAL_MS = 1_000;
const HISTORY_POINTS = 900;

export interface ActiveRun {
  /** Aborted by the manager itself: the drive went away, or there turned out to be no room. */
  stop: AbortController;
  locationId: string;
}

const optionalText = z.string().trim().min(1).optional().catch(undefined);
const installMetaSchema = z.object({
  title: optionalText,
  description: optionalText,
  category: optionalText,
  language: optionalText,
  publisher: optionalText,
  license: optionalText,
  attribution: optionalText,
  version: optionalText,
  collectionMeta: z.record(z.string(), z.unknown()).optional().catch(undefined),
});

/** The errno code of an error or of whatever caused it ("ENOSPC", "EIO", …). */
function errnoOf(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** The first error in the chain of causes that satisfies `test`. */
function causeOf<T>(error: unknown, test: (cause: unknown) => cause is T): T | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (test(current)) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export async function fileSize(file: string): Promise<number | undefined> {
  try {
    return (await fs.promises.stat(file)).size;
  } catch {
    return undefined;
  }
}

/** What the manager shares with every run. */
export interface DownloadRunDeps {
  fetchers: Map<string, Fetcher>;
  installers: Map<DownloadKind, Installer>;
  claimed: Array<{ kind: DownloadKind; owns: (download: DownloadRow) => boolean; installer: Installer }>;
  completedListeners: Array<(download: DownloadRow) => void | Promise<void>>;
  live: Map<string, Live>;
  running: Map<string, ActiveRun>;
  written: Map<string, WrittenRecord>;
  writtenFor: (id: string) => WrittenRecord;
  limiter: RateLimiter;
  rows: Pick<DownloadRows, "get" | "requireRow" | "locationName" | "write">;
  /** Writes the in-memory progress of a running transfer to its row and to the browser. */
  flush: (id: string) => void;
  /** What is left to do when a run ends, however it ended. */
  ended: (id: string) => void;
  discardCancelledFile: (id: string) => Promise<void>;
}

export function createDownloadRun(ctx: AppContext, deps: DownloadRunDeps) {
  const { storage } = ctx.services;
  const { fetchers, installers, claimed, completedListeners, live, running, written, writtenFor, limiter, flush, ended } = deps;
  const { get, requireRow, locationName, write } = deps.rows;

  const defaultInstaller: Installer = async ({ download, sizeBytes, sha256 }) => {
    // A file saved from a link becomes a library document; the module that starts those installs them.
    if (download.kind === "document") throw new Error("No installer is registered for documents saved from links.");
    const parsed = installMetaSchema.safeParse(download.meta);
    const meta: InstallMeta = parsed.success ? (parsed.data as InstallMeta) : {};
    const collection = await ctx.services.collections.create({
      kind: download.kind,
      title: meta.title ?? download.title,
      locationId: download.locationId,
      relPath: download.relPath,
      catalogEntryId: download.catalogEntryId,
      description: meta.description,
      category: meta.category,
      language: meta.language,
      publisher: meta.publisher,
      license: meta.license,
      attribution: meta.attribution,
      version: meta.version,
      sizeBytes,
      sha256,
      meta: meta.collectionMeta ?? {},
    });
    return { collectionId: collection.id };
  };

  /**
   * Turns whatever stopped the transfer into the error the job should record. Order
   * matters: a drive that has gone explains write errors better than the errors do.
   */
  async function explain(error: unknown, row: DownloadRow, run: ActiveRun): Promise<unknown> {
    const errno = errnoOf(error);
    const network = classifyNetworkError(error);
    const looksLikeDisk = network === "other" && errno !== undefined && /^E[A-Z]+$/.test(errno);
    if (looksLikeDisk || run.stop.signal.aborted) await storage.refresh().catch(() => undefined);
    if (!storage.isAvailable(row.locationId)) {
      return new PermanentJobError(
        `"${locationName(row.locationId)}" was disconnected during this download. The part already downloaded is still on it, and the download will continue when it is connected again.`,
        "storage_unavailable",
      );
    }
    if (errno === "ENOSPC") {
      return new PermanentJobError(
        `"${locationName(row.locationId)}" is full. Free some space on it, then retry; the part already downloaded is kept.`,
        "insufficient_space",
      );
    }
    if (run.stop.signal.reason instanceof AppError) return run.stop.signal.reason;
    // fetch() wraps what went wrong ("fetch failed"); a refusal by Outpost's own guards
    // is underneath, and it is final: retrying a blocked address cannot help.
    const refusal = causeOf(error, (cause): cause is AppError => cause instanceof AppError);
    if (refusal) return refusal;
    if (run.stop.signal.aborted) {
      // Stopped because the drive looked gone, but it is there after all: just try again.
      return new Error(`"${locationName(row.locationId)}" stopped responding for a moment. Outpost will try again.`);
    }
    if (network === "offline") {
      // Same classification for the job layer (through `cause`), friendlier words for people.
      return new Error(OFFLINE_MESSAGE, { cause: error });
    }
    if (network === "transient") {
      return new Error("The connection was interrupted. Outpost will continue from where it stopped.", { cause: error });
    }
    return error;
  }

  async function runDownload(run: JobRun<JobPayload>): Promise<Record<string, unknown>> {
    const id = run.payload.downloadId;
    const found = get(id);
    if (!found) throw new PermanentJobError("This download was removed before it could run.");
    const fetcher = fetchers.get(run.payload.fetcher);
    if (!fetcher) throw new PermanentJobError(`Nothing in this version of Outpost knows how to fetch "${run.payload.fetcher}" downloads.`);

    const active: ActiveRun = { stop: new AbortController(), locationId: found.locationId };
    const signal = AbortSignal.any([run.signal, active.stop.signal]);
    const state: Live = {
      receivedBytes: found.receivedBytes,
      totalBytes: found.totalBytes,
      message: null,
      samples: [],
      history: [{ at: Date.now(), bytes: found.receivedBytes }],
      lastFlush: 0,
      movedAt: Date.now(),
    };
    running.set(id, active);
    live.set(id, state);
    // A source gone quiet sends no progress to say so by: told to the browser every few seconds while it stays quiet.
    const quietWatch = setInterval(() => {
      if (Date.now() - (state.movedAt ?? Date.now()) >= QUIET_MS) flush(id);
    }, QUIET_MS / 3);
    quietWatch.unref?.();

    // When the size is first learned from the server, make sure there is room for it.
    // Checked again whenever the server says the file is larger than was known: a size stated beforehand is no
    // promise, and a server claiming more must not be let fill the location.
    let spaceCheckedFor = found.totalBytes;
    const progress = (receivedBytes: number, totalBytes?: number | null, message?: string) => {
      const now = Date.now();
      // Moving: more bytes, or the next step begun (the size learned once a map's index is read, a new message).
      if (
        receivedBytes !== state.receivedBytes ||
        (totalBytes !== undefined && totalBytes !== state.totalBytes) ||
        (message !== undefined && message !== state.message)
      )
        state.movedAt = now;
      state.receivedBytes = receivedBytes;
      if (totalBytes !== undefined) state.totalBytes = totalBytes;
      if (message !== undefined) state.message = message;
      state.samples.push({ at: now, bytes: receivedBytes });
      while (state.samples.length > 2 && now - state.samples[0]!.at > SPEED_WINDOW_MS) state.samples.shift();
      if (now - (state.history.at(-1)?.at ?? 0) >= HISTORY_INTERVAL_MS) {
        state.history.push({ at: now, bytes: receivedBytes });
        if (state.history.length > HISTORY_POINTS) state.history.shift();
      }
      run.progress({ current: receivedBytes, total: state.totalBytes, message: state.message });
      if (state.totalBytes !== null && (spaceCheckedFor === null || state.totalBytes > spaceCheckedFor)) {
        spaceCheckedFor = state.totalBytes;
        storage.assertSpace(found.locationId, Math.max(0, state.totalBytes - receivedBytes)).catch((error) => active.stop.abort(error));
      }
      if (now - state.lastFlush >= PUBLISH_INTERVAL_MS) flush(id);
    };
    /** Moves to the next phase, unless the person has just paused or cancelled. */
    const enter = (next: DownloadState, message: string | null): DownloadRow => {
      signal.throwIfAborted();
      state.message = message;
      state.samples = [];
      return write(id, { state: next, receivedBytes: state.receivedBytes, totalBytes: state.totalBytes });
    };

    let row = found;
    try {
      row = write(id, {
        state: "running",
        startedAt: found.startedAt ?? Date.now(),
        finishedAt: null,
        attempts: run.job.attempts,
        error: null,
        errorKind: null,
      });
      const finalPath = await storage.resolveChecked(row.locationId, row.relPath);
      const partPath = await storage.resolveChecked(row.locationId, `${row.relPath}${PART_SUFFIX}`);
      await fs.promises.mkdir(path.dirname(finalPath), { recursive: true });
      const partSize = await fileSize(partPath);
      let file: { sizeBytes: number; sha256: string };

      if (await pathExists(finalPath)) {
        // Either an earlier attempt was interrupted between putting the file in place
        // and installing it, or something else now has that name. Only the first is ours.
        const ours =
          partSize === undefined &&
          row.sha256Actual !== null &&
          (await sha256File(finalPath, { signal, fromStorage: true })) === row.sha256Actual;
        if (!ours) {
          throw new AppError(
            "conflict",
            `A file named ${path.basename(finalPath)} has appeared at the destination. Outpost will not overwrite it.`,
          );
        }
        file = { sizeBytes: (await fs.promises.stat(finalPath)).size, sha256: row.sha256Actual! };
      } else {
        // A complete, already verified partial file is left when installing failed or
        // was cancelled; there is nothing to fetch again in that case.
        const fetched = row.sha256Actual !== null && partSize !== undefined && partSize === row.totalBytes;
        const record = writtenFor(id);
        let sizeBytes = 0;
        let sha256 = "";
        let checked: { meta?: Record<string, unknown> } = {};
        // A file already fetched is still checked again before anything reads it: it may have changed on its storage since.
        let fetchNext = !fetched;
        let refetches = 0;
        for (let repairs = 0; ; ) {
          if (fetchNext) {
            if (row.sha256Actual !== null) row = write(id, { sha256Actual: null, meta: { ...requireRow(id).meta, md5Actual: undefined } });
            await fetcher({
              download: row,
              partPath,
              allowedHosts: run.payload.allowedHosts,
              everyHop: run.payload.everyHop === true,
              network: storage.list().find((location) => location.id === row.locationId)?.kind === "network",
              ...(typeof row.meta.maxBytes === "number" ? { maxBytes: row.meta.maxBytes } : {}),
              signal,
              progress,
              throttle: (bytes) => limiter.take(bytes, signal),
              remember(patch) {
                const set: Partial<typeof downloads.$inferInsert> = {};
                if (patch.etag !== undefined) set.etag = patch.etag;
                if (patch.lastModified !== undefined) set.lastModified = patch.lastModified;
                if (patch.meta) set.meta = { ...requireRow(id).meta, ...patch.meta };
                if (Object.keys(set).length > 0) row = write(id, set);
              },
              written: record,
            });
          }

          sizeBytes = (await fs.promises.stat(partPath)).size;
          state.receivedBytes = sizeBytes;
          state.totalBytes = sizeBytes;
          row = enter("verifying", "Checking the file");
          // Some publishers give an MD5 and nothing else: it is held to that as it would be to a SHA-256, in the same reading.
          const md5Expected = text(row.meta.md5Expected);
          // In the same reading, what the storage gives back is held against what was written to it as it arrived.
          const readBack = record.check();
          // Read from the storage itself: from memory, a network share's copy reads back as written whatever it holds.
          const sums = await hashFile(partPath, md5Expected ? (["sha256", "md5"] as const) : (["sha256"] as const), {
            signal,
            fromStorage: true,
            onProgress: (bytes) => run.progress({ current: bytes, total: sizeBytes, message: "Checking the file" }),
            onChunk: (chunk) => readBack.update(chunk),
          });
          sha256 = sums.sha256;
          const damagedAt = readBack.damagedAt();
          if (damagedAt !== null) {
            // The storage did not keep what was written to it. Not the publisher's doing, nor the connection's.
            const where = storage.list().find((location) => location.id === row.locationId)?.name ?? "the storage location";
            run.log.warn({ download: id, damagedAt, sizeBytes, repairs }, "a download did not read back from storage as it was written");
            if (repairs >= MAX_STORAGE_REPAIRS) {
              await fs.promises.rm(partPath, { force: true });
              record.clear();
              state.receivedBytes = 0;
              write(id, { receivedBytes: 0 });
              throw new PermanentJobError(
                `${where} is not keeping what is written to it: ${repairs + 1} times part of this file read back differently from what was written. Nothing was installed and the file was deleted. Check the drive or the share, or download to another storage location.`,
                "storage_damaged",
              );
            }
            const placed = record.placed;
            if (placed) {
              // Filled in by position: there is no cutting it back, so it is fetched again from the start.
              await fs.promises.rm(partPath, { force: true });
              record.clear();
              state.receivedBytes = 0;
            } else {
              // Everything before the damage read back as written: the file is cut back to there and carried on.
              await fs.promises.truncate(partPath, damagedAt);
              record.cutTo(damagedAt);
              state.receivedBytes = damagedAt;
            }
            signal.throwIfAborted();
            state.message = null;
            row = write(
              id,
              { state: "running", receivedBytes: state.receivedBytes },
              placed || damagedAt === 0
                ? `What was written to ${where} did not read back the same, so the file is fetched again.`
                : `What was written to ${where} did not read back the same from ${formatBytes(damagedAt)} on (of ${formatBytes(sizeBytes)}), so that part is fetched again.`,
            );
            repairs += 1;
            fetchNext = true;
            continue;
          }
          checked = md5Expected ? { meta: { ...requireRow(id).meta, md5Actual: sums.md5 } } : {};
          if ((row.sha256Expected && sha256 !== row.sha256Expected) || (md5Expected && sums.md5 !== md5Expected)) {
            // What was written here read back as it arrived: where that covers the whole file, the storage is not to blame.
            const arrivedSo = record.bytes >= sizeBytes && sizeBytes > 0;
            const which = md5Expected && sums.md5 !== md5Expected ? "the MD5 its publisher gives" : "its published checksum";
            // Deleted, never kept or read: trying again fetches it again and does not check the same bytes twice.
            await fs.promises.rm(partPath, { force: true });
            record.clear();
            state.receivedBytes = 0;
            if (refetches < MAX_CHECKSUM_REFETCHES) {
              // Once more from the first byte, not continued: no part of a file that failed its check is trusted.
              refetches += 1;
              run.log.warn({ download: id, sizeBytes, arrivedSo }, "a download did not match its published checksum; fetching it again");
              signal.throwIfAborted();
              state.message = null;
              row = write(
                id,
                { state: "running", sha256Actual: null, receivedBytes: 0, ...checked },
                `The file did not match ${which}, so it was deleted and is downloaded again from the start.`,
              );
              fetchNext = true;
              continue;
            }
            write(id, { sha256Actual: sha256, receivedBytes: 0, ...checked });
            throw new PermanentJobError(
              arrivedSo
                ? `The downloaded file did not match ${which}, twice, and it is the file as it arrived: it was damaged on the way or changed at its source, or had been tampered with. It has been deleted and nothing was installed. Try the download again later.`
                : `The downloaded file did not match ${which}, twice: it was damaged on the way or as it was written to storage, or had been tampered with. It has been deleted and nothing was installed. Try the download again later, or download to another storage location.`,
              "checksum_mismatch",
            );
          }
          break;
        }
        row = write(id, { sha256Actual: sha256, ...checked });
        signal.throwIfAborted();
        const appeared = () =>
          new AppError(
            "conflict",
            `A file named ${path.basename(finalPath)} has appeared at the destination. Outpost will not overwrite it.`,
          );
        if (await entryExists(finalPath)) throw appeared();
        // Never over a file put there while this one downloaded, not even in the instant before the rename.
        await placeWithoutReplacing(partPath, finalPath).catch((error: NodeJS.ErrnoException) => {
          throw error.code === "EEXIST" ? appeared() : error;
        });
        file = { sizeBytes, sha256 };
      }

      let collectionId: string | undefined;
      let installMeta: Record<string, unknown> | undefined;
      try {
        state.message = "Installing";
        const install: InstallContext = {
          download: row,
          filePath: finalPath,
          sizeBytes: file.sizeBytes,
          sha256: file.sha256,
          signal,
          progress: (current, total, message, unit) =>
            run.progress({
              current,
              message: message ?? "Installing",
              ...(total === undefined ? {} : { total }),
              ...(unit ? { unit } : {}),
            }),
        };
        const claimant = claimed.find((entry) => entry.kind === row.kind && entry.owns(row));
        const installed = await (claimant?.installer ?? installers.get(row.kind) ?? defaultInstaller)(install);
        collectionId = installed?.collectionId;
        installMeta = installed?.meta;
      } catch (error) {
        // Keep a verified source file under its own name, even on a normal install
        // failure (not just a power cut). Cancel discards an explicitly temporary
        // country file only after checking ownership. Pause and retry still reuse it.
        if (keptByChoice(row)) throw error;
        if (run.signal.reason === "cancelled" && (row.meta.countryFile as { keep?: boolean } | undefined)?.keep === false) {
          await deps.discardCancelledFile(id).catch((err) => run.log.warn({ err }, "could not remove a cancelled country file"));
          throw error;
        }
        // Not installed, so the file gives its final name back. A retry finds the verified
        // partial file and goes straight to installing; removing the download deletes it.
        // An installer that found the file unusable may already have removed it.
        await placeWithoutReplacing(finalPath, partPath).catch((renameError: NodeJS.ErrnoException) => {
          if (renameError.code !== "ENOENT") run.log.warn({ err: renameError }, "could not set aside a file that failed to install");
        });
        throw error;
      }

      written.delete(id);
      row = write(id, {
        state: "completed",
        // Read afresh: the record's history has grown since this run began.
        ...(installMeta ? { meta: { ...requireRow(id).meta, ...installMeta } } : {}),
        collectionId: collectionId ?? null,
        receivedBytes: file.sizeBytes,
        totalBytes: file.sizeBytes,
        finishedAt: Date.now(),
        error: null,
        errorKind: null,
      });
      for (const listener of completedListeners) {
        try {
          await listener(row);
        } catch (error) {
          run.log.error({ err: error }, "download completion listener failed");
        }
      }
      return { collectionId: collectionId ?? null, sizeBytes: file.sizeBytes, sha256: file.sha256 };
    } catch (error) {
      // Pause, cancel and shutdown are not failures; the job layer records which it was.
      if (run.signal.aborted) throw error;
      throw await explain(error, row, active);
    } finally {
      clearInterval(quietWatch);
      ended(id);
    }
  }

  return { runDownload };
}
