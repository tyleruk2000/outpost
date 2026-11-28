/**
 * How much memory is left to start more work with, and two ways of not running out:
 * heavy jobs that wait for each other when memory is low (`JobQueue`), and a budget of
 * bytes several readers share (`ByteBudget`).
 *
 * On a Raspberry Pi with 4 GB, a country file being read, a semantic index being built,
 * OCR and a Valhalla build can each want most of a gigabyte (docs/development/pi-only-review.md).
 * Each queue runs one at a time, but the queues run side by side; with nothing between
 * them, the kernel's OOM killer picks one, often the server itself.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MiB = 1024 * 1024;

/**
 * The job types that are heavy: those that can hold more than about 300 MB at their peak,
 * measured or bounded by their own limits. Every other job (a download, a backup, a check
 * of the database) streams and holds a few megabytes. Kept in one list so that what waits
 * for memory can be seen at a glance; a test checks that each name is a registered job.
 *
 * - `maps.country-file.read`, `layers.import`: the PBF reader's memory grows with what
 *   matched; Ohio's nearby places took 650 MB.
 * - `roads.build`: Great Britain 367 MB at most on a Pi, France 852 MB.
 * - `semantic.index`: the built-in model, about 430 MiB seen once, worker heap 512 MB.
 * - `document.extract`: a worker with a 1 GB heap, reading a PDF of up to 512 MB.
 * - `document.ocr`: a worker with a 1 GB heap, plus decoded pictures of up to 40 MP.
 * - `streets.build`: a Valhalla build, 2.3 GB for Great Britain. It runs in the streets
 *   service, outside Outpost's own memory limit, but on the same computer.
 */
export const HEAVY_JOB_TYPES: ReadonlySet<string> = new Set([
  "maps.country-file.read",
  "layers.import",
  "roads.build",
  "semantic.index",
  "document.extract",
  "document.ocr",
  "streets.build",
]);

/**
 * Memory is low when less than this is available: below it, a heavy job does not start
 * while another heavy job is running. One gigabyte is the peak of the heaviest of the jobs
 * above that runs inside Outpost (a 1 GB worker heap, France's 852 MB of routes), so with
 * less than that free, starting one beside another risks the OOM killer. A heavy job with
 * nothing heavy beside it always starts: nothing Outpost runs would free memory by waiting.
 */
export const LOW_MEMORY_BYTES = 1024 * MiB;

/** How often a heavy job waiting for memory looks again, besides whenever another job ends. */
export const MEMORY_RECHECK_MS = 15_000;

/** A cgroup v1 limit this large (about 8 EiB, a page short of the largest number) means no limit. */
const V1_NO_LIMIT = 2 ** 60;

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function readBytes(file: string): number | null {
  const text = readText(file)?.trim();
  if (!text || text === "max") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** A field of a memory.stat file, such as `inactive_file`, in bytes. */
function statField(file: string, field: string): number {
  const text = readText(file);
  const match = text ? new RegExp(`^${field} (\\d+)$`, "m").exec(text) : null;
  return match ? Number(match[1]) : 0;
}

/** The cgroup's folder, or the root of the cgroup files when the path is not visible (a container with its own namespace). */
function cgroupDir(base: string, relative: string): string {
  const dir = path.join(base, relative);
  return fs.existsSync(dir) ? dir : base;
}

/**
 * What the memory cgroup this process is in leaves free, or null when it sets no limit.
 * Page cache the kernel can drop (inactive files) is counted as free, as the kernel does:
 * reading a large file fills the cache without using up anything.
 */
function cgroupHeadroom(root: string): number | null {
  const membership = readText(path.join(root, "proc/self/cgroup"));
  if (!membership) return null;
  const sys = path.join(root, "sys/fs/cgroup");
  let least: number | null = null;
  const consider = (value: number | null) => {
    if (value != null) least = least == null ? value : Math.min(least, value);
  };
  for (const line of membership.split("\n")) {
    const [, controllers, relative] = /^\d+:([^:]*):(.*)$/.exec(line.trim()) ?? [];
    if (relative == null) continue;
    if (controllers === "" && fs.existsSync(path.join(sys, "cgroup.controllers"))) {
      // cgroup v2: this group and each above it may set a limit; the tightest counts.
      for (let dir = cgroupDir(sys, relative); ; dir = path.dirname(dir)) {
        const limit = readBytes(path.join(dir, "memory.max"));
        const used = readBytes(path.join(dir, "memory.current"));
        if (limit != null && used != null) consider(limit - Math.max(0, used - statField(path.join(dir, "memory.stat"), "inactive_file")));
        if (dir === sys || !dir.startsWith(sys)) break;
      }
    } else if (controllers?.split(",").includes("memory")) {
      // cgroup v1, as Raspberry Pi OS and older Docker set it up.
      const dir = cgroupDir(path.join(sys, "memory"), relative);
      const limit = readBytes(path.join(dir, "memory.limit_in_bytes"));
      const used = readBytes(path.join(dir, "memory.usage_in_bytes"));
      if (limit != null && limit < V1_NO_LIMIT && used != null) {
        consider(limit - Math.max(0, used - statField(path.join(dir, "memory.stat"), "total_inactive_file")));
      }
    }
  }
  return least == null ? null : Math.max(0, least);
}

/** What the computer as a whole has available: MemAvailable, which counts cache the kernel can drop. */
function hostAvailable(root: string): number {
  const meminfo = readText(path.join(root, "proc/meminfo"));
  const match = meminfo ? /^MemAvailable:\s+(\d+) kB$/m.exec(meminfo) : null;
  return match ? Number(match[1]) * 1024 : os.freemem();
}

/**
 * Bytes of memory available to start more work with: the less of what the computer has
 * available and what this process's memory cgroup (a container's limit) leaves. `root` is
 * for the tests, which give it a folder laid out as /proc and /sys are.
 */
export function availableMemory(root = "/"): number {
  const host = hostAvailable(root);
  const cgroup = process.platform === "linux" || root !== "/" ? cgroupHeadroom(root) : null;
  return cgroup == null ? host : Math.min(host, cgroup);
}

/** Megabytes, rounded, for a sentence. */
export const megabytes = (bytes: number) => `${Math.max(0, Math.round(bytes / MiB)).toLocaleString("en")} MB`;

/**
 * Bytes that several readers share: each takes what it will hold before it starts and
 * gives it back when it ends, and one that would go past the budget waits its turn, in
 * order, instead of failing. A reader that needs more than the whole budget takes all of
 * it, so it runs alone rather than never.
 */
export class ByteBudget {
  readonly capacity: number;
  private used = 0;
  private readonly waiting: Array<{ bytes: number; start: () => void }> = [];

  constructor(capacity: number) {
    this.capacity = Math.max(1, capacity);
  }

  /** Bytes taken now. */
  get held(): number {
    return this.used;
  }

  /**
   * Takes `bytes` (at most the whole budget) and resolves to the function that gives them
   * back. `onWait` is called once when it has to wait. Rejects with the signal's reason
   * if the signal is aborted while waiting.
   */
  acquire(bytes: number, signal: AbortSignal, onWait?: () => void): Promise<() => void> {
    const wanted = Math.min(Math.max(0, bytes), this.capacity);
    let given = false;
    const release = () => {
      if (!given) return;
      given = false;
      this.used -= wanted;
      this.next();
    };
    if (signal.aborted) return Promise.reject(signal.reason);
    if (this.waiting.length === 0 && this.used + wanted <= this.capacity) {
      this.used += wanted;
      given = true;
      return Promise.resolve(release);
    }
    onWait?.();
    return new Promise((resolve, reject) => {
      const entry = {
        bytes: wanted,
        start: () => {
          signal.removeEventListener("abort", onAbort);
          given = true;
          resolve(release);
        },
      };
      const onAbort = () => {
        const at = this.waiting.indexOf(entry);
        if (at >= 0) this.waiting.splice(at, 1);
        this.next();
        reject(signal.reason);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.waiting.push(entry);
    });
  }

  private next(): void {
    while (this.waiting.length > 0) {
      const first = this.waiting[0]!;
      if (this.used + first.bytes > this.capacity) return;
      this.waiting.shift();
      this.used += first.bytes;
      first.start();
    }
  }
}
