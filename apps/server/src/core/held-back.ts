/**
 * Counts of wrong tries kept across a restart (outpost-wkri): wrong household PINs
 * (modules/access) and wrong passwords for a file server (modules/storage/shares). Were
 * they only in memory, a guesser could start them again by restarting Outpost, or by
 * waiting for it to restart.
 *
 * Each is one small JSON file of its own in `<data>/held-back/` (the folder 0700, the
 * file 0600), written whole or not at all as soon as a count changes, so that a crash or a
 * kill keeps what a clean stop would. It is handed to the disk (fsync) at once too, unless
 * it was in the last second, when that waits for the second to be up: a power cut loses
 * at most that second of a burst of tries, and a burst does not cost a disk flush a try. A
 * file, not the database: a backup
 * holds the database and a few named folders, never this one, and a restore replaces the
 * database and those folders only, so a restore neither brings in the counts of the
 * machine the backup was made on nor clears the ones here; a portable drive is made from
 * the database. What is written is what still matters (a count not yet full again, an
 * address that gave the right PIN lately), each kind bounded by the count's own limits,
 * so the file stays small. A file that cannot be read is started again empty, with a
 * warning: only someone who can already write to the data folder could damage it.
 *
 * Changes are written at the end of the current turn of work, once for however many there
 * were, and before anything is waited on: a PIN is taken from its count, and the count is
 * on the disk, before the PIN is checked.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { z } from "zod";
import type { AppContext } from "./context.ts";
import { CREATE_NEW_NO_FOLLOW, readSmallRegularFileSync, writeOwnFileSync } from "./fs-safe.ts";

export const HELD_BACK_FOLDER = "held-back";
/** Far more than the counts' own limits allow; a file larger than this is not Outpost's. */
const MOST_BYTES = 2 * 1024 * 1024;
/** The file is handed to the disk at most this often; changes in between are written at once all the same. */
const SYNC_EVERY_MS = 1000;

/** Writes the file whole under a new name that then takes its place, without waiting for the disk. */
function writeUnsynced(file: string, text: string): void {
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    const fd = fs.openSync(temporary, CREATE_NEW_NO_FOLLOW, 0o600);
    try {
      fs.writeFileSync(fd, text);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

export interface HeldBackFile<T> {
  /** What was kept, or null when there was nothing or it could not be read. */
  readonly restored: T | null;
  /** Says what to write; returns the function to call whenever it has changed. */
  keep(snapshot: () => T): () => void;
}

export function openHeldBackFile<T>(ctx: AppContext, name: string, schema: z.ZodType<T>): HeldBackFile<T> {
  const folder = path.join(ctx.config.dataDir, HELD_BACK_FOLDER);
  const file = path.join(folder, name);

  let restored: T | null = null;
  try {
    const parsed = schema.safeParse(JSON.parse(readSmallRegularFileSync(file, MOST_BYTES).toString("utf8")));
    if (parsed.success) restored = parsed.data;
    else ctx.log.warn({ file }, "the counts of wrong tries could not be read, so they start again");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      ctx.log.warn({ file, err: error }, "the counts of wrong tries could not be read, so they start again");
    }
  }

  return {
    restored,
    keep(snapshot) {
      let due = false;
      let warned = false;
      /** When the file was last handed to the disk (monotonic), and the timer for the next time. */
      let syncedAt = Number.NEGATIVE_INFINITY;
      let later: NodeJS.Timeout | null = null;
      /** Once Outpost has stopped, nothing more is written (its data folder may be on its way out). */
      let closed = false;
      const write = (sync: boolean) => {
        if (!due || closed) return;
        due = false;
        try {
          fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
          const text = JSON.stringify(snapshot());
          if (sync) {
            writeOwnFileSync(file, text, 0o600);
            syncedAt = performance.now();
          } else {
            writeUnsynced(file, text);
          }
          warned = false;
        } catch (error) {
          // The counts still hold in memory; only a restart would forget them.
          if (!warned) ctx.log.warn({ file, err: error }, "the counts of wrong tries could not be written");
          warned = true;
        }
      };
      // Every change is in the file at once, which a crash or a kill keeps. Handing it to the
      // disk as well (fsync, which a power cut needs) takes milliseconds, so that is done at
      // once at most every SYNC_EVERY_MS; a change sooner is handed over when that is up.
      const now = () => {
        const wait = syncedAt + SYNC_EVERY_MS - performance.now();
        if (wait <= 0) return write(true);
        write(false);
        later ??= setTimeout(() => {
          later = null;
          due = true;
          write(true);
        }, wait);
        later.unref();
      };
      ctx.onClose.push(() => {
        if (later) {
          clearTimeout(later);
          later = null;
          due = true;
        }
        write(true);
        closed = true;
      });
      return () => {
        if (due) return;
        due = true;
        queueMicrotask(now);
      };
    },
  };
}
