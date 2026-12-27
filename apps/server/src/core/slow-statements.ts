/**
 * Naming the statement that held the server's thread.
 *
 * Every request is answered on one thread, and a statement run on it holds everything else
 * until it is done. On a Pi's SD card a statement that is quick with the database in memory
 * can wait many seconds for the card (a cold start, a backup reading the same card), and
 * nothing said which one. A connection that is watched reports each `run`, `get`, `all` and
 * `exec` that went past a limit: its text, cut short, and how long it took. What was bound
 * into it is never reported, so a person's words do not reach the log. Rows read one at a
 * time (`iterate`) are not timed: the time between them is the caller's. A slow `COMMIT` is given
 * with the statement run before it, which says whose transaction it was.
 */
import type Database from "better-sqlite3";

type Sqlite = InstanceType<typeof Database>;
type Report = (sql: string, ms: number) => void;

const LONGEST = 300;
const watched = new WeakMap<object, { overMs: number; report: Report; last: string }>();
/** A transaction's own statements: their text says nothing of whose they are, so the statement before them is named with them. */
const BARE = /^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i;
let patched = false;

const short = (sql: string) => {
  const one = sql.replace(/\s+/g, " ").trim();
  return one.length > LONGEST ? `${one.slice(0, LONGEST)}…` : one;
};

/** Statements are of one class for every connection on this thread: it is wrapped once, and looks up who is watching. */
function patch(sqlite: Sqlite): void {
  if (patched) return;
  patched = true;
  const proto = Object.getPrototypeOf(sqlite.prepare("select 1")) as Record<string, (...args: unknown[]) => unknown>;
  for (const method of ["run", "get", "all"]) {
    const original = proto[method]!;
    proto[method] = function (this: { database: object; source: string }, ...args: unknown[]) {
      const watch = watched.get(this.database);
      if (!watch) return original.apply(this, args);
      const from = performance.now();
      try {
        return original.apply(this, args);
      } finally {
        const ms = performance.now() - from;
        const bare = BARE.test(this.source);
        if (ms >= watch.overMs)
          watch.report(bare && watch.last ? `${short(this.source)}, after: ${short(watch.last)}` : short(this.source), Math.round(ms));
        if (!bare) watch.last = this.source;
      }
    };
  }
}

/**
 * Reports every statement on this connection that takes `overMs` or longer. Returns what stops it.
 * `report` runs on the same thread right after the statement: keep it to writing a line.
 */
export function watchSlowStatements(sqlite: Sqlite, overMs: number, report: Report): () => void {
  patch(sqlite);
  watched.set(sqlite, { overMs, report, last: "" });
  const exec = sqlite.exec;
  sqlite.exec = function (this: Sqlite, sql: string) {
    const watch = watched.get(sqlite);
    if (!watch) return exec.call(this, sql);
    const from = performance.now();
    try {
      return exec.call(this, sql);
    } finally {
      const ms = performance.now() - from;
      if (ms >= watch.overMs) watch.report(short(sql), Math.round(ms));
    }
  } as Sqlite["exec"];
  return () => {
    watched.delete(sqlite);
  };
}

/**
 * Reports every stretch of `overMs` or longer in which this thread answered nothing, whatever held it (a
 * statement, a file read whole, a long piece of work): a timer every `everyMs` that finds itself late. With it, how
 * much of the stretch the thread spent working (`workedMs`): the rest it waited, for the disk or for memory. Returns
 * what stops it. The timer does not keep the process alive.
 */
export function watchThreadHolds(overMs: number, report: (ms: number, workedMs: number) => void, everyMs = 250): () => void {
  const worked = () => {
    const { user, system } = process.threadCpuUsage();
    return (user + system) / 1000;
  };
  let last = performance.now();
  let lastWorked = worked();
  const timer = setInterval(() => {
    const now = performance.now();
    const nowWorked = worked();
    const held = now - last - everyMs;
    if (held >= overMs) report(Math.round(held), Math.round(nowWorked - lastWorked));
    last = now;
    lastWorked = nowWorked;
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
