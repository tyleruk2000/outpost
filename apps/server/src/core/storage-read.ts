/**
 * Reading a file as the storage holds it, not as this computer remembers writing it.
 *
 * Linux keeps what was written to a file in memory (the page cache) and answers reads of
 * it from there. For a network share that memory can outlive the truth: on the first
 * Raspberry Pi (23 November 2026) a 2.29 GB country file written to a NAS share read back
 * from memory with Geofabrik's MD5, in seven seconds (no share answers that fast), while
 * the copy on the NAS itself had damage in it, found only when the roads were read from
 * it. A check that reads from memory checks nothing about the storage. The same was found
 * of backups on 25 December 2026: three on the owner's NAS were recorded as verified, read
 * back through memory straight after they were written, and were damaged on the share.
 *
 * So a file being checked is opened with O_DIRECT, which has the read go to the storage.
 * O_DIRECT wants reads that start at, and are a whole number of, the disk's blocks, into
 * memory at an address that is a multiple of them: reads here are made in aligned 1 MiB
 * windows of the file, into memory whose aligned start is found by trying (JavaScript
 * cannot ask where a buffer is), and what was asked for is copied out of the window.
 * Where that is still refused, in this order:
 *
 *  1. the file system refuses the flag when the file is opened (EINVAL), or Node has no
 *     O_DIRECT on this system (macOS, Windows): the file is opened as usual;
 *  2. the file system takes the flag but refuses every alignment tried (EINVAL on read):
 *     the file is closed and opened again as usual.
 *
 * Either way the reading says so (`direct` is false), so a check made through it can say it
 * was read through this computer's memory, a weaker check. Node cannot ask the system to
 * drop its memory of a file (posix_fadvise), and closing and opening a file again does not
 * make a CIFS mount read it afresh while it holds a lease, so nothing else is tried.
 */
import fs from "node:fs";

const CHUNK_BYTES = 1024 * 1024;
/** Positions and lengths of direct reads are multiples of this: every block size Linux disks use. */
const ALIGN = 4096;
/** How far apart the starts tried for aligned memory are: what every allocator aligns to at least. */
const ALIGN_STEP = 8;
/** How much of the file one read fetches. */
const WINDOW_BYTES = 1024 * 1024;

/** A file opened for reading, and whether its reads go past the page cache. */
export interface StorageHandle {
  handle: fs.promises.FileHandle;
  direct: boolean;
}

async function openFromStorage(file: string): Promise<StorageHandle> {
  const direct = fs.constants.O_DIRECT;
  if (typeof direct === "number" && direct !== 0) {
    try {
      return { handle: await fs.promises.open(file, fs.constants.O_RDONLY | direct), direct: true };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EINVAL") throw error;
    }
  }
  return { handle: await fs.promises.open(file, "r"), direct: false };
}

/** The seam tests stand in for: a storage whose page cache and contents differ cannot be made on a test machine. */
export const storageRead = { open: openFromStorage };

/**
 * A file read from its storage, at any position, as a file handle is read: what the zip reader and the reader of a
 * protected backup are given. `direct` is true while every read so far has gone past this computer's memory.
 */
export interface StorageFile {
  readonly direct: boolean;
  read(buffer: Buffer, offset: number, length: number, position: number): Promise<{ bytesRead: number }>;
  stat(): Promise<fs.Stats>;
  close(): Promise<void>;
}

interface Window {
  memory: Buffer;
  /** Where in `memory` the aligned start is, once found. */
  shift: number;
  start: number;
  length: number;
  used: number;
}

const isEinval = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "EINVAL";

/**
 * Opens a file to be read from its storage where the system allows it (see the top of this file). Two windows of
 * the file are held, so that a zip's index at the end and its files at the start can be read in turn without
 * fetching either again for every entry: 2 MiB, however large the file.
 */
export async function openStorageFile(file: string): Promise<StorageFile> {
  let { handle, direct } = await storageRead.open(file);
  let closed = false;
  let uses = 0;
  const windows: Window[] = [0, 1].map(() => ({
    memory: Buffer.allocUnsafeSlow(WINDOW_BYTES + ALIGN),
    shift: -1,
    start: 0,
    length: -1,
    used: 0,
  }));

  const asUsual = async () => {
    await handle.close().catch(() => undefined);
    handle = await fs.promises.open(file, "r");
    direct = false;
  };

  /** Reads the aligned window holding `position` into the window used longest ago. */
  async function fill(position: number): Promise<Window> {
    const window = windows[0]!.used <= windows[1]!.used ? windows[0]! : windows[1]!;
    const start = position - (position % ALIGN);
    window.length = -1;
    for (;;) {
      if (!direct) {
        window.shift = 0;
        ({ bytesRead: window.length } = await handle.read(window.memory, 0, WINDOW_BYTES, start));
        break;
      }
      // The aligned start is found once for each window's memory, and kept.
      const shifts = window.shift >= 0 ? [window.shift] : Array.from({ length: ALIGN / ALIGN_STEP }, (_, index) => index * ALIGN_STEP);
      let refused = false;
      for (const shift of shifts) {
        try {
          ({ bytesRead: window.length } = await handle.read(window.memory, shift, WINDOW_BYTES, start));
          window.shift = shift;
          refused = false;
          break;
        } catch (error) {
          if (!isEinval(error)) throw error;
          refused = true;
        }
      }
      if (!refused) break;
      // No alignment is taken (2 above): read as usual, and say so.
      await asUsual();
    }
    window.start = start;
    window.used = ++uses;
    return window;
  }

  return {
    get direct() {
      return direct;
    },
    async read(buffer, offset, length, position) {
      let done = 0;
      while (done < length) {
        const at = position + done;
        let window = windows.find((one) => one.length >= 0 && at >= one.start && at < one.start + one.length);
        if (!window) {
          window = await fill(at);
          if (at >= window.start + window.length) break;
        }
        window.used = ++uses;
        const from = window.shift + (at - window.start);
        // Past the end of a window cut short, the next turn reads on from there, and finds the end of the file.
        done += window.memory.copy(buffer, offset + done, from, Math.min(window.shift + window.length, from + (length - done)));
      }
      return { bytesRead: done };
    },
    stat: () => handle.stat(),
    async close() {
      if (closed) return;
      closed = true;
      await handle.close();
    },
  };
}

/**
 * The file's bytes in order from the first, read from the storage where the system allows it. `onEnd` is told,
 * once the file has been read or the reading stopped, whether every read went past this computer's memory.
 */
export async function* readFromStorage(file: string, signal?: AbortSignal, onEnd?: (direct: boolean) => void): AsyncGenerator<Buffer> {
  const opened = await openStorageFile(file);
  let position = 0;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
      const { bytesRead } = await opened.read(buffer, 0, CHUNK_BYTES, position);
      if (bytesRead === 0) return;
      position += bytesRead;
      yield buffer.subarray(0, bytesRead);
    }
  } finally {
    onEnd?.(opened.direct);
    await opened.close();
  }
}
