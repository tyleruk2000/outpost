import type { JobDto, LocalBy } from "./common.ts";

/**
 * Whether this request may do the things that replace or remove what a person keeps:
 * restore a backup, delete a stored one, or keep fewer of them. Outpost has no
 * accounts, so the rule is about where the request comes from, as it is for "erase
 * everything": the computer Outpost runs on, or anywhere if the start-up option is set.
 */
export interface BackupRight {
  allowed: boolean;
  reason: "local" | "option" | "remote";
  /** With `local`: which rule made it so. */
  localBy?: LocalBy;
  /** The start-up option that allows it from other devices. */
  option: string;
}

/**
 * Whether this request may carry a passphrase for backups: to set or change it, or to
 * open a protected backup. It needs the right above, and the passphrase must not cross
 * the network in the clear. `local`: this is the computer Outpost runs on. `https`:
 * another device, allowed by the start-up option, over HTTPS. `remote`: another device,
 * and the option is not set. `insecure`: the option is set, but this is plain http.
 */
export interface BackupPassphraseRight {
  allowed: boolean;
  reason: "local" | "https" | "remote" | "insecure";
  /** With `local`: which rule made it so. */
  localBy?: LocalBy;
}

/** Whether backups made now are protected with a passphrase. Outpost keeps no copy of the passphrase. */
export interface BackupProtection {
  on: boolean;
  /** When the passphrase in use was set, or null while backups are not protected. */
  setAt: number | null;
  right: BackupPassphraseRight;
}

/** A passphrase shorter than this is said to be short. Nothing is refused for its length or its characters. */
export const BACKUP_PASSPHRASE_SHORT = 12;

/** The request header an uploaded backup's passphrase travels in: its UTF-8 bytes, in base64. */
export const BACKUP_PASSPHRASE_HEADER = "X-Outpost-Backup-Passphrase";

/** A backup saved from Settings: when it had been sent in full, its file name, and its size. */
export interface BackupDownloaded {
  at: number;
  name: string;
  bytes: number;
}

export interface BackupStatus {
  /** The last backup saved from Settings, or null when none has been. */
  lastDownload: BackupDownloaded | null;
  restorePending: boolean;
  /** Folders of data kept from before earlier restores. */
  previousData: string[];
  /** Outpost can restart itself here (Docker, or the portable launcher). */
  supervised: boolean;
  /** Whether this device may restore, delete stored backups, or keep fewer of them. */
  right: BackupRight;
  protection: BackupProtection;
}

export type BackupFrequency = "daily" | "weekly";

/** What a person chooses for automatic backups. Off until a location is chosen. */
export interface BackupScheduleSettings {
  /** The storage location backups are kept on, or null while automatic backups are off. */
  locationId: string | null;
  frequency: BackupFrequency;
  /** Time of day by the clock of the computer Outpost runs on, as "HH:MM". */
  time: string;
  /** Day of the week for a weekly backup: 0 is Sunday. */
  weekday: number;
  /** How many backups of each kind are kept. */
  keep: number;
}

export const BACKUP_KEEP_DEFAULT = 7;
export const BACKUP_KEEP_MAX = 60;

/** A scheduled backup that is due and has not been made. */
export interface BackupWaiting {
  /** When it should have run. */
  dueAt: number;
  /**
   * `not_connected`: the location was not connected. `location_removed`: it is no longer
   * one of this Outpost's locations. `failed`: a run was tried and failed.
   */
  reason: "not_connected" | "location_removed" | "failed";
  /** Why, in words written for a person. */
  message: string;
  /** For `failed`: when it will be tried again. Each failure in a row doubles the wait, from an hour up to a day. */
  retryAt?: number;
}

export interface BackupSchedule {
  settings: BackupScheduleSettings;
  /** The folder inside the location that backups are written to. */
  folder: string;
  /** The chosen location as it is now, or null when none is chosen or it has been removed. */
  location: { id: string; name: string; connected: boolean; network: boolean } | null;
  /** When the newest backup that passed its check was written to a location, by any means. */
  lastBackupAt: number | null;
  /** When the next scheduled backup is due, or null while automatic backups are off. */
  nextRunAt: number | null;
  waiting: BackupWaiting | null;
  /** The last run that failed, until one succeeds. */
  lastFailure: { at: number; message: string } | null;
  /** A backup that is queued or being written now. */
  active: JobDto | null;
  right: BackupRight;
  /**
   * The last scheduled time the location was not connected, and when the backup owed
   * for it was made after all (null while it has not been). Null when that has not happened.
   */
  away: BackupAway | null;
  /** The backups kept on the location, as last listed. Null before any has been listed. */
  kept: BackupsKept | null;
  /** The last "Test a restore", and one that is queued or running now. */
  restoreTest: RestoreTestResult | null;
  restoreTestActive: JobDto | null;
  /** The last "Check stored backups again", and one that is queued or running now. */
  recheck: BackupRecheckResult | null;
  recheckActive: JobDto | null;
}

/** `POST /api/backup/stored/recheck`. */
export interface BackupRecheckRequest {
  /** `own`: this Outpost's backups (the default). `all`: another Outpost's and those whose maker is not known too, only read. */
  scope?: "own" | "all";
  /** Opens protected backups for the check, held in memory for the one job. Without it they are passed over. */
  passphrase?: string;
}

/** What one check of the stored backups found. Results for this Outpost's backups are also kept beside each one. */
export interface BackupRecheckResult {
  startedAt: number;
  /** When it ended: finished, or stopped part-way (`stopped`). */
  at: number;
  /** Started by Outpost itself, once, after an update, rather than by a person. */
  automatic: boolean;
  scope: "own" | "all";
  locationName: string;
  /** Backups read to the end, whatever they were found to be. */
  checked: number;
  verified: number;
  damaged: number;
  /** Of those found damaged, how many had been recorded as verified. */
  damagedThatWereVerified: number;
  /** Of those checked, how many could only be read through this computer's memory. */
  readThroughMemory: number;
  /** Backups not checked, each with why in words (protected, with no passphrase given; could not be read). */
  passedOver: Array<{ name: string; reason: string }>;
  /** Why it stopped before the end (the location went away), or null when it read every one it was to. */
  stopped: string | null;
  /** Another Outpost's backups, and those whose maker is not known: what was found, as nothing is written beside them. */
  others: Array<{ name: string; bytes: number; result: "verified" | "damaged"; readFrom: "storage" | "memory"; problem: string | null }>;
}

export interface BackupAway {
  /** The scheduled time the location was not there. */
  dueAt: number;
  locationName: string;
  /** When the backup owed for that time was made, or null while it has not been. */
  madeAt: number | null;
}

export interface BackupsKept {
  /** When the folder was last listed. */
  at: number;
  /** Backups that passed their check. */
  verified: number;
  newestAt: number | null;
  oldestAt: number | null;
}

/** What a restore of one stored backup would bring back, found by opening it into a scratch copy. */
export interface RestoreTestResult {
  /** When the test finished. */
  at: number;
  name: string;
  backupCreatedAt: number;
  /** True when the backup read back whole, its database passed SQLite's check, and this version can restore it. */
  ok: boolean;
  /** What was wrong, in words for a person, or null. */
  problem: string | null;
  appVersion: string | null;
  /** Files in the backup, the database included. */
  entries: number | null;
  /** Database migrations the backup has had, against this version's. */
  migrations: { backup: number; current: number } | null;
  /** What the backup holds against what is here now. Empty when it could not be read. */
  counts: Array<{ what: string; inBackup: number; now: number }>;
  durationMs: number;
}

/** How a stored backup was started. Each kind is counted separately when old ones are removed. */
export type StoredBackupKind = "scheduled" | "manual";

export type StoredBackupCheck = "verified" | "unverified" | "unreadable" | "damaged";

export interface StoredBackup {
  /** Its file name in the backup folder; also how it is addressed in the API. */
  name: string;
  kind: StoredBackupKind;
  createdAt: number;
  sizeBytes: number;
  /** The version of Outpost that made it, or null when the file cannot be read. */
  appVersion: string | null;
  /**
   * `verified`: read back after it was written, or checked again since, and the database
   * inside passed its check. `unverified`: written, but no record that it passed (the check
   * failed, was cut off, or the file has changed size since). `unreadable`: not readable as
   * a backup. `damaged`: checked again from its storage and found not to read back whole,
   * whatever was recorded of it before; never counted as a backup, and deleted only by hand.
   */
  check: StoredBackupCheck;
  /** When the check that `check` comes from was made: verified, or found damaged. Null for the others. */
  checkedAt: number | null;
  /**
   * How that check read the file: `storage`, from the drive or share itself; `memory`, through this computer's
   * memory of it, a weaker check (every check made before 25 December 2026, and every one on a system that cannot
   * read past its memory). Null when it has not been checked.
   */
  readFrom: "storage" | "memory" | null;
  /** For a damaged backup that had been recorded as verified: when that was. Null otherwise. */
  verifiedBefore: number | null;
  /** For a damaged backup: what was wrong, in words for a person. Null otherwise. */
  problem: string | null;
  /** Whether the file is encrypted and needs a passphrase to open. */
  protected: boolean;
  /**
   * For a protected backup: whether it opens with the passphrase in use now (true), or
   * with one that was in use when it was made and has been changed or removed since
   * (false). Null for a backup that is not protected.
   */
  currentPassphrase: boolean | null;
  /**
   * Which Outpost made it, for a folder two Outposts keep their backups in. `this`: this one (as is every backup
   * from before Outpost noted it, while no other Outpost's are in the folder). `another`: a different one, whose
   * backups this one never deletes to keep fewer. `unknown`: one from before Outpost noted it, in a folder another
   * Outpost uses too: never deleted to keep fewer either.
   */
  madeBy: "this" | "another" | "unknown";
}

export interface StoredBackupsResponse {
  /** False when no location is chosen or it is not connected; `reason` then says which. */
  available: boolean;
  reason: string | null;
  backups: StoredBackup[];
}

export interface BackupStagedResponse {
  staged: true;
  createdAt: string;
  appVersion: string;
  supervised: boolean;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const weekdayName = (weekday: number): string => WEEKDAYS[weekday] ?? "Sunday";

/**
 * The scheduled time on a calendar day: built from the day and the time each time, never by moving a moment
 * already shifted. On the night the clocks go forward a time inside the hour they skip does not exist, and is
 * due when the clocks reach it (01:30 in London on that Sunday is 02:30 summer time); a time that comes twice when
 * they go back is due the first time.
 */
function slotOn(year: number, month: number, day: number, hours: number, minutes: number): number {
  return new Date(year, month, day, hours, minutes, 0, 0).getTime();
}

/**
 * The scheduled time at or before `now`: the most recent moment a backup was due.
 * Times are local to whoever calls this; the server calls it with its own clock.
 */
export function previousBackupSlot(settings: Pick<BackupScheduleSettings, "frequency" | "time" | "weekday">, now: number): number {
  const [hours, minutes] = settings.time.split(":").map(Number) as [number, number];
  const today = new Date(now);
  const [year, month] = [today.getFullYear(), today.getMonth()];
  let day = today.getDate();
  // Weekday by the calendar day itself (at noon, which every day has).
  if (settings.frequency === "weekly") day -= (new Date(year, month, day, 12).getDay() - settings.weekday + 7) % 7;
  let slot = slotOn(year, month, day, hours, minutes);
  if (slot > now) slot = slotOn(year, month, day - (settings.frequency === "weekly" ? 7 : 1), hours, minutes);
  return slot;
}

/** The first scheduled time after `now`. */
export function nextBackupSlot(settings: Pick<BackupScheduleSettings, "frequency" | "time" | "weekday">, now: number): number {
  const [hours, minutes] = settings.time.split(":").map(Number) as [number, number];
  const previous = new Date(previousBackupSlot(settings, now));
  // The day after (or the week after) the previous slot's calendar day, at the time, built afresh.
  return slotOn(
    previous.getFullYear(),
    previous.getMonth(),
    previous.getDate() + (settings.frequency === "weekly" ? 7 : 1),
    hours,
    minutes,
  );
}
