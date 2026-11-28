import fs from "node:fs";
import path from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventBus } from "../src/core/events.ts";
import { JobQueue } from "../src/core/jobs.ts";
import { availableMemory, ByteBudget } from "../src/core/memory.ts";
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
  function setup(free: { bytes: number }) {
    const db = openDatabase(":memory:");
    open.push(db.sqlite);
    const queue = new JobQueue(db.db, new EventBus(), log, {
      memory: { available: () => free.bytes, low: 1000 * MiB, heavy: new Set(["heavy.a", "heavy.b"]), recheckMs: 15_000 },
    });
    const gates = new Map<string, () => void>();
    const blocking = (name: string) => async () => {
      await new Promise<void>((resolve) => gates.set(name, resolve));
      return {};
    };
    queue.register("heavy.a", { queue: "import", run: blocking("a") });
    queue.register("heavy.b", { queue: "ocr", run: blocking("b") });
    queue.register("light", { queue: "other", run: blocking("light") });
    return { queue, gates };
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
});
