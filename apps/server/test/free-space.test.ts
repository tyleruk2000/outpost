/**
 * The tests' server states the free space it has instead of reading the host's
 * (src/core/free-space.ts), so that no test passes or fails by how full this disk is.
 * A real server reads the disk's own figures.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { standInForFreeSpace, statfs, statfsSync } from "../src/core/free-space.ts";
import { createTestApp, TEST_FREE_BYTES, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
  vi.restoreAllMocks();
});

const locationFree = async (server: TestApp) => {
  await server.ctx.services.storage.refresh();
  return (await server.api("GET", "/api/storage/locations")).body.locations[0].freeBytes as number;
};

describe("free space in the tests", () => {
  it("is a generous stated figure, whatever the host has free", async () => {
    app = await createTestApp();
    expect(TEST_FREE_BYTES).toBeGreaterThanOrEqual(1e12);
    const free = await locationFree(app);
    // Rounded down to whole blocks of the real file system.
    const { bsize } = fs.statfsSync(app.dir);
    expect(free).toBe(Math.floor(TEST_FREE_BYTES / bsize) * bsize);
  });

  it("is the small figure a test about a full disk states, and can change while it runs", async () => {
    app = await createTestApp({}, undefined, { freeBytes: 3_000_000_000 });
    const { bsize } = fs.statfsSync(app.dir);
    expect(await locationFree(app)).toBe(Math.floor(3_000_000_000 / bsize) * bsize);
    app.setFreeBytes(100_000_000);
    expect(await locationFree(app)).toBe(Math.floor(100_000_000 / bsize) * bsize);
  });

  it("is what a test that spies on statfs says, untouched", async () => {
    app = await createTestApp();
    const real = fs.promises.statfs.bind(fs.promises);
    vi.spyOn(fs.promises, "statfs").mockImplementation((async (target: fs.PathLike) => ({
      ...(await real(target)),
      bsize: 1024,
      bavail: 5,
    })) as typeof fs.promises.statfs);
    expect(await locationFree(app)).toBe(5 * 1024);
  });

  it("goes back to the disk's own figures when the server closes", async () => {
    app = await createTestApp({}, undefined, { freeBytes: 1 });
    const dir = app.dir;
    expect((await statfs(dir)).bavail).toBe(0);
    await app.close();
    app = undefined;
    // Under the stand-in nothing was free; the disk this runs on has more than a block free.
    const outside = tempDir("outpost-free-");
    expect((await statfs(outside)).bavail).toBeGreaterThan(0);
    expect(statfsSync(outside).bavail).toBeGreaterThan(0);
    expect(statfsSync(outside).type).toBe(fs.statfsSync(outside).type);
  });

  it("keeps the file system's other figures real", async () => {
    const dir = tempDir("outpost-free-");
    const undo = standInForFreeSpace(() => 42 * 4096);
    try {
      const real = fs.statfsSync(dir);
      const read = await statfs(dir);
      expect(read.type).toBe(real.type);
      expect(read.bsize).toBe(real.bsize);
      expect(read.bavail).toBe(Math.floor((42 * 4096) / real.bsize));
      expect(statfsSync(dir).bavail).toBe(read.bavail);
    } finally {
      undo();
    }
  });

  it("is read through core/free-space.ts everywhere in the server, so that no check escapes the stand-in", () => {
    const src = path.join(import.meta.dirname, "../src");
    const direct: string[] = [];
    for (const entry of fs.readdirSync(src, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
      const file = path.relative(src, path.join(entry.parentPath, entry.name));
      if (/\.(statfs|statfsSync)\(/.test(fs.readFileSync(path.join(src, file), "utf8"))) direct.push(file);
    }
    // The street routes' build keeps a stand-in of its own (streetsHeights.freeBytes).
    expect(direct.sort()).toEqual(["core/free-space.ts", "modules/streets/tiles.ts"]);
  });
});
