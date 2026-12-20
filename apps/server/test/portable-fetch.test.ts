/**
 * "Also get for this drive": catalogue entries downloaded straight onto a portable drive,
 * never kept at home. A local HTTP fixture stands in for the publishers; nothing here
 * reaches the internet.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fat32CannotHoldWords, fat32MayNotHoldWords } from "@outpost/shared";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PermanentJobError } from "../src/core/jobs.ts";
import { driveCheck, inLibrary, writeFetchRecord } from "../src/modules/portable/fetch.ts";
import { driveFileSystem } from "../src/modules/portable/file-system.ts";
import { cachePath } from "../src/modules/portable/runtimes.ts";
import { type FileServer, startFileServer, waitFor } from "./fixtures/downloads/file-server.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir as sharedTempDir } from "./temp.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const sha = (buffer: Buffer) => createHash("sha256").update(buffer).digest("hex");
/** Bytes no file at home holds: found anywhere in home's data, they were kept there. */
const ZIM = Buffer.concat([Buffer.from("ZIM-QUILLOBRANT-"), Buffer.alloc(300_000, 7)]);
const PDF = Buffer.from("%PDF-1.4 Glimmerstoat field guide\n%%EOF\n");

function bundle(): string {
  const dir = sharedTempDir("outpost-portable-fetch-");
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "server"), { recursive: true });
  fs.writeFileSync(path.join(dir, "server", "outpost.mjs"), "console.log('outpost')\n");
  return dir;
}

function writeCatalogue(app: TestApp, server: FileServer, extra: Array<Record<string, unknown>> = []): void {
  const entry = (id: string, name: string, format: string, file: string, body: Buffer, more: Record<string, unknown> = {}) => ({
    id,
    name,
    description: `${name}, for the drive.`,
    category: format === "zim" ? "medicine" : "survival",
    publisher: "Test publisher",
    language: "en",
    format,
    license: "CC BY-SA 4.0",
    attribution: "Test publisher",
    lastVerified: "2026-11-15",
    source: { type: "http", url: server.url(file), sha256: sha(body), sizeBytes: body.length, version: "2026-11" },
    ...more,
  });
  const dir = path.join(app.dir, "catalog", "manifests");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "test.json"),
    JSON.stringify({
      schemaVersion: 1,
      id: "test",
      name: "Test",
      description: "Test",
      maintainers: ["Tests"],
      downloadHosts: ["127.0.0.1"],
      entries: [
        entry("test.medicine", "Field medicine", "zim", "/zim/medicine_2026-11.zim", ZIM, {
          licenseNote: "Check the publisher's terms before passing it on.",
        }),
        entry("test.guide", "Glimmerstoat guide", "pdf", "/files/guide.pdf", PDF),
        entry("test.home", "Already at home", "pdf", "/files/home.pdf", PDF),
        ...extra,
      ],
    }),
  );
  app.ctx.services.catalog.reload();
}

async function setup() {
  const server = await startFileServer();
  cleanups.push(() => server.close());
  const app = await createTestApp({ OUTPOST_APP_DIR: bundle() });
  cleanups.push(() => app.close());
  for (const platform of ["linux-x64"] as const) {
    const file = cachePath(app.ctx.config.dataDir, process.version, platform);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `runtime for ${platform}`);
  }
  server.routes.set("/zim/medicine_2026-11.zim", { body: ZIM });
  server.routes.set("/files/guide.pdf", { body: PDF });
  writeCatalogue(app, server);
  // One entry is held at home already: the step does not offer it.
  const location = app.ctx.services.storage.getDefault();
  fs.mkdirSync(path.join(location.path, "collections/files"), { recursive: true });
  fs.writeFileSync(path.join(location.path, "collections/files/home.pdf"), "%PDF-1.4 the copy at home\n%%EOF\n");
  await app.ctx.services.collections.create({
    kind: "file",
    title: "Already at home",
    locationId: location.id,
    relPath: "collections/files/home.pdf",
    catalogEntryId: "test.home",
    meta: {},
  });
  const drive = path.join(app.dir, "storage", "usb", "Outpost");
  fs.mkdirSync(path.dirname(drive), { recursive: true });
  return { app, server, drive, location };
}

const request = (drive: string, extra: Record<string, unknown> = {}) => ({
  targetPath: drive,
  platforms: ["linux-x64"],
  collectionIds: [],
  documents: "none",
  fetchEntryIds: ["test.medicine", "test.guide"],
  ...extra,
});

async function build(app: TestApp, body: Record<string, unknown>) {
  const started = await app.api("POST", "/api/portable/build", body);
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  await app.ctx.jobs.whenIdle();
  return (await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job;
}

function filesUnder(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) filesUnder(full, found);
    else if (entry.isFile()) found.push(full);
  }
  return found;
}

function readDrive<T>(drive: string, read: (db: InstanceType<typeof Database>) => T): T {
  const db = new Database(path.join(drive, "data/outpost.db"), { readonly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

describe("getting catalogue items for a drive", () => {
  it("offers what is not at home, grouped as Explore groups it, and plans it without a request to anyone", async () => {
    const { app, server, drive } = await setup();
    const fetchable = (await app.api("GET", "/api/portable/fetchable")).body;
    expect(fetchable.groups.map((group: { label: string }) => group.label)).toEqual([
      "Medicine and first aid",
      "Survival and wilderness skills",
    ]);
    const ids = fetchable.groups.flatMap((group: { entries: Array<{ id: string }> }) => group.entries.map((entry) => entry.id));
    expect(ids).toEqual(["test.medicine", "test.guide"]);
    expect(fetchable.groups[0].entries[0]).toMatchObject({ kind: "reference", sizeBytes: ZIM.length, sizeIsEstimate: false });
    expect(fetchable.notOffered.join(" ")).toMatch(/Street names, nearby places, routes that are not held here/);

    const plan = (await app.api("POST", "/api/portable/plan", request(drive))).body;
    expect(plan.problems).toEqual([]);
    expect(plan.fetch).toEqual([
      expect.objectContaining({ entryId: "test.medicine", bytes: ZIM.length, alreadyOnDrive: false, partialBytes: 0, kind: "reference" }),
      expect.objectContaining({ entryId: "test.guide", bytes: PDF.length, alreadyOnDrive: false, kind: "document" }),
    ]);
    expect(plan.needsConnection).toBe(true);
    expect(plan.bytesToWrite).toBeGreaterThanOrEqual(ZIM.length + PDF.length);
    expect(plan.warnings.join(" ")).toMatch(/without checking licences.*"Field medicine"/);

    const atHome = (await app.api("POST", "/api/portable/plan", request(drive, { fetchEntryIds: ["test.home"] }))).body;
    expect(atHome.problems[0]).toMatch(/already here at home/);
    // Only pressing Write reaches out.
    expect(server.requests).toEqual([]);
  });

  it("puts them on the drive, installed and found there, and leaves home's disk and database as they were", async () => {
    const { app, server, drive, location } = await setup();
    const home = app.ctx.sqlite;
    const count = (sql: string) => (home.prepare(sql).get() as { n: number }).n;
    const before = {
      collections: count("SELECT count(*) AS n FROM collections"),
      entities: count("SELECT count(*) AS n FROM search_entities"),
      cache: count("SELECT count(*) AS n FROM catalog_cache"),
      downloads: count("SELECT count(*) AS n FROM downloads"),
    };

    const job = await build(app, request(drive));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched).toEqual([
      expect.objectContaining({ entryId: "test.medicine", state: "fetched", bytes: ZIM.length }),
      expect.objectContaining({ entryId: "test.guide", state: "fetched", bytes: PDF.length }),
    ]);
    expect(fs.readFileSync(path.join(drive, "library/collections/zim/medicine_2026-11.zim")).equals(ZIM)).toBe(true);
    expect(fs.readFileSync(path.join(drive, "library/collections/files/guide.pdf")).equals(PDF)).toBe(true);
    // No partial file or note is left once each is in place.
    expect(filesUnder(path.join(drive, "library")).filter((file) => /\.(part|fetch\.json)$/.test(file))).toEqual([]);
    expect(server.requests.filter((seen) => seen.path.startsWith("/zim/") || seen.path.startsWith("/files/")).length).toBe(2);

    readDrive(drive, (db) => {
      const rows = db
        .prepare("SELECT catalog_entry_id AS entry, kind, rel_path AS rel, status, meta FROM collections ORDER BY entry")
        .all() as Array<{
        entry: string;
        meta: string;
      }>;
      expect(rows.map((row) => ({ ...row, meta: undefined }))).toEqual([
        { entry: "test.guide", kind: "file", rel: "collections/files/guide.pdf", status: "installed", meta: undefined },
        { entry: "test.medicine", kind: "zim", rel: "collections/zim/medicine_2026-11.zim", status: "installed", meta: undefined },
      ]);
      expect(JSON.parse(rows[1]!.meta)).toMatchObject({ format: "zim", fetchedForDrive: true, licenseNote: expect.any(String) });
      // Its search entry, in the drive's full-text index (beside Explore's own entry for it, which every drive carries).
      expect(
        db
          .prepare(
            `SELECT count(*) AS n FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid JOIN search_entities e ON e.id = c.entity_row_id
             WHERE chunks_fts MATCH 'glimmerstoat' AND e.kind = 'collection'`,
          )
          .get(),
      ).toEqual({ n: 1 });
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
    });

    // Home: no record, no index entry, no cached answer, no file.
    expect({
      collections: count("SELECT count(*) AS n FROM collections"),
      entities: count("SELECT count(*) AS n FROM search_entities"),
      cache: count("SELECT count(*) AS n FROM catalog_cache"),
      downloads: count("SELECT count(*) AS n FROM downloads"),
    }).toEqual(before);
    expect(count("SELECT count(*) AS n FROM search_entities WHERE kind = 'collection' AND title = 'Glimmerstoat guide'")).toBe(0);
    for (const root of [app.ctx.config.dataDir, location.path]) {
      const held = filesUnder(root).filter((file) => {
        const bytes = fs.readFileSync(file).toString("latin1").toLowerCase();
        return bytes.includes("quillobrant") || bytes.includes("glimmerstoat field");
      });
      expect(held, root).toEqual([]);
    }
    const explore = (await app.api("GET", "/api/catalog")).body.entries.find((entry: { id: string }) => entry.id === "test.medicine");
    expect(explore.status).toBe("not_installed");
  });

  it("starts from the drive with them installed and searchable", async () => {
    const { app, drive } = await setup();
    expect((await build(app, request(drive))).state).toBe("succeeded");
    const { buildApp } = await import("../src/app.ts");
    const { loadConfig } = await import("../src/config.ts");
    const portable = await buildApp(
      loadConfig({
        NODE_ENV: "test",
        OUTPOST_PORTABLE: "true",
        OUTPOST_DATA_DIR: path.join(drive, "data"),
        OUTPOST_STORAGE_ROOTS: path.join(drive, "library"),
        OUTPOST_WEB_DIR: path.join(drive, "app/web"),
        OUTPOST_CATALOG_DIR: path.join(app.dir, "catalog"),
        // The test's catalogue is served over plain http from this computer.
        OUTPOST_ALLOW_PRIVATE_DOWNLOADS: "true",
      }),
    );
    await portable.app.ready();
    cleanups.push(() => portable.app.close());
    const inject = async (url: string) => (await portable.app.inject({ method: "GET", url, headers: { host: "localhost" } })).json();
    const collections = (await inject("/api/collections")).collections as Array<{ catalogEntryId: string; locationAvailable: boolean }>;
    expect(collections.map((item) => item.catalogEntryId).sort()).toEqual(["test.guide", "test.medicine"]);
    expect(collections.every((item) => item.locationAvailable)).toBe(true);
    expect((await inject("/api/search?q=medicine")).total).toBeGreaterThan(0);
    // Explore on the drive knows it holds them.
    const entries = (await inject("/api/catalog")).entries as Array<{ id: string; status: string }>;
    expect(entries.find((entry) => entry.id === "test.medicine")?.status).toBe("installed");
  });

  it("reports an item that fails, and finishes a usable drive with the rest", async () => {
    const { app, server, drive } = await setup();
    server.routes.set("/files/guide.pdf", { body: Buffer.from("%PDF-1.4 not what the catalogue said\n") });
    const job = await build(app, request(drive));
    expect(job.state).toBe("succeeded");
    expect(job.result.fetched).toEqual([
      expect.objectContaining({ entryId: "test.medicine", state: "fetched" }),
      expect.objectContaining({ entryId: "test.guide", state: "failed", error: expect.stringMatching(/checksum/) }),
    ]);
    expect(job.progress.message).toMatch(/without Glimmerstoat guide/);
    expect(fs.existsSync(path.join(drive, "outpost-portable.json"))).toBe(true);
    expect(filesUnder(path.join(drive, "library")).filter((file) => file.includes("guide"))).toEqual([]);
    readDrive(drive, (db) => expect(db.prepare("SELECT catalog_entry_id AS e FROM collections").all()).toEqual([{ e: "test.medicine" }]));
    const history = (await app.api("GET", `/api/jobs/${job.id}/detail`)).body;
    expect(JSON.stringify(history)).toMatch(/Could not get Glimmerstoat guide/);
  });

  it("checks the drive's free space and FAT32's file size before it starts", async () => {
    const { app, server, drive } = await setup();
    const huge = 6 * 1024 ** 4;
    writeCatalogue(app, server, [
      {
        id: "test.huge",
        name: "Everything",
        description: "More than any drive holds.",
        category: "reference",
        publisher: "Test publisher",
        language: "en",
        format: "zim",
        license: "CC0",
        attribution: "Test",
        lastVerified: "2026-11-15",
        source: { type: "http", url: server.url("/zim/huge.zim"), sizeBytes: huge },
      },
    ]);
    // Where the drive's format cannot be told (a share, a FUSE volume; anything but FAT32 on Linux), it is a warning.
    const told = vi.spyOn(driveFileSystem, "of").mockResolvedValue(null);
    const tooBig = (await app.api("POST", "/api/portable/plan", request(drive, { fetchEntryIds: ["test.huge"] }))).body;
    expect(tooBig.enoughSpace).toBe(false);
    expect(tooBig.problems).toContain("The drive does not have enough free space for this selection.");
    expect(tooBig.fileSystem).toBeNull();
    // One wording with the wizard's own line for it, quoted as the rest of the app quotes.
    expect(tooBig.warnings).toContain(
      "“Everything” is 4 GB or larger: a drive formatted as FAT32 cannot hold it. exFAT, NTFS, APFS and ext4 can.",
    );
    expect(tooBig.warnings).toContain(fat32MayNotHoldWords(["Everything"]));
    expect((await app.api("POST", "/api/portable/build", request(drive, { fetchEntryIds: ["test.huge"] }))).status).toBe(409);

    // Where it is seen to be a format without the limit (exFAT on a Mac), nothing is said of FAT32.
    told.mockResolvedValue("other");
    const exfat = (await app.api("POST", "/api/portable/plan", request(drive, { fetchEntryIds: ["test.huge"] }))).body;
    expect(exfat.fileSystem).toBe("other");
    expect(exfat.warnings.join(" ")).not.toMatch(/FAT32/);
    expect(exfat.problems).toContain("The drive does not have enough free space for this selection.");
    told.mockRestore();

    // On a FAT32 drive it is said plainly, and refused.
    const statfs = fs.promises.statfs;
    vi.spyOn(fs.promises, "statfs").mockImplementation((async (folder: fs.PathLike) => ({
      ...(await statfs(folder)),
      type: 0x4d44,
    })) as typeof fs.promises.statfs);
    const fat = (await app.api("POST", "/api/portable/plan", request(drive, { fetchEntryIds: ["test.huge", "test.guide"] }))).body;
    expect(fat.fileSystem).toBe("fat");
    expect(fat.problems).toContain(
      "“Everything” is 4 GB or larger, and this drive is formatted as FAT32, which cannot hold a file that large. Untick it, or reformat the drive as exFAT.",
    );
    expect(fat.problems).toContain(fat32CannotHoldWords("Everything", "planning"));
    // No line about FAT32 quotes a name any other way.
    const aboutFat32 = [...fat.problems, ...fat.warnings, ...tooBig.warnings].filter((line: string) => line.includes("FAT32"));
    expect(aboutFat32.join(" ")).not.toMatch(/"Everything"/);
    expect(server.requests).toEqual([]);
  });

  it("never replaces a file already on the drive, and touches nothing outside its own folders", async () => {
    const { app, drive } = await setup();
    expect((await build(app, request(drive, { fetchEntryIds: [] }))).state).toBe("succeeded");
    // A file of the person's own where the download would go, and one beside the drive's folder.
    fs.mkdirSync(path.join(drive, "library/collections/files"), { recursive: true });
    fs.writeFileSync(path.join(drive, "library/collections/files/guide.pdf"), "my own guide");
    fs.writeFileSync(path.join(path.dirname(drive), "notes.txt"), "beside the drive");
    const job = await build(app, request(drive, { fetchEntryIds: ["test.guide"], replaceExisting: true }));
    expect(job.state, job.error).toBe("succeeded");
    expect(fs.readFileSync(path.join(drive, "library/collections/files/guide.pdf"), "utf8")).toBe("my own guide");
    expect(fs.readFileSync(path.join(drive, "library/collections/files/guide_2026-11.pdf")).equals(PDF)).toBe(true);
    expect(fs.readFileSync(path.join(path.dirname(drive), "notes.txt"), "utf8")).toBe("beside the drive");
    readDrive(drive, (db) =>
      expect(db.prepare("SELECT rel_path AS r FROM collections").all()).toEqual([{ r: "collections/files/guide_2026-11.pdf" }]),
    );
  });

  it("can be cancelled, and continues from what is on the drive when written again", async () => {
    const { app, server, drive } = await setup();
    server.routes.set("/zim/medicine_2026-11.zim", { body: ZIM, chunkBytes: 16 * 1024, delayMs: 40 });
    const started = await app.api("POST", "/api/portable/build", request(drive, { fetchEntryIds: ["test.medicine"] }));
    const part = path.join(drive, "library/collections/zim/medicine_2026-11.zim.part");
    await waitFor(() => fs.existsSync(part) && fs.statSync(part).size > 64 * 1024, "part of the download");
    await app.api("POST", `/api/jobs/${started.body.job.id}/cancel`);
    await app.ctx.jobs.whenIdle();
    expect((await app.api("GET", `/api/jobs/${started.body.job.id}`)).body.job.state).toBe("cancelled");
    const kept = fs.statSync(part).size;
    expect(kept).toBeGreaterThan(0);

    const plan = (await app.api("POST", "/api/portable/plan", request(drive, { fetchEntryIds: ["test.medicine"] }))).body;
    expect(plan.fetch[0].partialBytes).toBe(kept);
    server.routes.set("/zim/medicine_2026-11.zim", { body: ZIM });
    const job = await build(app, request(drive, { fetchEntryIds: ["test.medicine"] }));
    expect(job.state, job.error).toBe("succeeded");
    expect(server.requests.at(-1)?.range).toBe(`bytes=${kept}-`);
    expect(fs.readFileSync(path.join(drive, "library/collections/zim/medicine_2026-11.zim")).equals(ZIM)).toBe(true);
  });

  it("can be paused and resumed, continuing the download", async () => {
    const { app, server, drive } = await setup();
    server.routes.set("/zim/medicine_2026-11.zim", { body: ZIM, chunkBytes: 16 * 1024, delayMs: 40 });
    const started = await app.api("POST", "/api/portable/build", request(drive, { fetchEntryIds: ["test.medicine"] }));
    const part = path.join(drive, "library/collections/zim/medicine_2026-11.zim.part");
    await waitFor(() => fs.existsSync(part) && fs.statSync(part).size > 64 * 1024, "part of the download");
    await app.api("POST", `/api/jobs/${started.body.job.id}/pause`);
    await waitFor(() => app.ctx.jobs.get(started.body.job.id)?.state === "paused", "the pause");
    const kept = fs.statSync(part).size;
    server.routes.set("/zim/medicine_2026-11.zim", { body: ZIM });
    expect((await app.api("POST", `/api/jobs/${started.body.job.id}/resume`)).status).toBe(200);
    await waitFor(() => app.ctx.jobs.get(started.body.job.id)?.state === "succeeded", "the write to finish");
    expect(server.requests.at(-1)?.range).toBe(`bytes=${kept}-`);
    expect(fs.readFileSync(path.join(drive, "library/collections/zim/medicine_2026-11.zim")).equals(ZIM)).toBe(true);
  });

  it("says so when the drive is pulled out, and carries on with Try again once it is back", async () => {
    const { app, server, drive } = await setup();
    server.routes.set("/zim/medicine_2026-11.zim", { body: ZIM, chunkBytes: 16 * 1024, delayMs: 40 });
    const started = await app.api("POST", "/api/portable/build", request(drive, { fetchEntryIds: ["test.medicine"] }));
    const part = path.join(drive, "library/collections/zim/medicine_2026-11.zim.part");
    await waitFor(() => fs.existsSync(part) && fs.statSync(part).size > 64 * 1024, "part of the download");
    // Pulled out: the drive's folder is no longer where it was.
    const away = `${drive}-away`;
    fs.renameSync(drive, away);
    await waitFor(() => app.ctx.jobs.get(started.body.job.id)?.state === "failed", "the write to stop");
    const failed = app.ctx.jobs.get(started.body.job.id)!;
    expect(failed.error).toMatch(/The drive was disconnected while it was being written/);
    expect(failed.errorKind).toBe("storage_unavailable");

    fs.renameSync(away, drive);
    const asked = server.requests.length;
    expect((await app.api("POST", `/api/jobs/${started.body.job.id}/resume`)).status).toBe(200);
    await waitFor(() => app.ctx.jobs.get(started.body.job.id)?.state === "succeeded", "the write to finish");
    // What reached the drive before it was pulled is not fetched again.
    expect(server.requests.slice(asked).every((seen) => seen.range !== undefined)).toBe(true);
    expect(fs.readFileSync(path.join(drive, "library/collections/zim/medicine_2026-11.zim")).equals(ZIM)).toBe(true);
  });

  it("pulled out, and an empty folder of the computer's own left at its place by the time it is tried again: writes nothing there", async () => {
    const { app, server, drive } = await setup();
    // The connection drops part-way, so the write is tried again after a pause.
    server.routes.set("/zim/medicine_2026-11.zim", { body: ZIM, dropAfterBytes: 100_000, drops: 1 });
    const started = await app.api("POST", "/api/portable/build", request(drive, { fetchEntryIds: ["test.medicine"] }));
    const id = started.body.job.id as string;
    await waitFor(
      () => (app.ctx.jobs.get(id)?.attempts ?? 0) >= 1 && app.ctx.jobs.get(id)?.state === "queued",
      "a retry to be queued",
      15_000,
    );
    // The host unmounts the drive: what is at its place now is an empty folder on the computer's own disk.
    const away = `${drive}-away`;
    fs.renameSync(drive, away);
    fs.mkdirSync(drive);
    await waitFor(() => app.ctx.jobs.get(id)?.state === "failed", "the retry to be refused", 15_000);
    const failed = app.ctx.jobs.get(id)!;
    expect(failed.error).toMatch(/no longer the drive this write started on/);
    expect(failed.error).toMatch(/Nothing was written there/);
    expect(failed.errorKind).toBe("storage_unavailable");
    expect(fs.readdirSync(drive)).toEqual([]);
  }, 30_000);

  describe("the check, every 64 MB a download streams, that the drive is still the one being written", () => {
    const EVERY = 64 * 1024 * 1024;
    /** A download under way with the check made every 32 KB, so that a file of 300 KB meets it several times. */
    const streaming = async () => {
      const made = await setup();
      expect(driveCheck.everyBytes).toBe(EVERY);
      driveCheck.everyBytes = 32 * 1024;
      cleanups.push(() => {
        driveCheck.everyBytes = EVERY;
      });
      made.server.routes.set("/zim/medicine_2026-11.zim", { body: ZIM, chunkBytes: 16 * 1024, delayMs: 40 });
      const started = await made.app.api("POST", "/api/portable/build", request(made.drive, { fetchEntryIds: ["test.medicine"] }));
      const part = path.join(made.drive, "library/collections/zim/medicine_2026-11.zim.part");
      await waitFor(() => fs.existsSync(part) && fs.statSync(part).size > 64 * 1024, "part of the download");
      const away = `${made.drive}-away`;
      return {
        ...made,
        id: started.body.job.id as string,
        away,
        awayPart: path.join(away, "library/collections/zim/medicine_2026-11.zim.part"),
      };
    };

    it("lets a download through while the drive stays", async () => {
      const { app, drive, id } = await streaming();
      await waitFor(() => app.ctx.jobs.get(id)?.state === "succeeded", "the write to finish", 15_000);
      expect(fs.readFileSync(path.join(drive, "library/collections/zim/medicine_2026-11.zim")).equals(ZIM)).toBe(true);
    });

    it("stops the download when the drive has gone, though the stream could still write the file it has open", async () => {
      const { app, drive, id, away, awayPart } = await streaming();
      // Pulled out. The download's file is still open, so the stream itself would go on to the end.
      fs.renameSync(drive, away);
      await waitFor(() => app.ctx.jobs.get(id)?.state === "failed", "the write to stop", 15_000);
      const failed = app.ctx.jobs.get(id)!;
      expect(failed.error).toMatch(/The drive was disconnected while it was being written/);
      expect(failed.errorKind).toBe("storage_unavailable");
      // Stopped by the check part-way, not after the last byte: what was written is kept, to carry on from.
      const kept = fs.statSync(awayPart).size;
      expect(kept).toBeGreaterThan(64 * 1024);
      expect(kept).toBeLessThan(ZIM.length);
      expect(fs.existsSync(drive)).toBe(false);
    });

    it("stops the download when another folder is at the drive's place, and writes nothing there", async () => {
      const { app, drive, id, away, awayPart } = await streaming();
      // Unmounted under the download: an empty folder of the computer's own is where the drive's folder was.
      fs.renameSync(drive, away);
      fs.mkdirSync(drive);
      await waitFor(() => app.ctx.jobs.get(id)?.state === "failed", "the write to stop", 15_000);
      const failed = app.ctx.jobs.get(id)!;
      expect(failed.error).toMatch(/no longer the drive this write started on/);
      expect(failed.errorKind).toBe("storage_unavailable");
      expect(fs.statSync(awayPart).size).toBeLessThan(ZIM.length);
      expect(fs.readdirSync(drive)).toEqual([]);
    });
  });

  it("refuses to write where the folder is on another drive than the one chosen, and makes no folder", async () => {
    const { app, drive } = await setup();
    // As queued while the drive was there; the folder's place is on another device now.
    const job = app.ctx.jobs.enqueue(
      "portable.build",
      { ...request(drive, { fetchEntryIds: [] }), drive: { dev: "1", marker: null } },
      { title: "Write portable drive", subject: "portable" },
    );
    await app.ctx.jobs.whenIdle();
    const failed = app.ctx.jobs.get(job.id)!;
    expect(failed.state).toBe("failed");
    expect(failed.error).toMatch(/no longer the drive this write started on/);
    expect(fs.existsSync(drive)).toBe(false);
  });

  it("takes a drive's folder that has gone for a drive pulled out, not for a link", async () => {
    const { drive } = await setup();
    const thrown = (() => {
      try {
        inLibrary(path.join(drive, "library"), "collections/files");
      } catch (error) {
        return error as NodeJS.ErrnoException;
      }
    })();
    expect(thrown).toBeDefined();
    expect(thrown).not.toBeInstanceOf(PermanentJobError);
    expect(thrown?.code).toBe("ENOENT");
  });

  it("writes its list of what was got only into a library that is there, never making the folders on the way", async () => {
    const { drive } = await setup();
    // The drive's folder is there, its library not (a mount point left behind, say).
    fs.mkdirSync(drive);
    await expect(writeFetchRecord(path.join(drive, "library"), [])).rejects.toMatchObject({ code: "ENOENT" });
    expect(fs.readdirSync(drive)).toEqual([]);
  });

  describe("swapped for another folder while the write is under way", () => {
    const enqueue = (app: TestApp, body: Record<string, unknown>, drive: { dev: string; marker: string | null }) =>
      app.ctx.jobs.enqueue("portable.build", { ...body, drive }, { title: "Write portable drive", subject: "portable" });
    const devOf = (folder: string) => String(fs.statSync(folder, { bigint: true }).dev);
    /** Runs `swap` once, the first time the write reads the drive's folder (as it looks at what the folder holds). */
    const onFirstLook = (drive: string, swap: () => void) => {
      const readdir = fs.promises.readdir.bind(fs.promises);
      let done = false;
      vi.spyOn(fs.promises, "readdir").mockImplementation((async (folder: fs.PathLike, options?: unknown) => {
        if (!done && folder === drive) {
          done = true;
          swap();
        }
        return readdir(folder, options as never);
      }) as typeof fs.promises.readdir);
    };

    it("a drive with a marker: refuses, writes nothing in the folder now there, and keeps the marker it noted", async () => {
      const { app, drive } = await setup();
      expect((await build(app, request(drive, { fetchEntryIds: [] }))).state).toBe("succeeded");
      const marker = JSON.parse(fs.readFileSync(path.join(drive, "library/.outpost-location.json"), "utf8")).id as string;
      onFirstLook(drive, () => {
        fs.renameSync(drive, `${drive}-away`);
        fs.mkdirSync(drive);
      });
      const job = enqueue(app, request(drive, { fetchEntryIds: ["test.guide"], replaceExisting: true }), { dev: devOf(drive), marker });
      await app.ctx.jobs.whenIdle();
      const done = app.ctx.jobs.get(job.id)!;
      expect(done.state).toBe("failed");
      expect(done.error).toMatch(/no longer the drive this write started on/);
      expect(fs.readdirSync(drive)).toEqual([]);
      expect((done.payload as { drive: { marker: string } }).drive.marker).toBe(marker);
    });

    it("a new drive: refuses when the folder's place is on another device by the time it is written, and makes nothing", async () => {
      const { app, drive } = await setup();
      const dev = devOf(path.dirname(drive));
      // From the first look on, the folder's place is on another device, as an unmounted drive's mount point is.
      const stat = fs.promises.stat.bind(fs.promises);
      let moved = false;
      vi.spyOn(fs.promises, "stat").mockImplementation((async (file: fs.PathLike, options?: { bigint?: boolean }) => {
        const real = await stat(file, options as never);
        if (moved && options?.bigint && String(file).startsWith(path.dirname(drive)))
          return { ...real, dev: (real as unknown as fs.BigIntStats).dev + 1n } as unknown as fs.BigIntStats;
        return real;
      }) as typeof fs.promises.stat);
      onFirstLook(drive, () => {
        moved = true;
      });
      const job = enqueue(app, request(drive, { fetchEntryIds: [] }), { dev, marker: null });
      await app.ctx.jobs.whenIdle();
      const done = app.ctx.jobs.get(job.id)!;
      expect(done.state).toBe("failed");
      expect(done.error).toMatch(/no longer the drive this write started on/);
      expect(fs.existsSync(drive)).toBe(false);
      expect((done.payload as { drive: { marker: string | null } }).drive.marker).toBeNull();
    });

    it("a new drive pulled just before its marker is made: nothing written, nothing noted, and Try again carries on once it is back", async () => {
      const { app, drive } = await setup();
      // The write looks in the folder by its real path: on macOS the temporary folder is reached through a link (/var).
      const realDrive = path.join(fs.realpathSync(path.dirname(drive)), path.basename(drive));
      const readdir = fs.promises.readdir.bind(fs.promises);
      let swapped = false;
      vi.spyOn(fs.promises, "readdir").mockImplementation((async (folder: fs.PathLike, options?: unknown) => {
        // As the write clears its own temporary files, after the folder was found on the right drive.
        if (!swapped && (folder === drive || folder === realDrive) && (new Error().stack ?? "").includes("removeOwnTemporaries")) {
          swapped = true;
          fs.renameSync(drive, `${drive}-away`);
          fs.mkdirSync(drive);
        }
        return readdir(folder, options as never);
      }) as typeof fs.promises.readdir);
      const stat = fs.promises.stat.bind(fs.promises);
      vi.spyOn(fs.promises, "stat").mockImplementation((async (file: fs.PathLike, options?: { bigint?: boolean }) => {
        const real = await stat(file, options as never);
        if (swapped && options?.bigint && [drive, realDrive].some((form) => String(file).startsWith(path.dirname(form))))
          return { ...real, dev: (real as unknown as fs.BigIntStats).dev + 1n } as unknown as fs.BigIntStats;
        return real;
      }) as typeof fs.promises.stat);
      const started = await app.api("POST", "/api/portable/build", request(drive, { fetchEntryIds: [] }));
      await app.ctx.jobs.whenIdle();
      const failed = app.ctx.jobs.get(started.body.job.id)!;
      expect(swapped).toBe(true);
      expect(failed.state).toBe("failed");
      expect(failed.error).toMatch(/no longer the drive this write started on/);
      expect(fs.readdirSync(drive)).toEqual([]);
      expect((failed.payload as { drive: { marker: string | null } }).drive.marker).toBeNull();

      // The drive back in its place: Try again writes it.
      vi.restoreAllMocks();
      fs.rmSync(drive, { recursive: true });
      fs.renameSync(`${drive}-away`, drive);
      expect((await app.api("POST", `/api/jobs/${failed.id}/resume`)).status).toBe(200);
      await app.ctx.jobs.whenIdle();
      expect(app.ctx.jobs.get(failed.id)?.state, app.ctx.jobs.get(failed.id)?.error ?? "").toBe("succeeded");
      expect(fs.existsSync(path.join(drive, "outpost-portable.json"))).toBe(true);
    });

    it("pulled out while the source is asked where a download is: nothing is made or downloaded in the folder left behind", async () => {
      const { app, server, drive } = await setup();
      const catalog = app.ctx.services.catalog;
      const resolve = catalog.resolveForDownload.bind(catalog);
      vi.spyOn(catalog, "resolveForDownload").mockImplementation(async (...args: Parameters<typeof catalog.resolveForDownload>) => {
        const answer = await resolve(...args);
        fs.renameSync(drive, `${drive}-away`);
        fs.mkdirSync(drive);
        return answer;
      });
      const job = await build(app, request(drive, { fetchEntryIds: ["test.guide"] }));
      expect(job.state).toBe("failed");
      expect(job.error).toMatch(/no longer the drive this write started on/);
      expect(fs.readdirSync(drive)).toEqual([]);
      expect(server.requests.filter((seen) => seen.path === "/files/guide.pdf")).toEqual([]);
    });
  });

  it("takes a marker that cannot be read just now for a drive that is busy, not for another drive", async () => {
    const { app, drive } = await setup();
    expect((await build(app, request(drive, { fetchEntryIds: [] }))).state).toBe("succeeded");
    const markerFile = path.join(drive, "library/.outpost-location.json");
    const open = fs.promises.open.bind(fs.promises);
    let failures = 1;
    vi.spyOn(fs.promises, "open").mockImplementation((async (file: fs.PathLike, ...rest: unknown[]) => {
      if (String(file) === markerFile && failures > 0) {
        failures -= 1;
        throw Object.assign(new Error("i/o error"), { code: "EIO" });
      }
      return open(file, ...(rest as []));
    }) as typeof fs.promises.open);
    // Once: read again, and the write goes on.
    expect((await build(app, request(drive, { fetchEntryIds: [], replaceExisting: true }))).state).toBe("succeeded");

    // Every time once the write is queued: stopped, in words, and not as another drive; Try again carries on once it reads.
    const marker = JSON.parse(fs.readFileSync(markerFile, "utf8")).id as string;
    failures = 1000;
    const queued = app.ctx.jobs.enqueue(
      "portable.build",
      {
        ...request(drive, { fetchEntryIds: [], replaceExisting: true }),
        drive: { dev: String(fs.statSync(drive, { bigint: true }).dev), marker },
      },
      { title: "Write portable drive", subject: "portable" },
    );
    await app.ctx.jobs.whenIdle();
    const failed = app.ctx.jobs.get(queued.id)!;
    expect(failed.state).toBe("failed");
    expect(failed.error).toMatch(/could not be read just now/);
    expect(failed.error).not.toMatch(/no longer the drive/);
    failures = 0;
    expect((await app.api("POST", `/api/jobs/${failed.id}/resume`)).status).toBe(200);
    await app.ctx.jobs.whenIdle();
    expect(app.ctx.jobs.get(failed.id)?.state).toBe("succeeded");
  });

  it("knows its drive by the drive's own marker when it comes back under another device number", async () => {
    const { app, drive } = await setup();
    expect((await build(app, request(drive, { fetchEntryIds: [] }))).state).toBe("succeeded");
    const marker = JSON.parse(fs.readFileSync(path.join(drive, "library/.outpost-location.json"), "utf8")).id as string;
    const job = app.ctx.jobs.enqueue(
      "portable.build",
      { ...request(drive, { fetchEntryIds: [], replaceExisting: true }), drive: { dev: "1", marker } },
      { title: "Write portable drive", subject: "portable" },
    );
    await app.ctx.jobs.whenIdle();
    expect(app.ctx.jobs.get(job.id)?.state, app.ctx.jobs.get(job.id)?.error ?? "").toBe("succeeded");
  });

  it("makes only the drive's own folder, never the folders above it", async () => {
    const { app, drive } = await setup();
    const deeper = path.join(path.dirname(drive), "not-there", "Outpost");
    const job = await build(app, request(deeper, { fetchEntryIds: [] }));
    expect(job.state).toBe("failed");
    expect(job.errorKind).toBe("storage_unavailable");
    expect(fs.existsSync(path.dirname(deeper))).toBe(false);
  });

  describe("stopped between putting a download in place and noting it", () => {
    const strand = (server: FileServer, drive: string, body: Buffer) => {
      // As a crash leaves it: the file in place, its note still beside it, and the drive's list without it.
      const library = path.join(drive, "library");
      fs.writeFileSync(path.join(library, ".outpost-fetched.json"), JSON.stringify({ format: "outpost-drive-fetched", items: [] }));
      fs.writeFileSync(path.join(library, "collections/files/guide.pdf"), body);
      fs.writeFileSync(
        path.join(library, "collections/files/guide.pdf.fetch.json"),
        JSON.stringify({
          format: "outpost-drive-fetch",
          entryId: "test.guide",
          url: server.url("/files/guide.pdf"),
          sha256: sha(PDF),
          sizeBytes: PDF.length,
          etag: null,
          lastModified: null,
          meta: {},
        }),
      );
      return server.requests.filter((seen) => seen.path === "/files/guide.pdf").length;
    };

    it("takes the file as fetched when it is whole and matches, without downloading it again", async () => {
      const { app, server, drive } = await setup();
      expect((await build(app, request(drive, { fetchEntryIds: [] }))).state).toBe("succeeded");
      fs.mkdirSync(path.join(drive, "library/collections/files"), { recursive: true });
      const asked = strand(server, drive, PDF);
      const job = await build(app, request(drive, { fetchEntryIds: ["test.guide"], replaceExisting: true }));
      expect(job.state, job.error).toBe("succeeded");
      expect(job.result.fetched).toEqual([expect.objectContaining({ entryId: "test.guide", state: "fetched", bytes: PDF.length })]);
      expect(server.requests.filter((seen) => seen.path === "/files/guide.pdf").length).toBe(asked);
      expect(fs.readdirSync(path.join(drive, "library/collections/files"))).toEqual(["guide.pdf"]);
      readDrive(drive, (db) =>
        expect(db.prepare("SELECT rel_path AS r FROM collections").all()).toEqual([{ r: "collections/files/guide.pdf" }]),
      );
    });

    it("lets a note go whose file does not match, and downloads beside the file without touching it", async () => {
      const { app, server, drive } = await setup();
      expect((await build(app, request(drive, { fetchEntryIds: [] }))).state).toBe("succeeded");
      fs.mkdirSync(path.join(drive, "library/collections/files"), { recursive: true });
      strand(server, drive, Buffer.from("%PDF-1.4 something else, of the same size?\n"));
      const job = await build(app, request(drive, { fetchEntryIds: ["test.guide"], replaceExisting: true }));
      expect(job.state, job.error).toBe("succeeded");
      expect(job.result.fetched).toEqual([expect.objectContaining({ entryId: "test.guide", state: "fetched" })]);
      expect(fs.readFileSync(path.join(drive, "library/collections/files/guide.pdf"), "utf8")).toMatch(/something else/);
      expect(fs.readdirSync(path.join(drive, "library/collections/files")).sort()).toEqual(["guide.pdf", "guide_2026-11.pdf"]);
    });
  });

  it("lists an item once when what was got for the drive is now at home too and copied with the collections", async () => {
    const { app, drive, location } = await setup();
    expect((await build(app, request(drive, { fetchEntryIds: ["test.guide"] }))).state).toBe("succeeded");
    // Downloaded at home since, and ticked under collections, while the drive still lists what it got before.
    fs.writeFileSync(path.join(location.path, "collections/files/guide-home.pdf"), PDF);
    const collection = await app.ctx.services.collections.create({
      kind: "file",
      title: "Glimmerstoat guide",
      locationId: location.id,
      relPath: "collections/files/guide-home.pdf",
      catalogEntryId: "test.guide",
      meta: {},
    });
    const job = await build(app, request(drive, { collectionIds: [collection.id], fetchEntryIds: ["test.guide"], replaceExisting: true }));
    expect(job.state, job.error).toBe("succeeded");
    readDrive(drive, (db) =>
      expect(
        db.prepare("SELECT catalog_entry_id AS e, rel_path AS r FROM collections WHERE catalog_entry_id = 'test.guide'").all(),
      ).toEqual([{ e: "test.guide", r: "collections/files/guide-home.pdf" }]),
    );
  });

  describe("got for the drive before, and now copied from home as well", () => {
    /** The drive holds the guide as fetched; home has since got a file under another name, ticked with the collections. */
    const fetchedThenAtHome = async (atHome: Buffer) => {
      const made = await setup();
      const { app, drive, location } = made;
      expect((await build(app, request(drive, { fetchEntryIds: ["test.guide"] }))).state).toBe("succeeded");
      fs.writeFileSync(path.join(location.path, "collections/files/guide-home.pdf"), atHome);
      const collection = await app.ctx.services.collections.create({
        kind: "file",
        title: "Glimmerstoat guide",
        locationId: location.id,
        relPath: "collections/files/guide-home.pdf",
        catalogEntryId: "test.guide",
        meta: {},
      });
      const again = request(drive, { collectionIds: [collection.id], fetchEntryIds: ["test.guide"], replaceExisting: true });
      const files = () => fs.readdirSync(path.join(drive, "library/collections/files")).sort();
      const listed = async () =>
        (await app.api("GET", `/api/portable/inspect?path=${encodeURIComponent(drive)}`)).body.fetched.map(
          (item: { entryId: string }) => item.entryId,
        );
      return { ...made, again, files, listed };
    };

    it("leaves one file on the drive, not two: the earlier download goes once the same file is there as copied", async () => {
      const { app, drive, again, files, listed } = await fetchedThenAtHome(PDF);
      expect(files()).toEqual(["guide.pdf"]);
      const job = await build(app, again);
      expect(job.state, job.error).toBe("succeeded");
      expect(files()).toEqual(["guide-home.pdf"]);
      expect(fs.readFileSync(path.join(drive, "library/collections/files/guide-home.pdf")).equals(PDF)).toBe(true);
      expect(job.result.duplicatesRemoved).toEqual([{ title: "Glimmerstoat guide", relPath: "collections/files/guide.pdf" }]);
      // No longer on the drive's list of what was got for it: it is a copied collection now.
      expect(await listed()).toEqual([]);
      readDrive(drive, (db) =>
        expect(db.prepare("SELECT rel_path AS r FROM collections WHERE catalog_entry_id = 'test.guide'").all()).toEqual([
          { r: "collections/files/guide-home.pdf" },
        ]),
      );
    });

    it("clears a duplicate an earlier version left, when the drive is written again", async () => {
      const { app, drive, again, files } = await fetchedThenAtHome(PDF);
      // As an earlier version left the drive: both files there, the copy from home up to date.
      fs.copyFileSync(
        path.join(drive, "library/collections/files/guide.pdf"),
        path.join(drive, "library/collections/files/guide-home.pdf"),
      );
      const job = await build(app, again);
      expect(job.state, job.error).toBe("succeeded");
      expect(files()).toEqual(["guide-home.pdf"]);
    });

    it("keeps the earlier download when the file from home is not the same file", async () => {
      const { app, again, files, listed } = await fetchedThenAtHome(Buffer.from("%PDF-1.4 a later edition of the guide\n%%EOF\n"));
      const job = await build(app, again);
      expect(job.state, job.error).toBe("succeeded");
      expect(files()).toEqual(["guide-home.pdf", "guide.pdf"]);
      expect(job.result.duplicatesRemoved).toEqual([]);
      expect(await listed()).toEqual(["test.guide"]);
    });

    it("keeps a file at the earlier download's name that is no longer what was downloaded", async () => {
      const { app, drive, again, files } = await fetchedThenAtHome(PDF);
      // Replaced on the drive since, by a file of the same size: not Outpost's download any more.
      const theirs = Buffer.alloc(PDF.length, "x");
      fs.writeFileSync(path.join(drive, "library/collections/files/guide.pdf"), theirs);
      const job = await build(app, again);
      expect(job.state, job.error).toBe("succeeded");
      expect(files()).toEqual(["guide-home.pdf", "guide.pdf"]);
      expect(fs.readFileSync(path.join(drive, "library/collections/files/guide.pdf")).equals(theirs)).toBe(true);
      expect(job.result.duplicatesRemoved).toEqual([]);
    });

    it("keeps a download the drive's own Outpost has taken into its documents", async () => {
      const { app, drive, again } = await fetchedThenAtHome(PDF);
      // As the drive's Outpost moves a document it adopts: out of collections/files, into documents/<id>/.
      const taken = path.join(drive, "library/documents/doc-on-drive/guide.pdf");
      fs.mkdirSync(path.dirname(taken), { recursive: true });
      fs.renameSync(path.join(drive, "library/collections/files/guide.pdf"), taken);
      const job = await build(app, again);
      expect(job.state, job.error).toBe("succeeded");
      expect(fs.readFileSync(taken).equals(PDF)).toBe(true);
      expect(job.result.duplicatesRemoved).toEqual([]);
    });
  });

  it("tries a dropped connection again, from where it stopped", async () => {
    const { app, server, drive } = await setup();
    server.routes.set("/files/guide.pdf", { body: PDF, dropAfterBytes: 10, drops: 1 });
    const started = await app.api("POST", "/api/portable/build", request(drive, { fetchEntryIds: ["test.guide"] }));
    // The queue tries again after a pause of a few seconds.
    await waitFor(() => app.ctx.jobs.get(started.body.job.id)?.state === "succeeded", "the second attempt", 15_000);
    const job = app.ctx.jobs.get(started.body.job.id)!;
    expect(job.attempts).toBe(2);
    expect(server.requests.filter((seen) => seen.path === "/files/guide.pdf").map((seen) => seen.range)).toEqual([undefined, "bytes=10-"]);
    expect(fs.readFileSync(path.join(drive, "library/collections/files/guide.pdf")).equals(PDF)).toBe(true);
  }, 20_000);

  it("carries on after a restart, from the partial file on the drive", async () => {
    const first = await setup();
    first.server.routes.set("/zim/medicine_2026-11.zim", { body: ZIM, chunkBytes: 16 * 1024, delayMs: 40 });
    await first.app.api("POST", "/api/portable/build", request(first.drive, { fetchEntryIds: ["test.medicine"] }));
    const part = path.join(first.drive, "library/collections/zim/medicine_2026-11.zim.part");
    await waitFor(() => fs.existsSync(part) && fs.statSync(part).size > 64 * 1024, "part of the download");
    // Stopped as the server stops, its folder kept.
    await first.app.app.close();
    cleanups.push(() => fs.rmSync(first.app.dir, { recursive: true, force: true }));
    const kept = fs.statSync(part).size;
    first.server.routes.set("/zim/medicine_2026-11.zim", { body: ZIM });

    const again = await createTestApp({ OUTPOST_APP_DIR: first.app.ctx.config.appBundleDir }, first.app.dir);
    cleanups.push(() => again.close());
    await waitFor(() => fs.existsSync(path.join(first.drive, "outpost-portable.json")), "the drive to be finished");
    await again.ctx.jobs.whenIdle();
    const job = again.ctx.jobs.list({ types: ["portable.build"], limit: 1 })[0]!;
    expect(job.state).toBe("succeeded");
    expect(job.attempts).toBe(1);
    expect(first.server.requests.at(-1)?.range).toBe(`bytes=${kept}-`);
    expect(fs.readFileSync(path.join(first.drive, "library/collections/zim/medicine_2026-11.zim")).equals(ZIM)).toBe(true);
    expect(fs.existsSync(path.join(first.drive, ".outpost-writing.json"))).toBe(false);
  }, 30_000);

  it("says what the catalogue notes about the licence of each item already on the drive", async () => {
    const { app, drive } = await setup();
    expect((await build(app, request(drive))).state).toBe("succeeded");
    const inspect = async () =>
      Object.fromEntries(
        (await app.api("GET", `/api/portable/inspect?path=${encodeURIComponent(drive)}`)).body.fetched.map(
          (item: { entryId: string; licenseNote: string | null }) => [item.entryId, item.licenseNote],
        ),
      );
    // As noted on the drive when each was got: one has a note, the other none.
    expect(await inspect()).toEqual({ "test.medicine": "Check the publisher's terms before passing it on.", "test.guide": null });

    // A drive whose list does not carry the note (it was written before notes were kept there): the catalogue's is said.
    const list = path.join(drive, "library/.outpost-fetched.json");
    const record = JSON.parse(fs.readFileSync(list, "utf8")) as { items: Array<{ meta: Record<string, unknown> }> };
    for (const item of record.items) delete item.meta.licenseNote;
    fs.writeFileSync(list, JSON.stringify(record));
    expect(await inspect()).toEqual({ "test.medicine": "Check the publisher's terms before passing it on.", "test.guide": null });
  });

  it("keeps what it fetched before when the drive is updated, and a merge lists it as downloaded on the drive", async () => {
    const { app, server, drive } = await setup();
    expect((await build(app, request(drive))).state).toBe("succeeded");
    const inspected = (await app.api("GET", `/api/portable/inspect?path=${encodeURIComponent(drive)}`)).body;
    expect(inspected.fetched.map((item: { entryId: string }) => item.entryId).sort()).toEqual(["test.guide", "test.medicine"]);

    const asked = server.requests.length;
    const plan = (await app.api("POST", "/api/portable/plan", request(drive, { replaceExisting: true }))).body;
    expect(plan.fetch.every((item: { alreadyOnDrive: boolean }) => item.alreadyOnDrive)).toBe(true);
    const job = await build(app, request(drive, { replaceExisting: true }));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched.map((item: { state: string }) => item.state)).toEqual(["kept", "kept"]);
    expect(server.requests.length).toBe(asked);
    readDrive(drive, (db) => expect(db.prepare("SELECT count(*) AS n FROM collections").get()).toEqual({ n: 2 }));

    const started = await app.api("POST", "/api/merge", { path: drive });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    await app.ctx.jobs.whenIdle();
    const merge = (await app.api("GET", `/api/merge/${started.body.merge.id}`)).body.merge;
    const downloaded = merge.analysis.items.filter((item: { kind: string }) => item.kind === "collection");
    expect(downloaded.map((item: { title: string; defaultChoice: string }) => [item.title, item.defaultChoice]).sort()).toEqual([
      ["Field medicine", "skip"],
      ["Glimmerstoat guide", "skip"],
    ]);
  });
});

/** A server that answers as it is told, byte for byte: a length it does not keep to, or none at all. */
async function rawServer(answer: (socket: net.Socket) => void) {
  const requests: string[] = [];
  const server = net.createServer((socket) => {
    socket.once("data", (data) => {
      requests.push(data.toString("latin1").split("\r\n")[0] ?? "");
      answer(socket);
    });
    socket.on("error", () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { url: (file: string) => `http://127.0.0.1:${(server.address() as net.AddressInfo).port}${file}`, requests };
}

const entryAt = (id: string, url: string, source: Record<string, unknown> = {}) => ({
  id,
  name: `Entry ${id}`,
  description: "A file from a server that does not keep to the catalogue.",
  category: "survival",
  publisher: "Test publisher",
  language: "en",
  format: "pdf",
  license: "CC0",
  attribution: "Test",
  lastVerified: "2026-11-15",
  source: { type: "http", url, ...source },
});

/** A drive the file system says is FAT32, with room to spare. */
function onFat32(): void {
  const statfs = fs.promises.statfs;
  vi.spyOn(fs.promises, "statfs").mockImplementation((async (folder: fs.PathLike) => ({
    ...(await statfs(folder)),
    type: 0x4d44,
    bavail: 2 ** 28,
    bsize: 4096,
  })) as typeof fs.promises.statfs);
}

describe("what a server cannot do to a drive", () => {
  it("refuses a file declared larger than the catalogue says, before a byte is written, and fetches it once", async () => {
    const { app, server, drive } = await setup();
    server.routes.set("/files/guide.pdf", { body: Buffer.alloc(5 * 1024 * 1024, 1) });
    const part = path.join(drive, "library/collections/files/guide.pdf.part");
    let most = 0;
    const timer = setInterval(() => {
      if (fs.existsSync(part)) most = Math.max(most, fs.statSync(part).size);
    }, 2);
    const job = await build(app, request(drive, { fetchEntryIds: ["test.guide"] }));
    clearInterval(timer);
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched[0]).toMatchObject({ state: "failed", error: expect.stringMatching(/more than this download can be/) });
    expect(most).toBe(0);
    expect(server.requests.filter((seen) => seen.path === "/files/guide.pdf")).toHaveLength(1);
    expect(filesUnder(path.join(drive, "library")).filter((file) => file.includes("guide"))).toEqual([]);
  });

  it("stops a body with no length once it passes the catalogue's size, and leaves nothing of it", async () => {
    const { app, server, drive } = await setup();
    const raw = await rawServer((socket) => {
      socket.write("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n");
      const chunk = Buffer.alloc(64 * 1024, 2);
      for (let n = 0; n < 80; n += 1)
        socket.write(Buffer.concat([Buffer.from(`${chunk.length.toString(16)}\r\n`), chunk, Buffer.from("\r\n")]));
      socket.end("0\r\n\r\n");
    });
    writeCatalogue(app, server, [entryAt("test.endless", raw.url("/endless.pdf"), { sha256: sha(PDF), sizeBytes: PDF.length })]);
    const job = await build(app, request(drive, { fetchEntryIds: ["test.endless"] }));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched[0]).toMatchObject({ state: "failed", error: expect.stringMatching(/more than this download can be/) });
    expect(raw.requests).toHaveLength(1);
    expect(filesUnder(path.join(drive, "library")).filter((file) => file.includes("endless"))).toEqual([]);
  });

  it("holds a file of unknown size to FAT32's limit, by what the server declares", async () => {
    const { app, server, drive } = await setup();
    const raw = await rawServer((socket) => socket.end("HTTP/1.1 200 OK\r\nContent-Length: 5000000000\r\nConnection: close\r\n\r\nxx"));
    writeCatalogue(app, server, [entryAt("test.vast", raw.url("/vast.pdf"))]);
    onFat32();
    const job = await build(app, request(drive, { fetchEntryIds: ["test.vast"] }));
    expect(job.state, job.error).toBe("succeeded");
    expect(job.result.fetched[0]).toMatchObject({
      state: "failed",
      error: fat32CannotHoldWords("Entry test.vast", "writing"),
    });
    expect(job.result.fetched[0].error).toBe(
      "“Entry test.vast” is 4 GB or larger, and this drive is formatted as FAT32, which cannot hold a file that large. Reformat the drive as exFAT to take it.",
    );
    expect(job.result.fetched[0].error).not.toMatch(/not the one expected/);
    expect(filesUnder(path.join(drive, "library")).filter((file) => file.includes("vast"))).toEqual([]);
  });

  it("refuses at Write an item a FAT32 drive cannot hold", async () => {
    const { app, server, drive } = await setup();
    writeCatalogue(app, server, [entryAt("test.huge", server.url("/huge.pdf"), { sizeBytes: 5 * 1024 ** 3 })]);
    onFat32();
    const refused = await app.api("POST", "/api/portable/build", request(drive, { fetchEntryIds: ["test.huge"] }));
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(fat32CannotHoldWords("Entry test.huge", "planning"));
    expect(server.requests).toEqual([]);
  });

  it("says the drive is full in words, is not tried again, and leaves what the drive held as it was", async () => {
    const { app, drive } = await setup();
    expect((await build(app, request(drive, { fetchEntryIds: ["test.guide"] }))).state).toBe("succeeded");
    const before = fs.readFileSync(path.join(drive, "data/outpost.db"));
    vi.spyOn(app.ctx.sqlite, "backup").mockImplementation((async () => {
      throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    }) as unknown as typeof app.ctx.sqlite.backup);
    const job = await build(app, request(drive, { fetchEntryIds: ["test.guide", "test.medicine"], replaceExisting: true }));
    expect(job.state).toBe("failed");
    expect(job.error).toMatch(/^The drive is full/);
    expect(job.errorKind).toBe("insufficient_space");
    expect(job.attempts).toBe(1);
    expect(fs.existsSync(path.join(drive, "data-incoming"))).toBe(false);
    expect(fs.readFileSync(path.join(drive, "data/outpost.db")).equals(before)).toBe(true);
    expect(fs.existsSync(path.join(drive, "outpost-portable.json"))).toBe(true);
  });

  it("follows no link on the drive out of it: no folder made, no file written there", async () => {
    const { app, drive } = await setup();
    expect((await build(app, request(drive, { fetchEntryIds: [] }))).state).toBe("succeeded");
    const outside = path.join(path.dirname(drive), "outside");
    fs.mkdirSync(outside, { recursive: true });
    fs.rmSync(path.join(drive, "library/collections"), { recursive: true, force: true });
    fs.symlinkSync(outside, path.join(drive, "library/collections"));
    const refused = await build(app, request(drive, { fetchEntryIds: ["test.guide"], replaceExisting: true }));
    expect(refused.state, refused.error).toBe("succeeded");
    expect(refused.result.fetched[0]).toMatchObject({ state: "failed", error: expect.stringMatching(/link that leads outside/) });
    expect(fs.readdirSync(outside)).toEqual([]);

    // Links where Outpost's own files go are replaced, never written through.
    fs.rmSync(path.join(drive, "library/collections"));
    const victim = path.join(path.dirname(drive), "victim.txt");
    fs.writeFileSync(victim, "precious");
    for (const name of ["library/.outpost-fetched.json", "library/.outpost-location.json", "README.txt", "Start Outpost.command"]) {
      fs.rmSync(path.join(drive, name), { force: true });
      fs.symlinkSync(victim, path.join(drive, name));
    }
    const job = await build(app, request(drive, { fetchEntryIds: ["test.guide"], replaceExisting: true }));
    expect(job.state, job.error).toBe("succeeded");
    expect(fs.readFileSync(victim, "utf8")).toBe("precious");
    for (const name of ["library/.outpost-fetched.json", "library/.outpost-location.json", "README.txt", "Start Outpost.command"])
      expect(fs.lstatSync(path.join(drive, name)).isFile(), name).toBe(true);
  });

  it("holds a download at home to the catalogue's size the same way", async () => {
    const { app, server, location } = await setup();
    server.routes.set("/files/guide.pdf", { body: Buffer.alloc(5 * 1024 * 1024, 1) });
    const started = await app.api("POST", "/api/catalog/entries/test.guide/download", {});
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    await waitFor(() => app.ctx.services.downloads.get(started.body.download.id)?.state === "failed", "the download to be refused");
    const row = app.ctx.services.downloads.get(started.body.download.id)!;
    expect(row.errorKind).toBe("too_large");
    expect(row.error).toMatch(/more than this download can be/);
    expect(filesUnder(location.path).filter((file) => file.includes("guide"))).toEqual([]);
    expect(server.requests.filter((seen) => seen.path === "/files/guide.pdf")).toHaveLength(1);
  });

  it("fits a long name with its version within what a file system allows", async () => {
    const { fitName } = await import("../src/modules/portable/fetch.ts");
    const name = fitName("é".repeat(200), "_2026-11", ".zim");
    expect(name.endsWith("_2026-11.zim")).toBe(true);
    expect(Buffer.byteLength(`${name}.fetch.json`)).toBeLessThanOrEqual(255);
  });
});
