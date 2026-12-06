import fs from "node:fs";
import path from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventBus } from "../src/core/events.ts";
import { JobQueue } from "../src/core/jobs.ts";
import {
  availableMemory,
  ByteBudget,
  HEAVY_JOB_TYPES,
  LOW_MEMORY_BYTES,
  LOW_MEMORY_SHARE,
  lowMemoryBytes,
  readMemory,
} from "../src/core/memory.ts";
import { openDatabase } from "../src/db/client.ts";
import { tempDir } from "./temp.ts";

const quiet = () => {};
const log = { info: quiet, warn: quiet, error: quiet, debug: quiet, child: () => log } as unknown as FastifyBaseLogger;
const MiB = 1024 * 1024;
const open: Array<{ close(): void }> = [];

afterEach(() => {
  vi.useRealTimers();
  for (const sqlite of open.splice(0)) sqlite.close();
});

/** A folder laid out as /proc and /sys are, with the files given. */
function fakeRoot(files: Record<string, string>): string {
  const root = tempDir("outpost-memory-");
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

const meminfo = (availableMiB: number) => `MemTotal:        8000000 kB\nMemAvailable:   ${availableMiB * 1024} kB\n`;

describe("the memory available", () => {
  it("is what the computer has available when no cgroup limits it", () => {
    const root = fakeRoot({
      "proc/meminfo": meminfo(3000),
      "proc/self/cgroup": "0::/\n",
      "sys/fs/cgroup/cgroup.controllers": "memory\n",
      "sys/fs/cgroup/memory.max": "max\n",
      "sys/fs/cgroup/memory.current": "1\n",
    });
    expect(availableMemory(root)).toBe(3000 * MiB);
  });

  it("is what a container's cgroup v2 limit leaves, counting page cache that can be dropped as free", () => {
    const root = fakeRoot({
      "proc/meminfo": meminfo(6000),
      "proc/self/cgroup": "0::/system.slice/outpost.scope\n",
      "sys/fs/cgroup/cgroup.controllers": "memory\n",
      "sys/fs/cgroup/system.slice/outpost.scope/memory.max": `${1024 * MiB}\n`,
      "sys/fs/cgroup/system.slice/outpost.scope/memory.current": `${900 * MiB}\n`,
      "sys/fs/cgroup/system.slice/outpost.scope/memory.stat": `anon 1\ninactive_file ${200 * MiB}\nactive_file 5\n`,
    });
    // 1024 − (900 − 200)
    expect(availableMemory(root)).toBe(324 * MiB);
  });

  it("reads the cgroup's own files when a container sees only its own group", () => {
    const root = fakeRoot({
      "proc/meminfo": meminfo(6000),
      "proc/self/cgroup": "0::/docker/abc\n",
      "sys/fs/cgroup/cgroup.controllers": "memory\n",
      "sys/fs/cgroup/memory.max": `${512 * MiB}\n`,
      "sys/fs/cgroup/memory.current": `${12 * MiB}\n`,
    });
    expect(availableMemory(root)).toBe(500 * MiB);
  });

  it("reads a cgroup v1 limit, and takes the computer's when that is less", () => {
    const files = {
      "proc/self/cgroup": "4:memory:/docker/abc\n1:cpu:/\n",
      "sys/fs/cgroup/memory/docker/abc/memory.limit_in_bytes": `${2048 * MiB}\n`,
      "sys/fs/cgroup/memory/docker/abc/memory.usage_in_bytes": `${1000 * MiB}\n`,
      "sys/fs/cgroup/memory/docker/abc/memory.stat": `cache 9\ntotal_inactive_file ${100 * MiB}\n`,
    };
    expect(availableMemory(fakeRoot({ ...files, "proc/meminfo": meminfo(6000) }))).toBe(1148 * MiB);
    expect(availableMemory(fakeRoot({ ...files, "proc/meminfo": meminfo(700) }))).toBe(700 * MiB);
    // No limit, as Raspberry Pi OS leaves it without cgroup_enable=memory.
    const unlimited = { ...files, "sys/fs/cgroup/memory/docker/abc/memory.limit_in_bytes": "9223372036854771712\n" };
    expect(availableMemory(fakeRoot({ ...unlimited, "proc/meminfo": meminfo(6000) }))).toBe(6000 * MiB);
  });
});

describe("the limits a container sets", () => {
  it("takes cgroup v2's memory.high when it is below memory.max, and says the limit", () => {
    const root = fakeRoot({
      "proc/meminfo": meminfo(6000),
      "proc/self/cgroup": "0::/outpost\n",
      "sys/fs/cgroup/cgroup.controllers": "memory\n",
      "sys/fs/cgroup/outpost/memory.max": `${1024 * MiB}\n`,
      "sys/fs/cgroup/outpost/memory.high": `${768 * MiB}\n`,
      "sys/fs/cgroup/outpost/memory.current": `${268 * MiB}\n`,
    });
    expect(readMemory(root)).toEqual({ free: 500 * MiB, limit: 768 * MiB });
  });

  it("takes cgroup v1's hierarchical limit, a parent's, when it is tighter", () => {
    const root = fakeRoot({
      "proc/meminfo": meminfo(6000),
      "proc/self/cgroup": "4:memory:/docker/abc\n",
      "sys/fs/cgroup/memory/docker/abc/memory.limit_in_bytes": "9223372036854771712\n",
      "sys/fs/cgroup/memory/docker/abc/memory.usage_in_bytes": `${200 * MiB}\n`,
      "sys/fs/cgroup/memory/docker/abc/memory.stat": `hierarchical_memory_limit ${1024 * MiB}\ntotal_inactive_file 0\n`,
    });
    expect(readMemory(root)).toEqual({ free: 824 * MiB, limit: 1024 * MiB });
  });

  it("leaves Outpost's walking and cycling task out of the heavy job types: the build runs in the service, counted as outside work", () => {
    expect(HEAVY_JOB_TYPES.has("streets.build")).toBe(false);
  });
});

describe("a budget of bytes", () => {
  it("lets readers share it, makes one that would go past it wait its turn, and never refuses one", async () => {
    const budget = new ByteBudget(100);
    const signal = new AbortController().signal;
    const first = await budget.acquire(60, signal);
    let waited = 0;
    const order: string[] = [];
    const second = budget
      .acquire(60, signal, () => (waited += 1))
      .then((release) => {
        order.push("second");
        return release;
      });
    // Larger than the whole budget: it takes all of it and runs alone, after the others.
    const huge = budget
      .acquire(500, signal, () => (waited += 1))
      .then((release) => {
        order.push("huge");
        return release;
      });
    await Promise.resolve();
    expect(waited).toBe(2);
    expect(order).toEqual([]);
    first();
    const releaseSecond = await second;
    expect(order).toEqual(["second"]);
    releaseSecond();
    releaseSecond(); // Giving back twice gives back once.
    (await huge)();
    expect(order).toEqual(["second", "huge"]);
    expect(budget.held).toBe(0);
  });

  it("stops waiting when the reader is stopped", async () => {
    const budget = new ByteBudget(10);
    const release = await budget.acquire(10, new AbortController().signal);
    const stop = new AbortController();
    const waiting = budget.acquire(5, stop.signal);
    stop.abort("paused");
    await expect(waiting).rejects.toBe("paused");
    release();
    expect(budget.held).toBe(0);
  });
});

describe("heavy jobs when memory is low", () => {
  function setup(free: { bytes: number; limit?: number | null }, db = openDatabase(":memory:")) {
    open.push(db.sqlite);
    const queue = new JobQueue(db.db, new EventBus(), log, {
      memory: {
        read: () => ({ free: free.bytes, limit: free.limit ?? null }),
        ...(free.limit === undefined ? { low: () => 1000 * MiB } : {}),
        heavy: new Set(["heavy.a", "heavy.b", "maybe"]),
        recheckMs: 15_000,
      },
    });
    // Each run waits until the test lets it go, by its own name (the payload's) or else its type's.
    const gates = new Map<string, () => void>();
    const blocking =
      (fallback: string) =>
      async ({ payload, signal }: { payload: { name?: string }; signal: AbortSignal }) => {
        await new Promise<void>((resolve) => {
          gates.set(payload.name ?? fallback, resolve);
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
        signal.throwIfAborted();
        return {};
      };
    queue.register("heavy.a", { queue: "import", access: "anyone", run: blocking("a") });
    queue.register("heavy.b", { queue: "ocr", access: "anyone", run: blocking("b") });
    queue.register("light", { queue: "other", access: "anyone", run: blocking("light") });
    // Heavy for some jobs only, as reading a document's text is for a PDF and not for a note.
    queue.register<{ name: string; big: boolean }>("maybe", {
      queue: "index",
      access: "anyone",
      run: blocking("maybe"),
      heavy: (payload) => payload.big,
    });
    return { queue, gates, db };
  }

  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(check()).toBe(true);
  };

  it("waits, in words, while another runs and memory is low, then starts when it ends", async () => {
    const free = { bytes: 300 * MiB };
    const { queue, gates } = setup(free);
    queue.start();
    const a = queue.enqueue("heavy.a", {}, { title: "Reading France" });
    await until(() => gates.has("a"));
    const b = queue.enqueue("heavy.b", {}, { title: "Reading scanned pages" });
    const light = queue.enqueue("light", {}, { title: "Something small" });
    await until(() => gates.has("light"));
    // Something that needs little memory starts; the heavy one waits and says why.
    expect(queue.get(light.id)?.state).toBe("running");
    expect(queue.get(b.id)).toMatchObject({ state: "queued" });
    expect(queue.get(b.id)?.progressMessage).toBe(
      "Waiting for memory: “Reading France” is running, and only 300 MB is free. This starts when one of them ends or more is free.",
    );
    const waiting = queue.detail(b.id).waiting;
    expect(waiting.reason).toBe("memory");
    expect(waiting.memory).toMatch(/^Waiting for memory: “Reading France” is running/);
    expect(waiting.running.map((job) => job.title)).toEqual(["Reading France"]);

    gates.get("a")!();
    await until(() => gates.has("b"));
    expect(queue.get(a.id)?.state).toBe("succeeded");
    expect(queue.get(b.id)).toMatchObject({ state: "running", progressMessage: null });
    gates.get("b")!();
    gates.get("light")!();
    await queue.whenIdle(2000);
    await queue.close();
  });

  it("starts when memory comes back, looking again now and then, with no job ending", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const free = { bytes: 100 * MiB };
    const { queue, gates } = setup(free);
    queue.start();
    queue.enqueue("heavy.a", {}, { title: "Reading France" });
    await vi.advanceTimersByTimeAsync(0);
    const b = queue.enqueue("heavy.b", {}, { title: "Reading scanned pages" });
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.get(b.id)?.state).toBe("queued");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(queue.get(b.id)?.state).toBe("queued");
    free.bytes = 2000 * MiB;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(queue.get(b.id)?.state).toBe("running");
    // Nothing waits for memory now, so nothing looks again.
    expect(vi.getTimerCount()).toBe(0);
    gates.get("a")!();
    gates.get("b")!();
    await vi.advanceTimersByTimeAsync(0);
    await queue.close();
  });

  it("starts one alone however little is free, and takes back its words when it is paused", async () => {
    const free = { bytes: 10 * MiB };
    const { queue, gates } = setup(free);
    queue.start();
    const a = queue.enqueue("heavy.a", {}, { title: "Reading France" });
    await until(() => gates.has("a"));
    expect(queue.get(a.id)?.state).toBe("running");
    const b = queue.enqueue("heavy.b", {}, { title: "Reading scanned pages" });
    await until(() => queue.get(b.id)?.progressMessage?.startsWith("Waiting for memory") === true);
    queue.pause(b.id);
    expect(queue.detail(b.id).waiting.reason).toBe("paused");
    await until(() => queue.get(b.id)?.progressMessage === null);
    gates.get("a")!();
    await queue.whenIdle(2000);
    await queue.close();
  });

  it("lets the heavy job that has waited longest go first, whatever its queue, however many are queued behind another", async () => {
    const free = { bytes: 10 * MiB };
    const { queue, gates } = setup(free);
    queue.setConcurrency("import", 1);
    queue.start();
    // A long line of heavy work on one queue, started first.
    const line = Array.from({ length: 5 }, (_, i) => queue.enqueue("heavy.a", { name: `pdf ${i}` }, { title: `PDF ${i}` }));
    await until(() => gates.has("pdf 0"));
    // Then one heavy job on another queue: it waits while the first of the line runs.
    const roads = queue.enqueue("heavy.b", { name: "roads" }, { title: "Building routes" });
    await until(() => queue.get(roads.id)?.progressMessage?.startsWith("Waiting for memory") === true);
    // The next of the line was queued earlier, but the routes have waited for memory longer: they go first.
    gates.get("pdf 0")!();
    await until(() => gates.has("roads"));
    expect(queue.get(line[1]!.id)?.state).toBe("queued");
    expect(queue.get(line[1]!.id)?.progressMessage).toMatch(/^Waiting for memory: “Building routes” is running/);
    gates.get("roads")!();
    for (let i = 1; i < 5; i++) {
      await until(() => gates.has(`pdf ${i}`));
      gates.get(`pdf ${i}`)!();
    }
    await queue.whenIdle(2000);
    await queue.close();
  });

  it("counts a job as heavy only when its handler says it is", async () => {
    const free = { bytes: 10 * MiB };
    const { queue, gates } = setup(free);
    queue.setConcurrency("index", 2);
    queue.start();
    queue.enqueue("heavy.a", { name: "big" }, { title: "Reading France" });
    await until(() => gates.has("big"));
    // A note beside it starts at once; a large PDF waits.
    const note = queue.enqueue("maybe", { name: "note", big: false }, { title: "A note" });
    const pdf = queue.enqueue("maybe", { name: "pdf", big: true }, { title: "A large PDF" });
    await until(() => gates.has("note"));
    await until(() => queue.get(pdf.id)?.progressMessage?.startsWith("Waiting for memory") === true);
    expect(queue.get(note.id)?.state).toBe("running");
    expect(queue.get(pdf.id)?.state).toBe("queued");
    gates.get("note")!();
    gates.get("big")!();
    await until(() => gates.has("pdf"));
    gates.get("pdf")!();
    await queue.whenIdle(2000);
    await queue.close();
  });

  it("counts heavy work running outside Outpost (the streets service's build) like a heavy job", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const free = { bytes: 300 * MiB };
    const { queue, gates } = setup(free);
    let building = true;
    queue.addOutsideWork(() =>
      building ? [{ id: "streets1", type: "streets.build", title: "Kent: walking and cycling", state: "running" }] : [],
    );
    queue.start();
    const a = queue.enqueue("heavy.a", {}, { title: "Reading France" });
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.get(a.id)?.state).toBe("queued");
    expect(queue.get(a.id)?.progressMessage).toBe(
      "Waiting for memory: “Kent: walking and cycling” is running, and only 300 MB is free. This starts when one of them ends or more is free.",
    );
    expect(queue.detail(a.id).waiting.running.map((job) => job.title)).toEqual(["Kent: walking and cycling"]);
    expect(queue.outsideHeavy().map((job) => job.id)).toEqual(["streets1"]);
    // The build ends: looked at again, it starts.
    building = false;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(queue.get(a.id)?.state).toBe("running");
    gates.get("a")!();
    await vi.advanceTimersByTimeAsync(0);
    await queue.close();
  });

  it("does not let outside work that cannot be read stop a heavy job starting", async () => {
    const { queue, gates } = setup({ bytes: 10 * MiB });
    queue.addOutsideWork(() => {
      throw new Error("unreadable");
    });
    queue.start();
    queue.enqueue("heavy.a", {}, { title: "Reading France" });
    await until(() => gates.has("a"));
    gates.get("a")!();
    await queue.whenIdle(2000);
    await queue.close();
  });

  it("under a container's limit, is low below a share of the limit, not below a gigabyte", async () => {
    // A 1 GB cap leaves less than 1 GB free always: 500 MB free of it is plenty, 300 MB is low (under 35%).
    const free: { bytes: number; limit: number | null } = { bytes: 500 * MiB, limit: 1024 * MiB };
    expect(lowMemoryBytes({ free: 0, limit: 1024 * MiB })).toBeCloseTo(1024 * MiB * LOW_MEMORY_SHARE);
    expect(lowMemoryBytes({ free: 0, limit: null })).toBe(LOW_MEMORY_BYTES);
    expect(lowMemoryBytes({ free: 0, limit: 64 * 1024 * MiB })).toBe(LOW_MEMORY_BYTES);
    const { queue, gates } = setup(free);
    queue.start();
    queue.enqueue("heavy.a", { name: "first" }, { title: "Reading France" });
    await until(() => gates.has("first"));
    queue.enqueue("heavy.b", { name: "second" }, { title: "Reading scanned pages" });
    await until(() => gates.has("second"));
    free.bytes = 300 * MiB;
    const third = queue.enqueue("maybe", { name: "third", big: true }, { title: "Another scan" });
    await until(() => queue.get(third.id)?.progressMessage?.startsWith("Waiting for memory") === true);
    gates.get("first")!();
    gates.get("second")!();
    await until(() => gates.has("third"));
    gates.get("third")!();
    await queue.whenIdle(2000);
    await queue.close();
  });

  it("says again what it waits for when that changes, and not after a restart", async () => {
    // Two heavy jobs start while there is room; then memory runs low and a third waits behind both.
    const free = { bytes: 4000 * MiB };
    const { queue, gates, db } = setup(free);
    queue.setConcurrency("import", 2);
    queue.start();
    queue.enqueue("heavy.a", { name: "first" }, { title: "Reading France" });
    queue.enqueue("heavy.a", { name: "second" }, { title: "Reading Spain" });
    await until(() => gates.has("first") && gates.has("second"));
    free.bytes = 10 * MiB;
    const waiting = queue.enqueue("heavy.b", { name: "waiting" }, { title: "Reading scanned pages" });
    await until(() => queue.get(waiting.id)?.progressMessage?.includes("“Reading France” and 1 more are running") === true);
    // The first ends: what it waits for now is the second, and it says so.
    gates.get("first")!();
    await until(() => queue.get(waiting.id)?.progressMessage?.includes("“Reading Spain” is running") === true);
    // The server stops; on the next start, nothing is said to be waiting until it is looked at again.
    await queue.close();
    const after = new JobQueue(db.db, new EventBus(), log, {
      memory: { read: () => ({ free: 10 * MiB, limit: null }), low: () => 1000 * MiB, heavy: new Set(["heavy.b"]), recheckMs: 15_000 },
    });
    after.register("heavy.a", { queue: "import", access: "anyone", run: async () => ({}) });
    after.register("heavy.b", { queue: "ocr", access: "anyone", run: async () => ({}) });
    // Held, so that it does not start (which would clear its words anyway): only the restart may.
    after.holdFor("database", "Testing a restart.");
    after.start();
    expect(after.get(waiting.id)).toMatchObject({ state: "queued", progressMessage: null });
    after.release();
    await after.whenIdle(2000);
    expect(after.get(waiting.id)?.state).toBe("succeeded");
    await after.close();
  });
});
