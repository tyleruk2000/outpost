/**
 * A backup's copy of the database is read in a worker, on a connection of its own. Taken through the server's
 * connection, every piece of it was read on the server's thread: on a Pi's card, right after a restart, single reads
 * waited up to 15 s and nothing else was answered meanwhile (outpost-8d0m).
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const apps: TestApp[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

describe("a copy of the database for a backup", () => {
  it("is not read through the server's connection, and holds what was written a moment before", async () => {
    const app = await createTestApp();
    apps.push(app);
    const { sqlite, services } = app.ctx;
    sqlite.exec("create table copy_probe (n integer)");
    sqlite.prepare("insert into copy_probe values (?)").run(41);
    const own = vi.spyOn(sqlite, "backup");

    const response = await app.app.inject({ method: "GET", url: "/api/backup/download", headers: { host: "localhost" } });
    expect(response.statusCode).toBe(200);
    expect(own).not.toHaveBeenCalled();

    const to = path.join(tempDir("outpost-copy-"), "copy.db");
    await services.database.copyTo(to);
    const copy = new Database(to, { readonly: true });
    expect(copy.prepare("select n from copy_probe").all()).toEqual([{ n: 41 }]);
    expect(copy.pragma("integrity_check", { simple: true })).toBe("ok");
    copy.close();
  });

  it("that cannot be written keeps the system's word for why, so a full drive is still told as one", async () => {
    const app = await createTestApp();
    apps.push(app);
    // A folder stands where the copy should go: SQLite cannot open it, and says so with a code.
    const taken = path.join(tempDir("outpost-copy-"), "copy.db");
    fs.mkdirSync(taken);
    const error = await app.ctx.services.database.copyTo(taken).then(
      () => null,
      (reason: unknown) => reason as Error & { code?: string },
    );
    expect(error).toBeInstanceOf(Error);
    expect(error?.code).toBe("SQLITE_CANTOPEN");
  });

  it("is one whole state of the database while the server goes on writing", async () => {
    const app = await createTestApp();
    apps.push(app);
    const { sqlite, services } = app.ctx;
    sqlite.exec("create table copy_pairs (a integer, b integer)");
    const pair = sqlite.transaction((n: number) => {
      sqlite.prepare("insert into copy_pairs values (?, ?)").run(n, -n);
      sqlite.prepare("insert into copy_pairs values (?, ?)").run(-n, n);
    });
    for (let n = 1; n <= 20_000; n += 1) pair(n);

    const to = path.join(tempDir("outpost-copy-"), "copy.db");
    const copying = services.database.copyTo(to);
    let n = 20_000;
    let done = false;
    void copying.finally(() => {
      done = true;
    });
    while (!done) {
      n += 1;
      pair(n);
      await new Promise((resolve) => setImmediate(resolve));
    }
    await copying;

    const copy = new Database(to, { readonly: true });
    const { rows, sum } = copy.prepare("select count(*) as rows, sum(a) + sum(b) as sum from copy_pairs").get() as {
      rows: number;
      sum: number;
    };
    expect(rows % 2).toBe(0);
    expect(rows).toBeGreaterThanOrEqual(40_000);
    expect(sum).toBe(0);
    expect(copy.pragma("integrity_check", { simple: true })).toBe("ok");
    copy.close();
  });
});
