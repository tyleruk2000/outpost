/**
 * The country-file reader holds what matched on disk, not in memory. On 21 December 2026 a
 * Raspberry Pi whose container had a 1 GiB limit (so a heap of 536 MiB) stopped three times
 * reading England's rights of way: half a million ways, their four million points and the
 * positions of each were held in maps and sets, 1.6 GB of heap for the United Kingdom.
 * Here a made file large enough to need some 200 MB that way is read under a 64 MB heap.
 */
import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { beforeAll, describe, expect, it } from "vitest";
import { Proto, readPbf } from "../src/core/geo/pbf.ts";
import { buildPbf, type PbfNode, type PbfRelation, type PbfWay } from "./fixtures/layers/builders.ts";
import { tempDir } from "./temp.ts";

/** The blobs of a made file: its header first, then one each of nodes, ways and relations. */
function blobsOf(file: Buffer): Buffer[] {
  const out: Buffer[] = [];
  for (let at = 0; at < file.length; ) {
    const headerLength = file.readUInt32BE(at);
    const header = new Proto(file, at + 4, at + 4 + headerLength);
    let dataSize = 0;
    for (let field = header.field(); field; field = header.field()) {
      if (field.no === 3 && field.wire === 0) dataSize = header.varint();
      else header.skip(field.wire);
    }
    const end = at + 4 + headerLength + dataSize;
    out.push(file.subarray(at, end));
    at = end;
  }
  return out;
}

const BASE = 10_000_000_000;
const PER_WAY = 10;

/**
 * A file as Geofabrik's are laid out: many blocks of nodes, then of ways, then of relations.
 * Every way is a path of ten points of its own; every fiftieth is also part of a hiking route.
 */
function manyWays(ways: number): Buffer {
  const parts: Buffer[] = [];
  const empty = { nodes: [], ways: [], relations: [] };
  parts.push(blobsOf(buildPbf({ ...empty, timestamp: 1_700_000_000 }))[0]!);
  const nodes = ways * PER_WAY;
  for (let from = 0; from < nodes; from += 8000) {
    const chunk: PbfNode[] = [];
    for (let i = from; i < Math.min(nodes, from + 8000); i += 1) {
      chunk.push({
        id: BASE + i,
        lat: 50 + (i % 100_000) / 50_000,
        lon: -3 + Math.floor(i / 100_000) / 100,
        ...(i % 4000 === 0 ? { tags: { amenity: "shelter", name: `Shelter ${i}` } } : {}),
      });
    }
    parts.push(blobsOf(buildPbf({ ...empty, nodes: chunk }))[1]!);
  }
  for (let from = 0; from < ways; from += 4000) {
    const chunk: PbfWay[] = [];
    for (let w = from; w < Math.min(ways, from + 4000); w += 1) {
      const refs = Array.from({ length: PER_WAY }, (_unused, k) => BASE + w * PER_WAY + k);
      // One in a thousand is cut off by the extract: only one of its points is in the file.
      if (w % 1000 === 999) for (let k = 1; k < PER_WAY; k += 1) refs[k] = 5 + k;
      chunk.push({ id: 1 + w, refs, tags: { highway: "path", name: `Path ${w}`, designation: "public_footpath" } });
    }
    parts.push(blobsOf(buildPbf({ ...empty, ways: chunk }))[2]!);
  }
  const relations: PbfRelation[] = [];
  for (let r = 0; r * 50 < ways; r += 1) {
    const members = [];
    for (let w = r * 50; w < Math.min(ways, r * 50 + 50); w += 5) members.push({ ref: 1 + w, role: w % 2 ? "inner" : "" });
    // A way that is not in the file, as where a route leaves the extract.
    members.push({ ref: ways + 10 + r, role: "" });
    relations.push({ id: 1 + r, members, tags: { type: "route", route: "hiking", name: `Route ${r}` } });
  }
  // A route none of whose ways are here.
  relations.push({ id: 900_000_000, members: [{ ref: ways + 5, role: "" }], tags: { type: "route", route: "hiking", name: "Elsewhere" } });
  parts.push(blobsOf(buildPbf({ ...empty, relations }))[3]!);
  return Buffer.concat(parts);
}

interface Read {
  objects: number;
  skipped: number;
  passes: number;
  digest: string;
}

function readInWorker(file: string, options: { heapMb?: number; memoryBytes?: number; workDir?: string }): Promise<Read> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./fixtures/layers/read-pbf.worker.ts", import.meta.url), {
      workerData: { file, memoryBytes: options.memoryBytes, workDir: options.workDir },
      ...(options.heapMb ? { resourceLimits: { maxOldGenerationSizeMb: options.heapMb } } : {}),
    });
    worker.once("message", resolve);
    worker.once("error", reject);
  });
}

describe("reading a country file in bounded memory", () => {
  const WAYS = 120_000;
  let dir: string;
  let file: string;

  beforeAll(() => {
    dir = tempDir("outpost-pbf-bounded-");
    file = path.join(dir, "many-ways.osm.pbf");
    fs.writeFileSync(file, manyWays(WAYS));
  }, 120_000);

  it("reads 120,000 ways and their 1.2 million points under a 64 MB heap", async () => {
    const read = await readInWorker(file, { heapMb: 64, memoryBytes: 32 * 1024 * 1024 });
    // 300 tagged nodes, the ways that are whole, and the routes with a way in the file.
    expect(read.objects).toBe(300 + (WAYS - WAYS / 1000) + WAYS / 50);
    // The ways the extract cut off, and the route with nothing here.
    expect(read.skipped).toBe(WAYS / 1000 + 1);
  }, 120_000);

  it("reads in more rounds when given less memory, hands over the same things in the same order, and leaves nothing behind", async () => {
    const work = path.join(dir, "work");
    const roomy = await readInWorker(file, { memoryBytes: 512 * 1024 * 1024, workDir: work });
    const tight = await readInWorker(file, { memoryBytes: 4 * 1024 * 1024, workDir: work });
    expect(tight.digest).toBe(roomy.digest);
    expect(tight.objects).toBe(roomy.objects);
    // Roomy: the file once, the routes' ways, the positions. Tight: the positions over and over, a part at a time.
    expect(roomy.passes).toBe(3);
    expect(tight.passes).toBeGreaterThan(6);
    expect(fs.readdirSync(work)).toEqual([]);
  }, 120_000);

  /**
   * Between two passes over the file the reader gathers a round: the ids of the points of every way set aside, read
   * back from its own file and sorted. On a Raspberry Pi on 27 December 2026, reading England on the server's thread,
   * that was one stretch of 4.5 s of work, twice, in which the server answered nothing (outpost-g1h3). Counted here in
   * turns of the event loop, not by the clock: with a turn asked for at every thing, gathering 120,000 ways gives
   * other work its turn thousands of times, where it gave none.
   */
  it("gives other work its turn while it gathers a round, between passes", async () => {
    let turns = 0;
    let counting = true;
    const count = () => {
      turns += 1;
      if (counting) setImmediate(count);
    };
    setImmediate(count);
    const firstOfPass = new Map<number, number>();
    const lastOfPass = new Map<number, number>();
    try {
      await readPbf(file, {
        wanted: () => true,
        onObject: async () => {},
        onSkip: () => {},
        turnMs: 0,
        progress: (pass) => {
          if (!firstOfPass.has(pass)) firstOfPass.set(pass, turns);
          lastOfPass.set(pass, turns);
        },
      });
    } finally {
      counting = false;
    }
    // Pass 2 reads the ways that routes are made of; pass 3 the positions of every way's points.
    expect(firstOfPass.get(3)! - lastOfPass.get(2)!).toBeGreaterThan(1_000);
  }, 120_000);
});
