import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { ZipArchive } from "archiver";
import { afterEach, describe, expect, it, vi } from "vitest";
import yauzl from "yauzl";
import { loadConfig } from "../src/config.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const apps: TestApp[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

async function download(app: TestApp): Promise<Buffer> {
  const response = await app.app.inject({ method: "GET", url: "/api/backup/download", headers: { host: "localhost" } });
  expect(response.statusCode).toBe(200);
  return response.rawPayload;
}

function restore(app: TestApp, payload: Buffer) {
  return app.app.inject({
    method: "POST",
    url: "/api/backup/restore",
    headers: { host: "localhost", "x-outpost-request": "1", "content-type": "application/zip" },
    payload,
  });
}

async function zipOf(entries: Record<string, string | Buffer>): Promise<Buffer> {
  const file = path.join(tempDir("outpost-zip-"), "x.zip");
  const archive = new ZipArchive();
  const done = new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(file);
    out.on("close", () => resolve());
    archive.on("error", reject);
    archive.pipe(out);
  });
  for (const [name, content] of Object.entries(entries)) archive.append(content, { name });
  await archive.finalize();
  await done;
  return fs.readFileSync(file);
}

/** Every entry of a zip, by name, as bytes. */
function entriesOf(zipped: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    const found = new Map<string, Buffer>();
    yauzl.fromBuffer(zipped, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      zip.on("entry", (entry: yauzl.Entry) => {
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError) return reject(streamError);
          const chunks: Buffer[] = [];
          stream.on("data", (chunk: Buffer) => chunks.push(chunk));
          stream.on("end", () => {
            found.set(entry.fileName, Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      zip.on("end", () => resolve(found));
      zip.on("error", reject);
      zip.readEntry();
    });
  });
}

describe("backup and restore", () => {
  it("restores settings, search entries and attachments into a fresh installation after a restart", async () => {
    const source = await createTestApp();
    apps.push(source);
    await source.api("PATCH", "/api/settings", { "downloads.concurrency": 5 });
    source.ctx.services.search.upsert({
      kind: "note",
      entityId: "n1",
      title: "Tide tables",
      url: "/notes/n1",
      sections: [{ text: "High water at Dover." }],
    });
    const attachment = path.join(source.ctx.config.dataDir, "attachments", "ab", "photo.txt");
    fs.mkdirSync(path.dirname(attachment), { recursive: true });
    fs.writeFileSync(attachment, "a picture, honest");
    const backup = await download(source);

    const dir = tempDir("outpost-restore-");
    let target = await createTestApp({}, dir);
    await target.api("PATCH", "/api/settings", { "downloads.concurrency": 1 });
    const staged = await restore(target, backup);
    expect(staged.statusCode).toBe(200);
    expect(staged.json()).toMatchObject({ staged: true });
    // Nothing changes until the restart.
    expect((await target.api("GET", "/api/settings")).body.settings["downloads.concurrency"]).toBe(1);
    expect((await target.api("GET", "/api/backup/status")).body.restorePending).toBe(true);
    await target.close();

    target = await createTestApp({}, dir);
    apps.push(target);
    expect((await target.api("GET", "/api/settings")).body.settings["downloads.concurrency"]).toBe(5);
    expect((await target.api("GET", "/api/search?q=dover ")).body.total).toBe(1);
    expect(fs.readFileSync(path.join(target.ctx.config.dataDir, "attachments", "ab", "photo.txt"), "utf8")).toBe("a picture, honest");
    const status = (await target.api("GET", "/api/backup/status")).body;
    expect(status.restorePending).toBe(false);
    // The data that was replaced is kept, not deleted.
    expect(status.previousData).toHaveLength(1);
    expect(fs.existsSync(path.join(target.ctx.config.dataDir, status.previousData[0], "outpost.db"))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("refuses files that are not backups and leaves nothing staged", async () => {
    const app = await createTestApp();
    apps.push(app);
    expect((await restore(app, Buffer.from("definitely not a zip"))).statusCode).toBe(400);
    expect((await restore(app, await zipOf({ "readme.txt": "hello" }))).statusCode).toBe(400);
    const noDatabase = await zipOf({
      "manifest.json": JSON.stringify({
        format: "outpost-backup",
        version: 1,
        appVersion: "0.1.0",
        createdAt: "2026-01-01T00:00:00Z",
        migrations: 1,
      }),
    });
    expect((await restore(app, noDatabase)).statusCode).toBe(400);
    const badDatabase = await zipOf({
      "manifest.json": JSON.stringify({
        format: "outpost-backup",
        version: 1,
        appVersion: "0.1.0",
        createdAt: "2026-01-01T00:00:00Z",
        migrations: 1,
      }),
      "outpost.db": "this is not sqlite",
    });
    expect((await restore(app, badDatabase)).statusCode).toBe(400);
    expect(fs.existsSync(path.join(app.ctx.config.dataDir, "restore-pending"))).toBe(false);
  });

  it("cannot be used to write files outside the data directory", async () => {
    const app = await createTestApp();
    apps.push(app);
    const real = await download(app);
    // A hostile archive: a valid backup plus entries aimed elsewhere.
    const tmp = tempDir("outpost-evil-");
    fs.writeFileSync(path.join(tmp, "real.zip"), real);
    const hostile = await zipOf({
      "manifest.json": JSON.stringify({
        format: "outpost-backup",
        version: 1,
        appVersion: "0.1.0",
        createdAt: "2026-01-01T00:00:00Z",
        migrations: 1,
      }),
      "secret.key": "overwritten",
      "elsewhere/passwd": "root::0:0",
      "attachments/ok.txt": "fine",
    });
    await restore(app, hostile);
    const pending = path.join(app.ctx.config.dataDir, "restore-pending");
    expect(fs.existsSync(path.join(pending, "secret.key"))).toBe(false);
    expect(fs.existsSync(path.join(pending, "elsewhere"))).toBe(false);
  });

  it("refuses a backup with a file where a folder it restores should be, and stages nothing", async () => {
    const app = await createTestApp();
    apps.push(app);
    const real = await entriesOf(await download(app));
    for (const folder of ["attachments", "extracted"]) {
      const odd = await zipOf({ "manifest.json": real.get("manifest.json")!, "outpost.db": real.get("outpost.db")!, [folder]: "a file" });
      const answer = await restore(app, odd);
      expect(answer.statusCode, folder).toBe(400);
      expect(answer.json().error.message).toMatch(new RegExp(`a file where the folder "${folder}" should be`));
      expect(fs.existsSync(path.join(app.ctx.config.dataDir, "restore-pending"))).toBe(false);
    }
  });

  it("refuses a restore upload that would fill the disk the database is on, before and while it arrives", async () => {
    const source = await createTestApp();
    apps.push(source);
    const real = await download(source);
    // 512 MB is kept free beside the database; this disk has a few kilobytes more than that.
    const app = await createTestApp({}, undefined, { freeBytes: 512 * 1024 * 1024 + 4096 });
    apps.push(app);
    const pending = path.join(app.ctx.config.dataDir, "restore-pending");
    const declared = await restore(app, real);
    expect(declared.statusCode).toBe(507);
    expect(declared.json().error.message).toMatch(/not enough free space in the data directory to receive that backup/);
    expect(fs.existsSync(path.join(pending, "upload.zip"))).toBe(false);
    // Sent without saying its size: stopped once it passes the room there is.
    const unsized = await app.app.inject({
      method: "POST",
      url: "/api/backup/restore",
      headers: { host: "localhost", "x-outpost-request": "1", "content-type": "application/zip", "transfer-encoding": "chunked" },
      payload: Readable.from([real.subarray(0, 3000), real.subarray(3000)]),
    });
    expect(unsized.statusCode).toBe(507);
    expect(fs.existsSync(path.join(pending, "upload.zip"))).toBe(false);
    // With room, the same file is staged.
    app.setFreeBytes(1e12);
    expect((await restore(app, real)).statusCode).toBe(200);
  });

  it("only restarts itself when something will start it again", async () => {
    const app = await createTestApp();
    apps.push(app);
    expect(app.ctx.config.supervised).toBe(false);
    expect((await app.api("GET", "/api/backup/status")).body.supervised).toBe(false);
    expect((await app.api("POST", "/api/system/restart")).status).toBe(409);
  });

  it("says it can restart itself when started with OUTPOST_SUPERVISED, read once with the rest of the configuration", async () => {
    const app = await createTestApp({ OUTPOST_SUPERVISED: "true" });
    apps.push(app);
    expect(app.ctx.config.supervised).toBe(true);
    expect((await app.api("GET", "/api/backup/status")).body.supervised).toBe(true);
    // Opening the browser is a launcher's wish, off unless asked for.
    expect(app.ctx.config.openBrowser).toBe(false);
    expect(loadConfig({ OUTPOST_OPEN_BROWSER: "true" }).openBrowser).toBe(true);
  });

  it("restarts only when asked from the computer it runs on, and tells another device why and what to do", async () => {
    const lan = { OUTPOST_LAN_ACCESS: "true", OUTPOST_HOST: "0.0.0.0" };
    const phone = { remoteAddress: "192.168.1.20" };
    const app = await createTestApp(lan);
    apps.push(app);

    const refused = await app.api("POST", "/api/system/restart", undefined, phone);
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toBe(
      "Restarting Outpost can only be done on the computer Outpost runs on. Open Outpost there, or start it with OUTPOST_ALLOW_REMOTE_ERASE=true to allow it from other devices.",
    );
    // A proxy on this computer makes every request look local; a forwarded request is not trusted.
    const proxied = await app.api("POST", "/api/system/restart", undefined, { headers: { "x-forwarded-for": "192.168.1.20" } });
    expect(proxied.status).toBe(403);

    // At the computer itself the request gets as far as the question of whether anything would start it again.
    expect((await app.api("POST", "/api/system/restart")).status).toBe(409);

    // Whoever starts Outpost can allow it from every device, with the option that allows restoring from them.
    const open = await createTestApp({ ...lan, OUTPOST_ALLOW_REMOTE_ERASE: "true" });
    apps.push(open);
    expect((await open.api("POST", "/api/system/restart", undefined, phone)).status).toBe(409);
  });
});

describe("a backup saved from Settings", () => {
  it("is recorded once it has been sent, with its file name and size", async () => {
    const app = await createTestApp({}, undefined, { voacapData: false });
    apps.push(app);
    expect((await app.api("GET", "/api/backup/status")).body.lastDownload).toBeNull();
    const response = await app.app.inject({ method: "GET", url: "/api/backup/download", headers: { host: "localhost" } });
    const name = /filename="([^"]+)"/.exec(String(response.headers["content-disposition"]))![1];
    const { lastDownload } = (await app.api("GET", "/api/backup/status")).body;
    expect(lastDownload).toEqual({ at: expect.any(Number), name, bytes: response.rawPayload.length });
  });

  it("is written once, when the file has gone, so nothing is left to write after the server stops", async () => {
    const app = await createTestApp({}, undefined, { voacapData: false });
    apps.push(app);
    const writes: string[] = [];
    const prepare = app.ctx.sqlite.prepare.bind(app.ctx.sqlite);
    vi.spyOn(app.ctx.sqlite, "prepare").mockImplementation(((sql: string) => {
      if (/INSERT INTO library_meta/.test(sql)) writes.push(sql);
      return prepare(sql);
    }) as typeof app.ctx.sqlite.prepare);
    const response = await app.app.inject({ method: "GET", url: "/api/backup/download", headers: { host: "localhost" } });
    expect(response.statusCode).toBe(200);
    // A response may say "finished" more than once (the test server's stand-in does, the
    // second time a moment later); the record is made on the first, so nothing is left to
    // write into the database after the server has closed it.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(writes).toHaveLength(1);
  });
});
