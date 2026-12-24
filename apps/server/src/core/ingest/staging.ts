/**
 * Getting a file safely onto a storage location before it becomes a document.
 *
 * Whatever the source (an upload stream, a file another module already has on disk),
 * the bytes first land in `documents/.incoming/<random>.part` on the destination. Only
 * a complete, validated file is renamed into place, so a dropped connection or a full
 * disk can never leave half a document where the library would find it.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { finished, pipeline } from "node:stream/promises";
import { AppError } from "../errors.ts";
import { assertMayOpen, linkExactly, openRegularFile, READ_NO_FOLLOW } from "../fs-safe.ts";
import { sha256File } from "../hashing.ts";
import { copyIntoStorage, storageWriteStream, type WritePlace } from "../synced-write.ts";
import { assertContentMatches, type FileFormat, formatForName, SNIFF_BYTES } from "./file-types.ts";

export const INCOMING_DIR = "documents/.incoming";

export interface StagedFile {
  /** Absolute path of the file waiting to be moved into place. */
  partPath: string;
  /**
   * True for a `.part` file Outpost wrote, which is deleted if the file is refused.
   * False when this is a person's own file being moved in, which must be left alone.
   */
  owned: boolean;
  locationId: string;
  originalName: string;
  format: FileFormat;
  sha256: string;
  sizeBytes: number;
  /** The first bytes, kept for checks that need more than the signature (EPUB). */
  head: Buffer;
  /**
   * Set when the file is already where it is to stay, as a path inside the storage
   * location: it is recorded there and not moved into a folder of its own.
   */
  keepAt?: string;
  /**
   * For a person's own file (not `owned`): which file was read. The name is checked against it
   * again after the file is moved in or recorded, and nothing else is kept in its place.
   */
  identity?: FileIdentity;
}

export function tooLarge(originalName: string, maxBytes: number): AppError {
  const megabytes = Math.floor(maxBytes / 1_000_000);
  return new AppError(
    "too_large",
    `"${originalName}" is larger than the ${megabytes.toLocaleString("en")} MB this server accepts per file. Whoever runs this server can raise the limit with OUTPOST_MAX_UPLOAD_MB.`,
    { maxBytes },
  );
}

/** Turns "disk full" into a message a person can act on; other errors pass through. */
export function describeWriteError(error: unknown, locationName: string): unknown {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === "ENOSPC" || code === "EDQUOT") {
    return new AppError(
      "insufficient_space",
      `"${locationName}" is full. Free some space or choose another storage location, then try again.`,
    );
  }
  return error;
}

/** A new part file's name in `dir`, a location's incoming folder as `StorageService.resolveChecked` gives it. */
export async function newPartPath(dir: string): Promise<string> {
  await fs.promises.mkdir(dir, { recursive: true });
  return path.join(dir, `${randomBytes(12).toString("hex")}.part`);
}

export async function discardPart(partPath: string): Promise<void> {
  await fs.promises.rm(partPath, { force: true }).catch(() => undefined);
}

/**
 * Reads a copy just written back from the drive or share it is on (not from what this device remembers writing)
 * and refuses it unless it is the file that was read: before a person's original is deleted on the strength of
 * it, and before a document is recorded with a checksum it does not have.
 */
export async function assertReadsBack(file: string, sha256: string, originalName: string, locationName: string): Promise<void> {
  if ((await sha256File(file, { fromStorage: true })) === sha256) return;
  throw new AppError(
    "conflict",
    `The copy of "${originalName}" on "${locationName}" did not read back the same as the original, so it was not added and the original was left where it was. "${locationName}" may not be keeping what is written to it: check the drive or share, or add it to another location.`,
  );
}

export interface StageOptions {
  location: { id: string; name: string; path: string; kind: string };
  /** The location's incoming folder (`INCOMING_DIR`), checked as a place Outpost writes. */
  incoming: string;
  originalName: string;
  maxBytes: number;
  /** True once the source has been cut short by an upstream size limit. */
  wasTruncated?: () => boolean;
}

/**
 * Streams `source` to a part file while hashing and counting it. The type is checked
 * as soon as enough bytes have arrived, before anything is written, so a file that is
 * not what its name claims never touches the disk. On any failure the part is removed
 * and the error is thrown; the caller decides what to do with the rest of the stream.
 */
export async function stageStream(source: AsyncIterable<Buffer>, options: StageOptions): Promise<StagedFile> {
  const { location, originalName, maxBytes } = options;
  const format = formatForName(originalName);
  const hash = createHash("sha256");
  let sizeBytes = 0;
  let head: Buffer = Buffer.alloc(0);
  let pending: Buffer[] | undefined = [];
  let partPath: string | undefined;
  // In whole blocks to a network share (`core/synced-write.ts`).
  let out: ReturnType<typeof storageWriteStream> | undefined;

  const write = (chunk: Buffer) =>
    new Promise<void>((resolve, reject) => {
      out!.write(chunk, (error) => (error ? reject(error) : resolve()));
    });
  /** Checks the type against the first bytes, then opens the part file and catches up. */
  const begin = async (complete: boolean) => {
    head = Buffer.concat(pending!);
    pending = undefined;
    assertContentMatches(format, head.subarray(0, SNIFF_BYTES), complete, originalName);
    partPath = await newPartPath(options.incoming);
    out = storageWriteStream(partPath, location, { flags: "wx" });
    // Its failure is the write's, passed on by the next write or by its end.
    out.on("error", () => undefined);
    await write(head);
    head = Buffer.from(head.subarray(0, SNIFF_BYTES));
  };

  try {
    for await (const chunk of source) {
      sizeBytes += chunk.length;
      if (sizeBytes > maxBytes) throw tooLarge(originalName, maxBytes);
      hash.update(chunk);
      if (pending) {
        pending.push(chunk);
        if (sizeBytes >= SNIFF_BYTES) await begin(false);
      } else {
        await write(chunk);
      }
    }
    if (options.wasTruncated?.()) throw tooLarge(originalName, maxBytes);
    if (pending) await begin(true);
    const closing = out!;
    out = undefined;
    closing.end();
    await finished(closing);
    return { partPath: partPath!, owned: true, locationId: location.id, originalName, format, sha256: hash.digest("hex"), sizeBytes, head };
  } catch (error) {
    if (out) {
      out.destroy();
      await finished(out).catch(() => undefined);
    }
    if (partPath) await discardPart(partPath);
    throw describeWriteError(error, location.name);
  }
}

/**
 * Reads up to `length` bytes from the start of a file, by its path or through a handle already open (left open).
 * A path is opened by its own name, never through a link or a pipe put there (`openRegularFile`).
 */
export async function readHead(file: string | fs.promises.FileHandle, length = SNIFF_BYTES): Promise<Buffer> {
  const handle = typeof file === "string" ? (await openRegularFile(file)).handle : file;
  try {
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const { bytesRead } = await handle.read(buffer, read, length - read, read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    return buffer.subarray(0, read);
  } finally {
    if (typeof file === "string") await handle.close();
  }
}

/** Moves a file, falling back to copy-then-delete when the two paths are on different drives. */
export async function moveFile(from: string, to: string): Promise<void> {
  try {
    await fs.promises.rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    // Outpost's own part file, across a mount inside the location: copied, read back, and only then removed.
    await copyIntoStorage(from, to, "unknown");
    await fs.promises.rm(from, { force: true });
  }
}

/**
 * Which file a name was found to be when it was read, and as what: what it must still be when
 * it is kept, moved or removed. Device and inode say which file; size and modification time,
 * to the nanosecond, say it was not written to since.
 */
export interface FileIdentity {
  dev: bigint;
  ino: bigint;
  size: bigint;
  mtimeNs: bigint;
}

export const identityOf = (stat: fs.BigIntStats): FileIdentity => ({
  dev: stat.dev,
  ino: stat.ino,
  size: stat.size,
  mtimeNs: stat.mtimeNs,
});

const sameIdentity = (stat: fs.BigIntStats, expected: FileIdentity) =>
  stat.isFile() &&
  stat.dev === expected.dev &&
  stat.ino === expected.ino &&
  stat.size === expected.size &&
  stat.mtimeNs === expected.mtimeNs;

/** True when `file` is, by its own name and without following a link, the regular file `expected`, unchanged. */
export async function isSameFile(file: string, expected: FileIdentity): Promise<boolean> {
  const now = await fs.promises.lstat(file, { bigint: true }).catch(() => undefined);
  return Boolean(now && sameIdentity(now, expected));
}

export const changedWhileRead = (name: string) =>
  new AppError("conflict", `"${name}" changed while it was being read. Try again once it is no longer being written.`);

/** Said when the file opened is not the one its caller had checked a moment before (`IngestInput.checked`). */
export const replacedSinceChecked = (name: string) =>
  new AppError("conflict", `"${name}" was replaced by something else while it was being added, so it was not added to the library.`);

/** Said when what was moved in could not be put back without replacing something: where it is now. */
export const leftWhereMoved = (name: string, whereNow: string) =>
  new AppError(
    "conflict",
    `"${name}" changed while it was being added, and what was moved could not be put back without replacing what is at its old name now, so it was left at ${whereNow}. Nothing was added to the library.`,
  );

/**
 * Puts what was moved to `to` back at `from`, only if nothing is at `from` now: a hard link
 * never replaces a name that is taken, where a rename would. A symbolic link is put back as a
 * link, never as a second name for what it leads to (`linkExactly`: on macOS a hard link to a
 * symbolic link is made to what it leads to). False when it could not be put back (the name is
 * taken, or the drive has no hard links); it is then still at `to`.
 */
export async function putBack(to: string, from: string): Promise<boolean> {
  try {
    await linkExactly(to, from);
  } catch {
    return false;
  }
  // Back at its own name; the second name inside Outpost's folder goes. Should that fail, both names are the same file.
  await fs.promises.unlink(to).catch(() => undefined);
  return true;
}

/**
 * Moves a person's own file in by name, then makes sure what was moved is the file that was
 * read. Node has no rename that refuses a link, so a link (or another file) swapped in in the
 * instant before the rename would otherwise be moved in and kept: it is checked after the
 * rename and put back where it was, without ever replacing what is there now; if it cannot be,
 * it is left where it was moved to and the error says where (`whereNow`).
 *
 * Across drives the copy is read through a handle opened without following links, and must
 * be unchanged from start to end; the original's name is then removed only while it is still
 * that file, unchanged. If it is not, it is left where it is (`leftAtSource`), and the copy,
 * which is of the file that was read, is kept.
 *
 * What is left of a window: the check of the original's name (`lstat`) and its removal
 * (`unlink`) are two calls, and something put at that name between them (microseconds) is
 * what is removed. `unlink` takes away a name and never follows a link, so the most this can
 * cost is a name put there in that instant: a link (never what it points to), or another
 * file's name (the file itself survives under any other name it has). POSIX has no way to
 * remove a name only if it is a given file. Renaming the original aside first, checking it
 * there and putting it back if it is not ours only moves the window to the put back, and on
 * the FAT and exFAT drives most cross-drive moves come from, which have no hard links to
 * put back with, would leave a person's file under a name of Outpost's; those drives have no
 * symbolic links to swap in either. So it is left as it is (outpost-xs32, 28 Nov 2026).
 */
export async function moveOriginal(
  from: string,
  to: string,
  expected: FileIdentity,
  name: string,
  whereNow: string,
  /** What the copy must read back as, and where it is written: across drives the original goes on the strength of it. */
  check: { sha256: string; place: WritePlace & { name?: string } },
): Promise<{ leftAtSource: boolean }> {
  try {
    await fs.promises.rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    assertMayOpen(from);
    const handle = await fs.promises.open(from, READ_NO_FOLLOW).catch(() => {
      throw changedWhileRead(name);
    });
    try {
      if (!sameIdentity(await handle.stat({ bigint: true }), expected)) throw changedWhileRead(name);
      // In whole blocks to a network share, and on the disk before it is closed.
      await pipeline(
        handle.createReadStream({ start: 0, autoClose: false }),
        storageWriteStream(to, check.place, { flags: "wx", flush: true }),
      );
      // Written to while it was copied: the copy may be half of each.
      if (!sameIdentity(await handle.stat({ bigint: true }), expected)) throw changedWhileRead(name);
      if (BigInt((await fs.promises.stat(to)).size) !== expected.size) throw changedWhileRead(name);
      // Read back from where it was written before the original goes.
      const placeName = check.place !== "unknown" && check.place.name ? check.place.name : "the library";
      await assertReadsBack(to, check.sha256, name, placeName);
    } catch (copyError) {
      // Only Outpost's own copy, made with "wx" so that it can be nothing else, is removed.
      if ((copyError as NodeJS.ErrnoException).code !== "EEXIST") await fs.promises.rm(to, { force: true }).catch(() => undefined);
      throw copyError;
    } finally {
      await handle.close();
    }
    if (!(await isSameFile(from, expected))) return { leftAtSource: true };
    await fs.promises.unlink(from);
    return { leftAtSource: false };
  }
  if (await isSameFile(to, expected)) return { leftAtSource: false };
  if (await putBack(to, from)) throw changedWhileRead(name);
  throw leftWhereMoved(name, whereNow);
}
