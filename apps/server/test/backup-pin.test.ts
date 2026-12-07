/**
 * The household PIN and backups. A backup holds everything in the database, and a device
 * that is not unlocked can still read; but the PIN's hash must not travel in a backup, or
 * a 4-digit PIN is found from it in minutes. So a backup file is handed only to an
 * unlocked device while a PIN is set, and no backup holds the PIN or the unlocked
 * devices. Restoring an older backup that holds them keeps the ones in use here.
 */
import fs from "node:fs";
import path from "node:path";
import { ZipArchive } from "archiver";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { entryStream, openBackup } from "../src/modules/backup/archive.ts";
import { BACKUP_FOLDER } from "../src/modules/backup/stored.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const apps: TestApp[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

function cookieFrom(headers: Record<string, unknown>): string {
  const value = /outpost_device=([^;]*)/.exec(String(headers["set-cookie"] ?? ""))?.[1] ?? "";
  return `outpost_device=${value}`;
}

const get = (app: TestApp, url: string, cookie?: string) =>
  app.app.inject({ method: "GET", url, headers: { host: "localhost", ...(cookie ? { cookie } : {}) } });

/** The database inside a backup file, written out to read. */
async function databaseIn(zipFile: string): Promise<string> {
  const { zip } = await openBackup(zipFile);
  const out = path.join(tempDir("backup-pin-"), "outpost.db");
  await new Promise<void>((resolve, reject) => {
    zip.on("error", reject);
    zip.on("end", resolve);
    zip.on("entry", (entry) => {
      if (entry.fileName !== "outpost.db") return zip.readEntry();
      void entryStream(zip, entry).then((stream) => {
        const write = fs.createWriteStream(out);
        stream.pipe(write);
        write.on("close", () => zip.readEntry());
        write.on("error", reject);
      }, reject);
    });
    zip.readEntry();
  });
  zip.close();
  return out;
}

function accessKeysIn(database: string): string[] {
  const db = new Database(database, { readonly: true });
  try {
    return db.prepare("SELECT key FROM settings WHERE key LIKE 'access.%'").pluck().all() as string[];
  } finally {
    db.close();
  }
}

async function withPin(pin = "4821") {
  const app = await createTestApp({}, undefined, { voacapData: false });
  apps.push(app);
  const set = await app.api("POST", "/api/access/pin", { pin });
  expect(set.status).toBe(200);
  const stored = app.ctx.sqlite.prepare("SELECT value FROM settings WHERE key = 'access.pin'").pluck().get() as string;
  return { app, unlocked: cookieFrom(set.headers), hash: (JSON.parse(stored) as { hash: string }).hash };
}

describe("backups and the household PIN", () => {
  it("hands a backup file only to an unlocked device while a PIN is set", async () => {
    const { app, unlocked } = await withPin();
    const guest = await get(app, "/api/backup/download");
    expect(guest.statusCode).toBe(403);
    expect(guest.json().error.code).toBe("locked");
    expect((await get(app, "/api/backup/download", unlocked)).statusCode).toBe(200);
  });

  it("never puts the PIN or the unlocked devices in a backup, not even in its freed space", async () => {
    const { app, unlocked, hash } = await withPin();
    const response = await get(app, "/api/backup/download", unlocked);
    const file = path.join(tempDir("backup-pin-"), "b.zip");
    fs.writeFileSync(file, response.rawPayload);
    const database = await databaseIn(file);
    expect(accessKeysIn(database)).toEqual([]);
    expect(fs.readFileSync(database).includes(hash)).toBe(false);
    // While the PIN is still in force here.
    expect(app.ctx.services.access.pinOn()).toBe(true);
  });

  it("leaves no copy of them in a backup of a database written by an earlier version, whose pages hold old copies", async () => {
    const app = await createTestApp({}, undefined, { voacapData: false });
    apps.push(app);
    const { sqlite } = app.ctx;
    // As every version before this one ran: what is deleted or moved inside a page is left there.
    sqlite.pragma("secure_delete = OFF");
    const set = await app.api("POST", "/api/access/pin", { pin: "4821" });
    const unlocked = cookieFrom(set.headers);
    const headers = { headers: { cookie: unlocked } };
    const stored = JSON.parse(sqlite.prepare("SELECT value FROM settings WHERE key = 'access.pin'").pluck().get() as string) as {
      hash: string;
      salt: string;
    };
    // Ordinary life afterwards: other devices unlock, settings change, the settings table grows and splits.
    for (let index = 0; index < 60; index += 1) {
      if (index % 30 === 29) await app.api("POST", "/api/access/lock-others", {}, headers);
      expect((await app.api("POST", "/api/access/unlock", { pin: "4821" })).status).toBe(200);
    }
    for (let index = 0; index < 30; index += 1) await app.api("PATCH", "/api/settings", { "medical.inSearch": index % 2 === 0 }, headers);
    const put = sqlite.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, 1)");
    for (let index = 0; index < 40; index += 1) put.run(`test.setting${index}`, JSON.stringify({ text: "x".repeat(250 + index) }));
    sqlite.pragma("secure_delete = FAST");

    const response = await get(app, "/api/backup/download", unlocked);
    const file = path.join(tempDir("backup-pin-"), "b.zip");
    fs.writeFileSync(file, response.rawPayload);
    const bytes = fs.readFileSync(await databaseIn(file));
    expect(bytes.includes(stored.hash)).toBe(false);
    expect(bytes.includes(stored.salt)).toBe(false);
  }, 120_000);

  it("keeps them out of the backups kept on a storage location, and hands those only to an unlocked device", async () => {
    const { app, unlocked, hash } = await withPin();
    const nasPath = path.join(app.dir, "storage", "nas");
    const nas = await app.ctx.services.storage.add({ name: "NAS", path: nasPath, kind: "network" });
    const headers = { headers: { cookie: unlocked } };
    expect(
      (await app.api("PATCH", "/api/backup/schedule", { locationId: nas.id, frequency: "daily", time: "03:00" }, headers)).status,
    ).toBe(200);
    expect((await app.api("POST", "/api/backup/run", undefined, headers)).status).toBe(200);
    await app.ctx.jobs.whenIdle();
    const [name] = fs.readdirSync(path.join(nasPath, BACKUP_FOLDER)).filter((each) => each.endsWith(".zip"));
    expect(name).toBeDefined();
    const database = await databaseIn(path.join(nasPath, BACKUP_FOLDER, name!));
    expect(accessKeysIn(database)).toEqual([]);
    expect(fs.readFileSync(database).includes(hash)).toBe(false);

    const url = `/api/backup/stored/${encodeURIComponent(name!)}/download`;
    expect((await get(app, url)).statusCode).toBe(403);
    expect((await get(app, url, unlocked)).statusCode).toBe(200);
  });

  it("restoring an older backup that holds a PIN keeps the one in use here, and its unlocked devices", async () => {
    const { app, unlocked } = await withPin("1357");
    const response = await get(app, "/api/backup/download", unlocked);
    const file = path.join(tempDir("backup-pin-"), "b.zip");
    fs.writeFileSync(file, response.rawPayload);
    const database = await databaseIn(file);
    // As an older Outpost wrote it: the PIN of then, and a device unlocked with it.
    const old = new Database(database);
    old
      .prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('access.pin', ?, 1)")
      .run(JSON.stringify({ salt: "00", hash: "00", setAt: 1 }));
    old.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('access.devices', '[]', 1)").run();
    old.close();
    const archive = new ZipArchive();
    const zipped = path.join(tempDir("backup-pin-"), "old.zip");
    const written = new Promise<void>((resolve, reject) => {
      const out = fs.createWriteStream(zipped);
      out.on("close", () => resolve());
      archive.on("error", reject);
      archive.pipe(out);
    });
    const manifest = JSON.stringify({
      format: "outpost-backup",
      version: 1,
      appVersion: "0.1.0",
      createdAt: new Date().toISOString(),
      migrations: 0,
      includesDocuments: false,
    });
    archive.append(manifest, { name: "manifest.json" });
    archive.file(database, { name: "outpost.db" });
    await archive.finalize();
    await written;

    const dir = tempDir("backup-pin-target-");
    let target = await createTestApp({}, dir, { voacapData: false });
    const here = await target.api("POST", "/api/access/pin", { pin: "2468" });
    const hereDevice = cookieFrom(here.headers);
    const staged = await target.app.inject({
      method: "POST",
      url: "/api/backup/restore",
      headers: { host: "localhost", "x-outpost-request": "1", "content-type": "application/zip", cookie: hereDevice },
      payload: fs.readFileSync(zipped),
    });
    expect(staged.statusCode, staged.body).toBe(200);
    await target.app.close();
    target = await createTestApp({}, dir, { voacapData: false });
    apps.push(target);
    // This machine's PIN and device still work; the backup's are not trusted.
    expect((await target.api("POST", "/api/access/unlock", { pin: "2468" })).status).toBe(200);
    expect((await target.api("GET", "/api/access", undefined, { headers: { cookie: hereDevice } })).body.access.canChange).toBe(true);
    expect((await target.api("POST", "/api/access/unlock", { pin: "1357" })).status).toBe(403);
  });

  it("holds no count of wrong PINs, and a restore neither brings one in nor clears the one here", async () => {
    const dir = tempDir("backup-pin-held-");
    let app = await createTestApp({}, dir, { voacapData: false });
    const unlocked = cookieFrom((await app.api("POST", "/api/access/pin", { pin: "2468" })).headers);
    // Wrong PINs before the backup is made: they must not travel in it.
    for (let i = 0; i < 5; i += 1) await app.api("POST", "/api/access/unlock", { pin: "0000" }, { remoteAddress: "192.168.1.40" });
    const response = await get(app, "/api/backup/download", unlocked);
    expect(response.statusCode).toBe(200);
    const file = path.join(tempDir("backup-pin-"), "b.zip");
    fs.writeFileSync(file, response.rawPayload);
    const names = await entryNames(file);
    expect(names).toContain("outpost.db");
    expect(names.some((name) => name.includes("held-back"))).toBe(false);
    expect(response.rawPayload.includes("192.168.1.40")).toBe(false);
    // Wrong PINs after it was made, from another address: the restore must not clear them.
    for (let i = 0; i < 5; i += 1) await app.api("POST", "/api/access/unlock", { pin: "0000" }, { remoteAddress: "192.168.1.41" });
    const staged = await app.app.inject({
      method: "POST",
      url: "/api/backup/restore",
      headers: { host: "localhost", "x-outpost-request": "1", "content-type": "application/zip", cookie: unlocked },
      payload: fs.readFileSync(file),
    });
    expect(staged.statusCode, staged.body).toBe(200);
    await app.app.close();
    app = await createTestApp({}, dir, { voacapData: false });
    apps.push(app);
    expect((await app.api("POST", "/api/access/unlock", { pin: "2468" }, { remoteAddress: "192.168.1.41" })).status).toBe(429);
    expect((await app.api("POST", "/api/access/unlock", { pin: "2468" }, { remoteAddress: "192.168.1.40" })).status).toBe(429);
    expect((await app.api("POST", "/api/access/unlock", { pin: "2468" }, { remoteAddress: "192.168.1.42" })).status).toBe(200);
  });
});

async function entryNames(zipFile: string): Promise<string[]> {
  const { zip } = await openBackup(zipFile);
  const names: string[] = [];
  await new Promise<void>((resolve, reject) => {
    zip.on("error", reject);
    zip.on("end", resolve);
    zip.on("entry", (entry) => {
      names.push(entry.fileName);
      zip.readEntry();
    });
    zip.readEntry();
  });
  zip.close();
  return names;
}
