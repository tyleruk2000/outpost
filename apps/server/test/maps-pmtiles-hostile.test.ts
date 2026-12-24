/**
 * A damaged or hostile PMTiles archive is refused before it can take much memory (outpost-atlm, finding 9). An
 * archive comes from a person (`/api/maps/import`) or from a catalogue's source. A directory of a few kilobytes of
 * gzip can inflate to hundreds of megabytes of zeros, each a valid entry, and a leaf's length is whatever the file
 * says; before, the reader inflated up to 512 MiB, gave every declared entry 24 bytes (about 3 GB for 128 million),
 * and set aside a buffer as long as a leaf said it was.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeDirectory, decompress, directoryFromEntries, encodeDirectory } from "../src/modules/maps/pmtiles/directory.ts";
import {
  Compression,
  HEADER_BYTES,
  PmtilesError,
  type PmtilesHeader,
  serializeHeader,
  TileType,
} from "../src/modules/maps/pmtiles/header.ts";
import { planExtract, type RangeReader } from "../src/modules/maps/pmtiles/plan.ts";
import { LocalArchive } from "../src/modules/maps/pmtiles/reader.ts";
import { tempDir } from "./temp.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

/** A varint as PMTiles writes them. */
function varint(value: number): Buffer {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  bytes.push(rest);
  return Buffer.from(bytes);
}

/** An archive with this root directory (already packed) and these leaves, and one tile of 10 bytes. */
function archiveOf(root: Buffer, options: { leaves?: Buffer; tileEntries?: number } = {}): Buffer {
  const leaves = options.leaves ?? Buffer.alloc(0);
  const metadata = zlib.gzipSync(Buffer.from("{}"));
  const tile = Buffer.alloc(10, 7);
  const header: PmtilesHeader = {
    rootDirectoryOffset: HEADER_BYTES,
    rootDirectoryLength: root.length,
    metadataOffset: HEADER_BYTES + root.length,
    metadataLength: metadata.length,
    leafDirectoryOffset: HEADER_BYTES + root.length + metadata.length,
    leafDirectoryLength: leaves.length,
    tileDataOffset: HEADER_BYTES + root.length + metadata.length + leaves.length,
    tileDataLength: tile.length,
    addressedTiles: 1,
    tileEntries: options.tileEntries ?? 1,
    tileContents: 1,
    clustered: true,
    internalCompression: Compression.Gzip,
    tileCompression: Compression.None,
    tileType: TileType.Png,
    minZoom: 0,
    maxZoom: 2,
    minLon: -180,
    minLat: -85,
    maxLon: 180,
    maxLat: 85,
    centerZoom: 0,
    centerLon: 0,
    centerLat: 0,
  };
  return Buffer.concat([serializeHeader(header), root, metadata, leaves, tile]);
}

function write(bytes: Buffer): string {
  const file = path.join(tempDir("outpost-hostile-"), "hostile.pmtiles");
  fs.writeFileSync(file, bytes);
  return file;
}

/** A directory that declares `count` entries and is all zeros after: every zero a valid varint. */
const zeros = (count: number, bytes: number) => zlib.gzipSync(Buffer.concat([varint(count), Buffer.alloc(bytes)]));

describe("a damaged or hostile PMTiles archive", () => {
  it("is refused when a directory inflates past 64 MiB, which no real one comes near", () => {
    const packed = zlib.gzipSync(Buffer.alloc(80 * 1024 * 1024));
    expect(packed.length).toBeLessThan(200_000);
    expect(() => decompress(packed, Compression.Gzip)).toThrow(PmtilesError);
    // A real directory, even a large one, is read.
    const real = directoryFromEntries(Array.from({ length: 50_000 }, (_, i) => ({ tileId: i, runLength: 1, offset: i * 10, length: 10 })));
    expect(decodeDirectory(decompress(zlib.gzipSync(encodeDirectory(real)), Compression.Gzip)).count).toBe(50_000);
  });

  it("is refused when a directory says it holds more entries than the archive has", async () => {
    // A million entries declared in 4 MB of zeros (a few kilobytes packed), in an archive of one tile entry.
    const file = write(archiveOf(zeros(1_000_000, 4_000_000)));
    const archive = await LocalArchive.open(file);
    await expect(archive.getTile(0, 0, 0)).rejects.toThrow(/more entries than/);
    await archive.close();
    // Read on its own, a directory may hold no more than a few million entries, whatever it says.
    expect(() => decodeDirectory(Buffer.concat([varint(20_000_000), Buffer.alloc(80_000_000)]))).toThrow(/more entries than/);
  });

  it("does not set aside memory for a leaf longer than the archive's leaves, or than the file", async () => {
    // The root: one pointer (run length 0) to a leaf 2 GB long.
    const root = zlib.gzipSync(encodeDirectory(directoryFromEntries([{ tileId: 0, runLength: 0, offset: 0, length: 2_000_000_000 }])));
    const bytes = archiveOf(root, {
      leaves: zlib.gzipSync(encodeDirectory(directoryFromEntries([{ tileId: 0, runLength: 1, offset: 0, length: 10 }]))),
    });
    const file = write(bytes);
    const allocations: number[] = [];
    const allocUnsafe = Buffer.allocUnsafe.bind(Buffer);
    vi.spyOn(Buffer, "allocUnsafe").mockImplementation((size: number) => {
      allocations.push(size);
      return allocUnsafe(size);
    });
    const archive = await LocalArchive.open(file);
    await expect(archive.getTile(0, 0, 0)).rejects.toThrow(PmtilesError);
    await archive.close();
    // Nothing near the leaf's 2 GB (Node's own reads take a few kilobytes).
    expect(allocations.filter((size) => size > 1_000_000)).toEqual([]);

    // Planning from a remote archive refuses the same leaf before asking for it.
    const asked: number[] = [];
    const read: RangeReader = async (offset, length) => {
      asked.push(length);
      return bytes.subarray(offset, offset + length);
    };
    await expect(planExtract(read, { bbox: [-10, -10, 10, 10], minZoom: 0, maxZoom: 2 })).rejects.toThrow(PmtilesError);
    // Nothing past the first read (16 KB, the header and root) is asked for.
    expect(asked).toEqual([16_384]);
  });

  it("is refused at opening when its metadata or leaves lie past its end", async () => {
    const bytes = archiveOf(zlib.gzipSync(encodeDirectory(directoryFromEntries([{ tileId: 0, runLength: 1, offset: 0, length: 10 }]))));
    // The metadata's length (bytes 32 to 40 of the header) made 1 GB.
    const longMetadata = Buffer.from(bytes);
    longMetadata.writeBigUInt64LE(1_000_000_000n, 32);
    await expect(LocalArchive.open(write(longMetadata))).rejects.toThrow(/shorter than its own index/);
    const longLeaves = Buffer.from(bytes);
    longLeaves.writeBigUInt64LE(1_000_000_000n, 48);
    await expect(LocalArchive.open(write(longLeaves))).rejects.toThrow(/shorter than its own index/);
    // The archive as written opens and reads.
    const archive = await LocalArchive.open(write(bytes));
    expect((await archive.getTile(0, 0, 0))?.length).toBe(10);
    await archive.close();
  });
});

describe("a map source that sends more than it was asked for", () => {
  it("is refused once the reply passes the length asked, not after all of it has been read", async () => {
    const { createServer } = await import("node:http");
    const { createHttpClient } = await import("../src/core/http.ts");
    const { createRemoteArchive } = await import("../src/modules/maps/pmtiles/remote.ts");
    const total = 64 * 1024 * 1024;
    const piece = Buffer.alloc(64 * 1024, 1);
    let written = 0;
    let ended: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      ended = resolve;
    });
    // Answers any range with 206 and then 64 MB, a piece at a time as the reader takes them.
    const server = createServer((_request, response) => {
      response.writeHead(206, { "content-type": "application/octet-stream", "content-range": "bytes 0-99/999999999" });
      const more = () => {
        while (written < total) {
          written += piece.length;
          if (!response.write(piece)) return void response.once("drain", more);
        }
        response.end();
      };
      response.on("close", ended);
      more();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as { port: number };
      const archive = createRemoteArchive(createHttpClient({ allowPrivate: true }), `http://127.0.0.1:${port}/planet.pmtiles`);
      await expect(archive.read(0, 100)).rejects.toThrow(/more data than was asked for/);
      await done;
      // Socket buffers hold a few megabytes at most; the 64 MB were never all sent.
      expect(written).toBeLessThan(16 * 1024 * 1024);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
