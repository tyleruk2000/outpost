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
import path from "node:path";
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

/** Workers not yet exited, by the database file they work on. */
const running = new Map<Promise<void>, string>();

/**
 * Resolves once every worker started on a file inside `folder` has exited, its own connection
 * to the database closed with it. The server waits for this before it closes its own: a worker
 * told to end is not gone at once, and its connection, open after the server's has closed,
 * would keep (or make again) the database's -wal and -shm files after the server has stopped.
 */
export async function sqliteWorkersExited(folder: string): Promise<void> {
  await Promise.all(workersIn(folder));
}

/** How many workers started on a file inside `folder` have not exited yet. */
export function sqliteWorkersRunning(folder: string): number {
  return workersIn(folder).length;
}

function workersIn(folder: string): Promise<void>[] {
  const within = (file: string) => {
    const relative = path.relative(path.resolve(folder), file);
    return !relative.startsWith("..") && !path.isAbsolute(relative);
  };
  return [...running].filter(([, file]) => within(file)).map(([exited]) => exited);
}

/**
 * In the host: a function that ends `worker` now if it has loaded better-sqlite3, or as
 * soon as it has. A worker that ends by itself first needs nothing more. `file` is the
 * database it works on, for `sqliteWorkersExited`.
 */
export function endWhenLoaded(worker: Worker, file?: string): () => void {
  if (file !== undefined) {
    const exited = new Promise<void>((resolve) => worker.once("exit", () => resolve()));
    running.set(exited, path.resolve(file));
    void exited.then(() => running.delete(exited));
  }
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
