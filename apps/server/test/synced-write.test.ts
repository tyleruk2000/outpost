import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { storageRead } from "../src/core/storage-read.ts";
import { blocksFor, copyIntoStorage, NETWORK_BLOCK_BYTES, syncedWriteStream } from "../src/core/synced-write.ts";
import { testBytes } from "./fixtures/downloads/file-server.ts";
import { tempDir } from "./temp.ts";

const dir = tempDir("outpost-synced-");
afterEach(() => vi.restoreAllMocks());

describe("a write stream that hands what it wrote to the disk as it goes", () => {
  it("writes every byte, and hands them over each time the stated amount has been written", async () => {
    const synced = vi.spyOn(fs, "fdatasync");
    const body = testBytes(1_000_000, 3);
    const file = path.join(dir, "big.bin");
    // In uneven pieces, as a download arrives; handed over every 100 kB here.
    const pieces = Array.from({ length: Math.ceil(body.length / 7_919) }, (_, i) => body.subarray(i * 7_919, (i + 1) * 7_919));
    await pipeline(Readable.from(pieces), syncedWriteStream(file, { flags: "w" }, 100_000));
    expect(fs.readFileSync(file).equals(body)).toBe(true);
    expect(synced.mock.calls.length).toBe(9);
  });

  it("appends where asked, and passes on a failure to write", async () => {
    const file = path.join(dir, "append.bin");
    fs.writeFileSync(file, "head ");
    await pipeline(Readable.from([Buffer.from("tail")]), syncedWriteStream(file, { flags: "a" }));
    expect(fs.readFileSync(file, "utf8")).toBe("head tail");
    await expect(
      pipeline(Readable.from([Buffer.from("x")]), syncedWriteStream(path.join(dir, "no", "such", "folder.bin"))),
    ).rejects.toThrow(/ENOENT/);
  });

  it("writes in whole blocks from where the file ends when asked, and the rest at the end", async () => {
    const file = path.join(dir, "blocks.bin");
    fs.writeFileSync(file, Buffer.alloc(1000, 1));
    const body = testBytes(300_000, 4);
    const sizes: number[] = [];
    const write = fs.write;
    vi.spyOn(fs, "write").mockImplementation(((fd: number, buffer: Buffer, ...rest: unknown[]) => {
      sizes.push(buffer.length);
      return (write as (...args: unknown[]) => void)(fd, buffer, ...rest);
    }) as never);
    const pieces = Array.from({ length: Math.ceil(body.length / 7_919) }, (_, i) => body.subarray(i * 7_919, (i + 1) * 7_919));
    await pipeline(Readable.from(pieces), syncedWriteStream(file, { flags: "a" }, 10 ** 9, { bytes: 65_536, from: 1000 }));
    expect(fs.readFileSync(file).equals(Buffer.concat([Buffer.alloc(1000, 1), body]))).toBe(true);
    // Up to the first boundary, then whole blocks, then what is left.
    let at = 1000;
    for (const size of sizes.slice(0, -1)) {
      at += size;
      expect(at % 65_536).toBe(0);
    }
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(body.length);
  });

  it("still writes what it holds when stopped part-way, so a download carries on after it", async () => {
    const file = path.join(dir, "stopped.bin");
    const body = testBytes(100_000, 5);
    async function* dropped() {
      yield body.subarray(0, 50_000);
      yield body.subarray(50_000);
      throw new Error("the connection closed");
    }
    await expect(pipeline(dropped(), syncedWriteStream(file, { flags: "w" }, 10 ** 9, { bytes: 65_536, from: 0 }))).rejects.toThrow(
      /connection closed/,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fs.readFileSync(file).equals(body)).toBe(true);
  });
});

describe("writing into a storage location", () => {
  it("is in whole blocks to a network share or a place whose kind is not known, and as it comes to this device's own disks", () => {
    expect(blocksFor({ kind: "network" }, 1000)).toEqual({ bytes: NETWORK_BLOCK_BYTES, from: 1000 });
    expect(blocksFor("unknown")).toEqual({ bytes: NETWORK_BLOCK_BYTES, from: 0 });
    for (const kind of ["internal", "external", "volume"]) expect(blocksFor({ kind })).toBeUndefined();
  });

  it("copies to a new name, reads the copy back, and never writes over what is already there", async () => {
    const from = path.join(dir, "copy-from.bin");
    const body = testBytes(3 * NETWORK_BLOCK_BYTES + 5, 6);
    fs.writeFileSync(from, body);
    const to = path.join(dir, "copy-to.bin");
    const read: string[] = [];
    const open = storageRead.open;
    vi.spyOn(storageRead, "open").mockImplementation(async (file: string) => {
      read.push(file);
      return open(file);
    });
    expect(await copyIntoStorage(from, to, { kind: "network" })).toMatch(/^[0-9a-f]{64}$/);
    expect(fs.readFileSync(to).equals(body)).toBe(true);
    expect(read).toEqual([to]);
    fs.writeFileSync(to, "someone's own");
    await expect(copyIntoStorage(from, to, { kind: "network" })).rejects.toMatchObject({ code: "EEXIST" });
    expect(fs.readFileSync(to, "utf8")).toBe("someone's own");
  });

  it("removes a copy that does not read back as written, and says so", async () => {
    const from = path.join(dir, "lost-from.bin");
    fs.writeFileSync(from, testBytes(100_000, 7));
    const elsewhere = path.join(dir, "what-the-share-kept.bin");
    fs.writeFileSync(elsewhere, Buffer.alloc(100_000));
    vi.spyOn(storageRead, "open").mockImplementation(async () => ({ handle: await fs.promises.open(elsewhere, "r"), direct: true }));
    const to = path.join(dir, "lost-to.bin");
    await expect(copyIntoStorage(from, to, { kind: "network" })).rejects.toMatchObject({ code: "EREADBACK" });
    expect(fs.existsSync(to)).toBe(false);
  });
});
