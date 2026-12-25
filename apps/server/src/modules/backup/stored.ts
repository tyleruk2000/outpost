/**
 * Backups kept in a folder of Outpost's own inside a storage location.
 *
 * The folder may sit on a share other things write to, so nothing here trusts it. A
 * file is one of Outpost's backups only if it has the name Outpost gives them, is an
 * ordinary file (not a link), and reads as a backup. Everything else in the folder is
 * somebody else's: it is not listed, not counted and never deleted.
 *
 * Whether a backup passed its check is recorded in a small file beside it,
 * `<name>.verified.json`, so that the record travels with the backup and survives a
 * restore of the database. A backup with no such record, or whose size no longer
 * matches it, is shown as not verified.
 *
 * The record says how the check read the file (`readFrom`): from the drive or share itself,
 * or through this computer's memory. Records written before 25 December 2026 do not say,
 * and were read through memory: on the owner's Raspberry Pi three backups so recorded were
 * damaged on the NAS (outpost-ayh8), because a file read straight after it is written is
 * answered from the page cache, which held the right bytes while the share kept zeros.
 *
 * A run whose backup did not pass its check leaves a different record beside it,
 * `<name>.failed.json`. That is how the archives of failed runs are told from every
 * other file that is not verified (a backup a person copied here without its record,
 * say): only the newest few with such a record are kept, see `setAsideFailed`.
 *
 * Checking stored backups again (`recheck.ts`) adds a third, `<name>.rechecked.json`: every
 * later check of the file, newest first, each saying when, what it found, how it was read
 * and which Outpost made it. Nothing is ever taken out of the other two, so an older Outpost
 * still reads the folder as it did (it does not know the third, and goes by the first). What a
 * backup is listed as is decided by its latest check read from the storage, or, when none
 * was, by its latest check: a backup recorded verified that a later check found damaged is
 * listed as **damaged**, is not counted as a backup, and is never deleted but by hand.
 *
 * Two Outposts may keep their backups in one folder (a shared NAS). Each record says which
 * library made the backup (`libraryId`, `core/library-id.ts`), and only this library's own
 * are counted and removed to keep fewer, or set aside as failed. A backup whose records
 * say nothing of it (made before they did) is this library's only if this library was
 * already making backups when it began to note itself, and only while no other library's
 * are in the folder (`Owner`); otherwise it cannot be told whose it is, and is listed but
 * never removed except by hand.
 *
 * A backup made while a passphrase is set is named `….zip.enc`. What it is is decided
 * by how the file starts, not by its name; the name only tells a person, and the
 * program they open it with, what to expect.
 */
import fs from "node:fs";
import path from "node:path";
import type { StoredBackup, StoredBackupKind } from "@outpost/shared";
import { openRegularFile, pathOfHandle, readRegularFile } from "../../core/fs-safe.ts";
import { type BackupCheck, readManifest } from "./archive.ts";
import { BackupDamaged, readSealedHeader } from "./sealed.ts";

/** The folder inside a storage location that backups are written to. */
export const BACKUP_FOLDER = "outpost-backups";

const NAME = /^outpost-backup-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z-(scheduled|manual)\.zip(\.enc)?$/;
const EXTENSION = /\.zip(\.enc)?$/;
const CHECK_FORMAT = "outpost-backup-check";
const FAILED_FORMAT = "outpost-backup-failed-check";
const RECHECK_FORMAT = "outpost-backup-recheck";
/** How many later checks of one backup are remembered beside it. */
const RECHECKS_KEPT = 20;
const MAX_RECORD_BYTES = 16 * 1024;
/** How many archives of runs that failed their check are kept, across both kinds. */
export const FAILED_KEPT = 2;
/** A part file this old belongs to a run that was cut off, not to one under way. */
const STALE_PART_MS = 24 * 60 * 60 * 1000;

interface CheckRecord {
  format: typeof CHECK_FORMAT;
  version: 1;
  file: string;
  bytes: number;
  checkedAt: number;
  createdAt: string;
  appVersion: string;
  entries: number;
  /** The library that made it. Absent from records written before it was noted. */
  libraryId?: string;
  /** How the check read the file. Absent from records written before 25 December 2026, whose checks read through memory. */
  readFrom?: ReadFrom;
}

type ReadFrom = "storage" | "memory";

/** One later check of a stored backup, as `<name>.rechecked.json` keeps it. */
export interface RecheckEntry {
  checkedAt: number;
  result: "verified" | "damaged";
  readFrom: ReadFrom;
  /** What was wrong, in words for a person, for a damaged one. */
  problem: string | null;
  /** Files in it, for one that read whole. */
  entries: number | null;
  /** The version of Outpost that made the check. */
  appVersion: string;
  /** The library that made the check. */
  libraryId: string;
}

interface RecheckRecord {
  format: typeof RECHECK_FORMAT;
  version: 1;
  file: string;
  bytes: number;
  /** Newest first. */
  checks: RecheckEntry[];
}

/**
 * `outpost-backup-2026-11-16T03-00-00-000Z-scheduled.zip`: sorts by time, and says how
 * it was started. A protected one ends `.zip.enc`.
 */
export function backupFileName(createdAt: number, kind: StoredBackupKind, sealed = false): string {
  return `outpost-backup-${new Date(createdAt).toISOString().replace(/[:.]/g, "-")}-${kind}.zip${sealed ? ".enc" : ""}`;
}

export function parseBackupName(name: string): { createdAt: number; kind: StoredBackupKind } | undefined {
  const match = NAME.exec(name);
  if (!match) return undefined;
  const [, year, month, day, hour, minute, second, ms, kind] = match;
  const createdAt = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}.${ms}Z`);
  return Number.isFinite(createdAt) ? { createdAt, kind: kind as StoredBackupKind } : undefined;
}

export const isBackupName = (name: string): boolean => parseBackupName(name) !== undefined;
/** `….zip` has `….verified.json` beside it, and `….zip.enc` has `….enc.verified.json`. */
const beside = (name: string, what: string): string => name.replace(EXTENSION, (_whole, enc?: string) => `${enc ?? ""}.${what}.json`);
export const recordName = (name: string): string => beside(name, "verified");
export const failedRecordName = (name: string): string => beside(name, "failed");
export const recheckRecordName = (name: string): string => beside(name, "rechecked");
export const partName = (name: string): string => `${name}.part`;

async function isOrdinaryFile(file: string): Promise<fs.Stats | undefined> {
  const stat = await fs.promises.lstat(file).catch(() => undefined);
  return stat?.isFile() ? stat : undefined;
}

async function readRecord(folder: string, name: string): Promise<CheckRecord | undefined> {
  const file = path.join(folder, recordName(name));
  const stat = await isOrdinaryFile(file);
  if (!stat || stat.size > MAX_RECORD_BYTES) return undefined;
  try {
    const record = JSON.parse((await readRegularFile(file, MAX_RECORD_BYTES)).toString("utf8")) as Partial<CheckRecord>;
    if (record.format !== CHECK_FORMAT || record.version !== 1 || record.file !== name) return undefined;
    if (typeof record.bytes !== "number" || typeof record.checkedAt !== "number" || typeof record.appVersion !== "string") return undefined;
    if (record.libraryId !== undefined && typeof record.libraryId !== "string") return undefined;
    if (record.readFrom !== undefined && record.readFrom !== "storage" && record.readFrom !== "memory") return undefined;
    return record as CheckRecord;
  } catch {
    return undefined;
  }
}

export async function writeRecord(
  folder: string,
  name: string,
  bytes: number,
  check: BackupCheck,
  checkedAt: number,
  libraryId: string,
): Promise<void> {
  const record: CheckRecord = {
    format: CHECK_FORMAT,
    version: 1,
    file: name,
    bytes,
    checkedAt,
    createdAt: check.manifest.createdAt,
    appVersion: check.manifest.appVersion,
    entries: check.entries,
    libraryId,
    readFrom: check.readFrom,
  };
  await fs.promises.writeFile(path.join(folder, recordName(name)), `${JSON.stringify(record, null, 2)}\n`, { flag: "wx" });
}

const isRecheckEntry = (value: unknown): value is RecheckEntry => {
  const entry = value as Partial<RecheckEntry> | null;
  return (
    typeof entry === "object" &&
    entry !== null &&
    typeof entry.checkedAt === "number" &&
    (entry.result === "verified" || entry.result === "damaged") &&
    (entry.readFrom === "storage" || entry.readFrom === "memory") &&
    (entry.problem === null || typeof entry.problem === "string") &&
    (entry.entries === null || typeof entry.entries === "number") &&
    typeof entry.appVersion === "string" &&
    typeof entry.libraryId === "string"
  );
};

/** The later checks of a backup, newest first, if a record of them is there and is of the file as it is now (`bytes`). */
export async function readRechecks(folder: string, name: string, bytes: number): Promise<RecheckEntry[]> {
  const file = path.join(folder, recheckRecordName(name));
  const stat = await isOrdinaryFile(file);
  if (!stat || stat.size > MAX_RECORD_BYTES) return [];
  try {
    const record = JSON.parse((await readRegularFile(file, MAX_RECORD_BYTES)).toString("utf8")) as Partial<RecheckRecord>;
    if (record.format !== RECHECK_FORMAT || record.version !== 1 || record.file !== name || record.bytes !== bytes) return [];
    return Array.isArray(record.checks) ? record.checks.filter(isRecheckEntry).sort((a, b) => b.checkedAt - a.checkedAt) : [];
  } catch {
    return [];
  }
}

/**
 * Adds a later check to the record beside a backup, keeping the earlier ones (the newest `RECHECKS_KEPT`). The
 * backup itself and its other records are not touched. Written under a temporary name and renamed over the last.
 */
export async function addRecheck(folder: string, name: string, bytes: number, entry: RecheckEntry): Promise<void> {
  if (!isBackupName(name)) return;
  const earlier = await readRechecks(folder, name, bytes);
  const record: RecheckRecord = {
    format: RECHECK_FORMAT,
    version: 1,
    file: name,
    bytes,
    checks: [entry, ...earlier].slice(0, RECHECKS_KEPT),
  };
  const target = path.join(folder, recheckRecordName(name));
  // Only a record of Outpost's own is replaced: a folder or a link under its name is left as it is.
  const there = await fs.promises.lstat(target).catch(() => undefined);
  if (there && !there.isFile()) throw new Error(`${recheckRecordName(name)} is not an ordinary file, so it was left as it is.`);
  const temporary = `${target}.new`;
  try {
    await fs.promises.writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, { flag: "w" });
    await fs.promises.rename(temporary, target);
  } catch (error) {
    await fs.promises.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

interface Decided {
  check: "verified" | "damaged";
  checkedAt: number;
  readFrom: ReadFrom;
  problem: string | null;
  verifiedBefore: number | null;
  appVersion: string | null;
}

/**
 * What a backup's checks come to: the latest read from the storage, or, when none was, the latest. For a damaged
 * one, when it was last recorded verified before that.
 */
export function decide(record: CheckRecord | undefined, rechecks: RecheckEntry[]): Decided | undefined {
  const checks = [
    ...rechecks.map((entry) => ({ at: entry.checkedAt, result: entry.result, readFrom: entry.readFrom, problem: entry.problem })),
    ...(record
      ? [{ at: record.checkedAt, result: "verified" as const, readFrom: record.readFrom ?? ("memory" as const), problem: null }]
      : []),
  ].sort((a, b) => b.at - a.at);
  const deciding = checks.find((check) => check.readFrom === "storage") ?? checks[0];
  if (!deciding) return undefined;
  const verifiedBefore = checks.find((check) => check.result === "verified" && check.at < deciding.at)?.at ?? null;
  return {
    check: deciding.result,
    checkedAt: deciding.at,
    readFrom: deciding.readFrom,
    problem: deciding.result === "damaged" ? (deciding.problem ?? "It did not read back whole.") : null,
    verifiedBefore: deciding.result === "damaged" ? verifiedBefore : null,
    appVersion: record?.appVersion ?? null,
  };
}

interface Glance {
  /** The version in the manifest, or null when the file does not read as a backup. */
  appVersion: string | null;
  /** Whether the file starts as a protected backup does. */
  sealed: boolean;
  /** For a protected backup whose header reads, the public key it was encrypted to. */
  sealedTo: Buffer | null;
}

/** What the start of each file said, so that listing does not open every archive every time. */
const glanceCache = new Map<string, Glance>();

async function glanceAt(file: string, stat: fs.Stats): Promise<Glance> {
  const key = `${file}\n${stat.size}\n${stat.mtimeMs}`;
  const cached = glanceCache.get(key);
  if (cached) return cached;
  let sealed = false;
  let sealedTo: Buffer | null = null;
  // Opened at its own name as a regular file, and read through that handle (where the system can name it),
  // so a link put in its place after the folder was listed is not what is read.
  const opened = await openRegularFile(file).catch(() => undefined);
  let appVersion: string | null = null;
  try {
    const readPath = opened ? (pathOfHandle(opened.handle) ?? file) : undefined;
    if (readPath) {
      try {
        const header = await readSealedHeader(readPath);
        sealed = header !== undefined;
        sealedTo = header?.publicKey ?? null;
      } catch (error) {
        // A protected backup whose header does not read.
        sealed = error instanceof BackupDamaged;
      }
      appVersion = await readManifest(readPath).then(
        (manifest) => manifest.appVersion,
        () => null,
      );
    }
  } finally {
    await opened?.handle.close();
  }
  const glance = { appVersion, sealed, sealedTo };
  if (glanceCache.size > 500) glanceCache.clear();
  glanceCache.set(key, glance);
  return glance;
}

/**
 * This library, as the backups in a folder are told apart by: its id, and whether it takes
 * a backup whose records say nothing of who made it (one from before they did) for its
 * own. It does only if it was already making backups before it began to note itself
 * (`automatic.ts`), and then only while no other library's are in the folder: a second
 * Outpost new to the folder never takes the first one's older backups for its own.
 */
export interface Owner {
  id: string;
  claimsUnnoted: boolean;
}

/** Which library the records beside a backup say made it, if they say. */
async function notedBy(folder: string, name: string): Promise<string | undefined> {
  return (await readRecord(folder, name))?.libraryId ?? (await readFailedRecord(folder, name))?.libraryId;
}

/** `madeBy` from what the records say: one they say nothing of is this library's only as `Owner` says. */
function madeByOf(noted: string | undefined, owner: Owner, othersHere: boolean): StoredBackup["madeBy"] {
  if (noted !== undefined) return noted === owner.id ? "this" : "another";
  return owner.claimsUnnoted && !othersHere ? "this" : "unknown";
}

/**
 * Outpost's own backups in `folder`, newest first, each with which library made it
 * (`owner` is this one). A folder that does not exist yet holds none. `currentKey` is
 * the public key backups are encrypted to now, if any, so that each protected backup can
 * say whether today's passphrase opens it.
 */
export async function listStored(folder: string, owner: Owner, currentKey?: Buffer): Promise<StoredBackup[]> {
  let names: string[];
  try {
    names = await fs.promises.readdir(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const backups: Array<Omit<StoredBackup, "madeBy"> & { noted: string | undefined }> = [];
  for (const name of names) {
    const parsed = parseBackupName(name);
    if (!parsed) continue;
    const file = path.join(folder, name);
    const stat = await isOrdinaryFile(file);
    if (!stat) continue;
    const record = await readRecord(folder, name);
    const glance = await glanceAt(file, stat);
    const noted = record?.libraryId ?? (await readFailedRecord(folder, name))?.libraryId;
    const base = {
      noted,
      name,
      kind: parsed.kind,
      createdAt: parsed.createdAt,
      sizeBytes: stat.size,
      protected: glance.sealed,
      currentPassphrase: glance.sealed ? Boolean(glance.sealedTo && currentKey?.equals(glance.sealedTo)) : null,
    };
    const decided = decide(record?.bytes === stat.size ? record : undefined, await readRechecks(folder, name, stat.size));
    if (decided?.check === "damaged") {
      backups.push({
        ...base,
        appVersion: decided.appVersion ?? glance.appVersion,
        check: "damaged",
        checkedAt: decided.checkedAt,
        readFrom: decided.readFrom,
        verifiedBefore: decided.verifiedBefore,
        problem: decided.problem,
      });
      continue;
    }
    // A protected backup's header is read every time, so one that no longer reads is not shown as sound on the word of its record.
    if (decided?.check === "verified" && (!glance.sealed || glance.sealedTo)) {
      backups.push({
        ...base,
        appVersion: decided.appVersion ?? glance.appVersion,
        check: "verified",
        checkedAt: decided.checkedAt,
        readFrom: decided.readFrom,
        verifiedBefore: null,
        problem: null,
      });
      continue;
    }
    backups.push({
      ...base,
      appVersion: glance.appVersion,
      check: glance.appVersion === null ? "unreadable" : "unverified",
      checkedAt: null,
      readFrom: null,
      verifiedBefore: null,
      problem: null,
    });
  }
  const othersHere = backups.some((backup) => backup.noted !== undefined && backup.noted !== owner.id);
  return backups
    .map(({ noted, ...backup }) => ({ ...backup, madeBy: madeByOf(noted, owner, othersHere) }))
    .sort((a, b) => b.createdAt - a.createdAt || b.name.localeCompare(a.name));
}

/**
 * The backups in `folder` whose record of passing their check was made before checks said how they read the file
 * (they read it through this computer's memory, see the top of this file), and that have not been checked again since.
 */
export async function recordsMadeTheOldWay(folder: string): Promise<string[]> {
  const found: string[] = [];
  for (const name of await fs.promises.readdir(folder).catch(() => [] as string[])) {
    if (!isBackupName(name)) continue;
    const stat = await isOrdinaryFile(path.join(folder, name));
    if (!stat) continue;
    const record = await readRecord(folder, name);
    if (record?.bytes !== stat.size || record.readFrom !== undefined) continue;
    if ((await readRechecks(folder, name, stat.size)).length === 0) found.push(name);
  }
  return found;
}

/**
 * Which backups of one kind are past keeping. Only this library's own count or go
 * (`madeBy`): another Outpost's, and any that cannot be told whose they are, are never
 * in the answer. The newest `keep` that passed their check stay; anything of that kind
 * older than the oldest of those goes, checked or not. A backup that did not pass is not
 * counted towards `keep`, and until there are `keep` that did, nothing is removed at all.
 * Files that do not read as backups are never in the answer, nor a backup found damaged
 * when it was checked again, and neither is this library's newest verified backup of any
 * kind (verified and not found damaged since).
 */
export function retentionPlan(backups: StoredBackup[], kind: StoredBackupKind, keep: number): string[] {
  const own = backups.filter((backup) => backup.madeBy === "this");
  // One found damaged is not counted, and is not deleted either: it may still partly open, and it is the person's to delete.
  const mine = own
    .filter((backup) => backup.kind === kind && backup.check !== "unreadable" && backup.check !== "damaged")
    .sort((a, b) => b.createdAt - a.createdAt);
  const verified = mine.filter((backup) => backup.check === "verified");
  const oldestKept = verified[Math.max(1, Math.floor(keep)) - 1];
  if (!oldestKept) return [];
  const newestVerified = own.filter((backup) => backup.check === "verified").sort((a, b) => b.createdAt - a.createdAt)[0];
  return mine
    .filter((backup) => backup.createdAt < oldestKept.createdAt && backup.name !== newestVerified?.name)
    .map((backup) => backup.name);
}

/** Removes one of Outpost's backups and its record. Refuses anything that is not named and shaped like one. */
export async function deleteStored(folder: string, name: string): Promise<boolean> {
  if (!isBackupName(name)) return false;
  const file = path.join(folder, name);
  if (!(await isOrdinaryFile(file))) return false;
  await fs.promises.rm(file);
  for (const beside of [recordName(name), failedRecordName(name), recheckRecordName(name)]) {
    const record = path.join(folder, beside);
    if (await isOrdinaryFile(record)) await fs.promises.rm(record, { force: true });
  }
  return true;
}

interface FailedRecord {
  format: typeof FAILED_FORMAT;
  version: 1;
  file: string;
  bytes: number;
  failedAt: number;
  /** The library whose run it was. Absent from records written before it was noted. */
  libraryId?: string;
}

/** The record of a failed run that wrote this name, if one is there: the size it wrote, and whose run it was. */
async function readFailedRecord(folder: string, name: string): Promise<{ bytes: number; libraryId?: string } | undefined> {
  const file = path.join(folder, failedRecordName(name));
  const stat = await isOrdinaryFile(file);
  if (!stat || stat.size > MAX_RECORD_BYTES) return undefined;
  try {
    const record = JSON.parse((await readRegularFile(file, MAX_RECORD_BYTES)).toString("utf8")) as Partial<FailedRecord>;
    if (record.format !== FAILED_FORMAT || record.version !== 1 || record.file !== name) return undefined;
    if (typeof record.bytes !== "number") return undefined;
    return typeof record.libraryId === "string" ? { bytes: record.bytes, libraryId: record.libraryId } : { bytes: record.bytes };
  } catch {
    return undefined;
  }
}

/**
 * Called for the archive a run has just written when its check did not pass. The
 * archive is kept, since the fault may be in the checking and not in the file, but
 * only the newest `keep` such archives are: older ones are removed, oldest first, so
 * that a fault that lasts cannot fill the location.
 *
 * What is removed is only ever a file that a failed run of this Outpost recorded
 * writing (its record names this library, or names none and `owner` takes those, see
 * `Owner`), still the size it was written at, with no record of having passed. An
 * archive that damage has made unreadable cannot be recognised by its contents, so the
 * record and the size are what identify it. A verified backup, a backup with no
 * record of failing, and anything not named as a backup are never candidates.
 *
 * Returns whether the new archive was kept, and the names removed. If its record
 * cannot be written the archive is removed instead: unrecorded, it could never be cleared.
 */
export async function setAsideFailed(
  folder: string,
  name: string,
  bytes: number,
  failedAt: number,
  owner: Owner,
  keep = FAILED_KEPT,
): Promise<{ kept: boolean; removed: string[] }> {
  if (!isBackupName(name)) return { kept: true, removed: [] };
  const record: FailedRecord = { format: FAILED_FORMAT, version: 1, file: name, bytes, failedAt, libraryId: owner.id };
  try {
    await fs.promises.writeFile(path.join(folder, failedRecordName(name)), `${JSON.stringify(record, null, 2)}\n`, { flag: "wx" });
  } catch {
    const stat = await isOrdinaryFile(path.join(folder, name));
    if (stat?.size === bytes) await fs.promises.rm(path.join(folder, name), { force: true }).catch(() => undefined);
    return { kept: false, removed: [] };
  }

  const failed: Array<{ name: string; createdAt: number; noted: string | undefined }> = [];
  let othersHere = false;
  for (const other of await fs.promises.readdir(folder).catch(() => [] as string[])) {
    const parsed = parseBackupName(other);
    if (!parsed) continue;
    const noted = await notedBy(folder, other);
    if (noted !== undefined && noted !== owner.id) othersHere = true;
    const stat = await isOrdinaryFile(path.join(folder, other));
    if (!stat || (await readFailedRecord(folder, other))?.bytes !== stat.size) continue;
    // A record of passing wins: that file is a backup, whatever else is written beside it. So does a later check that
    // found it whole, or found it damaged (a backup found damaged is deleted only by hand).
    if ((await readRecord(folder, other))?.bytes === stat.size) continue;
    if ((await readRechecks(folder, other, stat.size)).length > 0) continue;
    failed.push({ name: other, createdAt: parsed.createdAt, noted });
  }
  // Another library's failures are its to clear, and one that cannot be told whose it is stays.
  const ours = failed.filter((entry) => madeByOf(entry.noted, owner, othersHere) === "this");
  ours.sort((a, b) => b.createdAt - a.createdAt || b.name.localeCompare(a.name));
  const removed: string[] = [];
  for (const old of ours.slice(Math.max(1, Math.floor(keep)))) {
    if (old.name !== name && (await deleteStored(folder, old.name).catch(() => false))) removed.push(old.name);
  }
  return { kept: true, removed };
}

/**
 * Removes backups past keeping, and returns the names removed. Each one is opened
 * again first: only a file that still reads as an Outpost backup is deleted.
 */
export async function applyRetention(folder: string, kind: StoredBackupKind, keep: number, owner: Owner): Promise<string[]> {
  const removed: string[] = [];
  for (const name of retentionPlan(await listStored(folder, owner), kind, keep)) {
    const recognised = await readManifest(path.join(folder, name)).then(
      () => true,
      () => false,
    );
    if (recognised && (await deleteStored(folder, name))) removed.push(name);
  }
  return removed;
}

/** Removes part files of Outpost's own that a cut-off run left behind long ago. */
export async function clearStaleParts(folder: string): Promise<void> {
  for (const name of await fs.promises.readdir(folder).catch(() => [] as string[])) {
    if (!name.endsWith(".part") || !isBackupName(name.slice(0, -".part".length))) continue;
    const file = path.join(folder, name);
    const stat = await isOrdinaryFile(file);
    if (stat && Date.now() - stat.mtimeMs > STALE_PART_MS) await fs.promises.rm(file, { force: true });
  }
}
