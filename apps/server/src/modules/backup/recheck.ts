/**
 * "Check stored backups again": each stored backup is read again from the drive or share
 * itself, every file in it against its checksum and its database through SQLite's check,
 * and what was found is recorded beside it (`<name>.rechecked.json`, see `stored.ts`).
 *
 * Why (outpost-ayh8): until 25 December 2026 a backup was checked by reading it back straight
 * after it was written, and on Linux that read was answered from this computer's memory of
 * the file, not from the share. On the owner's Raspberry Pi three backups recorded as
 * verified were damaged on the NAS. Checks now read from the storage (`core/storage-read.ts`);
 * this finds the backups whose records were made the old way and were wrong.
 *
 * Nothing here deletes, renames or changes a backup or the records already beside it. Only
 * this Outpost's own backups get a record; another Outpost's, and those whose maker is not
 * known, are read only when asked (`scope: "all"`), and what was found of them is kept with
 * the result here, not beside them. A protected backup is checked only with its passphrase,
 * held in memory for the one job and never written (a job's payload is kept in the database).
 *
 * It runs once by itself after this version first starts, when the backups are on a network
 * share and some of this Outpost's were recorded the old way: a queued job like any other, a
 * few minutes after start, behind any backup already queued. It stops, keeping what it found,
 * when the location goes away part-way.
 */
import fs from "node:fs";
import type { BackupRecheckResult, StoredBackup } from "@outpost/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { AppError, conflict, messageOf } from "../../core/errors.ts";
import { resolveInside } from "../../core/fs-safe.ts";
import { newId } from "../../core/ids.ts";
import { type JobRow, PermanentJobError, StoppedWithResult, toJobDto } from "../../core/jobs.ts";
import { openStorageFile } from "../../core/storage-read.ts";
import { VERSION } from "../../core/version.ts";
import type { LocationRow } from "../storage/service.ts";
import { BackupDamaged, BackupLocked, isReadFailure, verifyBackupFile } from "./archive.ts";
import { assertPassphraseRight, passphraseField } from "./protection.ts";
import { addRecheck, listStored, type Owner, type RecheckEntry, recordsMadeTheOldWay } from "./stored.ts";

export const RECHECK_JOB = "backup.recheck";
const SUBJECT = "backup-recheck";
/** The last result: a fact about this library, kept with the others. */
const RESULT_KEY = "backup.recheck";
/** Whether the check made by itself after an update has been done: `{ done, tries }`. */
const AUTO_KEY = "backup.recheckAfterUpdate";
/** How long after start the check made by itself is queued: not at start-up itself, which has enough to do. */
export const AUTO_RECHECK_DELAY_MS = 5 * 60 * 1000;
/** How many times the check made by itself is tried, if it is stopped or fails, before it is left to a person. */
const AUTO_TRIES = 3;

const body = z.object({ scope: z.enum(["own", "all"]).optional(), passphrase: passphraseField.optional() }).strict();

interface Payload extends Record<string, unknown> {
  scope: "own" | "all";
  automatic: boolean;
  token: string;
}

export interface RecheckDeps {
  /** The chosen location and the checked backup folder on it; throws in words when it is not connected. */
  connected(): Promise<{ location: LocationRow; folder: string }>;
  /** The chosen location as it is recorded, connected or not; undefined when none is chosen. */
  chosen(): LocationRow | undefined;
  isAvailable(id: string): boolean;
  owner(): Owner;
  currentKey(): Buffer | undefined;
  changed(): void;
}

export interface Rechecks {
  last(): BackupRecheckResult | null;
  active(): JobRow | undefined;
  /** Queues the check made by itself if it is owed and can be made now. For the timer, storage changes, and tests. */
  lookForOldRecords(): Promise<void>;
  /** What the last check found of a backup that is not this Outpost's own, laid over the list (nothing is beside it). */
  overlay(backups: StoredBackup[]): StoredBackup[];
}

export function registerRecheck(app: FastifyInstance, ctx: AppContext, deps: RecheckDeps): Rechecks {
  const { dataDir } = ctx.config;
  /** Passphrases for jobs not yet run, by a token in the job's payload. Never written anywhere. */
  const passphrases = new Map<string, string>();

  const meta = (key: string): string | undefined =>
    (ctx.sqlite.prepare("SELECT value FROM library_meta WHERE key = ?").get(key) as { value: string } | undefined)?.value;
  const setMeta = (key: string, value: string) =>
    ctx.sqlite
      .prepare("INSERT INTO library_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, value);

  function last(): BackupRecheckResult | null {
    try {
      const value = JSON.parse(meta(RESULT_KEY) ?? "null") as BackupRecheckResult | null;
      return value && typeof value.at === "number" && typeof value.checked === "number" && Array.isArray(value.others) ? value : null;
    } catch {
      return null;
    }
  }

  function auto(): { done: boolean; tries: number } {
    try {
      const value = JSON.parse(meta(AUTO_KEY) ?? "null") as { done?: unknown; tries?: unknown } | null;
      return { done: value?.done === true, tries: typeof value?.tries === "number" ? value.tries : 0 };
    } catch {
      return { done: false, tries: 0 };
    }
  }
  const setAuto = (value: { done: boolean; tries: number }) => setMeta(AUTO_KEY, JSON.stringify(value));

  const active = () =>
    ctx.jobs
      .findBySubject(SUBJECT)
      .filter((job) => job.state === "queued" || job.state === "running" || job.state === "paused")
      .at(-1);

  function enqueue(scope: Payload["scope"], automatic: boolean, passphrase?: string): JobRow {
    const token = newId();
    if (passphrase !== undefined) passphrases.set(token, passphrase);
    return ctx.jobs.enqueue<Payload>(
      RECHECK_JOB,
      { scope, automatic, token },
      { title: automatic ? "Check stored backups again, after the update" : "Check stored backups again", subject: SUBJECT },
    );
  }

  ctx.jobs.register<Payload>(RECHECK_JOB, {
    queue: "backup",
    access: "anyone",
    async run(run) {
      const { scope, automatic } = run.payload;
      const passphrase = passphrases.get(run.payload.token);
      // Held for this one run only: a run started again (after a pause or a restart) passes protected backups over.
      passphrases.delete(run.payload.token);
      const startedAt = Date.now();
      // Each start of the check made by itself counts, however it ends: it is never tried more than a few times.
      if (automatic) setAuto({ done: false, tries: auto().tries + 1 });
      let where: { location: LocationRow; folder: string };
      try {
        where = await deps.connected();
      } catch (error) {
        throw error instanceof AppError ? new PermanentJobError(messageOf(error)) : error;
      }
      const { location, folder } = where;
      const owner = deps.owner();
      const result: BackupRecheckResult = {
        startedAt,
        at: startedAt,
        automatic,
        scope,
        locationName: location.name,
        checked: 0,
        verified: 0,
        damaged: 0,
        damagedThatWereVerified: 0,
        readThroughMemory: 0,
        passedOver: [],
        stopped: null,
        others: [],
      };
      const save = () => {
        result.at = Date.now();
        setMeta(RESULT_KEY, JSON.stringify(result));
        deps.changed();
      };

      const listed = (await listStored(folder, owner, deps.currentKey())).filter((backup) => scope === "all" || backup.madeBy === "this");
      // Oldest first, so that a check stopped part-way has covered the ones made the old way.
      listed.sort((a, b) => a.createdAt - b.createdAt);
      const awayMessage = (index: number) =>
        `"${location.name}" was disconnected part-way, so ${listed.length - index} of ${listed.length} were not checked. What was found before then is kept.`;
      const gone = async (): Promise<boolean> => {
        const there = await deps.connected().catch(() => undefined);
        return !there || there.folder !== folder;
      };

      try {
        for (const [index, backup] of listed.entries()) {
          run.signal.throwIfAborted();
          if (await gone()) {
            result.stopped = awayMessage(index);
            break;
          }
          run.progress({
            current: index,
            total: listed.length,
            unit: "backups",
            message: `Reading backup ${index + 1} of ${listed.length} from ${location.name}`,
          });
          if (backup.check === "unreadable") {
            result.passedOver.push({ name: backup.name, reason: "It does not read as an Outpost backup, and has no record of being one." });
            continue;
          }
          if (backup.protected && passphrase === undefined) {
            result.passedOver.push({ name: backup.name, reason: "It is protected: give the passphrase to check it." });
            continue;
          }
          const file = resolveInside(folder, backup.name);
          const stat = await fs.promises.lstat(file).catch(() => undefined);
          if (!stat?.isFile()) {
            result.passedOver.push({ name: backup.name, reason: "It is no longer there." });
            continue;
          }
          let entry: RecheckEntry;
          const made = { appVersion: VERSION, libraryId: owner.id, checkedAt: 0 };
          try {
            const check = await verifyBackupFile(
              file,
              dataDir,
              run.signal,
              backup.protected && passphrase !== undefined ? { passphrase } : undefined,
              undefined,
              { fromStorage: true },
            );
            entry = { ...made, checkedAt: Date.now(), result: "verified", readFrom: check.readFrom, problem: null, entries: check.entries };
          } catch (error) {
            if (run.signal.aborted) throw error;
            if (error instanceof BackupLocked) {
              result.passedOver.push({ name: backup.name, reason: "The passphrase given does not open it." });
              continue;
            }
            if (!(error instanceof BackupDamaged)) {
              if (isReadFailure(error) && (await gone())) {
                result.stopped = awayMessage(index);
                break;
              }
              result.passedOver.push({ name: backup.name, reason: `It could not be read: ${messageOf(error)}` });
              continue;
            }
            // What was read is not a whole backup.
            const readFrom = (await readThroughStorage(file)) ? "storage" : "memory";
            entry = { ...made, checkedAt: Date.now(), result: "damaged", readFrom, problem: error.message, entries: null };
          }
          // Not written into the folder a share was mounted on, should it have gone during the reading.
          if (await gone()) {
            result.stopped = awayMessage(index);
            break;
          }
          result.checked += 1;
          if (entry.readFrom === "memory") result.readThroughMemory += 1;
          if (entry.result === "verified") result.verified += 1;
          else {
            result.damaged += 1;
            if (backup.check === "verified") result.damagedThatWereVerified += 1;
          }
          if (backup.madeBy === "this") {
            await addRecheck(folder, backup.name, stat.size, entry).catch((error) => {
              run.log.warn({ err: error, name: backup.name }, "what a check of a stored backup found could not be written beside it");
              result.passedOver.push({ name: backup.name, reason: `What was found could not be written beside it: ${messageOf(error)}` });
            });
          } else {
            result.others.push({
              name: backup.name,
              bytes: stat.size,
              result: entry.result,
              readFrom: entry.readFrom,
              problem: entry.problem,
            });
          }
        }
      } catch (error) {
        if (run.signal.aborted) {
          result.stopped = "It was stopped before the end. What was found before then is kept.";
          save();
          throw new StoppedWithResult({ ...result });
        }
        throw error;
      }
      run.progress({ current: listed.length, total: listed.length, unit: "backups", message: "Checked" });
      save();
      if (automatic && !result.stopped) setAuto({ done: true, tries: auto().tries });
      return { ...result };
    },
  });

  /**
   * Whether this computer reads the file past its memory: asked again of a damaged one, whose check stopped at the
   * damage, so that the record says honestly how the damage was seen.
   */
  async function readThroughStorage(file: string): Promise<boolean> {
    const opened = await openStorageFile(file).catch(() => undefined);
    if (!opened) return false;
    try {
      await opened.read(Buffer.alloc(1), 0, 1, 0);
      return opened.direct;
    } catch {
      return false;
    } finally {
      await opened.close().catch(() => undefined);
    }
  }

  async function lookForOldRecords(): Promise<void> {
    const state = auto();
    if (state.done || state.tries >= AUTO_TRIES || active()) return;
    const location = deps.chosen();
    // Only a network share: a disk of this computer's own answers a read from memory with what it holds.
    if (location?.kind !== "network" || !deps.isAvailable(location.id)) return;
    const where = await deps.connected().catch(() => undefined);
    if (!where) return;
    const owner = deps.owner();
    const old = new Set(await recordsMadeTheOldWay(where.folder).catch(() => [] as string[]));
    const mine = (await listStored(where.folder, owner).catch(() => [] as StoredBackup[])).filter(
      (backup) => backup.madeBy === "this" && old.has(backup.name),
    );
    // Every record from now on says how it was read: with none made the old way, none ever will be.
    if (mine.length === 0) {
      setAuto({ done: true, tries: state.tries });
      return;
    }
    enqueue("own", true);
    deps.changed();
  }

  let timer: NodeJS.Timeout | undefined;
  /** Set once the first look has been made, a few minutes after start: storage changes before then wait for it. */
  let looked = false;
  /** A look under way, so that two storage changes in a row do not queue two checks. */
  let looking: Promise<void> | undefined;
  const look = () => {
    looking ??= lookForOldRecords()
      .catch((error) => ctx.log.warn({ err: error }, "could not look for backups to check again"))
      .finally(() => {
        looking = undefined;
      });
    return looking;
  };
  app.addHook("onReady", async () => {
    timer = setTimeout(() => {
      looked = true;
      void look();
    }, AUTO_RECHECK_DELAY_MS);
    timer.unref();
  });
  const unsubscribe = ctx.events.subscribe((event) => {
    // A share that comes back after the first look is looked at then.
    if (event.type === "storage.changed" && looked) void look();
  });
  ctx.onClose.push(() => {
    clearTimeout(timer);
    unsubscribe();
  });

  app.post("/api/backup/stored/recheck", async (request: FastifyRequest) => {
    const { scope, passphrase } = body.parse(request.body ?? {});
    if (passphrase !== undefined) assertPassphraseRight(request, ctx, "Checking protected backups");
    await deps.connected();
    if (active()) throw conflict("The stored backups are already being checked.");
    const job = enqueue(scope ?? "own", false, passphrase);
    deps.changed();
    return { job: toJobDto(job) };
  });

  function overlay(backups: StoredBackup[]): StoredBackup[] {
    const found = last();
    if (!found || found.others.length === 0) return backups;
    return backups.map((backup) => {
      if (backup.madeBy === "this") return backup;
      const seen = found.others.find((other) => other.name === backup.name && other.bytes === backup.sizeBytes);
      if (!seen) return backup;
      // A read through memory that passed does not outweigh a record read from the storage.
      if (seen.result === "verified" && seen.readFrom === "memory" && backup.readFrom === "storage") return backup;
      return {
        ...backup,
        check: seen.result,
        checkedAt: found.at,
        readFrom: seen.readFrom,
        verifiedBefore: seen.result === "damaged" && backup.check === "verified" ? backup.checkedAt : null,
        problem: seen.problem,
      };
    });
  }

  return { last, active, lookForOldRecords: look, overlay };
}
