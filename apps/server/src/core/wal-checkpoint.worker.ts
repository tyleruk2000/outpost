/** Copies the database's write-ahead log into the database away from the server's thread (see `wal-checkpoint.ts`). */
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { loadSqliteFirst } from "./sqlite-worker.ts";

/**
 * Copies made at most in one go. A copy that finds the log as long as the one before it copied had nothing more to
 * copy: the log is then all in the database, and the next write uses it from its start (wal-checkpoint.ts).
 */
const MAX_PASSES = 4;

const { file } = workerData as { file: string };
try {
  // Before anything else, so that the host never ends this worker while the addon loads (sqlite-worker.ts).
  loadSqliteFirst(Database, parentPort);
  const db = new Database(file, { fileMustExist: true });
  try {
    let result = { busy: 0, log: 0, checkpointed: 0 };
    let passes = 0;
    for (let before = -1; passes < MAX_PASSES; ) {
      // PASSIVE: copies what no reader still needs and waits for no one; the server's own connection goes on writing.
      [result = result] = db.pragma("wal_checkpoint(PASSIVE)") as Array<typeof result>;
      passes += 1;
      // Nothing written while it copied, or the log already used from its start again by a write since.
      if (result.busy !== 0 || result.log <= before || result.checkpointed < result.log) break;
      before = result.log;
    }
    parentPort?.postMessage({ ok: true, log: result.log, checkpointed: result.checkpointed, passes });
  } finally {
    db.close();
  }
} catch (error) {
  parentPort?.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) });
}
