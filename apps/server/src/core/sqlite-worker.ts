/**
 * Worker threads that use better-sqlite3 are never terminated while they load it.
 *
 * better-sqlite3 loads its native addon in each worker the first time a database is
 * opened there. If the worker is terminated in the middle of that (its `InitAll`), the
 * Node-API calls it makes fail, it goes on with an empty handle, and node-addon-api
 * aborts the whole process: "FATAL ERROR: Error::New napi_get_last_error_info", the
 * server and not just the worker (outpost-gk8j). Seen once in a test run with the
 * machine at a load of 130, where a worker is slow to load and a test closes the server
 * at once; reproduced on Node 26.13.1 with better-sqlite3 13.2.0 by terminating workers
 * at random within their first 30 ms (it aborted in the first round of four). Terminated
 * only after it has loaded, 1,600 workers in the middle of queries ended cleanly.
 *
 * So such a worker loads the addon first thing and says so (`loadSqliteFirst`), and its
 * host ends it through `endWhenLoaded`, which waits for that word (milliseconds) or for
 * the worker to end by itself.
 */
import type { Worker } from "node:worker_threads";

/** The word a worker sends once better-sqlite3 is loaded in it. Hosts look past it for their answer. */
export const SQLITE_LOADED = "outpost:sqlite-loaded";

/** In the worker, before anything else: loads the addon with a database in memory, then says so. */
export function loadSqliteFirst(
  Database: new (file: string) => { close(): unknown },
  port: { postMessage(value: unknown): void } | null,
): void {
  new Database(":memory:").close();
  port?.postMessage(SQLITE_LOADED);
}

/**
 * In the host: a function that ends `worker` now if it has loaded better-sqlite3, or as
 * soon as it has. A worker that ends by itself first needs nothing more.
 */
export function endWhenLoaded(worker: Worker): () => void {
  let loaded = false;
  let wanted = false;
  worker.on("message", (message: unknown) => {
    if (message !== SQLITE_LOADED) return;
    loaded = true;
    if (wanted) void worker.terminate();
  });
  return () => {
    wanted = true;
    if (loaded) void worker.terminate();
  };
}
