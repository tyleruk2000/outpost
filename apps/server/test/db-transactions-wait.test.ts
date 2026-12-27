/**
 * A transaction on the server's connection waits for the database when another connection is writing to it;
 * it does not fail at once (outpost-g1h3).
 *
 * SQLite waits (`busy_timeout`) for the write lock only when a transaction asks for it as it begins. One that
 * begins by reading and then writes is refused the moment another connection holds the lock, with "database is
 * locked" and no wait at all. On a Raspberry Pi on 27 December 2026 the worker that copies the log held the lock
 * while the card synced, a few seconds (core/wal-checkpoint.ts); the install of England's places failed with that
 * error eight minutes in and began again, and a job's progress and its end could not be written.
 */
import path from "node:path";
import Database from "better-sqlite3";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/client.ts";
import { tempDir } from "./temp.ts";

let close: Array<() => void> = [];
afterEach(() => {
  for (const each of close.reverse()) each();
  close = [];
});

/** The server's connection with a short wait, and another connection that holds the write lock. */
function lockedByAnother() {
  const file = path.join(tempDir("outpost-busy-"), "outpost.db");
  const { sqlite, db } = openDatabase(file);
  close.push(() => sqlite.close());
  sqlite.exec("CREATE TABLE note (id INTEGER PRIMARY KEY, text TEXT)");
  sqlite.pragma("busy_timeout = 300");
  const other = new Database(file);
  close.push(() => other.close());
  other.exec("BEGIN IMMEDIATE; INSERT INTO note (text) VALUES ('the other connection''s')");
  return { sqlite, db, other };
}

function timed(work: () => void): { ms: number; code: string | undefined } {
  const from = performance.now();
  let code: string | undefined;
  try {
    work();
  } catch (error) {
    const failed = error as { code?: string; cause?: { code?: string } };
    code = failed.code ?? failed.cause?.code;
  }
  return { ms: performance.now() - from, code };
}

describe("a transaction on the server's connection, while another connection holds the write lock", () => {
  it("waits for it when it reads and then writes, through the connection itself", () => {
    const { sqlite } = lockedByAnother();
    const readThenWrite = sqlite.transaction(() => {
      sqlite.prepare("SELECT count(*) FROM note").get();
      sqlite.prepare("INSERT INTO note (text) VALUES ('ours')").run();
    });
    const { ms, code } = timed(() => readThenWrite());
    expect(code).toBe("SQLITE_BUSY");
    expect(ms).toBeGreaterThanOrEqual(250);
  });

  it("waits for it when it reads and then writes, through the query builder", () => {
    const { db } = lockedByAnother();
    const { ms, code } = timed(() =>
      db.transaction((tx) => {
        tx.all(sql`SELECT count(*) FROM note`);
        tx.run(sql`INSERT INTO note (text) VALUES ('ours')`);
      }),
    );
    expect(code).toBe("SQLITE_BUSY");
    expect(ms).toBeGreaterThanOrEqual(250);
  });

  it("writes once the other has finished, and one transaction inside another still works", () => {
    const { sqlite, db, other } = lockedByAnother();
    other.exec("COMMIT");
    db.transaction((tx) => {
      tx.all(sql`SELECT count(*) FROM note`);
      tx.run(sql`INSERT INTO note (text) VALUES ('ours')`);
      tx.transaction((inner) => inner.run(sql`INSERT INTO note (text) VALUES ('inside')`));
    });
    const inner = sqlite.transaction(() => sqlite.prepare("INSERT INTO note (text) VALUES ('inside again')").run());
    sqlite.transaction(() => inner())();
    expect((sqlite.prepare("SELECT count(*) AS n FROM note").get() as { n: number }).n).toBe(4);
  });
});
