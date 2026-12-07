/**
 * Stopping the server waits for the worker threads that have the database open on connections
 * of their own (the map layers' count, the database's measure). Closed after them, the server's
 * connection is the last, and the database's -wal and -shm files go with it. Closed before them,
 * a worker told to stop as the server stopped could still open the database after the server's
 * connection had closed, and its files were left behind: on macOS, "ENOTEMPTY" removing a test's
 * folder at once after a close (chat, answers and CardDAV tests, which listen on a port).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sqliteWorkersRunning } from "../src/core/sqlite-worker.ts";
import { createTestApp } from "./helpers.ts";

describe("stopping the server", () => {
  it("leaves no connection to the database behind, even when stopped as it starts", async () => {
    // Without the wait, files were left in about one round in twenty to sixty; the worker was still running in every one.
    for (let round = 0; round < 20; round += 1) {
      const app = await createTestApp({}, undefined, { voacapData: false });
      const data = app.ctx.config.dataDir;
      // Listening, the server starts the map layers' count in a worker; it is stopped at once.
      await app.app.listen({ port: 0, host: "127.0.0.1" });
      await app.app.close();
      expect(sqliteWorkersRunning(data), `round ${round}`).toBe(0);
      expect(
        fs.readdirSync(data).filter((name) => name.startsWith("outpost.db-")),
        `round ${round}`,
      ).toEqual([]);
      fs.rmSync(path.dirname(data), { recursive: true, force: true });
    }
  }, 120_000);
});
