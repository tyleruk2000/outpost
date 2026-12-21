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
 * The job types that may be heavy: those that can hold more than about 300 MB at their peak
 * inside Outpost's own memory, measured or bounded by their own limits. Every other job (a
 * download, a backup, a check of the database) streams and holds a few megabytes. Kept in
 * one list so that what waits for memory can be seen at a glance; a test checks that each
 * name is a registered job. A handler may say that one job of its type is not heavy after
 * all (`JobHandler.heavy`): reading the text of a note is not reading a 500 MB PDF.
 *
 * - `maps.country-file.read`, `layers.import`: the PBF reader holds the points of a round of
 *   paths and routes, 256 MiB at most and less under a container's limit (`fittedBytes`); the
 *   United Kingdom's nearby places took 412 MiB in all on a Mac. (Until December 2026 it grew
 *   with what matched: 2,150 MiB for the same.) A country file's read may build roads too (below).
 * - `roads.build`: Great Britain 367 MB at most on a Pi, France 852 MB.
 * - `roads.reach`: reads a built network's file whole, in a worker (France's is a few hundred MB).
 * - `semantic.index`: the built-in model, about 430 MiB seen once, worker heap 512 MB.
 * - `document.extract`: a worker with a 1 GB heap (384 MB for a Word document); heavy only
 *   for a PDF, an EPUB or a Word document, which can be hundreds of megabytes to read. A Word
 *   document is held under about 300 MB by its own limits (extract-docx.ts: mammoth only up
 *   to 512 kB of XML a part, 142 to 191 MB measured at that; larger ones read a piece at a
 *   time, 183 MB measured for 100 MB of XML). Text, Markdown, HTML and audio tags are not heavy.
 * - `document.ocr`: a worker with a 1 GB heap, plus decoded pictures of up to 40 MP.
 *
 * Not here: `streets.build`. Outpost's task only follows a Valhalla build, which runs in the
 * streets service (another container, up to 2.3 GB for Great Britain, stopping itself below
 * 800 MB available); counted as a heavy job, the task would hold others back while it only
 * waits its turn. Instead the streets module tells the job runner about the build itself
 * (`JobQueue.addOutsideWork`) for as long as the service says it is building: then a heavy
 * job waits beside it when memory is low, as it would beside a heavy job of Outpost's own,
 * and starts at once when memory is plentiful.
 */
export const HEAVY_JOB_TYPES: ReadonlySet<string> = new Set([
  "maps.country-file.read",
  "layers.import",
  "roads.build",
  "roads.reach",
  "semantic.index",
  "document.extract",
  "document.ocr",
]);

/**
 * Memory is low when less than this is available and no container limit applies: below
 * it, a heavy job does not start while another heavy job is running. One gigabyte is the
 * peak of the heaviest of the jobs above (a 1 GB worker heap, France's 852 MB of routes), so
 * with less than that free, starting one beside another risks the OOM killer. A heavy job
 * with nothing heavy beside it always starts: nothing Outpost runs would free memory by waiting.
 */
export const LOW_MEMORY_BYTES = 1024 * MiB;

/**
 * Under a container's limit, memory is low below this share of the limit instead (and never
 * above `LOW_MEMORY_BYTES`). Compose caps Outpost at 1 GB, which leaves less than 1 GB free
 * always: an absolute gigabyte would have every heavy job wait for every other. Outpost idle
 * is about 250 MB of a 1 GB cap; a heavy job takes from 300 MB up; with 35% (358 MB of 1 GB)
 * still free a second one fits beside the first's start, and below that, two would reach the
 * cap. The share keeps the same sense on a larger cap (700 MB of 2 GB).
 */
export const LOW_MEMORY_SHARE = 0.35;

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

/** A field of a memory.stat file, such as `inactive_file`, in bytes; null when it is not there. */
function statField(file: string, field: string): number | null {
  const text = readText(file);
  const match = text ? new RegExp(`^${field} (\\d+)$`, "m").exec(text) : null;
  return match ? Number(match[1]) : null;
}

/** The cgroup's folder, or the root of the cgroup files when the path is not visible (a container with its own namespace). */
function cgroupDir(base: string, relative: string): string {
  const dir = path.join(base, relative);
  return fs.existsSync(dir) ? dir : base;
}

/** What a memory cgroup allows and leaves free: the tightest of the groups that apply. */
export interface CgroupMemory {
  limit: number;
  free: number;
}

/**
 * What the memory cgroup this process is in leaves free, and its limit, or null when it sets
 * none. Page cache the kernel can drop (inactive files) is counted as free, as the kernel
 * does: reading a large file fills the cache without using up anything.
 *
 * cgroup v2: each group from this one up may set `memory.max` (the hard limit) and
 * `memory.high` (past which the kernel throttles and reclaims hard); the lower of the two
 * counts, and the tightest group. cgroup v1: `memory.limit_in_bytes`, and the
 * `hierarchical_memory_limit` of memory.stat, which is the tightest of the parents' limits.
 */
function cgroupMemory(root: string): CgroupMemory | null {
  const membership = readText(path.join(root, "proc/self/cgroup"));
  if (!membership) return null;
  const sys = path.join(root, "sys/fs/cgroup");
  let least: CgroupMemory | null = null;
  const consider = (limit: number | null, used: number | null, reclaimable: number | null) => {
    if (limit == null || used == null) return;
    const free = Math.max(0, limit - Math.max(0, used - (reclaimable ?? 0)));
    if (!least || free < least.free) least = { limit, free };
  };
  const lower = (a: number | null, b: number | null) => (a == null ? b : b == null ? a : Math.min(a, b));
  for (const line of membership.split("\n")) {
    const [, controllers, relative] = /^\d+:([^:]*):(.*)$/.exec(line.trim()) ?? [];
    if (relative == null) continue;
    if (controllers === "" && fs.existsSync(path.join(sys, "cgroup.controllers"))) {
      for (let dir = cgroupDir(sys, relative); ; dir = path.dirname(dir)) {
        const limit = lower(readBytes(path.join(dir, "memory.max")), readBytes(path.join(dir, "memory.high")));
        consider(limit, readBytes(path.join(dir, "memory.current")), statField(path.join(dir, "memory.stat"), "inactive_file"));
        if (dir === sys || !dir.startsWith(sys)) break;
      }
    } else if (controllers?.split(",").includes("memory")) {
      const dir = cgroupDir(path.join(sys, "memory"), relative);
      const stat = path.join(dir, "memory.stat");
      const limit = lower(readBytes(path.join(dir, "memory.limit_in_bytes")), statField(stat, "hierarchical_memory_limit"));
      if (limit != null && limit < V1_NO_LIMIT)
        consider(limit, readBytes(path.join(dir, "memory.usage_in_bytes")), statField(stat, "total_inactive_file"));
    }
  }
  return least;
}

/** What the computer as a whole has available: MemAvailable, which counts cache the kernel can drop. */
function hostAvailable(root: string): number {
  const meminfo = readText(path.join(root, "proc/meminfo"));
  const match = meminfo ? /^MemAvailable:\s+(\d+) kB$/m.exec(meminfo) : null;
  return match ? Number(match[1]) * 1024 : os.freemem();
}

/** Memory as the job runner reads it: what is free, and the container's limit when one applies. */
export interface MemoryReading {
  free: number;
  limit: number | null;
}

/**
 * Bytes of memory available to start more work with: the less of what the computer has
 * available and what this process's memory cgroup (a container's limit) leaves, with that
 * limit. `root` is for the tests, which give it a folder laid out as /proc and /sys are.
 */
export function readMemory(root = "/"): MemoryReading {
  const host = hostAvailable(root);
  const cgroup = process.platform === "linux" || root !== "/" ? cgroupMemory(root) : null;
  return cgroup == null ? { free: host, limit: null } : { free: Math.min(host, cgroup.free), limit: cgroup.limit };
}

/** The free bytes alone. */
export const availableMemory = (root = "/"): number => readMemory(root).free;

/** Below how many free bytes memory is low, for a reading: a share of a container's limit, else `LOW_MEMORY_BYTES`. */
export function lowMemoryBytes(reading: MemoryReading): number {
  return reading.limit == null ? LOW_MEMORY_BYTES : Math.min(LOW_MEMORY_BYTES, reading.limit * LOW_MEMORY_SHARE);
}

/**
 * Where the job runner of a server reads memory. The seam tests stand in for, so that what
 * a test sees does not hang on how much memory the machine running it has free.
 */
export const memorySource = { read: (): MemoryReading => readMemory() };

/**
 * Under a container's limit, what is kept back when a worker's heap is fitted to what is free:
 * for what a worker holds outside the heap its limit counts (its young generation, its code,
 * the file it was handed, a decoded picture's first rows) and for the server to go on answering.
 */
export const WORKER_MARGIN_BYTES = 128 * MiB;

/** The least heap a worker is started with, in MiB: with less left than this, the task is refused instead. */
export const LEAST_WORKER_HEAP_MB = 128;

/** What a person is told when a task is refused for want of memory in the container. */
export const NOT_ENOUGH_MEMORY =
  "There is not enough memory free in Outpost's container to do this now. Try again when other tasks have finished, or give the container more memory (OUTPOST_MEMORY_LIMIT).";

/**
 * The heap to give a worker, in MiB: its usual limit, or under a container's memory limit what
 * the container has left less a margin, when that is smaller. Null when what is left is under
 * the least a worker is started with (or under its usual limit, when that is smaller still):
 * the task is then refused with `NOT_ENOUGH_MEMORY`, where starting it would have ended with
 * the kernel stopping the whole container, the server and every open screen with it.
 *
 * A worker that reaches its own limit fails alone, with words for a person; one allowed more
 * than the container has left reaches the container's limit first. Where no container limits
 * memory the usual limit stands, whatever the computer has free: a computer short of memory
 * swaps or stops one process, and the job runner already keeps heavy jobs apart there.
 */
export function fittedHeapMb(usualMb: number, reading: MemoryReading = memorySource.read()): number | null {
  if (reading.limit == null) return usualMb;
  const left = Math.floor((reading.free - WORKER_MARGIN_BYTES) / MiB);
  if (left >= usualMb) return usualMb;
  return left >= Math.min(usualMb, LEAST_WORKER_HEAP_MB) ? left : null;
}

/**
 * What a task on the server's own thread may hold at once in arrays of its own, for one that
 * can work in smaller pieces (the country-file reader's rounds): the usual figure, or under a
 * container's limit half of what is left past the margin, when that is smaller, and never
 * under `leastBytes`. Half, as the server's own heap grows beside it while the task runs.
 * Never refused: with less, such a task takes longer.
 */
export function fittedBytes(usualBytes: number, leastBytes: number, reading: MemoryReading = memorySource.read()): number {
  if (reading.limit == null) return usualBytes;
  return Math.max(leastBytes, Math.min(usualBytes, Math.floor((reading.free - WORKER_MARGIN_BYTES) / 2)));
}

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
