/**
 * A worker thread that uses better-sqlite3 is not ended while the addon loads in it: that
 * aborts the whole process (outpost-gk8j). Ended at random within its first 30 ms, a
 * worker that loads it brought Node 26 down in the first few; through `endWhenLoaded`,
 * none does, and each still ends.
 */
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import { endWhenLoaded, SQLITE_LOADED } from "../src/core/sqlite-worker.ts";

const addon = createRequire(import.meta.url).resolve("better-sqlite3");
// What loadSqliteFirst does, then a query that keeps the worker busy until it is ended.
const code = `
const { parentPort } = require("node:worker_threads");
const Database = require(${JSON.stringify(addon)});
new Database(":memory:").close();
parentPort.postMessage(${JSON.stringify(SQLITE_LOADED)});
const db = new Database(":memory:");
for (;;) db.prepare("WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 5000) SELECT sum(x) FROM c").get();
`;

describe("a worker that uses better-sqlite3", () => {
  it("is ended only once the addon has loaded, however soon it is asked to end", async () => {
    const ended = async (delayMs: number) => {
      const worker = new Worker(code, { eval: true });
      const end = endWhenLoaded(worker);
      const exited = new Promise<number>((resolve) => worker.once("exit", resolve));
      let loaded = false;
      worker.on("message", (message) => {
        if (message === SQLITE_LOADED) loaded = true;
      });
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      end();
      await exited;
      return loaded;
    };
    for (let round = 0; round < 10; round += 1) {
      const results = await Promise.all([0, 1, 3, 7, 15, 30].map((delay) => ended(delay)));
      // Each was let load before it was ended, and each did end.
      expect(results.every(Boolean)).toBe(true);
    }
  }, 60_000);
});
