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
 * Beside it, `instance.json` (the owner's alone) says how the running one is getting on:
 * "starting" from the moment it has the lock, then the address it answers at, and a token
 * made fresh for the run. A second start reads it only while the lock is held by another
 * process, to name that one, wait for it, or open it, and opens it only once the server at
 * that address proves it knows the token (`/api/health?challenge=`).
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { isIPv6 } from "node:net";
import path from "node:path";
import Database from "better-sqlite3";
import { AppError } from "./errors.ts";
import { allowOpening, keepFromOpening, readSmallRegularFileSync, writeOwnFileSync } from "./fs-safe.ts";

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
  /**
   * A secret made fresh by each run and kept only here (the file is the owner's alone), so a
   * second start can ask the server at `address` to prove it is the one holding the folder
   * (`proofFor`). Never sent anywhere itself.
   */
  token: string | null;
}

const TOKEN = /^[0-9a-f]{64}$/;

/** What the Outpost holding the folder answers a second start's challenge with: shows it knows the token, gives the token away to nobody. */
export function proofFor(token: string, challenge: string): string {
  return createHmac("sha256", token).update(`outpost-instance:${challenge}`).digest("hex");
}

/** A challenge a health check takes: hex, of a length worth proving against. */
export const CHALLENGE = /^[0-9a-f]{32,128}$/;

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
  /** The answer to a second start's challenge (`proofFor` with this run's token). */
  prove(challenge: string): string;
  /** Lets go of the folder. Safe to call more than once; never throws. */
  release(): void;
}

/**
 * An address of one network link in a URL, as `serverAddress` writes it: an IPv6 address, "%25",
 * the link's name or number, in brackets (RFC 6874). Read here because `URL` reads no such
 * address. The link's name is letters, digits and `. _ ~ -` only, so the one "%" in what is
 * written is the "%25" itself.
 */
const LINK_ADDRESS = /^(https?):\/\/\[([0-9a-f:.]+)%25([a-z0-9._~-]+)\](?::(\d{1,5}))?\/?$/i;

interface LinkAddress {
  protocol: "http" | "https";
  /** As a socket is given it: the address, "%", the link ("fe80::1%en0"). */
  host: string;
  port: number | null;
  /** As a URL writes it. */
  written: string;
}

function linkAddress(raw: string): LinkAddress | null {
  const [, scheme, ip, link, digits] = LINK_ADDRESS.exec(raw) ?? [];
  if (!scheme || !ip || !link || !isIPv6(ip)) return null;
  const port = digits === undefined ? null : Number(digits);
  if (port !== null && port > 65_535) return null;
  const protocol = scheme.toLowerCase() as "http" | "https";
  const address = ip.toLowerCase();
  return {
    protocol,
    host: `${address}%${link}`,
    port,
    written: `${protocol}://[${address}%25${link}]${port === null ? "" : `:${port}`}`,
  };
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
    // `URL` takes no address of one network link ("[fe80::1%25en0]"); Outpost's own form of one is read by hand.
    return linkAddress(raw)?.written ?? null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) return null;
  if (!url.hostname) return null;
  return `${url.protocol}//${url.host}`;
}

/**
 * The address a server listening on `host` and `port` is reached at in a browser on this
 * computer: localhost for every address, an IPv6 address in brackets. An address of one
 * network link ("fe80::1%en0") keeps the link, without which it leads nowhere, its "%"
 * written "%25" as a URL has it (RFC 6874).
 */
export function serverAddress(host: string, port: number): string {
  if (host === "0.0.0.0" || host === "::") return `http://localhost:${port}`;
  if (!host.includes(":")) return `http://${host}:${port}`;
  const at = host.indexOf("%");
  if (at === -1) return `http://[${host}]:${port}`;
  // Anything in a link's name that a URL does not take as it stands is escaped; `safeAddress` then reads only plain names.
  const link = host.slice(at + 1).replace(/[^A-Za-z0-9._~-]/g, (char) => encodeURIComponent(char));
  return `http://[${host.slice(0, at)}%25${link}]:${port}`;
}

/** The most instance.json is read to: what Outpost writes there is well under it. */
const RECORD_LIMIT = 4096;

/**
 * What instance.json says, checked; null when there is none or it cannot be read: also when it
 * is a link, not a regular file, or larger than Outpost ever writes it.
 */
export function readInstanceRecord(dataDir: string): InstanceRecord | null {
  try {
    const text = readSmallRegularFileSync(path.join(dataDir, INSTANCE_FILE), RECORD_LIMIT).toString("utf8");
    const raw = JSON.parse(text) as Record<string, unknown>;
    if (!raw || typeof raw !== "object") return null;
    return {
      pid: Number.isSafeInteger(raw.pid) && (raw.pid as number) > 0 ? (raw.pid as number) : null,
      state: raw.state === "ready" ? "ready" : "starting",
      address: safeAddress(raw.address),
      token: typeof raw.token === "string" && TOKEN.test(raw.token) ? raw.token : null,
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
      writeOwnFileSync(infoFile, `${JSON.stringify(record)}\n`, 0o600);
    } catch (error) {
      warn(
        `Outpost could not note in ${infoFile} that it is running (${(error as Error).message}); a second start will not be able to name it.`,
      );
    }
  };
  const token = randomBytes(32).toString("hex");
  // What an earlier run said is not true of this one.
  write({ pid: process.pid, state: "starting", address: null, token });
  let released = false;

  return {
    noteAddress(address) {
      if (released) return;
      write({ pid: process.pid, state: "ready", address: safeAddress(address), token });
    },
    prove: (challenge) => proofFor(token, challenge),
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
 *
 * Only a regular file named `instance.lock` can be an Outpost's lock. Anything else of that
 * name (a link, a folder, a pipe) is not opened, and a regular file that is not a lock (not
 * an SQLite file) is closed again untouched: both mean no Outpost holds the folder, and
 * building or merging goes ahead. A build sets the drive's whole data folder aside, that
 * file with it, and never writes over it. Anything else that stops the check is reported
 * as such, never taken for an answer.
 */
export function folderInUse(dataDir: string): boolean {
  const file = path.join(dataDir, LOCK_FILE);
  const unclear = (error: unknown) =>
    new AppError(
      "storage_unavailable",
      `Outpost could not tell whether another Outpost is using ${dataDir} (${(error as Error).message}). Check the drive, then try again.`,
    );
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw unclear(error);
  }
  if (!stat.isFile()) return false;
  let db: InstanceType<typeof Database> | undefined;
  try {
    db = new Database(file, { timeout: 0, fileMustExist: true });
    db.exec("BEGIN EXCLUSIVE");
    db.exec("ROLLBACK");
    return false;
  } catch (error) {
    if (isBusy(error)) return true;
    if (String((error as { code?: unknown }).code) === "SQLITE_NOTADB") return false;
    throw unclear(error);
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

/** The most of a health check's answer that is read: the real one is a few hundred bytes. */
const HEALTH_LIMIT = 16 * 1024;

/**
 * A GET of `pathAndQuery` at an address of one network link, its answer as JSON. `fetch` takes
 * no such address, so the request is made with the address as a socket takes it. No redirect
 * is followed, and anything but a 200 is an error, as for `fetch` in `answersAt`.
 */
function getAtLink(link: LinkAddress, pathAndQuery: string, timeoutMs: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = (link.protocol === "https" ? https : http).request(
      {
        host: link.host,
        port: link.port ?? (link.protocol === "https" ? 443 : 80),
        path: pathAndQuery,
        method: "GET",
        signal: AbortSignal.timeout(timeoutMs),
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          return reject(new Error(`answered ${response.statusCode}`));
        }
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          text += chunk;
          if (text.length > HEALTH_LIMIT) request.destroy(new Error("answered with too much"));
        });
        response.on("error", reject);
        response.on("end", () => {
          try {
            resolve(JSON.parse(text));
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    request.on("error", reject);
    request.end();
  });
}

/**
 * Whether the Outpost holding the folder answers at `address`, asked once with a short limit:
 * it must answer a fresh challenge with the proof only the holder of `token` can give, so
 * whatever else may have taken that address is never opened as Outpost.
 */
export async function answersAt(address: string, token: string | null, timeoutMs = 1000): Promise<boolean> {
  if (!token) return false;
  const challenge = randomBytes(16).toString("hex");
  const pathAndQuery = `/api/health?challenge=${challenge}`;
  try {
    const link = linkAddress(address);
    let answer: unknown;
    if (link) answer = await getAtLink(link, pathAndQuery, timeoutMs);
    else {
      const response = await fetch(`${address}${pathAndQuery}`, { signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
      if (!response.ok) return false;
      answer = await response.json();
    }
    const body = (answer ?? {}) as { status?: unknown; proof?: unknown };
    if (body.status !== "ok" || typeof body.proof !== "string" || !TOKEN.test(body.proof)) return false;
    return timingSafeEqual(Buffer.from(body.proof, "hex"), Buffer.from(proofFor(token, challenge), "hex"));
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
  /** Whether the holder of `token` answers at `address` (`answersAt`). */
  answers?: (address: string, token: string | null) => Promise<boolean>;
}

export interface SecondStart {
  /** What to tell the person, line by line. */
  lines: string[];
  exitCode: number;
  /** The address opened in the browser, if one was. */
  opened: string | null;
}

/**
 * What to say when the lock is held but no Outpost answers for it. A held lock means some
 * process holds it now, here or (through a shared folder) in another container or on another
 * computer, where this one cannot see whether it runs; so nothing is said to be safe to delete.
 */
function heldLines(dataDir: string): string[] {
  return [
    `Outpost cannot start: another process still holds the lock on its data folder (${dataDir}).`,
    "It may be Outpost running in another container, or on another computer that uses the same folder. Stop that one, then start Outpost again.",
    "Only if you are sure nothing else uses this folder: restarting this computer (or disconnecting the drive and connecting it again) clears a lock left behind.",
  ];
}

/**
 * What a second start does once it finds the folder taken: waits a while for one still
 * starting, opens it when asked to and it answers, and otherwise says that another process
 * holds the folder and how to stop it. Never deletes anything.
 */
export async function secondStart(refused: AlreadyRunning, options: SecondStartOptions): Promise<SecondStart> {
  const answers = options.answers ?? answersAt;
  const pollMs = options.pollMs ?? 500;
  let record = refused.record;
  if (options.openWanted && !record?.address) {
    const until = Date.now() + (options.waitMs ?? 60_000);
    while (Date.now() < until && !record?.address) {
      await new Promise((resolve) => setTimeout(resolve, pollMs));
      record = readInstanceRecord(refused.dataDir) ?? record;
    }
  }
  const address = record?.address ?? null;
  if (address && (await answers(address, record?.token ?? null))) {
    const lines = [alreadyRunningMessage(refused.dataDir, address)];
    if (!options.openWanted) return { lines, exitCode: 1, opened: null };
    await options.open(address);
    return { lines: [...lines, "Opening it in your browser."], exitCode: 0, opened: address };
  }
  if (address) {
    const [first = "", ...rest] = heldLines(refused.dataDir);
    return {
      lines: [first, `It noted ${address} as its address, but no Outpost holding this folder answered there just now.`, ...rest],
      exitCode: 1,
      opened: null,
    };
  }
  if (options.openWanted && record?.state === "starting") {
    // The other one was started the same way, and opens the browser itself once it is ready.
    return {
      lines: [
        `Outpost is starting in the other window, with this data folder (${refused.dataDir}). It opens in your browser when it is ready.`,
      ],
      exitCode: 0,
      opened: null,
    };
  }
  if (record?.state === "starting") {
    // Still opening its database (on a slow drive or a network share, a minute or more): no lock left behind.
    return {
      lines: [
        `Outpost cannot start: another Outpost is still starting with this data folder (${refused.dataDir}), on this computer or on another that uses the same folder.`,
        "Wait for it to be ready and use that one, or stop it before starting Outpost again.",
      ],
      exitCode: 1,
      opened: null,
    };
  }
  return { lines: heldLines(refused.dataDir), exitCode: 1, opened: null };
}
