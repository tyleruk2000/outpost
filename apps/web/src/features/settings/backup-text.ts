/** The words the Backup settings use for a schedule and for the backups kept under it. */
import { type BackupRecheckResult, type BackupSchedule, type StoredBackup, weekdayName } from "@outpost/shared";
import { formatStoredTime } from "@/lib/clock";
import { formatDateTime, timeAgo } from "@/lib/utils";

/** "Every day at 03:00" / "Every Sunday at 03:00", or "at 3:00 am" where the 12-hour clock is in use. */
export function scheduleText(settings: BackupSchedule["settings"]): string {
  const time = formatStoredTime(settings.time);
  return settings.frequency === "weekly" ? `Every ${weekdayName(settings.weekday)} at ${time}` : `Every day at ${time}`;
}

/**
 * One or two plain sentences on where things stand: when the last backup was made, and
 * when the next is due. Why one that was due has not been made is said separately,
 * beside it, in the server's own words.
 */
export function backupSummary(schedule: BackupSchedule): string {
  if (!schedule.settings.locationId) return "Automatic backups are off.";
  const last = schedule.lastBackupAt ? `Last backup ${timeAgo(schedule.lastBackupAt)}.` : "No backup has been made yet.";
  if (schedule.active) return `${last} One is being made now.`;
  // While one is owed, "next" would be a promise the screen cannot keep.
  if (schedule.waiting || !schedule.nextRunAt) return last;
  return `${last} Next one ${formatDateTime(schedule.nextRunAt)}.`;
}

/** What is said above the reason a scheduled backup has not been made. */
export function waitingTitle(waiting: NonNullable<BackupSchedule["waiting"]>): string {
  const due = formatDateTime(waiting.dueAt);
  return waiting.reason === "failed" ? `The backup due ${due} failed` : `The backup due ${due} has not been made`;
}

/** When a scheduled backup that failed will be tried again. The wait doubles with each failure in a row, so no hour is promised. */
export function retryText(waiting: NonNullable<BackupSchedule["waiting"]>): string {
  return waiting.retryAt
    ? `It will be tried again ${formatDateTime(waiting.retryAt)}, and less often each time it fails.`
    : "It will be tried again later.";
}

/**
 * For a protected backup that today's passphrase does not open: which one does. Nothing
 * is said of the others, whose badge says it all.
 */
export function protectionText(backup: Pick<StoredBackup, "protected" | "currentPassphrase">): string | null {
  if (!backup.protected || backup.currentPassphrase !== false) return null;
  return "Opens with the passphrase that was in use when it was made, not the one in use now.";
}

export const kindText: Record<StoredBackup["kind"], string> = { scheduled: "Scheduled", manual: "Started by hand" };

/** For a backup this Outpost did not make, or cannot tell whether it made: a badge, and what it means. Null for its own. */
export function madeByText(backup: Pick<StoredBackup, "madeBy">): { label: string; explain: string } | null {
  if (backup.madeBy === "another") {
    return {
      label: "Another Outpost's",
      explain:
        "Made by another Outpost that keeps its backups in this folder. This Outpost never deletes it to keep fewer, and restoring it replaces what is here with that Outpost's data.",
    };
  }
  if (backup.madeBy === "unknown") {
    return {
      label: "Maker not known",
      explain:
        "Made before Outpost noted which Outpost made each backup, in a folder another Outpost also uses, so it may be that one's. It is never deleted to keep fewer: delete it here once it is not needed.",
    };
  }
  return null;
}

export const checkText: Record<StoredBackup["check"], { label: string; tone: "success" | "warning" | "danger"; explain: string | null }> = {
  verified: { label: "Verified", tone: "success", explain: null },
  damaged: {
    label: "Found damaged",
    tone: "danger",
    explain: "It did not read back whole when it was checked again. It is not counted as a backup.",
  },
  unverified: {
    label: "Not verified",
    tone: "warning",
    explain: "Its check did not finish or did not pass, or the file has changed since. It is not counted as a backup.",
  },
  unreadable: {
    label: "Cannot be read",
    tone: "danger",
    explain: "It has the name of a backup but does not read as one. Outpost leaves it alone.",
  },
};

/** "the share" for a network location, "the drive" for any other: where a backup was read from. */
export const placeWord = (network: boolean | undefined): string => (network ? "the share" : "the drive");

/**
 * How a backup stands, in plain words, for the line under it: verified from the share on a date; verified, but read
 * through this computer's memory; found damaged on a date (and that it had been recorded verified). Null for the
 * states whose badge and fixed line say it all.
 */
export function checkedText(
  backup: Pick<StoredBackup, "check" | "checkedAt" | "readFrom" | "verifiedBefore" | "problem">,
  network: boolean | undefined,
): string | null {
  const when = backup.checkedAt === null ? null : formatDateTime(backup.checkedAt);
  if (backup.check === "verified") {
    if (!when) return null;
    return backup.readFrom === "storage"
      ? `Verified from ${placeWord(network)} on ${when}.`
      : `Verified on ${when}, but read through this computer's memory, a weaker check: memory can hold what was written when ${placeWord(network)} did not keep it.`;
  }
  if (backup.check === "damaged") {
    const before = backup.verifiedBefore === null ? "" : `, though it was recorded as verified on ${formatDateTime(backup.verifiedBefore)}`;
    return `Found damaged on ${when ?? "a later check"}${before}. ${backup.problem ?? ""} It may still partly open. It is not counted as a backup and is not deleted automatically: delete it from its menu once you have a good one.`.replace(
      /\s+/g,
      " ",
    );
  }
  return null;
}

/** The one line said when backups recorded as good were found damaged. Null when none were. */
export function damagedLine(backups: Array<Pick<StoredBackup, "check" | "verifiedBefore">>, network: boolean | undefined): string | null {
  const count = backups.filter((backup) => backup.check === "damaged" && backup.verifiedBefore !== null).length;
  if (count === 0) return null;
  const many = count !== 1;
  return `${count} ${many ? "backups" : "backup"} recorded as good ${many ? "were" : "was"} found damaged when read again from ${placeWord(network)}. Backups made from now on are written and checked differently.`;
}

/** What a check of the stored backups found, in one or two sentences. */
export function recheckText(result: BackupRecheckResult): string {
  const when = formatDateTime(result.at);
  const parts: string[] = [];
  if (result.checked === 0) parts.push(`No backups were read on ${when}.`);
  else {
    const read = `${result.checked} ${result.checked === 1 ? "backup was" : "backups were"} read again from ${result.locationName} on ${when}`;
    parts.push(
      result.damaged === 0
        ? `${read}, and ${result.checked === 1 ? "it reads" : "all read"} back whole.`
        : `${read}: ${result.verified} ${result.verified === 1 ? "reads" : "read"} back whole, and ${result.damaged} ${result.damaged === 1 ? "was" : "were"} found damaged.`,
    );
  }
  if (result.readThroughMemory > 0) {
    parts.push(
      `This computer could not read past its memory for ${result.readThroughMemory === result.checked ? "any of them" : `${result.readThroughMemory} of them`}, so ${result.readThroughMemory === 1 ? "that check is" : "those checks are"} weaker.`,
    );
  }
  if (result.stopped) parts.push(result.stopped);
  return parts.join(" ");
}

/** Said once a backup has been checked and is waiting for the restart. */
export function stagedText(createdAt: string | number, supervised: boolean): string {
  const made = formatDateTime(typeof createdAt === "string" ? Date.parse(createdAt) : createdAt);
  return supervised
    ? `The backup of ${made} has been checked. Restart Outpost to switch to it.`
    : `The backup of ${made} has been checked. Stop Outpost and start it again to switch to it.`;
}
