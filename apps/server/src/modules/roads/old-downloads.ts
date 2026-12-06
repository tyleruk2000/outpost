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

/** Runs before the job runner starts, so no old download is running while it is cleared. */
export async function clearOldRoadDownloads(ctx: AppContext): Promise<{ converted: number; cleared: number }> {
  const { sqlite, db } = ctx;
  if (sqlite.prepare("SELECT 1 FROM library_meta WHERE key = ?").get(OLD_ROAD_DOWNLOADS_KEY)) return { converted: 0, cleared: 0 };
  const markDone = () =>
    sqlite
      .prepare("INSERT INTO library_meta (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'")
      .run(OLD_ROAD_DOWNLOADS_KEY);

  const old = db
    .select()
    .from(downloads)
    .all()
    .filter((row) => oldRoadsOf(row) !== null);
  let converted = 0;
  let cleared = 0;
  for (const row of old) {
    const roads = oldRoadsOf(row)!;
    const name = typeof roads.name === "string" ? roads.name : row.title;
    if (row.state === "completed") {
      const { roads: _old, ...rest } = row.meta as Record<string, unknown>;
      db.update(downloads).set({ meta: rest }).where(eq(downloads.id, row.id)).run();
      converted += 1;
      continue;
    }

    const job = row.jobId ? ctx.jobs.get(row.jobId) : undefined;
    if (job && JOB_ACTIVE.has(job.state)) ctx.jobs.cancel(job.id);
    if (ACTIVE.has(row.state))
      db.update(downloads).set({ state: "cancelled", finishedAt: Date.now() }).where(eq(downloads.id, row.id)).run();

    // An extract fetched only to be read and deleted, whose reading failed: Outpost's own, unless something else names it.
    if (row.state === "failed" && roads.keepExtract === false && ctx.services.storage.isAvailable(row.locationId)) {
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
    cleared += 1;
    ctx.log.info(
      { download: row.id, region: roads.regionId },
      `A road download for ${name} started by an earlier version of Outpost was cleared. Add its routes again under Map data.`,
    );
  }
  markDone();
  return { converted, cleared };
}
