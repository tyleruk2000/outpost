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
 * NOTHING ELSE MAY OPEN `instance.lock`. On Linux and macOS a lock of this kind belongs to the
 * process, not to the file handle: opening the file anywhere in this process and closing it
 * again lets go of the lock. Walks over the data folder skip `INSTANCE_FILES` by name
 * (`isInstanceFile`); `folderInUse` is only for another Outpost's folder.
 *
 * Network shares, and some container bind mounts, may not pass a lock on to other computers
 * or containers; the data folder belongs on a local disk (docs/deployment.md).
 *
 * Beside it, `instance.json` says how the running one is getting on: "starting" from the
 * moment it has the lock, then the address it answers at. A second start reads it only while
 * the lock is held by another process, to name that one, wait for it, or open it.
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { allowOpening, keepFromOpening, writeOwnFileSync } from "./fs-safe.ts";

export const LOCK_FILE = "instance.lock";
export const INSTANCE_FILE = "instance.json";
/** The files of the lock, which no walk over the data folder may open. */
export const INSTANCE_FILES: ReadonlySet<string> = new Set([LOCK_FILE, `${LOCK_FILE}-journal`, INSTANCE_FILE]);

export const isInstanceFile = (name: string): boolean => INSTANCE_FILES.has(name);

/** What the running Outpost says of itself in instance.json. */
export interface InstanceRecord {
  pid: number | null;
  state: "starting" | "ready";
  /** Checked and rewritten (`safeAddress`), or null. */
  address: string | null;
}

/** Thrown when another Outpost holds the data folder. */
export class AlreadyRunning extends Error {
  readonly dataDir: string;
  readonly record: InstanceRecord | null;

  constructor(dataDir: string, record: InstanceRecord | null) {
    super(alreadyRunningMessage(dataDir, record?.address ?? null));
    this.name = "AlreadyRunning";
    this.dataDir = dataDir;
    this.record = record;
  }

  get address(): string | null {
    return this.record?.address ?? null;
  }
}

function alreadyRunningMessage(dataDir: string, address: string | null): string {
  return address
    ? `Outpost is already running with this data folder (${dataDir}), at ${address}. Use that one, or stop it before starting Outpost again.`
    : `Outpost is already running with this data folder (${dataDir}). Use that one, or stop it before starting Outpost again.`;
}

export interface InstanceLock {
  /** Records where this server answers, for a second start. Never throws: a full disk only costs the second start the address. */
  noteAddress(address: string): void;
  /** Lets go of the folder. Safe to call more than once; never throws. */
  release(): void;
}

/**
 * An address as Outpost writes it, or null: http or https, a host and a port, nothing else
 * (no name and password, path, query or fragment). Rewritten from its parts, so what goes to
 * the computer's browser opener is only ever a plain address.
 */
export function safeAddress(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 200) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) return null;
  if (!url.hostname) return null;
  return `${url.protocol}//${url.host}`;
}

/** What instance.json says, checked; null when there is none or it cannot be read. */
export function readInstanceRecord(dataDir: string): InstanceRecord | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, INSTANCE_FILE), "utf8")) as Record<string, unknown>;
    return {
      pid: Number.isSafeInteger(raw.pid) && (raw.pid as number) > 0 ? (raw.pid as number) : null,
      state: raw.state === "ready" ? "ready" : "starting",
      address: safeAddress(raw.address),
    };
  } catch {
    return null;
  }
}

/** Takes the data folder for this process, or throws `AlreadyRunning`. Call before opening anything in it. */
export function takeInstanceLock(dataDir: string, warn: (message: string) => void = () => {}): InstanceLock {
  fs.mkdirSync(dataDir, { recursive: true });
  let db: InstanceType<typeof Database> | undefined;
  try {
    // No waiting: a folder in use is reported at once.
    db = new Database(path.join(dataDir, LOCK_FILE), { timeout: 0 });
    // Taken at once and never committed: held until this connection closes or the process ends.
    db.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    db?.close();
    if (isBusy(error)) throw new AlreadyRunning(dataDir, readInstanceRecord(dataDir));
    throw error;
  }

  const held = db;
  const infoFile = path.join(dataDir, INSTANCE_FILE);
  const ownFiles = [...INSTANCE_FILES].map((name) => path.join(dataDir, name));
  keepFromOpening(ownFiles);
  const write = (record: InstanceRecord) => {
    try {
      writeOwnFileSync(infoFile, `${JSON.stringify(record)}\n`);
    } catch (error) {
      warn(
        `Outpost could not note in ${infoFile} that it is running (${(error as Error).message}); a second start will not be able to name it.`,
      );
    }
  };
  // What an earlier run said is not true of this one.
  write({ pid: process.pid, state: "starting", address: null });
  let released = false;

  return {
    noteAddress(address) {
      if (released) return;
      write({ pid: process.pid, state: "ready", address: safeAddress(address) });
    },
    release() {
      if (released) return;
      released = true;
      allowOpening(ownFiles);
      try {
        fs.rmSync(infoFile, { force: true });
      } catch (error) {
        warn(`Outpost could not remove ${infoFile} (${(error as Error).message}); the next start makes it again.`);
      }
      try {
        held.close();
      } catch (error) {
        warn(`Outpost could not close ${LOCK_FILE} (${(error as Error).message}); the lock goes when the process ends.`);
      }
    },
  };
}

const isBusy = (error: unknown) => /^SQLITE_BUSY/.test(String((error as { code?: unknown }).code ?? ""));

/**
 * Whether another Outpost holds the data folder `dataDir` now (a portable drive's, before
 * building onto it or merging from it). Takes the lock for a moment and gives it back. Never
 * for this process's own data folder: closing the handle would let go of this process's lock.
 */
export function folderInUse(dataDir: string): boolean {
  const file = path.join(dataDir, LOCK_FILE);
  if (!fs.existsSync(file)) return false;
  let db: InstanceType<typeof Database> | undefined;
  try {
    db = new Database(file, { timeout: 0, fileMustExist: true });
    db.exec("BEGIN EXCLUSIVE");
    db.exec("ROLLBACK");
    return false;
  } catch (error) {
    if (isBusy(error)) return true;
    throw error;
  } finally {
    db?.close();
  }
}

/**
 * Whether an Outpost runs from the data folder `dataDir` of a drive, as building onto it or
 * merging from it asks. This process's own folder, under whatever name it is reached, counts
 * as running and is never probed (closing the probe would let go of this process's lock).
 */
export function driveRunning(dataDir: string, ownDataDir: string): boolean {
  const real = (target: string) => {
    try {
      return fs.realpathSync(target);
    } catch {
      return path.resolve(target);
    }
  };
  if (real(dataDir) === real(ownDataDir)) return true;
  return folderInUse(dataDir);
}

/** What building onto, or merging from, a drive whose own Outpost is running is refused with. */
export const DRIVE_RUNNING_MESSAGE = "Outpost is running from this drive. Stop it there first (close its window), then try again.";

/** True when a process of that number is running (one we may not signal is running too). */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Whether an Outpost answers at `address`, asked once with a short limit. */
export async function answersAt(address: string, timeoutMs = 1000): Promise<boolean> {
  try {
    const response = await fetch(`${address}/api/health`, { signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
    if (!response.ok) return false;
    const body = (await response.json()) as { status?: unknown };
    return body.status === "ok";
  } catch {
    return false;
  }
}

export interface SecondStartOptions {
  /** Whoever started this one wants Outpost open in the browser (a portable drive's launcher). */
  openWanted: boolean;
  /** How long to wait for the other one to say where it answers, when it is still starting. */
  waitMs?: number;
  pollMs?: number;
  /** Opens the computer's browser; given an address `safeAddress` made. */
  open(address: string): Promise<void>;
  answers?: (address: string) => Promise<boolean>;
  alive?: (pid: number) => boolean;
}

export interface SecondStart {
  /** What to tell the person, line by line. */
  lines: string[];
  exitCode: number;
  /** The address opened in the browser, if one was. */
  opened: string | null;
}

/**
 * What a second start does once it finds the folder taken: names the one running, waits a
 * while for one still starting, opens it when asked to, and says what can be cleared when the
 * lock is held by nothing that runs (a file system that keeps locks as files). Never deletes
 * anything itself.
 */
export async function secondStart(refused: AlreadyRunning, options: SecondStartOptions): Promise<SecondStart> {
  const answers = options.answers ?? answersAt;
  const alive = options.alive ?? processAlive;
  const pollMs = options.pollMs ?? 500;
  let record = refused.record;
  if (options.openWanted && !record?.address) {
    const until = Date.now() + (options.waitMs ?? 60_000);
    while (Date.now() < until && !record?.address) {
      await new Promise((resolve) => setTimeout(resolve, pollMs));
      record = readInstanceRecord(refused.dataDir) ?? record;
      if (record?.pid && !alive(record.pid)) break;
    }
  }
  const address = record?.address ?? null;
  const pidGone = record?.pid ? !alive(record.pid) : false;
  const answering = address ? await answers(address) : false;

  if (pidGone && !answering) {
    const lock = path.join(refused.dataDir, LOCK_FILE);
    const info = path.join(refused.dataDir, INSTANCE_FILE);
    return {
      lines: [
        `Outpost cannot start: its data folder (${refused.dataDir}) looks in use, but the Outpost that used it (process ${record?.pid}) is no longer running.`,
        `If no other Outpost uses this folder, delete ${lock} and ${info}, then start Outpost again.`,
      ],
      exitCode: 1,
      opened: null,
    };
  }
  if (address && answering) {
    const lines = [alreadyRunningMessage(refused.dataDir, address)];
    if (!options.openWanted) return { lines, exitCode: 1, opened: null };
    await options.open(address);
    return { lines: [...lines, "Opening it in your browser."], exitCode: 0, opened: address };
  }
  if (address) {
    return {
      lines: [
        alreadyRunningMessage(refused.dataDir, address),
        `It did not answer at ${address} just now. If it has stopped responding, close its window or stop it, then start Outpost again.`,
      ],
      exitCode: 1,
      opened: null,
    };
  }
  if (options.openWanted) {
    // The other one was started the same way, and opens the browser itself once it is ready.
    return {
      lines: [
        `Outpost is starting in the other window, with this data folder (${refused.dataDir}). It opens in your browser when it is ready.`,
      ],
      exitCode: 0,
      opened: null,
    };
  }
  return { lines: [refused.message], exitCode: 1, opened: null };
}
