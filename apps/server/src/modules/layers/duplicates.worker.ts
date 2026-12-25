/** A set's duplicate check, read away from the server's thread (see `duplicates.ts`). */
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { loadSqliteFirst } from "../../core/sqlite-worker.ts";
import { createDuplicateFinder } from "./duplicates.ts";

const { file, collectionId, budgetMs } = workerData as { file: string; collectionId: string | null; budgetMs: number };
const fail = (error: unknown) => parentPort?.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) });
try {
  // Before anything else, so that the host never ends this worker while the addon loads (core/sqlite-worker.ts).
  loadSqliteFirst(Database, parentPort);
  // Read only: what a page marks is noted in a table of this connection's own (temp), and written by the server.
  const db = new Database(file, { readonly: true, fileMustExist: true });
  db.pragma("busy_timeout = 5000");
  const finder = collectionId === null ? null : createDuplicateFinder(db, collectionId, budgetMs);
  if (finder) for (const _ of finder.readLinks());
  const statements = new Map<string, Database.Statement>();
  parentPort?.on("message", (question: { after?: number; sql?: string; args?: unknown[]; end?: boolean }) => {
    if (question.end) {
      db.close();
      parentPort?.close();
      return;
    }
    try {
      if (question.sql !== undefined) {
        let statement = statements.get(question.sql);
        if (!statement) {
          statement = db.prepare(question.sql);
          statements.set(question.sql, statement);
        }
        parentPort?.postMessage({ ok: true, rows: statement.all(...(question.args ?? [])) });
      } else if (finder && question.after !== undefined) {
        parentPort?.postMessage({ ok: true, page: finder.page(question.after) });
      } else {
        fail(new Error("Not a question this worker answers."));
      }
    } catch (error) {
      fail(error);
    }
  });
  parentPort?.postMessage({ ready: true });
} catch (error) {
  fail(error);
}
