/**
 * Path handling for anything that touches user-influenced names. Every file Outpost
 * reads or writes on behalf of a request goes through `resolveInside`, so a crafted
 * name can never reach outside the directory it was meant for.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getEnvironmentData, isMainThread, setEnvironmentData } from "node:worker_threads";
import { AppError } from "./errors.ts";

/** True when `child` is `parent` or lies beneath it. Purely lexical; resolve first. */
export function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** Joins `relative` onto `root` and refuses any result that escapes `root`. */
export function resolveInside(root: string, relative: string): string {
  if (relative.includes("\0")) throw new AppError("bad_request", "That path is not valid.");
  const resolved = path.resolve(root, relative);
  if (!isInside(root, resolved)) throw new AppError("bad_request", "That path is outside the allowed folder.");
  return resolved;
}

/**
 * Like `resolveInside`, and also follows symbolic links for the part of the path that
 * already exists, so a link inside the root cannot point the write somewhere else.
 */
export function resolveInsideReal(root: string, relative: string): string {
  const resolved = resolveInside(root, relative);
  const realRoot = fs.realpathSync(root);
  let existing = resolved;
  const tail: string[] = [];
  while (!fs.existsSync(existing)) {
    tail.unshift(path.basename(existing));
    const parent = path.dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }
  const real = path.join(fs.realpathSync(existing), ...tail);
  if (!isInside(realRoot, real)) throw new AppError("bad_request", "That path is outside the allowed folder.");
  return real;
}

const reservedWindowsNames = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * Turns an arbitrary name into one that is safe as a single path segment on macOS,
 * Linux, Windows, exFAT and SMB shares. Keeps Unicode letters; drops separators,
 * control characters and trailing dots or spaces.
 */
export function safeFileName(name: string, fallback = "file"): string {
  let cleaned = name
    .normalize("NFC")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  // Leading dots would hide the file or, as "..", mean the parent folder.
  cleaned = cleaned.replace(/^[. ]+/, "");
  if (!cleaned || reservedWindowsNames.test(cleaned.split(".")[0] ?? "")) cleaned = fallback;
  // Disks count a name in bytes (255 at most): 120 characters, and 240 bytes, whole characters only.
  if (cleaned.length > 120 || Buffer.byteLength(cleaned) > 240) {
    const ext = path.extname(cleaned).slice(0, 12);
    const stem = [...cleaned.slice(0, cleaned.length - path.extname(cleaned).length)];
    let kept = "";
    for (const character of stem) {
      if (kept.length + character.length + ext.length > 120 || Buffer.byteLength(kept + character + ext) > 240) break;
      kept += character;
    }
    cleaned = kept.trimEnd() + ext;
  }
  return cleaned;
}

/**
 * Flags for reading a file a person keeps: never through a link at its own name (O_NOFOLLOW),
 * and never waiting on a pipe put in its place (O_NONBLOCK, which changes nothing for a file).
 */
export const READ_NO_FOLLOW = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);

export const replacedByLink = () => new AppError("conflict", "This file has been replaced by a link, so Outpost will not open it.");
const replacedByNonFile = () =>
  new AppError("conflict", "This file has been replaced by something that is not a file, so Outpost will not open it.");

/**
 * Files no route may open: the data folder's lock and its notes (core/instance-lock.ts). On
 * Linux and macOS, opening the lock file anywhere in the process and closing it again would
 * let go of the lock. Kept here, where every open of a person's file passes. A file is refused
 * when it is one of them by device and inode (so also under another name: a hard link, or a
 * different letter case where names are compared without it), or by real path.
 *
 * The lock belongs to the process, so a worker thread closing the file lets go of it as surely
 * as the server's own thread: the list is handed to every worker started while it holds
 * (`setEnvironmentData`), and a worker begins with the list as it was when it started.
 */
const NEVER_OPENED = "outpost.neverOpened";
const neverOpened = new Set<string>(isMainThread ? [] : ((getEnvironmentData(NEVER_OPENED) as string[] | undefined) ?? []));
const tellWorkers = () => setEnvironmentData(NEVER_OPENED, [...neverOpened]);

export function keepFromOpening(files: readonly string[]): void {
  for (const file of files) neverOpened.add(realOrResolved(file));
  tellWorkers();
}

export function allowOpening(files: readonly string[]): void {
  for (const file of files) neverOpened.delete(realOrResolved(file));
  tellWorkers();
}

function realOrResolved(file: string): string {
  try {
    return fs.realpathSync(file);
  } catch {
    // Not there (yet): by its folder's real path, as it will be.
    try {
      return path.join(fs.realpathSync(path.dirname(file)), path.basename(file));
    } catch {
      return path.resolve(file);
    }
  }
}

/**
 * A file's device and number, read as bigints: macOS's exFAT numbers files from the top of the
 * 64-bit range and SMB shares past 2^53, where neighbours are equal as JavaScript numbers.
 */
const identity = (stat: fs.BigIntStats) => `${stat.dev}:${stat.ino}`;

/**
 * Refuses a path that is one of the files no route may open (above), by real path or by device
 * and file number. `openRegularFile` and `openFollowingLinks` ask it themselves. Anything else
 * that opens a file a person supplied, or one in a storage location or on a drive, by a call of
 * its own (a stream, a whole-file read, a zip or database library given the path) calls it
 * with that path just before: the storage-location rule keeps such paths out of the data
 * folder, and this is the second line behind it. Costs nothing while no lock is held.
 */
export function assertMayOpen(file: string): void {
  if (neverOpened.size === 0) return;
  const refuse = () => new AppError("forbidden", "That is the lock Outpost keeps on its data folder while it runs, so it is not opened.");
  if (neverOpened.has(realOrResolved(file))) throw refuse();
  // Looked at afresh each time: instance.json is replaced (a new inode) whenever it is written.
  let target: fs.BigIntStats;
  try {
    target = fs.statSync(file, { bigint: true });
  } catch {
    return;
  }
  for (const own of neverOpened) {
    let stat: fs.BigIntStats;
    try {
      stat = fs.lstatSync(own, { bigint: true });
    } catch {
      continue;
    }
    if (identity(stat) === identity(target)) throw refuse();
  }
}

/**
 * Opens a file that a document, kept where a person put it, is recorded at: by its own name,
 * not through a link, and only if it is a regular file. Everything is then read through the
 * handle, so what was checked is what is read. A missing file throws its own error (ENOENT).
 */
export async function openRegularFile(file: string): Promise<{ handle: fs.promises.FileHandle; stat: fs.Stats }> {
  assertMayOpen(file);
  let handle: fs.promises.FileHandle;
  try {
    handle = await fs.promises.open(file, READ_NO_FOLLOW);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // ELOOP on Linux and macOS, EMLINK on FreeBSD.
    if (code === "ELOOP" || code === "EMLINK") throw replacedByLink();
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw replacedByNonFile();
    return { handle, stat };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/**
 * A path that names an open handle itself, or null where the system has none: Linux's
 * /proc/self/fd/N, and on macOS /.vol/<device>/<inode>, on a volume that has it (APFS and HFS+;
 * not FAT, exFAT or a network share), checked to be the very file or folder that is open. Opened
 * by that path, it is the same file or folder (and a new open of it, with a position of its own),
 * whatever its name is now and wherever a link put at its old name leads.
 */
export function pathOfHandle(handle: fs.promises.FileHandle): string | null {
  if (process.platform === "linux") {
    const named = `/proc/self/fd/${handle.fd}`;
    return fs.existsSync(named) ? named : null;
  }
  if (process.platform === "darwin") {
    try {
      const open = fs.fstatSync(handle.fd, { bigint: true });
      const named = `/.vol/${open.dev}/${open.ino}`;
      const there = fs.statSync(named, { bigint: true });
      return there.dev === open.dev && there.ino === open.ino ? named : null;
    } catch {
      return null;
    }
  }
  return null;
}

const changedWhileOpening = () => new AppError("conflict", "This file changed while Outpost was opening it. Try again.");

/**
 * Opens `file` following links, and says where what was opened really is: read from the handle
 * itself where the system can say (Linux), else the path with links followed, checked to be the
 * very file or folder opened. So a check made on the answer holds for what is read through the
 * handle or through `readPath`, whatever the name leads to later. Close it with `close`.
 *
 * `readPath` names what was opened (`pathOfHandle`). Where the system cannot name it (macOS on
 * FAT, exFAT or a network share), a file is opened a second time, checked to be the same file,
 * and `readPath` names that open (/dev/fd/N): opening it there gives the very file, but one
 * position shared by everything that opens it, so it is read at given positions (as every reader
 * of a person's file here does) or once from the start. A folder there is named by its real path.
 */
export async function openFollowingLinks(
  file: string,
): Promise<{ handle: fs.promises.FileHandle; stat: fs.Stats; real: string; readPath: string; close(): Promise<void> }> {
  assertMayOpen(file);
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0);
  const handle = await fs.promises.open(file, flags);
  let second: fs.promises.FileHandle | undefined;
  const close = async () => {
    await second?.close().catch(() => undefined);
    await handle.close();
  };
  try {
    const stat = await handle.stat();
    const named = pathOfHandle(handle);
    if (named && process.platform === "linux") return { handle, stat, real: await fs.promises.readlink(named), readPath: named, close };
    const real = await fs.promises.realpath(file);
    const there = await fs.promises.stat(real);
    if (there.dev !== stat.dev || there.ino !== stat.ino) throw changedWhileOpening();
    if (named) return { handle, stat, real, readPath: named, close };
    if (!stat.isFile()) return { handle, stat, real, readPath: real, close };
    // The real path has no link left in it to follow; what it opens must still be the file checked.
    second = await fs.promises.open(real, flags | (fs.constants.O_NOFOLLOW ?? 0)).catch(() => {
      throw changedWhileOpening();
    });
    const again = await second.stat();
    if (again.dev !== stat.dev || again.ino !== stat.ino) throw changedWhileOpening();
    const byDescriptor = `/dev/fd/${second.fd}`;
    return { handle, stat, real, readPath: fs.existsSync(byDescriptor) ? byDescriptor : real, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/**
 * Gives what is at `existing` a second name, `to`, never replacing anything at `to` (EEXIST): a
 * name for exactly that entry. A symbolic link there is copied as a link, never what it leads to
 * (link() follows one on macOS, not on Linux, and Node has no linkat to say which). Should the
 * entry be swapped between the look and the link, the name just made is taken away again, and
 * the error's code is ECHANGED.
 */
export async function linkExactly(existing: string, to: string): Promise<void> {
  const before = await fs.promises.lstat(existing, { bigint: true });
  if (before.isSymbolicLink()) {
    await fs.promises.symlink(await fs.promises.readlink(existing), to);
    return;
  }
  await fs.promises.link(existing, to);
  const made = await fs.promises.lstat(to, { bigint: true }).catch(() => undefined);
  if (made?.dev === before.dev && made.ino === before.ino) return;
  if (made) await fs.promises.unlink(to).catch(() => undefined);
  throw Object.assign(new Error(`${existing} changed while it was being given a second name`), { code: "ECHANGED" });
}

/** Flags for creating a file that must be new: never an existing one, never through a link put at its name. */
export const CREATE_NEW_NO_FOLLOW = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0);

/**
 * Writes Outpost's own small file (a note, a launcher, a manifest) whole, where something
 * else may have been put in the folder: the content goes to a new file under an unguessable
 * name, created exclusively and never through a link, which then takes the name. A link at
 * the name itself is replaced, not followed. The temporary file is removed if anything fails.
 * Resolve the folder (`resolveInsideReal`) before calling.
 *
 * With `mode`, the file has exactly that mode, whatever the umask; without, it has 0644 as
 * the umask narrows it (0644 under the usual umask, 0600 under a strict one, never wider).
 */
export async function writeOwnFile(file: string, data: string | Uint8Array, mode?: number): Promise<void> {
  const temporary = temporaryFor(file);
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(temporary, CREATE_NEW_NO_FOLLOW, mode ?? 0o644);
    await handle.writeFile(data);
    // On the disk before it takes the name, so a power cut leaves the old file or the whole new one.
    await handle.sync().catch(ignoreUnsupportedSync);
    await handle.close();
    handle = undefined;
    // A file system without modes (FAT, some shares) keeps what it has.
    if (mode !== undefined) await fs.promises.chmod(temporary, mode).catch(() => undefined);
    await fs.promises.rename(temporary, file);
    await syncFolder(path.dirname(file));
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await fs.promises.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * `writeOwnFile` for a caller that cannot wait (start-up, a synchronous reader making what it
 * reads): the same temporary name, flush, mode, rename and folder flush.
 */
export function writeOwnFileSync(file: string, data: string | Uint8Array, mode?: number): void {
  const temporary = temporaryFor(file);
  let fd: number | undefined;
  try {
    fd = fs.openSync(temporary, CREATE_NEW_NO_FOLLOW, mode ?? 0o644);
    fs.writeFileSync(fd, data);
    try {
      fs.fsyncSync(fd);
    } catch (error) {
      ignoreUnsupportedSync(error as NodeJS.ErrnoException);
    }
    fs.closeSync(fd);
    fd = undefined;
    // The mode asked for, whatever the process's umask took off it.
    if (mode !== undefined) {
      try {
        fs.chmodSync(temporary, mode);
      } catch {
        // A file system without modes (FAT, some shares).
      }
    }
    fs.renameSync(temporary, file);
    syncFolderSync(path.dirname(file));
  } catch (error) {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

/** The temporary name both write under, beside the file: `.<name>.<uuid>.tmp` (see `ownTemporaryFor`). */
function temporaryFor(file: string): string {
  return path.join(path.dirname(file), `.${path.basename(file).slice(0, 80)}.${randomUUID()}.tmp`);
}

/**
 * Flushes a file already written to the disk, before it is given its real name: on a drive
 * pulled out without ejecting, a file renamed into place but not flushed can be there by
 * name and empty or short. Nothing where the file system cannot be asked.
 */
export async function flushFile(file: string): Promise<void> {
  // Open for writing: Windows flushes only a handle that may write. Never through a link.
  const handle = await fs.promises.open(file, fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    await handle.sync().catch(ignoreUnsupportedSync);
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Some file systems (network shares, a few drive formats) cannot be asked to flush: that is not a failure. */
function ignoreUnsupportedSync(error: NodeJS.ErrnoException): void {
  if (error.code !== "ENOTSUP" && error.code !== "EINVAL" && error.code !== "ENOSYS") throw error;
}

/** Flushes a folder's list of names where the system allows it (not on Windows, nor on some shares); otherwise nothing. */
export async function syncFolder(folder: string): Promise<void> {
  const handle = await fs.promises.open(folder, fs.constants.O_RDONLY).catch(() => undefined);
  if (!handle) return;
  try {
    await handle.sync();
  } catch {
    // EINVAL, ENOTSUP, EPERM, EISDIR: the folder cannot be flushed here, and the file itself is.
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** `syncFolder`, waiting for the disk: the same rule, nothing when the folder cannot be opened or flushed. */
function syncFolderSync(folder: string): void {
  let fd: number | undefined;
  try {
    fd = fs.openSync(folder, fs.constants.O_RDONLY);
    fs.fsyncSync(fd);
  } catch {
    // As in syncFolder.
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** The temporary name `writeOwnFile` (and the portable drive's `copyIntoPlace`) writes under: `.<name>.<uuid>.tmp`. */
const OWN_TEMPORARY = /^\.(.+)\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/;

/**
 * The name a temporary file of `writeOwnFile`'s was to become, as it is in the temporary
 * name (cut to 80 characters), or null when `name` is not one. A file of that shape is
 * Outpost's own only beside a name Outpost writes there: the caller says which.
 */
export function ownTemporaryFor(name: string): string | null {
  return OWN_TEMPORARY.exec(name)?.[1] ?? null;
}

/**
 * Removes what a write cut short by a power cut left in `folder`: regular files with
 * `writeOwnFile`'s temporary name, and only those for one of `names`, the files Outpost
 * writes there. Nothing else is touched. For Outpost's own folders, at start; best effort.
 */
export function removeOwnTemporaries(folder: string, names: readonly string[]): string[] {
  const wanted = new Set(names.map((name) => name.slice(0, 80)));
  const removed: string[] = [];
  let entries: string[];
  try {
    entries = fs.readdirSync(folder);
  } catch {
    return removed;
  }
  for (const entry of entries) {
    const of = ownTemporaryFor(entry);
    if (!of || !wanted.has(of)) continue;
    const full = path.join(folder, entry);
    try {
      if (!fs.lstatSync(full).isFile()) continue;
      fs.rmSync(full);
      removed.push(full);
    } catch {
      // Gone already, or not ours to remove after all.
    }
  }
  return removed;
}

/** The whole of a small file, read as `openRegularFile` reads it; refused, unread, when it is over `maxBytes`. */
export async function readRegularFile(file: string, maxBytes: number): Promise<Buffer> {
  const { handle, stat } = await openRegularFile(file);
  const tooLarge = () => new AppError("too_large", `${path.basename(file)} is too large to be Outpost's own file, so it was not read.`);
  try {
    if (stat.size > maxBytes) throw tooLarge();
    // Read to one byte past the limit, whatever the size said: a file can grow, and some file systems misreport it.
    let buffer = Buffer.alloc(Math.min(stat.size, maxBytes) + 1);
    let length = 0;
    for (;;) {
      if (length === buffer.length) buffer = Buffer.concat([buffer, Buffer.alloc(Math.min(length, maxBytes + 1 - length))]);
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
      if (length > maxBytes) throw tooLarge();
    }
    return buffer.subarray(0, length);
  } finally {
    await handle.close();
  }
}

/**
 * The whole of a small file of Outpost's own, read at once without waiting: by its own name,
 * not through a link, only if it is a regular file (never a pipe, which would hold the read),
 * and refused, unread past the limit, when it is over `maxBytes`. Throws when it cannot.
 */
export function readSmallRegularFileSync(file: string, maxBytes: number): Buffer {
  const fd = fs.openSync(file, READ_NO_FOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw replacedByNonFile();
    const tooLarge = () => new AppError("too_large", `${path.basename(file)} is too large to be Outpost's own file, so it was not read.`);
    if (stat.size > maxBytes) throw tooLarge();
    // To one byte past the limit, whatever the size said: a file can grow.
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    for (;;) {
      const bytesRead = fs.readSync(fd, buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
      if (length > maxBytes) throw tooLarge();
    }
    return buffer.subarray(0, length);
  } finally {
    fs.closeSync(fd);
  }
}

/** True when anything at all is at `target`, a dangling link included (lstat, not access). */
export async function entryExists(target: string): Promise<boolean> {
  try {
    await fs.promises.lstat(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * Puts a finished copy (`from`, usually a ".part") at `to`, never replacing anything already there.
 * Where the file system has hard links this is atomic: the link fails if `to` exists. Elsewhere
 * `to` is checked just before the rename, which leaves only a moment in which another writer
 * could put a file there. Throws `EEXIST` when something is in the way; `from` is then left alone.
 */
export async function placeWithoutReplacing(from: string, to: string): Promise<void> {
  try {
    await linkExactly(from, to);
  } catch (error) {
    // Whatever else a drive or share answers to a hard link (EPERM on exFAT, EACCES from some shares, ...),
    // the copy is put in place by a checked rename instead; a real problem (a missing file, a full disk) fails that too.
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw error;
    if (await entryExists(to)) throw Object.assign(new Error(`${to} already exists`), { code: "EEXIST" });
    await fs.promises.rename(from, to);
    return;
  }
  await fs.promises.unlink(from);
}

export async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.promises.access(target);
    return true;
  } catch {
    return false;
  }
}

/** Total size of a file or of everything under a directory. Missing paths count as 0. */
export async function sizeOnDisk(target: string): Promise<number> {
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(target);
  } catch {
    return 0;
  }
  if (!stat.isDirectory()) return stat.size;
  let total = 0;
  for (const entry of await fs.promises.readdir(target, { withFileTypes: true })) {
    total += await sizeOnDisk(path.join(target, entry.name));
  }
  return total;
}
