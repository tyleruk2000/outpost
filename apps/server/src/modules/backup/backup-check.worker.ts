/**
 * SQLite's check of the database inside a backup, made away from the server's thread (outpost-k9zp).
 *
 * better-sqlite3 is synchronous, and `PRAGMA integrity_check` walks every page and every index of the file in one
 * call: about 5 ms a megabyte on a Mac, several times that on a Raspberry Pi. A 900 MB backup of mostly text holds
 * a database of a few gigabytes, and on the owner's Pi (25 December 2026) each check of one held the server's
 * thread for about a minute, with the health check unanswered. Here it holds only this worker's.
 */
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { loadSqliteFirst } from "../../core/sqlite-worker.ts";

export interface BackupCheckTask {
  file: string;
}

/** `sound`: the file opens, passes SQLite's check, and has Outpost's table of migrations. */
export type BackupCheckAnswer = { ok: true; sound: boolean } | { ok: false; message: string };

const { file } = workerData as BackupCheckTask;
try {
  // Before anything else, so that the host never ends this worker while the addon loads (core/sqlite-worker.ts).
  loadSqliteFirst(Database, parentPort);
  let sound = false;
  try {
    const db = new Database(file, { readonly: true });
    try {
      sound = db.pragma("integrity_check", { simple: true }) === "ok";
      // Not an Outpost database without it (archive.ts, migrationCount).
      db.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get();
    } finally {
      db.close();
    }
  } catch {
    sound = false;
  }
  parentPort?.postMessage({ ok: true, sound } satisfies BackupCheckAnswer);
} catch (error) {
  parentPort?.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) } satisfies BackupCheckAnswer);
}
