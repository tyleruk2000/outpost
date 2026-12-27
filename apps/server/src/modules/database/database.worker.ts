/**
 * Reads or rewrites the database away from the server's own thread (see `inspect.ts`).
 * better-sqlite3 is synchronous, so on the server's thread a check of a large file
 * would stop every other request until it finished.
 */
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { loadSqliteFirst } from "../../core/sqlite-worker.ts";
import { eraseFile } from "./erase.ts";
import { checkFile, copyDatabase, measureContents, vacuumFile } from "./inspect.ts";

export type WorkerTask =
  | { task: "contents"; file: string }
  | { task: "check"; file: string; kind: "quick" | "full" }
  | { task: "vacuum"; file: string }
  | { task: "copy"; file: string; to: string }
  | { task: "erase"; file: string; mergeIndex: boolean };

const input = workerData as WorkerTask;
try {
  // Before anything else, so that the host never ends this worker while the addon loads (core/sqlite-worker.ts).
  loadSqliteFirst(Database, parentPort);
  const result =
    input.task === "contents"
      ? measureContents(input.file)
      : input.task === "check"
        ? checkFile(input.file, input.kind)
        : input.task === "erase"
          ? eraseFile(input.file, { mergeIndex: input.mergeIndex })
          : input.task === "copy"
            ? await copyDatabase(input.file, input.to)
            : vacuumFile(input.file);
  parentPort?.postMessage({ ok: true, result });
} catch (error) {
  // The system's word for why (ENOSPC, SQLITE_FULL) goes back with the message: a full drive is told from it.
  const code = (error as { code?: unknown } | null)?.code;
  parentPort?.postMessage({
    ok: false,
    message: error instanceof Error ? error.message : String(error),
    ...(typeof code === "string" ? { code } : {}),
  });
}
