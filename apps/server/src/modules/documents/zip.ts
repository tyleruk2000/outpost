/**
 * Reading zip archives (EPUB books, Word documents) without trusting them.
 *
 * Entries are only ever read into memory, never written to disk, so a crafted name has
 * nowhere to escape to; names with `..` or an absolute path are skipped all the same.
 * Reads are counted against a budget so that a small file which inflates to gigabytes
 * (a "zip bomb") is abandoned rather than read.
 */
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import yauzl from "yauzl";
import { openRegularFile } from "../../core/fs-safe.ts";
import { ExtractionError } from "./extract-types.ts";
import { isEpubMimetype } from "./file-types.ts";

export const MAX_ZIP_ENTRIES = 20_000;
export const MAX_ZIP_TOTAL_BYTES = 512 * 1024 * 1024;

export interface ZipReader {
  has(name: string): boolean;
  /** The names of the files in the archive, in the order it lists them; folders and unsafe names left out. */
  names(): string[];
  /** Uncompressed size the archive declares for an entry. */
  sizeOf(name: string): number | undefined;
  /** Reads one entry. Throws when it is larger than `maxBytes` or the budget is spent. */
  read(name: string, maxBytes: number): Promise<Buffer>;
  close(): void;
}

function openBuffer(bytes: Buffer): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true, decodeStrings: false, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip) reject(new ExtractionError("This file is not a readable zip archive; it may be damaged."));
      else resolve(zip);
    });
  });
}

function isSafeName(name: string): boolean {
  if (!name || name.includes("\0") || name.startsWith("/") || /^[a-zA-Z]:/.test(name)) return false;
  return !name.split(/[\\/]/).includes("..");
}

function listEntries(zip: yauzl.ZipFile): Promise<Map<string, yauzl.Entry>> {
  return new Promise((resolve, reject) => {
    const entries = new Map<string, yauzl.Entry>();
    let seen = 0;
    zip.on("error", () => reject(new ExtractionError("This archive is damaged and could not be read.")));
    zip.on("end", () => resolve(entries));
    zip.on("entry", (entry: yauzl.Entry) => {
      seen += 1;
      if (seen > MAX_ZIP_ENTRIES) {
        reject(
          new ExtractionError(
            `This archive holds more than ${MAX_ZIP_ENTRIES.toLocaleString("en")} files, which is more than Outpost will read.`,
          ),
        );
        return;
      }
      const name = (entry.fileName as unknown as Buffer).toString("utf8");
      const isFolder = name.endsWith("/");
      if (!isFolder && isSafeName(name) && !entries.has(name)) entries.set(name, entry);
      zip.readEntry();
    });
    zip.readEntry();
  });
}

/**
 * A zip file on disk, opened by its own name and not through a link, and only if it is a file
 * (openRegularFile); it is read through that one handle, which closing the reader closes.
 */
export async function openZip(file: string, totalBudget = MAX_ZIP_TOTAL_BYTES): Promise<ZipReader> {
  const { handle, stat } = await openRegularFile(file);
  try {
    const reader = await readerOf(await openHandle(handle, stat.size), totalBudget);
    return {
      ...reader,
      close: () => {
        reader.close();
        void handle.close();
      },
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/** The same, for an archive already in memory (a KMZ upload, which is size-limited before it gets here). */
export async function openZipBuffer(bytes: Buffer, totalBudget = MAX_ZIP_TOTAL_BYTES): Promise<ZipReader> {
  return readerOf(await openBuffer(bytes), totalBudget);
}

async function readerOf(zip: yauzl.ZipFile, totalBudget: number): Promise<ZipReader> {
  let entries: Map<string, yauzl.Entry>;
  try {
    entries = await listEntries(zip);
  } catch (error) {
    zip.close();
    throw error;
  }
  let remaining = totalBudget;

  function read(name: string, maxBytes: number): Promise<Buffer> {
    const entry = entries.get(name);
    if (!entry) return Promise.reject(new ExtractionError(`The archive has no file named "${name}".`));
    if (entry.isEncrypted()) return Promise.reject(new ExtractionError(`"${name}" is encrypted.`));
    const limit = Math.min(maxBytes, remaining);
    if (entry.uncompressedSize > limit) {
      return Promise.reject(new ExtractionError(`"${path.posix.basename(name)}" is too large to read.`));
    }
    return new Promise((resolve, reject) => {
      zip.openReadStream(entry, (error, stream) => {
        if (error || !stream) {
          reject(new ExtractionError(`"${name}" could not be read from the archive.`));
          return;
        }
        const parts: Buffer[] = [];
        let size = 0;
        stream.on("data", (chunk: Buffer) => {
          size += chunk.length;
          // The declared size was checked above, but only the bytes that actually
          // arrive can be trusted.
          if (size > limit) {
            stream.destroy();
            reject(new ExtractionError(`"${path.posix.basename(name)}" is too large to read.`));
            return;
          }
          parts.push(chunk);
        });
        stream.on("error", () => reject(new ExtractionError(`"${name}" is damaged and could not be read.`)));
        stream.on("end", () => {
          remaining -= size;
          resolve(Buffer.concat(parts));
        });
      });
    });
  }

  return {
    has: (name) => entries.has(name),
    names: () => [...entries.keys()],
    sizeOf: (name) => entries.get(name)?.uncompressedSize,
    read,
    close: () => zip.close(),
  };
}

/** yauzl reading through a file handle already open, which it leaves open. */
class HandleReader extends yauzl.RandomAccessReader {
  handle: FileHandle;
  constructor(handle: FileHandle) {
    super();
    this.handle = handle;
  }
  override _readStreamForRange(start: number, end: number) {
    // Read with positioned reads, not handle.createReadStream: yauzl destroys streams it is done
    // with, and a destroyed FileHandle stream can take the handle with it.
    const handle = this.handle;
    let position = start;
    return new Readable({
      async read(size) {
        try {
          const length = Math.min(size, 64 * 1024, end - position);
          if (length <= 0) return void this.push(null);
          const buffer = Buffer.alloc(length);
          const { bytesRead } = await handle.read(buffer, 0, length, position);
          if (bytesRead === 0) return void this.push(null);
          position += bytesRead;
          this.push(buffer.subarray(0, bytesRead));
        } catch (error) {
          this.destroy(error as Error);
        }
      },
    });
  }
}

function openHandle(handle: FileHandle, size: number): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.fromRandomAccessReader(
      new HandleReader(handle),
      size,
      { lazyEntries: true, autoClose: false, decodeStrings: false, validateEntrySizes: true },
      (error, zip) => {
        if (error || !zip) reject(new ExtractionError("This file is not a readable zip archive; it may be damaged."));
        else resolve(zip);
      },
    );
  });
}

/** Opens a zip given by name, or through a handle already open (which is then left open). */
async function openEither(file: string | { handle: FileHandle; size: number }): Promise<ZipReader> {
  return typeof file === "string" ? openZip(file) : readerOf(await openHandle(file.handle, file.size), MAX_ZIP_TOTAL_BYTES);
}

/**
 * Whether a zip file looks like a Word document: it lists the parts a .docx is made of
 * (the content types, and the package's relationships or the usual main document). Nothing is read; reading is for the
 * extraction worker (`extract-docx.ts`), which says plainly what is wrong with a damaged one.
 */
export async function isDocxArchive(file: string | { handle: FileHandle; size: number }): Promise<boolean> {
  let zip: ZipReader;
  try {
    zip = await openEither(file);
  } catch {
    return false;
  }
  try {
    return zip.has("[Content_Types].xml") && (zip.has("_rels/.rels") || zip.has("word/document.xml"));
  } finally {
    zip.close();
  }
}

/**
 * Whether a zip file is an EPUB: its `mimetype` entry says `application/epub+zip`. Given a
 * handle already open (and its size), it is read through that, and the handle left open.
 */
export async function isEpubArchive(file: string | { handle: FileHandle; size: number }): Promise<boolean> {
  let zip: ZipReader;
  try {
    zip = await openEither(file);
  } catch {
    return false;
  }
  try {
    return zip.has("mimetype") && isEpubMimetype((await zip.read("mimetype", 256)).toString("utf8"));
  } catch {
    return false;
  } finally {
    zip.close();
  }
}
