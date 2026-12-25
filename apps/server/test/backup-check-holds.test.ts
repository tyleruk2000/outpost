/**
 * Checking a large backup without holding the server's thread (outpost-k9zp).
 *
 * On the owner's Raspberry Pi (25 December 2026) "Check stored backups again" read ten backups of about 900 MB from
 * a NAS, and while it ran the server's health took up to 60 s to answer, or did not answer at all. Measured in a
 * Linux container and on a Mac, the reading itself held the thread for no more than a few milliseconds at a time:
 * the hold was SQLite's integrity check of the database inside the backup, a single synchronous call of about 5 ms
 * for every megabyte of database on a Mac (several gigabytes uncompressed, in a 900 MB backup of mostly text). That
 * check is synchronous on every system, so this test means the same on macOS as on Linux.
 *
 * Holds are measured in this thread's own working time between two turns of a 5 ms timer, not by the clock, so that
 * a machine busy with other tests does not fail it (as in maps-plan-memory.test.ts).
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { ZipArchive } from "archiver";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BackupDamaged, verifyBackupFile } from "../src/modules/backup/archive.ts";
import { SYNC_EVERY_BYTES } from "../src/core/synced-write.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";
import { threadMs } from "./thread-time.ts";

const apps: TestApp[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

/** Far less than the check of the database below takes on this thread (about 400 ms on a Mac), far more than a turn of reading. */
const MAX_HOLD_MS = 150;
const DATABASE_BYTES = 200 * 1024 * 1024;

/** The longest stretch of this thread's own work between two turns of the event loop, while `work` runs. */
async function longestHold<T>(work: () => Promise<T>): Promise<{ value: T; ms: number }> {
  let longest = 0;
  let last = threadMs();
  const ticker = setInterval(() => {
    const now = threadMs();
    longest = Math.max(longest, now - last);
    last = now;
  }, 5);
  try {
    const value = await work();
    return { value, ms: Math.max(longest, threadMs() - last) };
  } finally {
    clearInterval(ticker);
  }
}

/** A database of about `bytes`, with indexes as Outpost's tables have: what the integrity check walks. */
function largeDatabase(file: string, bytes: number): void {
  const db = new Database(file);
  try {
    db.pragma("journal_mode = DELETE");
    db.exec(`
      CREATE TABLE __drizzle_migrations (id INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at NUMERIC);
      INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('test', 0);
      CREATE TABLE bulk (id INTEGER PRIMARY KEY, title TEXT, body TEXT, n INTEGER);
      CREATE INDEX bulk_title ON bulk(title);
      CREATE INDEX bulk_n ON bulk(n, title);
    `);
    // A row is about 400 bytes with its index entries.
    const rows = Math.ceil(bytes / 400);
    db.prepare(`
      WITH RECURSIVE i(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM i WHERE x < ?)
      INSERT INTO bulk (title, body, n)
      SELECT printf('title %d %s', x, hex(randomblob(8))), printf('%.*c', 200 + x % 100, 'w') || hex(randomblob(40)), abs(random()) % 1000000000 FROM i
    `).run(rows);
  } finally {
    db.close();
  }
}

/** A backup as Outpost writes one: the manifest first, the database, then attachments large and small. */
async function largeBackup(dir: string): Promise<string> {
  const database = path.join(dir, "outpost.db");
  largeDatabase(database, DATABASE_BYTES);
  const manifest = {
    format: "outpost-backup",
    version: 1,
    appVersion: "test",
    createdAt: new Date().toISOString(),
    migrations: 1,
    includesDocuments: false,
  };
  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.append(JSON.stringify(manifest, null, 2), { name: "manifest.json" });
  archive.file(database, { name: "outpost.db" });
  archive.append(randomBytes(8 * 1024 * 1024), { name: "attachments/scan.pdf" });
  for (let index = 0; index < 200; index += 1) archive.append(randomBytes(20_000), { name: `attachments/photos/${index}.jpg` });
  void archive.finalize();
  const file = path.join(dir, "backup.zip");
  await pipeline(archive, fs.createWriteStream(file));
  fs.rmSync(database, { force: true });
  return file;
}

describe("checking a large backup", () => {
  it("never holds the server's thread for long, its database's check included", { timeout: 120_000 }, async () => {
    const app = await createTestApp();
    apps.push(app);
    const file = await largeBackup(tempDir("outpost-backup-holds-"));

    const { value: check, ms } = await longestHold(() =>
      verifyBackupFile(file, app.ctx.config.dataDir, undefined, undefined, undefined, { fromStorage: true }),
    );
    expect(check).toMatchObject({ entries: 203 });
    expect(ms).toBeLessThan(MAX_HOLD_MS);
    // The copy of the database it checked is removed afterwards, as before.
    expect(fs.readdirSync(app.ctx.config.dataDir).filter((name) => name.startsWith("backup-snapshot-"))).toEqual([]);
  });

  it("hands the copy of its database to the disk as it writes it, not all at the end", { timeout: 60_000 }, async () => {
    // On the Pi (25 December 2026, outpost-epcw) the check still held the server 1.5 to 3.2 s a few times, waiting on
    // the disk, not working: the 1.6 GB copy was left in memory to be written, and the server's own small database
    // writes waited behind it on the SD card (core/synced-write.ts).
    const app = await createTestApp();
    apps.push(app);
    const dir = tempDir("outpost-backup-holds-");
    const database = path.join(dir, "outpost.db");
    largeDatabase(database, 3 * SYNC_EVERY_BYTES);
    const archive = new ZipArchive({ zlib: { level: 1 } });
    archive.append(JSON.stringify({ format: "outpost-backup", version: 1, appVersion: "test", createdAt: new Date().toISOString() }), {
      name: "manifest.json",
    });
    archive.file(database, { name: "outpost.db" });
    void archive.finalize();
    const file = path.join(dir, "backup.zip");
    await pipeline(archive, fs.createWriteStream(file));

    const synced = vi.spyOn(fs, "fdatasync");
    try {
      await verifyBackupFile(file, app.ctx.config.dataDir, undefined, undefined, undefined, { fromStorage: true });
      expect(synced.mock.calls.length).toBeGreaterThanOrEqual(2);
    } finally {
      synced.mockRestore();
    }
  });

  it("still finds a damaged database inside a backup whose files all match their checksums", { timeout: 60_000 }, async () => {
    const app = await createTestApp();
    apps.push(app);
    const dir = tempDir("outpost-backup-holds-");
    const database = path.join(dir, "outpost.db");
    largeDatabase(database, 4 * 1024 * 1024);
    // An index page overwritten: the file reads, but SQLite's check does not pass.
    const bytes = fs.readFileSync(database);
    bytes.fill(0x55, bytes.length - 64 * 4096, bytes.length - 60 * 4096);
    fs.writeFileSync(database, bytes);
    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.append(JSON.stringify({ format: "outpost-backup", version: 1, appVersion: "test", createdAt: new Date().toISOString() }), {
      name: "manifest.json",
    });
    archive.file(database, { name: "outpost.db" });
    void archive.finalize();
    const file = path.join(dir, "backup.zip");
    await pipeline(archive, fs.createWriteStream(file));

    await expect(verifyBackupFile(file, app.ctx.config.dataDir, undefined, undefined, undefined, { fromStorage: true })).rejects.toThrow(
      BackupDamaged,
    );
    expect(fs.readdirSync(app.ctx.config.dataDir).filter((name) => name.startsWith("backup-snapshot-"))).toEqual([]);
  });
});
