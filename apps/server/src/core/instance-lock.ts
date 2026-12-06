/**
 * One Outpost to a data folder.
 *
 * Two servers on one folder would both run its jobs (a download appended to by two, a drive
 * written by two) and the second would apply a waiting restore under the first one's open
 * database. So the server takes a lock on the folder before it does anything else there, and
 * holds it for as long as it runs.
 *
 * The lock is SQLite's own exclusive lock on a small file of its own, `instance.lock`: a
 * lock the operating system holds for the process (`fcntl` on Linux and macOS, `LockFileEx`
 * on Windows) and lets go of when the process ends, however it ends. A server that was
 * killed or lost its power leaves nothing that stops the next start, and nothing depends on
 * a process number that may since belong to another program.
 *
 * Beside it, `instance.json` says where the running one answers, once it does, so that a
 * second start can name it (and a portable drive's launcher, started twice, can open it).
 * It is read only while the lock is held by another process, and is made again at each start.
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { writeStateFileSync } from "./fs-safe.ts";

export const LOCK_FILE = "instance.lock";
export const INSTANCE_FILE = "instance.json";

/** Thrown when another Outpost holds the data folder. `address` is where it answers, when it has said. */
export class AlreadyRunning extends Error {
  readonly dataDir: string;
  readonly address: string | null;

  constructor(dataDir: string, address: string | null) {
    super(
      address
        ? `Outpost is already running with this data folder (${dataDir}), at ${address}. Use that one, or stop it before starting Outpost again.`
        : `Outpost is already running with this data folder (${dataDir}). Use that one, or stop it before starting Outpost again.`,
    );
    this.name = "AlreadyRunning";
    this.dataDir = dataDir;
    this.address = address;
  }
}

export interface InstanceLock {
  /** Records where this server answers, for a second start to name. */
  noteAddress(address: string): void;
  /** Lets go of the folder. Safe to call more than once. */
  release(): void;
}

interface InstanceRecord {
  pid: number;
  startedAt: number;
  address: string | null;
}

function readAddress(dataDir: string): string | null {
  try {
    const record = JSON.parse(fs.readFileSync(path.join(dataDir, INSTANCE_FILE), "utf8")) as Partial<InstanceRecord>;
    return typeof record.address === "string" && /^https?:\/\/[^\s]{1,200}$/.test(record.address) ? record.address : null;
  } catch {
    return null;
  }
}

/** Takes the data folder for this process, or throws `AlreadyRunning`. Call before opening anything in it. */
export function takeInstanceLock(dataDir: string): InstanceLock {
  fs.mkdirSync(dataDir, { recursive: true });
  let db: InstanceType<typeof Database> | undefined;
  try {
    // No waiting: a folder in use is reported at once.
    db = new Database(path.join(dataDir, LOCK_FILE), { timeout: 0 });
    // Taken at once and never committed: held until this connection closes or the process ends.
    db.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    db?.close();
    if (/^SQLITE_BUSY/.test(String((error as { code?: unknown }).code ?? ""))) throw new AlreadyRunning(dataDir, readAddress(dataDir));
    throw error;
  }

  const held = db;
  const record: InstanceRecord = { pid: process.pid, startedAt: Date.now(), address: null };
  const infoFile = path.join(dataDir, INSTANCE_FILE);
  // What an earlier run said is not true of this one.
  fs.rmSync(infoFile, { force: true });
  let released = false;

  return {
    noteAddress(address) {
      if (released) return;
      record.address = address;
      writeStateFileSync(infoFile, `${JSON.stringify(record)}\n`);
    },
    release() {
      if (released) return;
      released = true;
      try {
        fs.rmSync(infoFile, { force: true });
      } finally {
        held.close();
      }
    },
  };
}
