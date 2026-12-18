/**
 * Road downloads started by earlier versions (`meta.roads`, installed by the roads module's own installer) are
 * converted or cleared once, on the first start of a version without that installer.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { downloads } from "../src/db/schema.ts";
import { DOWNLOAD_JOB } from "../src/modules/downloads/service.ts";
import { OLD_ROAD_DOWNLOADS_KEY, OLD_ROADS_WORDS } from "../src/modules/roads/old-downloads.ts";
import { createTestApp, queueWaitingJobs, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

type State = "queued" | "running" | "paused" | "verifying" | "completed" | "failed" | "cancelled";

describe("road downloads from earlier versions", () => {
  it("are converted when finished and cleared when not, once, leaving every kept file in place", async () => {
    const dir = tempDir("roads-old-downloads-");
    app = await createTestApp({}, dir, { voacapData: false });
    const locationId = app.ctx.services.storage.getDefault().id;
    const root = app.ctx.services.storage.getDefault().path;
    const put = (relPath: string, bytes = "pbf") => {
      fs.mkdirSync(path.dirname(path.join(root, relPath)), { recursive: true });
      fs.writeFileSync(path.join(root, relPath), bytes);
    };
    const roads = (regionId: string, keepExtract: boolean) => ({
      roads: {
        regionId,
        name: regionId,
        country: null,
        keepExtract,
        sourceUrl: `https://download.geofabrik.de/${regionId}-latest.osm.pbf`,
      },
    });
    const [waitingJob] = queueWaitingJobs(app, DOWNLOAD_JOB, 1);
    let n = 0;
    // A download fetched whole and verified, whose installing then failed: the download manager gives the file its `.part` name back.
    const whole = { totalBytes: 3, receivedBytes: 3, sha256Actual: "a".repeat(64) };
    const row = (
      id: string,
      state: State,
      meta: Record<string, unknown>,
      jobId: string | null = null,
      extra: Record<string, unknown> = {},
    ) => {
      n += 1;
      return {
        ...extra,
        id,
        jobId,
        kind: "dataset" as const,
        title: `Roads ${id}`,
        url: "https://download.geofabrik.de/x.osm.pbf",
        locationId,
        relPath: `collections/roads/${id}.osm.pbf`,
        state,
        meta,
        createdAt: 1_000 + n,
        updatedAt: 1_000 + n,
        finishedAt: state === "completed" || state === "failed" || state === "cancelled" ? 2_000 + n : null,
      };
    };
    app.ctx.db
      .insert(downloads)
      .values([
        // Half way, its job waiting: the job is cancelled and its partial file, Outpost's own, removed.
        row("halfway", "queued", roads("europe/malta", false), waitingJob!),
        row("paused", "paused", roads("europe/andorra", true)),
        // Failed as it was read: the extract was fetched only to be read and deleted, so it goes too.
        row("unread", "failed", roads("europe/monaco", false), null, whole),
        // Failed as it was read, but the person asked to keep the extract: it stays, under its own name.
        row("unreadkept", "failed", roads("europe/liechtenstein", true), null, whole),
        // Failed part-way through fetching, an extract to keep: only a partial file, Outpost's own, so it goes.
        row("brokenkept", "failed", roads("europe/gibraltar", true)),
        row("stopped", "cancelled", roads("europe/san-marino", false)),
        // Cancelled as it was read, an extract to keep: whole and verified at `.part`, so it stays, under its own name.
        row("cancelledkept", "cancelled", roads("europe/vatican", true), null, whole),
        // Finished: its network is installed, and its kept extract is the person's.
        row("done", "completed", { ...roads("europe/luxembourg", true), roadNetworkId: "net-1" }),
        // Not an old road download (Ordnance Survey names say whether they hold roads with a flag): left alone.
        row("other", "failed", { dataset: "os-open-names", roads: true }),
      ])
      .run();
    put("collections/roads/halfway.osm.pbf.part");
    put("collections/roads/paused.osm.pbf.part");
    put("collections/roads/unread.osm.pbf.part");
    // A person's own file under the name the failed extract would have had: never Outpost's to remove.
    put("collections/roads/unread.osm.pbf", "mine");
    put("collections/roads/unreadkept.osm.pbf.part");
    put("collections/roads/brokenkept.osm.pbf.part", "p");
    put("collections/roads/cancelledkept.osm.pbf.part");
    put("collections/roads/stopped.osm.pbf.part");
    put("collections/roads/done.osm.pbf");
    put("collections/roads/other.osm.pbf.part");
    // As an earlier version left it: no record of this clean-up.
    app.ctx.sqlite.prepare("DELETE FROM library_meta WHERE key = ?").run(OLD_ROAD_DOWNLOADS_KEY);
    await app.close();

    app = await createTestApp({}, dir, { voacapData: false });
    const left = app.ctx.db.select().from(downloads).all();
    expect(left.map((download) => download.id).sort()).toEqual(["done", "other"]);
    const done = left.find((download) => download.id === "done")!;
    // Converted: still in the history, as a finished download that no longer claims to be an old-style one.
    expect(done).toMatchObject({ state: "completed", meta: { roadNetworkId: "net-1" } });
    expect(done.meta).not.toHaveProperty("roads");
    expect(app.ctx.jobs.get(waitingJob!)?.state).toBe("cancelled");

    const onDisk = fs.readdirSync(path.join(root, "collections/roads")).sort();
    expect(onDisk).toEqual(["cancelledkept.osm.pbf", "done.osm.pbf", "other.osm.pbf.part", "unread.osm.pbf", "unreadkept.osm.pbf"]);
    expect(fs.readFileSync(path.join(root, "collections/roads/unread.osm.pbf"), "utf8")).toBe("mine");
    expect(fs.readFileSync(path.join(root, "collections/roads/unreadkept.osm.pbf"), "utf8")).toBe("pbf");
    expect(app.ctx.services.roads.list().building).toEqual([]);
    expect(app.ctx.sqlite.prepare("SELECT value FROM library_meta WHERE key = ?").pluck().get(OLD_ROAD_DOWNLOADS_KEY)).toBe("1");

    // Once: a download that looks old-style after this is not looked at again.
    app.ctx.db
      .insert(downloads)
      .values(row("later", "failed", roads("europe/malta", false)))
      .run();
    await app.close();
    app = await createTestApp({}, dir, { voacapData: false });
    expect(
      app.ctx.db
        .select()
        .from(downloads)
        .all()
        .map((download) => download.id)
        .sort(),
    ).toEqual(["done", "later", "other"]);
  });

  it("keeps one on a drive not connected, cancelled and saying what to do, and clears it when the drive is back", async () => {
    const dir = tempDir("roads-old-downloads-usb-");
    app = await createTestApp({}, dir, { voacapData: false });
    const usbPath = path.join(dir, "storage", "usb");
    const unplugged = path.join(dir, "unplugged");
    const usb = await app.ctx.services.storage.add({ name: "USB drive", path: usbPath, kind: "external" });
    const [waitingJob] = queueWaitingJobs(app, DOWNLOAD_JOB, 1);
    app.ctx.db
      .insert(downloads)
      .values({
        id: "away",
        jobId: waitingJob!,
        kind: "dataset",
        title: "Roads away",
        url: "https://download.geofabrik.de/x.osm.pbf",
        locationId: usb.id,
        relPath: "collections/roads/away.osm.pbf",
        state: "paused",
        meta: { roads: { regionId: "europe/malta", name: "Malta", country: "MT", keepExtract: false, sourceUrl: "x" } },
        createdAt: 1_000,
        updatedAt: 1_000,
        finishedAt: null,
      })
      .run();
    fs.mkdirSync(path.join(usbPath, "collections/roads"), { recursive: true });
    fs.writeFileSync(path.join(usbPath, "collections/roads/away.osm.pbf.part"), "partial");
    app.ctx.sqlite.prepare("DELETE FROM library_meta WHERE key = ?").run(OLD_ROAD_DOWNLOADS_KEY);
    await app.close();

    // Unplugged while Outpost was off.
    fs.renameSync(usbPath, unplugged);
    app = await createTestApp({}, dir, { voacapData: false });
    const kept = app.ctx.db.select().from(downloads).where(eq(downloads.id, "away")).get();
    expect(kept).toMatchObject({ state: "cancelled", error: OLD_ROADS_WORDS });
    expect(app.ctx.jobs.get(waitingJob!)?.state).toBe("cancelled");
    expect(app.ctx.sqlite.prepare("SELECT value FROM library_meta WHERE key = ?").pluck().get(OLD_ROAD_DOWNLOADS_KEY)).toBeUndefined();
    expect(fs.existsSync(path.join(unplugged, "collections/roads/away.osm.pbf.part"))).toBe(true);

    // Plugged back in: cleared, partial file and all, and recorded as done.
    fs.renameSync(unplugged, usbPath);
    await app.ctx.services.storage.refresh();
    const deadline = Date.now() + 10_000;
    while (app.ctx.db.select().from(downloads).where(eq(downloads.id, "away")).get() && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 50));
    expect(app.ctx.db.select().from(downloads).where(eq(downloads.id, "away")).get()).toBeUndefined();
    expect(fs.existsSync(path.join(usbPath, "collections/roads/away.osm.pbf.part"))).toBe(false);
    expect(app.ctx.sqlite.prepare("SELECT value FROM library_meta WHERE key = ?").pluck().get(OLD_ROAD_DOWNLOADS_KEY)).toBe("1");
  });

  it("leaves an extract to keep under its partial name, and its record, when a file of the person's has its final name", async () => {
    const dir = tempDir("roads-old-downloads-taken-");
    app = await createTestApp({}, dir, { voacapData: false });
    const locationId = app.ctx.services.storage.getDefault().id;
    const root = app.ctx.services.storage.getDefault().path;
    app.ctx.db
      .insert(downloads)
      .values({
        id: "kept",
        kind: "dataset",
        title: "Roads kept",
        url: "https://download.geofabrik.de/x.osm.pbf",
        locationId,
        relPath: "collections/roads/kept.osm.pbf",
        state: "failed",
        totalBytes: 7,
        receivedBytes: 7,
        sha256Actual: "a".repeat(64),
        meta: { roads: { regionId: "europe/malta", name: "Malta", country: "MT", keepExtract: true, sourceUrl: "x" } },
        createdAt: 1_000,
        updatedAt: 1_000,
        finishedAt: 2_000,
      })
      .run();
    fs.mkdirSync(path.join(root, "collections/roads"), { recursive: true });
    fs.writeFileSync(path.join(root, "collections/roads/kept.osm.pbf.part"), "extract");
    fs.writeFileSync(path.join(root, "collections/roads/kept.osm.pbf"), "mine");
    app.ctx.sqlite.prepare("DELETE FROM library_meta WHERE key = ?").run(OLD_ROAD_DOWNLOADS_KEY);
    await app.close();

    app = await createTestApp({}, dir, { voacapData: false });
    expect(fs.readFileSync(path.join(root, "collections/roads/kept.osm.pbf"), "utf8")).toBe("mine");
    expect(fs.readFileSync(path.join(root, "collections/roads/kept.osm.pbf.part"), "utf8")).toBe("extract");
    const kept = app.ctx.db.select().from(downloads).where(eq(downloads.id, "kept")).get();
    expect(kept?.error).toContain("kept.osm.pbf.part");
    expect(app.ctx.sqlite.prepare("SELECT value FROM library_meta WHERE key = ?").pluck().get(OLD_ROAD_DOWNLOADS_KEY)).toBeUndefined();

    // Looked at again at the next start: the record, which says so already, is not written again.
    app.ctx.sqlite.exec(
      "CREATE TABLE test_writes (n INTEGER); CREATE TRIGGER test_written AFTER UPDATE ON downloads BEGIN INSERT INTO test_writes VALUES (1); END;",
    );
    await app.close();
    app = await createTestApp({}, dir, { voacapData: false });
    expect(app.ctx.sqlite.prepare("SELECT count(*) FROM test_writes").pluck().get()).toBe(0);
    expect(fs.readFileSync(path.join(root, "collections/roads/kept.osm.pbf.part"), "utf8")).toBe("extract");
    app.ctx.sqlite.exec("DROP TRIGGER test_written; DROP TABLE test_writes;");
  });

  it("removes an extract an install stopped part-way left under its own name, only when it is the file Outpost downloaded", async () => {
    const dir = tempDir("roads-old-downloads-midinstall-");
    app = await createTestApp({}, dir, { voacapData: false });
    const locationId = app.ctx.services.storage.getDefault().id;
    const root = app.ctx.services.storage.getDefault().path;
    const extract = Buffer.concat([Buffer.from("an extract, fetched whole"), Buffer.alloc(3 * 1024 * 1024, 5)]);
    const sha256Actual = createHash("sha256").update(extract).digest("hex");
    // Stopped (the power went) while the extract was being read: fetched, verified, given its own name, no `.part`.
    const midInstall = (id: string, keepExtract: boolean, state: State = "running") => ({
      id,
      kind: "dataset" as const,
      title: `Roads ${id}`,
      url: "https://download.geofabrik.de/x.osm.pbf",
      locationId,
      relPath: `collections/roads/${id}.osm.pbf`,
      state,
      totalBytes: extract.length,
      receivedBytes: extract.length,
      sha256Actual,
      meta: { roads: { regionId: `europe/${id}`, name: id, country: null, keepExtract, sourceUrl: "x" } },
      createdAt: 1_000,
      updatedAt: 1_000,
      finishedAt: null,
    });
    const file = (id: string) => path.join(root, `collections/roads/${id}.osm.pbf`);
    fs.mkdirSync(path.join(root, "collections/roads"), { recursive: true });
    // Outpost's own: fetched to be read and deleted, and the very file it downloaded.
    fs.writeFileSync(file("ours"), extract);
    // The same size under that name, but not what was downloaded: someone's own file.
    const theirs = Buffer.alloc(extract.length, 9);
    fs.writeFileSync(file("theirs"), theirs);
    // The person asked to keep this one: it has its own name already, and stays.
    fs.writeFileSync(file("kept"), extract);
    // The very file, but a finished download has that place too: its file is in the library, never touched.
    fs.writeFileSync(file("claimed"), extract);
    app.ctx.db
      .insert(downloads)
      .values([
        midInstall("ours", false),
        midInstall("theirs", false, "verifying"),
        midInstall("kept", true),
        midInstall("claimed", false),
        { ...midInstall("claimed", false, "completed"), id: "newer", meta: {}, finishedAt: 2_000 },
      ])
      .run();
    app.ctx.sqlite.prepare("DELETE FROM library_meta WHERE key = ?").run(OLD_ROAD_DOWNLOADS_KEY);
    await app.close();

    app = await createTestApp({}, dir, { voacapData: false });
    const ids = () =>
      app!.ctx.db
        .select()
        .from(downloads)
        .all()
        .map((download) => download.id)
        .sort();
    // Read as a stream after start-up, not in its way: the records go once each file has been looked at.
    const deadline = Date.now() + 10_000;
    while (ids().length > 1 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
    expect(ids()).toEqual(["newer"]);
    expect(fs.readdirSync(path.join(root, "collections/roads")).sort()).toEqual(["claimed.osm.pbf", "kept.osm.pbf", "theirs.osm.pbf"]);
    expect(fs.readFileSync(file("theirs")).equals(theirs)).toBe(true);
    expect(fs.readFileSync(file("kept")).equals(extract)).toBe(true);
    expect(app.ctx.sqlite.prepare("SELECT value FROM library_meta WHERE key = ?").pluck().get(OLD_ROAD_DOWNLOADS_KEY)).toBe("1");
  });

  it("is recorded as done on a new installation, with nothing to do", async () => {
    app = await createTestApp({}, undefined, { voacapData: false });
    expect(app.ctx.sqlite.prepare("SELECT value FROM library_meta WHERE key = ?").pluck().get(OLD_ROAD_DOWNLOADS_KEY)).toBe("1");
  });
});
