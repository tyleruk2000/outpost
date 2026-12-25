import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hashFile } from "../src/core/hashing.ts";
import { openStorageFile, readFromStorage, storageRead } from "../src/core/storage-read.ts";
import { testBytes } from "./fixtures/downloads/file-server.ts";

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function fileOf(body: Buffer): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "outpost-storage-read-"));
  dirs.push(dir);
  const file = path.join(dir, "file.bin");
  fs.writeFileSync(file, body);
  return file;
}

describe("reading a file as the storage holds it", () => {
  it("gives the whole file in order, and hashes as an ordinary read does", async () => {
    const body = testBytes(3 * 1024 * 1024 + 12_345, 7);
    const file = fileOf(body);
    const chunks: Buffer[] = [];
    for await (const chunk of readFromStorage(file)) chunks.push(chunk);
    expect(Buffer.concat(chunks).equals(body)).toBe(true);
    const sums = await hashFile(file, ["md5", "sha256"], { fromStorage: true });
    expect(sums.md5).toBe(createHash("md5").update(body).digest("hex"));
    expect(sums.sha256).toBe(createHash("sha256").update(body).digest("hex"));
  });

  it("reads as usual where the storage refuses an uncached read (a local disk wanting aligned memory)", async () => {
    const body = testBytes(1_500_000, 8);
    const file = fileOf(body);
    const refusing = {
      read: async () => {
        throw Object.assign(new Error("EINVAL: invalid argument, read"), { code: "EINVAL" });
      },
      close: async () => undefined,
    } as unknown as fs.promises.FileHandle;
    vi.spyOn(storageRead, "open").mockResolvedValue({ handle: refusing, direct: true });
    const chunks: Buffer[] = [];
    for await (const chunk of readFromStorage(file)) chunks.push(chunk);
    expect(Buffer.concat(chunks).equals(body)).toBe(true);
  });

  it("does not hide any other failure to read", async () => {
    const file = fileOf(testBytes(10, 9));
    const failing = {
      read: async () => {
        throw Object.assign(new Error("EIO: i/o error, read"), { code: "EIO" });
      },
      close: async () => undefined,
    } as unknown as fs.promises.FileHandle;
    vi.spyOn(storageRead, "open").mockResolvedValue({ handle: failing, direct: true });
    await expect(hashFile(file, ["md5"], { fromStorage: true })).rejects.toThrow(/EIO/);
  });

  it("reads past memory in aligned blocks into aligned memory, finding where that memory starts, and says it did", async () => {
    const body = testBytes(2 * 1024 * 1024 + 5_000, 10);
    const file = fileOf(body);
    const real = await fs.promises.open(file, "r");
    // A disk that wants O_DIRECT reads to start on a 4 KiB block, be whole blocks, and go into memory at an address it
    // can use: here, an offset into the buffer of 40 more than a multiple of 64, which only trying can find.
    const reads: Array<{ offset: number; length: number; position: number }> = [];
    const fussy = {
      read: async (buffer: Buffer, offset: number, length: number, position: number) => {
        if (position % 4096 !== 0 || length % 4096 !== 0 || offset % 64 !== 40) {
          throw Object.assign(new Error("EINVAL: invalid argument, read"), { code: "EINVAL" });
        }
        reads.push({ offset, length, position });
        return real.read(buffer, offset, length, position);
      },
      stat: () => real.stat(),
      close: () => real.close(),
    } as unknown as fs.promises.FileHandle;
    vi.spyOn(storageRead, "open").mockResolvedValue({ handle: fussy, direct: true });
    let direct: boolean | undefined;
    const chunks: Buffer[] = [];
    for await (const chunk of readFromStorage(file, undefined, (said) => (direct = said))) chunks.push(chunk);
    expect(Buffer.concat(chunks).equals(body)).toBe(true);
    expect(direct).toBe(true);
    expect(reads.length).toBeGreaterThan(2);
    expect(reads.every((read) => read.offset % 64 === 40)).toBe(true);
  });

  it("says a reading went through memory when no alignment is taken, or the system cannot read past it", async () => {
    const body = testBytes(70_000, 11);
    const file = fileOf(body);
    const refusing = {
      read: async () => {
        throw Object.assign(new Error("EINVAL: invalid argument, read"), { code: "EINVAL" });
      },
      close: async () => undefined,
    } as unknown as fs.promises.FileHandle;
    vi.spyOn(storageRead, "open").mockResolvedValue({ handle: refusing, direct: true });
    let direct: boolean | undefined;
    for await (const _chunk of readFromStorage(file, undefined, (said) => (direct = said))) {
      // Read to the end.
    }
    expect(direct).toBe(false);
    vi.restoreAllMocks();
    vi.spyOn(storageRead, "open").mockImplementation(async (name: string) => ({
      handle: await fs.promises.open(name, "r"),
      direct: false,
    }));
    const opened = await openStorageFile(file);
    expect(opened.direct).toBe(false);
    await opened.close();
  });

  it("reads any range of the file, as a zip reader asks, across and between the windows it holds", async () => {
    const body = testBytes(3 * 1024 * 1024 + 777, 12);
    const file = fileOf(body);
    const opened = await openStorageFile(file);
    try {
      for (const [position, length] of [
        [body.length - 22, 22],
        [0, 30],
        [body.length - 4000, 200],
        [1024 * 1024 - 10, 20],
        [5, 2 * 1024 * 1024 + 3],
        [body.length - 5, 50],
        [body.length + 10, 10],
      ] as const) {
        const into = Buffer.alloc(length);
        const { bytesRead } = await opened.read(into, 0, length, position);
        const expected = body.subarray(position, position + length);
        expect(bytesRead, `${position}+${length}`).toBe(expected.length);
        expect(into.subarray(0, bytesRead).equals(expected), `${position}+${length}`).toBe(true);
      }
    } finally {
      await opened.close();
    }
  });
});
