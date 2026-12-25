/**
 * What the checkpoint worker and the server's thread share (wal-checkpoint.ts): the word, in one Int32 of shared
 * memory, on whether the server holds back its own writes while the worker copies the last of the write-ahead log and
 * starts it again; and how both read the log's length from the wal-index.
 */
import fs from "node:fs";
import os from "node:os";

export const HOLD = {
  /** Nothing asked. */
  none: 0,
  /**
   * The worker asks the server to hold back its writes. Read by the server's thread as held back already, for what can
   * wait (`writesHeldBack`), so that none is started between the worker's copy and the server's answer.
   */
  asked: 1,
  /** The server holds them back: none is under way, and none of its own long work or progress starts until released. */
  held: 2,
  /** The server writes again (the worker finished, failed, or took too long). */
  released: 3,
} as const;

/**
 * The log's pages, and those not yet copied into the database, from the wal-index header (https://sqlite.org/walformat.html:
 * mxFrame at byte 16, nBackfill at byte 96, in the machine's byte order). Null when there is no wal-index to read.
 */
export function logPages(file: string): { pages: number; pending: number } | null {
  let fd: number | undefined;
  try {
    fd = fs.openSync(`${file}-shm`, "r");
    const header = Buffer.alloc(100);
    if (fs.readSync(fd, header, 0, 100, 0) < 100) return null;
    const read = (offset: number) => (os.endianness() === "LE" ? header.readUInt32LE(offset) : header.readUInt32BE(offset));
    const pages = read(16);
    const copied = read(96);
    return { pages, pending: copied <= pages ? pages - copied : pages };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
