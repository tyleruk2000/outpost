import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { watchSlowStatements, watchThreadHolds } from "../src/core/slow-statements.ts";

/** Holds the thread, the way a read that waits for an SD card does. */
const hold = (ms: number) => {
  const until = performance.now() + ms;
  while (performance.now() < until);
  return 1;
};

describe("statements that hold the server's thread", () => {
  let unwatch = () => {};
  afterEach(() => unwatch());

  it("names a statement that ran past the limit, by its text and never by what was put into it", () => {
    const sqlite = new Database(":memory:");
    sqlite.function("hold", hold);
    sqlite.exec("create table person (name text)");
    const seen: { sql: string; ms: number }[] = [];
    unwatch = watchSlowStatements(sqlite, 25, (sql, ms) => seen.push({ sql, ms }));

    sqlite.prepare("insert into person (name) values (?)").run("Ana, a private name");
    expect(sqlite.prepare("select name from person where name = ?").get("Ana, a private name")).toEqual({ name: "Ana, a private name" });
    expect(seen).toEqual([]);

    expect(sqlite.prepare("select hold(40) as held, name from person where name = ?").all("Ana, a private name")).toHaveLength(1);
    sqlite.prepare("update person set name = ? where hold(40) = 1").run("Bea");
    sqlite.exec("select hold(40)");
    expect(seen.map((one) => one.sql)).toEqual([
      "select hold(40) as held, name from person where name = ?",
      "update person set name = ? where hold(40) = 1",
      "select hold(40)",
    ]);
    for (const one of seen) expect(one.ms).toBeGreaterThanOrEqual(25);
    expect(JSON.stringify(seen)).not.toContain("private");
    sqlite.close();
  });

  it("says what a commit followed, since a commit's own text says nothing of whose it is", () => {
    const sqlite = new Database(":memory:");
    sqlite.exec("create table person (name text)");
    const seen: string[] = [];
    // Every statement is past a limit of nothing: the commit is among them.
    unwatch = watchSlowStatements(sqlite, 0, (sql) => seen.push(sql));
    sqlite.transaction(() => sqlite.prepare("insert into person (name) values (?)").run("Ana"))();
    expect(seen).toContain("COMMIT, after: insert into person (name) values (?)");
    expect(JSON.stringify(seen)).not.toContain("Ana");
    sqlite.close();
  });

  it("cuts a long statement short, and says nothing once it is told to stop", () => {
    const sqlite = new Database(":memory:");
    sqlite.function("hold", hold);
    const seen: string[] = [];
    unwatch = watchSlowStatements(sqlite, 25, (sql) => seen.push(sql));
    sqlite.prepare(`select hold(40) /* ${"x".repeat(900)} */`).get();
    expect(seen[0]!.length).toBeLessThanOrEqual(301);
    unwatch();
    sqlite.prepare("select hold(40)").get();
    expect(seen).toHaveLength(1);
    sqlite.close();
  });
});

describe("the server's thread held by anything at all", () => {
  it("says how long nothing was answered, once the thread is free again", async () => {
    const seen: number[] = [];
    // Wide of the mark both ways, so that a busy machine's own lateness is neither missed nor counted.
    const stop = watchThreadHolds(300, (ms) => seen.push(ms), 10);
    hold(500);
    await new Promise((resolve) => setTimeout(resolve, 50));
    stop();
    expect(seen.some((ms) => ms >= 450)).toBe(true);
    const told = seen.length;
    hold(500);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(seen).toHaveLength(told);
  });

  it("says how much of a hold the thread worked, so that a wait for the disk can be told from work", async () => {
    const seen: Array<{ ms: number; workedMs: number }> = [];
    const stop = watchThreadHolds(300, (ms, workedMs) => seen.push({ ms, workedMs }), 10);
    // Worked through: the thread's own time, counted as such however little of the clock's a busy
    // machine gives it (a loop timed by the clock was given 205 ms of 490 once).
    const worked = () => process.threadCpuUsage().user + process.threadCpuUsage().system;
    for (const from = worked(); worked() - from < 400_000; );
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Waited through, as for a disk: almost none of it is.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    await new Promise((resolve) => setTimeout(resolve, 50));
    stop();
    const [working, waiting] = [seen.find((hold) => hold.workedMs >= 250), seen.find((hold) => hold.ms >= 450 && hold.workedMs < 150)];
    expect(working, JSON.stringify(seen)).toBeDefined();
    expect(waiting, JSON.stringify(seen)).toBeDefined();
  });
});
