/**
 * The last backup saved from Settings: a fact about this library, kept with the others.
 * In a file of its own so that the device and readiness modules can read it without
 * importing this module's routes.
 */
import type { BackupDownloaded } from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";

export const DOWNLOADED_KEY = "backup.downloaded";

/** The last backup saved from Settings to the device that asked for it, or null. */
export function lastDownloadedBackup(ctx: Pick<AppContext, "sqlite">): BackupDownloaded | null {
  const row = ctx.sqlite.prepare("SELECT value FROM library_meta WHERE key = ?").get(DOWNLOADED_KEY) as { value: string } | undefined;
  try {
    const value = JSON.parse(row?.value ?? "null") as BackupDownloaded | null;
    return value && typeof value.at === "number" && typeof value.name === "string" && typeof value.bytes === "number" ? value : null;
  } catch {
    return null;
  }
}
