/** Counts what each map layer holds, or one set's figures, away from the server's thread (see `summary.ts`, `pack-figures.ts`). */
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { loadSqliteFirst } from "../../core/sqlite-worker.ts";
import { readPackFigures } from "./pack-figures.ts";
import { countLayers } from "./summary.ts";

const { file, pack } = workerData as { file: string; pack?: string };
try {
  // Before anything else, so that the host never ends this worker while the addon loads (core/sqlite-worker.ts).
  loadSqliteFirst(Database, parentPort);
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    db.pragma("busy_timeout = 5000");
    parentPort?.postMessage(pack === undefined ? { ok: true, layers: countLayers(db) } : { ok: true, pack: readPackFigures(db, pack) });
  } finally {
    db.close();
  }
} catch (error) {
  parentPort?.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) });
}
