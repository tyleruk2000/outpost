/**
 * Planning a large extract within the memory there is, without holding the server's thread (outpost-k7ih).
 *
 * Planning holds an entry for every tile in the box. A box of 20 million tiles was measured at 1.6 GB resident on a
 * Mac, past the 1 GiB a Raspberry Pi's container is given, and the sort that finds shared tile data ran for 2.5 s on
 * the server's thread there. The ceiling now follows the memory left, and the sort and the reading of the index give
 * way to the event loop. The plan here is the same work scaled down: 1.4 million entries.
 *
 * Holds are measured in this thread's own working time between two turns of a 5 ms timer, not by the clock, so that a
 * machine busy with other tests does not fail it.
 */
import zlib from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../src/core/errors.ts";
import { memorySource } from "../src/core/memory.ts";
import { assertPlannable, MAX_PLAN_TILES, PLAN_BYTES_PER_TILE, planTileLimit } from "../src/modules/maps/planner.ts";
import { buildDirectories, DirectoryBuilder } from "../src/modules/maps/pmtiles/directory.ts";
import { Compression, HEADER_BYTES, type PmtilesHeader, serializeHeader, TileType } from "../src/modules/maps/pmtiles/header.ts";
import { planExtract, type RangeReader } from "../src/modules/maps/pmtiles/plan.ts";
import { countTilesInBbox, zoomBase } from "../src/modules/maps/pmtiles/tiles.ts";
import { threadMs } from "./thread-time.ts";

const MiB = 1024 * 1024;

afterEach(() => {
  vi.restoreAllMocks();
});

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

/**
 * The index of a whole world from zoom 0 to `maxZoom`, one entry a tile, with every third tile sharing one blob (the
 * sea) and the rest each their own. Only the index is held: planning never reads tile data.
 */
function bigIndex(maxZoom: number): { read: RangeReader; entries: number } {
  const builder = new DirectoryBuilder(zoomBase(maxZoom + 1));
  let offset = 100;
  for (let id = 0; id < zoomBase(maxZoom + 1); id += 1) {
    if (id % 3 === 0) builder.push(id, 1, 0, 100);
    else {
      const length = 100 + (id % 50);
      builder.push(id, 1, offset, length);
      offset += length;
    }
  }
  const directory = builder.finish();
  const { root, leaves } = buildDirectories(directory);
  const metadata = zlib.gzipSync(Buffer.from("{}"));
  const header: PmtilesHeader = {
    rootDirectoryOffset: HEADER_BYTES,
    rootDirectoryLength: root.length,
    metadataOffset: HEADER_BYTES + root.length,
    metadataLength: metadata.length,
    leafDirectoryOffset: HEADER_BYTES + root.length + metadata.length,
    leafDirectoryLength: leaves.length,
    tileDataOffset: HEADER_BYTES + root.length + metadata.length + leaves.length,
    tileDataLength: offset,
    addressedTiles: directory.count,
    tileEntries: directory.count,
    tileContents: Math.ceil((directory.count * 2) / 3) + 1,
    clustered: true,
    internalCompression: Compression.Gzip,
    tileCompression: Compression.Gzip,
    tileType: TileType.Mvt,
    minZoom: 0,
    maxZoom,
    minLon: -180,
    minLat: -85.0511287,
    maxLon: 180,
    maxLat: 85.0511287,
    centerZoom: 0,
    centerLon: 0,
    centerLat: 0,
  };
  const bytes = Buffer.concat([serializeHeader(header), root, metadata, leaves]);
  const read: RangeReader = async (at, length) => bytes.subarray(at, at + length);
  return { read, entries: directory.count };
}

describe("planning a large extract", () => {
  it("keeps the server's thread answering while it plans 1.4 million entries", async () => {
    const { read, entries } = bigIndex(10);
    expect(entries).toBe(1_398_101);
    const { value: plan, ms } = await longestHold(() =>
      planExtract(read, { bbox: [-180, -85.0511, 180, 85.0511], minZoom: 0, maxZoom: 10 }),
    );
    expect(plan.entries.count).toBe(entries);
    expect(plan.tileCount).toBe(entries);
    // Every third tile shares the first blob: two thirds of the tiles, and the one shared blob, are fetched.
    expect(plan.header.tileContents).toBe(entries - Math.ceil(entries / 3) + 1);
    // Done in one go, the sort alone held the thread for over 150 ms here (2.5 s for 20 million).
    expect(ms).toBeLessThan(60);
  }, 60_000);

  it("plans as many tiles as the memory left allows, and refuses more in words that say what to do", () => {
    // A Raspberry Pi's container: 1 GiB, with Outpost idle at about 250 MB of it.
    vi.spyOn(memorySource, "read").mockReturnValue({ free: 774 * MiB, limit: 1024 * MiB });
    const limit = planTileLimit();
    expect(limit).toBe(Math.floor(((774 - 128) * MiB) / 2 / PLAN_BYTES_PER_TILE));
    expect(limit).toBeGreaterThan(4_000_000);
    expect(limit).toBeLessThan(4_500_000);
    // Half the world at zoom 12: about 11 million tiles, under the old fixed ceiling of 20 million.
    const half = { bbox: [-180, -85, 0, 85] as [number, number, number, number], minZoom: 0, maxZoom: 12 };
    const tiles = countTilesInBbox(half.bbox, half.minZoom, half.maxZoom);
    expect(tiles).toBeGreaterThan(limit);
    expect(tiles).toBeLessThan(MAX_PLAN_TILES);
    let refused: unknown;
    try {
      assertPlannable(half);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(AppError);
    expect(refused).toMatchObject({ code: "too_large", details: { tiles, maxTiles: limit } });
    expect((refused as AppError).message).toMatch(/memory/);
    expect((refused as AppError).message).toMatch(/smaller area/);
    expect((refused as AppError).message).toMatch(/less detail/);
    // A country at the same detail fits.
    expect(() => assertPlannable({ bbox: [-8.6, 49.9, 1.8, 60.9], minZoom: 0, maxZoom: 14 })).not.toThrow();
  });

  it("keeps the fixed ceiling where no container limits memory, and plans a little even when memory is short", () => {
    vi.spyOn(memorySource, "read").mockReturnValue({ free: 64 * 1024 * MiB, limit: null });
    expect(planTileLimit()).toBe(MAX_PLAN_TILES);
    vi.spyOn(memorySource, "read").mockReturnValue({ free: 100 * MiB, limit: 1024 * MiB });
    expect(planTileLimit()).toBe(1_000_000);
  });
});
