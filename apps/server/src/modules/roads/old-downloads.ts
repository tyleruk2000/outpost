/**
 * Once, for road downloads started by versions before country files (`meta.roads` on a
 * "dataset" download, installed by the roads module's own installer, which is gone). Nothing
 * creates them now; an installation from before may still hold some.
 *
 * - A finished one is converted: its network was built and is listed with the others, so the
 *   download stays in the history, without the `roads` key that marked it old-style.
 * - An unfinished one (waiting, paused, failed or cancelled) is cleared: its task is
 *   cancelled and the record removed with its partial file, both Outpost's own, so that
 *   Retry cannot hand the file to an installer that no longer reads it. Adding the region's
 *   routes again under Map data downloads its country file. Nothing is fetched here.
 *
 * A person's files are never touched. When an installer fails, the download manager gives the
 * file its `.part` name back, so an unfinished old download's file is at `.part`, and a file at
 * the final name is not Outpost's to remove, with one exception below. An extract downloaded
 * whole whose reading then failed is deleted with the record when it had been fetched to be read
 * and deleted (`keepExtract` false); one the person asked to keep is given its final name and
 * stays, or, when a file already has that name, stays at `.part` with its record saying so.
 *
 * The exception: an install stopped part-way (Outpost killed, the power gone) had no chance to
 * give the name back, so the extract is at its final name with no `.part`. Fetched only to be
 * read and deleted, it would stay for ever. It is Outpost's own, and removed, only when its
 * SHA-256, read from the file now, is the one the download manager noted when it verified the
 * download (`sha256Actual`, the manager's own test for a file it put in place), and nothing else
 * in the library has that place. Anything else under that name stays, and the log says that
 * nothing was removed. Extracts are gigabytes: each is read as a stream, after start-up and not
 * in its way, and its record is kept until it has been looked at.
 */
import fs from "node:fs";
import path from "node:path";
import { and, eq, ne } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { placeWithoutReplacing } from "../../core/fs-safe.ts";
import { sha256File } from "../../core/hashing.ts";
import { collections, downloads } from "../../db/schema.ts";
import type { DownloadRow } from "../downloads/types.ts";

/** Said when an extract to keep cannot have its own name because a file is already there. */
const takenWords = (relPath: string) =>
  `This road extract, which you asked to keep, is at ${relPath}.part: a file named ${path.basename(relPath)} is already there, and Outpost will not replace it. Move or rename that file and Outpost gives the extract its name at its next start.`;

/** Whether the download's `.part` file is the whole extract, fetched and verified (the download manager's own test). */
async function isWholeExtract(ctx: AppContext, row: DownloadRow): Promise<boolean> {
  if (row.sha256Actual === null || row.totalBytes === null) return false;
  try {
    const stat = await fs.promises.lstat(await ctx.services.storage.resolveChecked(row.locationId, `${row.relPath}.part`));
    return stat.isFile() && stat.size === row.totalBytes;
  } catch {
    return false;
  }
}

/**
 * Whether an unfinished old download may have left its extract at its final name, to be checked by its SHA-256
 * (`removeOwnExtract`): fetched to be read and deleted, verified, no `.part` beside it, and a regular file (of the
 * download's size, where that is known) at the name, which no other download and no collection has. Cheap: nothing
 * is read.
 */
async function mayHaveLeftExtract(ctx: AppContext, row: DownloadRow, roads: OldRoadsMeta): Promise<boolean> {
  if (roads.keepExtract === true || row.sha256Actual === null) return false;
  try {
    const finalPath = await ctx.services.storage.resolveChecked(row.locationId, row.relPath);
    const partPath = await ctx.services.storage.resolveChecked(row.locationId, `${row.relPath}.part`);
    if (await fs.promises.lstat(partPath).catch(() => undefined)) return false;
    const stat = await fs.promises.lstat(finalPath);
    if (!stat.isFile() || (row.totalBytes !== null && stat.size !== row.totalBytes)) return false;
  } catch {
    return false;
  }
  const at = { locationId: row.locationId, relPath: row.relPath };
  const otherDownload = ctx.db
    .select({ id: downloads.id })
    .from(downloads)
    .where(and(eq(downloads.locationId, at.locationId), eq(downloads.relPath, at.relPath), ne(downloads.id, row.id)))
    .get();
  const collection = ctx.db
    .select({ id: collections.id })
    .from(collections)
    .where(and(eq(collections.locationId, at.locationId), eq(collections.relPath, at.relPath)))
    .get();
  return !otherDownload && !collection;
}

/**
 * Removes the extract an install stopped part-way left at its final name, if it is the file Outpost downloaded: read
 * as a stream, its SHA-256 the one noted when the download was verified. Returns whether it was removed.
 */
async function removeOwnExtract(ctx: AppContext, row: DownloadRow): Promise<boolean> {
  const finalPath = await ctx.services.storage.resolveChecked(row.locationId, row.relPath);
  const before = await fs.promises.lstat(finalPath);
  if (!before.isFile()) return false;
  if ((await sha256File(finalPath, { signal: ctx.stopping, fromStorage: true })) !== row.sha256Actual) return false;
  // Looked at once more by its own name: only the regular file that was read goes.
  const now = await fs.promises.lstat(finalPath);
  if (!now.isFile() || now.ino !== before.ino || now.size !== before.size || now.mtimeMs !== before.mtimeMs) return false;
  await fs.promises.unlink(finalPath);
  return true;
}

/** Old downloads whose extract is being read now, per running Outpost: a second look meanwhile leaves them be. */
const checking = new WeakMap<AppContext, Set<string>>();

/**
 * Looks at each extract an install stopped part-way may have left, one at a time, then removes its record. One that
 * cannot be read now keeps its record, saying what to do, for the next try. Records done once no old download is left.
 */
async function finishMidInstall(ctx: AppContext, rows: DownloadRow[], markDone: () => void): Promise<void> {
  const mine = checking.get(ctx)!;
  for (const row of rows) {
    const named = oldRoadsOf(row)?.name;
    const name = typeof named === "string" ? named : row.title;
    try {
      const removed = await removeOwnExtract(ctx, row);
      await ctx.services.downloads.remove(row.id);
      ctx.log.info(
        { download: row.id, file: row.relPath },
        removed
          ? `A road download for ${name} started by an earlier version of Outpost was cleared, with the extract it had fetched to read (${row.relPath}). Add its routes again under Map data.`
          : `A road download for ${name} started by an earlier version of Outpost was cleared. The file at ${row.relPath} is not the one it downloaded, so nothing was removed. Add its routes again under Map data.`,
      );
    } catch (error) {
      // Outpost stopping ends the reading; the record is kept, and the file is looked at again at the next start.
      if (ctx.stopping.aborted) return;
      ctx.log.warn({ err: error, download: row.id }, "A road download from an earlier version could not be cleared yet");
      ctx.db.update(downloads).set({ error: OLD_ROADS_WORDS }).where(eq(downloads.id, row.id)).run();
    } finally {
      mine.delete(row.id);
    }
  }
  if (!ctx.db.select().from(downloads).all().some(isOldRoadsDownload)) markDone();
}

/** In `library_meta` once done, or once found to have nothing to do. */
export const OLD_ROAD_DOWNLOADS_KEY = "roads.oldDownloadsCleared";

interface OldRoadsMeta {
  regionId?: unknown;
  name?: unknown;
  keepExtract?: unknown;
}

const oldRoadsOf = (row: DownloadRow): OldRoadsMeta | null => {
  const roads = (row.meta as { roads?: unknown }).roads;
  return roads && typeof roads === "object" ? (roads as OldRoadsMeta) : null;
};

const ACTIVE = new Set(["queued", "running", "verifying", "paused"]);
const JOB_ACTIVE = new Set(["queued", "running", "paused"]);

/** A download made the old way: `meta.roads` as an object (Ordnance Survey names carry a `roads` flag, which is not one). */
export const isOldRoadsDownload = (row: DownloadRow) => oldRoadsOf(row) !== null;

/** Said of an old road download that cannot be cleared yet, and by the installer that refuses one should it ever finish. */
export const OLD_ROADS_WORDS =
  "This road download was started by an earlier version of Outpost, which read roads another way. Add the region's routes again under Map data.";

/**
 * Converts or clears each old road download, one at a time and each whole: a download whose
 * clearing fails part-way is left for the next try (its task cancelled first, and its record
 * kept, so it cannot resume), and an installer refuses it should it ever finish (index.ts).
 * One on a drive that is not connected is cancelled and kept, with what to do, and cleared
 * when its drive is seen again (`storage.changed`) or at a later start. Done is recorded only
 * once none is left. Runs before the job runner starts, so no old download is running.
 *
 * One whose install was stopped part-way, and may have left its extract at its final name, is cancelled here and
 * counted as left; its file is read afterwards, without being waited for (`finishing` is for tests), and its record
 * goes then.
 */
export async function clearOldRoadDownloads(
  ctx: AppContext,
): Promise<{ converted: number; cleared: number; left: number; finishing?: Promise<void> }> {
  const { sqlite, db } = ctx;
  if (sqlite.prepare("SELECT 1 FROM library_meta WHERE key = ?").get(OLD_ROAD_DOWNLOADS_KEY)) return { converted: 0, cleared: 0, left: 0 };
  const beingRead = checking.get(ctx) ?? new Set<string>();
  checking.set(ctx, beingRead);
  const midInstall: DownloadRow[] = [];
  const markDone = () =>
    sqlite
      .prepare("INSERT INTO library_meta (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'")
      .run(OLD_ROAD_DOWNLOADS_KEY);

  const old = db.select().from(downloads).all().filter(isOldRoadsDownload);
  let converted = 0;
  let cleared = 0;
  let left = 0;
  for (const row of old) {
    const roads = oldRoadsOf(row)!;
    const name = typeof roads.name === "string" ? roads.name : row.title;
    if (row.state === "completed") {
      const { roads: _old, ...rest } = row.meta as Record<string, unknown>;
      db.update(downloads).set({ meta: rest }).where(eq(downloads.id, row.id)).run();
      converted += 1;
      continue;
    }
    // First of all, it must not go on: its task is cancelled, whatever happens next.
    const job = row.jobId ? ctx.jobs.get(row.jobId) : undefined;
    if (job && JOB_ACTIVE.has(job.state)) ctx.jobs.cancel(job.id);
    if (ACTIVE.has(row.state))
      db.update(downloads).set({ state: "cancelled", finishedAt: Date.now() }).where(eq(downloads.id, row.id)).run();
    if (!ctx.services.storage.isAvailable(row.locationId)) {
      // Its partial file is on a drive not connected now: kept, with what to do, until the drive is seen again.
      db.update(downloads).set({ error: OLD_ROADS_WORDS }).where(eq(downloads.id, row.id)).run();
      left += 1;
      continue;
    }
    if (beingRead.has(row.id)) {
      left += 1;
      continue;
    }
    if (await mayHaveLeftExtract(ctx, row, roads)) {
      // Read after this, as a stream: until then its record stays, cancelled.
      beingRead.add(row.id);
      midInstall.push(row);
      left += 1;
      continue;
    }
    try {
      // An extract fetched whole and verified whose reading then failed or was cancelled has its `.part` name back
      // (the download manager does that when an installer stops). One the person asked to keep is given its own name,
      // never over a file already there; removing the record below then finds no partial file to delete.
      if (roads.keepExtract === true && (await isWholeExtract(ctx, row))) {
        const partPath = await ctx.services.storage.resolveChecked(row.locationId, `${row.relPath}.part`);
        const finalPath = await ctx.services.storage.resolveChecked(row.locationId, row.relPath);
        try {
          await placeWithoutReplacing(partPath, finalPath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          // Something of the person's has the name: both stay, and so does the record, saying where the extract is.
          if (row.error !== takenWords(row.relPath))
            db.update(downloads)
              .set({ error: takenWords(row.relPath) })
              .where(eq(downloads.id, row.id))
              .run();
          left += 1;
          continue;
        }
      }
      // The record, and its partial file when no other download shares it.
      await ctx.services.downloads.remove(row.id);
    } catch (error) {
      ctx.log.warn({ err: error, download: row.id }, "A road download from an earlier version could not be cleared yet");
      db.update(downloads).set({ error: OLD_ROADS_WORDS }).where(eq(downloads.id, row.id)).run();
      left += 1;
      continue;
    }
    cleared += 1;
    ctx.log.info(
      { download: row.id, region: roads.regionId },
      `A road download for ${name} started by an earlier version of Outpost was cleared. Add its routes again under Map data.`,
    );
  }
  if (left === 0) markDone();
  if (midInstall.length === 0) return { converted, cleared, left };
  const finishing = finishMidInstall(ctx, midInstall, markDone).catch((error: unknown) => {
    for (const row of midInstall) beingRead.delete(row.id);
    if (!ctx.stopping.aborted) ctx.log.warn({ err: error }, "Road downloads from an earlier version could not be cleared yet");
  });
  return { converted, cleared, left, finishing };
}
