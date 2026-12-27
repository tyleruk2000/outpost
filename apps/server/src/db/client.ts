import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { migrationsDir } from "../core/paths.ts";
import * as schema from "./schema.ts";

export type Sqlite = InstanceType<typeof Database>;
export type Db = ReturnType<typeof openDatabase>["db"];

/**
 * Opens (creating if needed) the database and brings it up to the current schema.
 *
 * WAL keeps readers and the single writer out of each other's way. It needs a real
 * local filesystem, which is one reason the database stays in the data directory rather
 * than on a network share. `synchronous = NORMAL` is the recommended pairing with WAL:
 * safe against application crashes, and loses at most the last transactions on power cut.
 */
export function openDatabase(file: string) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  // Refused, without an error, where the file system cannot share memory between processes (a network share).
  const journalMode = String(sqlite.pragma("journal_mode = WAL", { simple: true }));
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  // Keep the page cache modest so a Raspberry Pi with 4 GB stays comfortable.
  sqlite.pragma("cache_size = -32000");
  sqlite.pragma("temp_store = MEMORY");
  // After a large write (an import, a restore) the write-ahead log is cut back to this
  // size once it has been copied into the database, rather than kept at its largest.
  sqlite.pragma("journal_size_limit = 67108864");
  // What is deleted or changed is overwritten with zeros where that costs no extra writes: inside
  // pages that are written anyway, and in a page taken back into use. Only whole pages freed keep
  // their old bytes, and erasing (search.scrubbing, when something is encrypted) zeros those.
  sqlite.pragma("secure_delete = FAST");

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: migrationsDir });
  beginByWriting(sqlite, db);
  return { sqlite, db, journalMode };
}

/**
 * Every transaction on this connection asks for the write lock as it begins (`BEGIN IMMEDIATE`), unless it says
 * otherwise. SQLite waits for the lock (`busy_timeout`) only then: a transaction that begins by reading and writes
 * later is refused at once, with "database is locked", whenever another connection holds it. The worker that copies
 * the log holds it while the disk syncs (core/wal-checkpoint.ts), seconds on a Raspberry Pi's card, and there the
 * install of a country's places failed and began again, and a job's progress could not be written (outpost-g1h3).
 * A transaction inside another is a savepoint, as before.
 */
function beginByWriting(sqlite: Sqlite, db: { transaction: unknown }): void {
  const make = sqlite.transaction.bind(sqlite) as (fn: (...args: unknown[]) => unknown) => Database.Transaction;
  sqlite.transaction = ((fn: (...args: unknown[]) => unknown) => {
    const made = make(fn);
    const begun = (...args: unknown[]) => made.immediate(...args);
    return Object.assign(begun, {
      default: made.immediate,
      deferred: made.deferred,
      immediate: made.immediate,
      exclusive: made.exclusive,
    });
  }) as Sqlite["transaction"];
  const through = db as { transaction: (fn: unknown, config?: { behavior?: string }) => unknown };
  const builder = through.transaction.bind(db);
  through.transaction = (fn, config) => builder(fn, { behavior: "immediate", ...config });
}

/**
 * What to warn of when the database could not use its write-ahead log: SQLite keeps it off
 * on a file system that cannot share memory between processes, such as an SMB share on macOS,
 * and says nothing. Null when it is on (or the database is in memory).
 */
export function journalWarning(file: string, journalMode: string): string | null {
  if (journalMode === "wal" || journalMode === "memory") return null;
  return `The database ${file} could not use its write-ahead log (journal mode "${journalMode}"), so its folder is probably on a network share. Outpost runs, but more slowly, and another computer using the same folder may not see that this one holds it. Keep the data folder on a local disk (docs/deployment.md).`;
}

export { schema };
