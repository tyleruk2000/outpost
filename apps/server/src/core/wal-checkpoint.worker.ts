/** Copies the database's write-ahead log into the database away from the server's thread (see `wal-checkpoint.ts`). */
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { loadSqliteFirst } from "./sqlite-worker.ts";

const { file } = workerData as { file: string };
try {
  // Before anything else, so that the host never ends this worker while the addon loads (sqlite-worker.ts).
  loadSqliteFirst(Database, parentPort);
  const db = new Database(file, { fileMustExist: true });
  try {
    // PASSIVE: copies what no reader still needs and waits for no one; the server's own connection goes on writing.
    const [result] = db.pragma("wal_checkpoint(PASSIVE)") as Array<{ busy: number; log: number; checkpointed: number }>;
    parentPort?.postMessage({ ok: true, log: result?.log ?? 0, checkpointed: result?.checkpointed ?? 0 });
  } finally {
    db.close();
  }
} catch (error) {
  parentPort?.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) });
}
