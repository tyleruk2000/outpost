/**
 * Fitting a worker's heap, and what a task on the server's own thread holds, to what a
 * container's memory limit leaves (PF-1). Compose caps Outpost at 1 GiB; a worker allowed
 * 1 GiB of heap inside that reaches the container's limit before its own, and then it is
 * the whole container the kernel stops, not the one file.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fittedBytes, fittedHeapMb, memorySource, NOT_ENOUGH_MEMORY, readMemory, WORKER_MARGIN_BYTES } from "../src/core/memory.ts";
import { ExtractionFailure, runExtraction } from "../src/modules/documents/extract-host.ts";
import { tempDir } from "./temp.ts";

const MiB = 1024 * 1024;

afterEach(() => vi.restoreAllMocks());

/** A folder laid out as /proc and /sys are in a container with this limit and this much in use. */
function container(limitMiB: number, usedMiB: number): string {
  const root = tempDir("outpost-memory-fit-");
  const files: Record<string, string> = {
    "proc/meminfo": `MemTotal:        8000000 kB\nMemAvailable:   ${6000 * 1024} kB\n`,
    "proc/self/cgroup": "0::/\n",
    "sys/fs/cgroup/cgroup.controllers": "memory\n",
    "sys/fs/cgroup/memory.max": `${limitMiB * MiB}\n`,
    "sys/fs/cgroup/memory.current": `${usedMiB * MiB}\n`,
    "sys/fs/cgroup/memory.stat": "inactive_file 0\n",
  };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

describe("a worker's heap under a container's limit", () => {
  it("is the usual figure where no container limits memory, however little the computer has free", () => {
    expect(fittedHeapMb(1024, { free: 6000 * MiB, limit: null })).toBe(1024);
    expect(fittedHeapMb(1024, { free: 100 * MiB, limit: null })).toBe(1024);
  });

  it("shrinks to what a 1 GiB container leaves, less a margin: 1,024 MB does not fit beside a server of 260 MB", () => {
    const reading = readMemory(container(1024, 260));
    expect(reading).toEqual({ free: 764 * MiB, limit: 1024 * MiB });
    expect(fittedHeapMb(1024, reading)).toBe(764 - WORKER_MARGIN_BYTES / MiB);
    // One that asks for less than is left keeps what it asks for.
    expect(fittedHeapMb(384, reading)).toBe(384);
    // In a larger container the usual figure fits again.
    expect(fittedHeapMb(1024, readMemory(container(4096, 260)))).toBe(1024);
  });

  it("is refused, not started too small to do anything, when too little is left", () => {
    // 1,024 − 800 − the margin leaves less than the least a worker is started with.
    expect(fittedHeapMb(1024, readMemory(container(1024, 800)))).toBeNull();
    // A worker that never asks for much is started with what it asks for while that fits.
    expect(fittedHeapMb(64, readMemory(container(1024, 800)))).toBe(64);
    expect(fittedHeapMb(64, readMemory(container(1024, 900)))).toBeNull();
  });

  it("refuses to read a document in words a person can act on, and does not start the worker", async () => {
    vi.spyOn(memorySource, "read").mockReturnValue({ free: 150 * MiB, limit: 1024 * MiB });
    const dir = tempDir("outpost-memory-fit-doc-");
    const file = path.join(dir, "notes.txt");
    fs.writeFileSync(file, "Some words.");
    const refused = runExtraction({ kind: "text", path: file } as never, { signal: new AbortController().signal });
    await expect(refused).rejects.toBeInstanceOf(ExtractionFailure);
    await expect(refused).rejects.toThrow(NOT_ENOUGH_MEMORY);
    expect(NOT_ENOUGH_MEMORY).toMatch(/not enough memory/i);
  });
});

describe("what a task on the server's own thread may hold", () => {
  it("is the usual figure with no container, half of what a container leaves past the margin, and never under the least", () => {
    expect(fittedBytes(256 * MiB, 32 * MiB, { free: 100 * MiB, limit: null })).toBe(256 * MiB);
    expect(fittedBytes(256 * MiB, 32 * MiB, { free: 764 * MiB, limit: 1024 * MiB })).toBe(256 * MiB);
    expect(fittedBytes(256 * MiB, 32 * MiB, { free: 428 * MiB, limit: 1024 * MiB })).toBe(150 * MiB);
    // It runs with less, in more rounds: it is not refused.
    expect(fittedBytes(256 * MiB, 32 * MiB, { free: 90 * MiB, limit: 1024 * MiB })).toBe(32 * MiB);
  });
});
