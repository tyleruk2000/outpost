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
 * A person's files are never touched. An extract downloaded whole whose reading then failed
 * is deleted only when it had been fetched to be read and deleted (`keepExtract` false), and
 * nothing else names that file; one the person asked to keep stays where it is.
 */
import fs from "node:fs";
import { and, eq, ne } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { collections, downloads } from "../../db/schema.ts";
import type { DownloadRow } from "../downloads/types.ts";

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
 */
export async function clearOldRoadDownloads(ctx: AppContext): Promise<{ converted: number; cleared: number; left: number }> {
  const { sqlite, db } = ctx;
  if (sqlite.prepare("SELECT 1 FROM library_meta WHERE key = ?").get(OLD_ROAD_DOWNLOADS_KEY)) return { converted: 0, cleared: 0, left: 0 };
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
    try {
      // An extract fetched only to be read and deleted, whose reading failed: Outpost's own, unless something else names it.
      if (row.state === "failed" && roads.keepExtract === false) {
        const named =
          db
            .select({ id: collections.id })
            .from(collections)
            .where(and(eq(collections.locationId, row.locationId), eq(collections.relPath, row.relPath)))
            .get() ??
          db
            .select({ id: downloads.id })
            .from(downloads)
            .where(and(eq(downloads.locationId, row.locationId), eq(downloads.relPath, row.relPath), ne(downloads.id, row.id)))
            .get();
        if (!named) await fs.promises.rm(await ctx.services.storage.resolveChecked(row.locationId, row.relPath), { force: true });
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
  return { converted, cleared, left };
}
