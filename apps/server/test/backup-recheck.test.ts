/**
 * Backups on a network share checked from the share itself (outpost-ayh8).
 *
 * On the owner's Raspberry Pi (25 December 2026) three backups recorded as verified were damaged on the NAS: the
 * check read each back straight after it was written, and Linux answered those reads from its memory of the file,
 * which held the right bytes, while the share kept a run of zeros ending on a 16 KiB boundary. A test machine
 * cannot make a share whose contents and page cache differ, so the storage is stood in for where the reads that go
 * past memory are made (`storageRead.open` in core/storage-read.ts): an ordinary read gives the file as written,
 * a read "from the storage" gives what the share kept.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { BackupRecheckResult, BackupSchedule, StoredBackup } from "@outpost/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JobRow } from "../src/core/jobs.ts";
import { storageRead } from "../src/core/storage-read.ts";
import { verifyBackupFile } from "../src/modules/backup/archive.ts";
import {
  BACKUP_FOLDER,
  backupFileName,
  failedRecordName,
  recheckRecordName,
  recordName,
  retentionPlan,
} from "../src/modules/backup/stored.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const apps: TestApp[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const app of apps.splice(0)) await app.close();
});

const MINUTE = 60_000;
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, 16 + day, hours, minutes, 0).getTime();
/** Hours after the schedule was chosen, all before the first scheduled backup is due: only the backups made here are made. */
const hour = (n: number) => at(0, 10 + n);

interface World {
  app: TestApp;
  nas: { id: string; path: string; name: string };
  folder: string;
  clock: { now: number };
  stored(): Promise<StoredBackup[]>;
  schedule(): Promise<BackupSchedule>;
}

async function world(kind: "network" | "external" = "network"): Promise<World> {
  const app = await createTestApp();
  apps.push(app);
  const { storage, backups } = app.ctx.services;
  const nas = await storage.add({ name: "NAS", path: path.join(app.dir, "storage", "nas"), kind });
  const clock = { now: at(0, 10) };
  backups.setClock(() => clock.now);
  await app.api("PATCH", "/api/backup/schedule", { locationId: nas.id, frequency: "daily", time: "03:00" });
  // Something larger than the database, as a household's attachments are: the damage lands inside it.
  const attachments = path.join(app.ctx.config.dataDir, "attachments", "big");
  fs.mkdirSync(attachments, { recursive: true });
  fs.writeFileSync(path.join(attachments, "noise.bin"), randomBytes(600_000));
  return {
    app,
    nas,
    folder: path.join(nas.path, BACKUP_FOLDER),
    clock,
    stored: async () => (await app.api("GET", "/api/backup/stored")).body.backups,
    schedule: async () => (await app.api("GET", "/api/backup/schedule")).body,
  };
}

async function backUpNow(w: World, time: number): Promise<JobRow> {
  w.clock.now = time;
  const started = await w.app.api("POST", "/api/backup/run");
  expect(started.status).toBe(200);
  await w.app.ctx.jobs.whenIdle();
  return w.app.ctx.jobs.get(started.body.job.id)!;
}

/** What a CIFS share on a 16 KiB-page Pi kept: the file with one run of zeros ending on a 16 KiB boundary. */
function asTheShareKeptIt(bytes: Buffer): Buffer {
  const kept = Buffer.from(bytes);
  const end = Math.floor(kept.length / 2 / 16_384) * 16_384;
  kept.fill(0, end - 7_246, end);
  return kept;
}

/**
 * Stands in for the storage: a read past memory of a file `damaged` picks is given what the share kept, every other
 * read the file as it is. Reads past memory are said to have been made (direct), as on the Pi with O_DIRECT.
 */
function shareKeeps(damaged: (file: string) => boolean): string[] {
  const work = tempDir("outpost-share-kept-");
  const read: string[] = [];
  const open = storageRead.open;
  let count = 0;
  vi.spyOn(storageRead, "open").mockImplementation(async (file: string) => {
    read.push(file);
    if (!damaged(file)) return { ...(await open(file)), direct: true };
    count += 1;
    const kept = path.join(work, `kept-${count}`);
    fs.writeFileSync(kept, asTheShareKeptIt(fs.readFileSync(file)));
    return { handle: await fs.promises.open(kept, "r"), direct: true };
  });
  return read;
}

const sha = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const snapshot = (folder: string) => Object.fromEntries(fs.readdirSync(folder).map((name) => [name, sha(path.join(folder, name))]));

/** Rewrites a backup's record as records were written before 25 December 2026: without saying how the check read it. */
function asRecordedTheOldWay(folder: string, name: string): void {
  const file = path.join(folder, recordName(name));
  const record = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  delete record.readFrom;
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
}

async function recheck(w: World, body?: Record<string, unknown>): Promise<{ job: JobRow; result: BackupRecheckResult }> {
  const started = await w.app.api("POST", "/api/backup/stored/recheck", body);
  expect(started.status).toBe(200);
  await w.app.ctx.jobs.whenIdle();
  const job = w.app.ctx.jobs.get(started.body.job.id)!;
  return { job, result: (await w.schedule()).recheck! };
}

describe("the check after a backup is written", () => {
  it("reads the backup from the share itself, so one the share kept damaged is recorded as failed, not verified", async () => {
    const w = await world();
    const read = shareKeeps((file) => file.includes(BACKUP_FOLDER));
    const job = await backUpNow(w, hour(1));
    expect(job.state).toBe("failed");
    expect(job.error).toMatch(/was written to "NAS" but did not read back correctly/);
    // The check read the file from the storage, under its temporary name.
    expect(read.some((file) => file.endsWith(".zip.part"))).toBe(true);

    const [listed] = await w.stored();
    expect(listed).toMatchObject({ check: "unverified", readFrom: null });
    expect(fs.existsSync(path.join(w.folder, recordName(listed!.name)))).toBe(false);
    expect(fs.existsSync(path.join(w.folder, failedRecordName(listed!.name)))).toBe(true);
    expect((await w.schedule()).lastBackupAt).toBeNull();

    // Read through memory, as every check was until now, the same file passes: the check that was fooled on the Pi.
    vi.restoreAllMocks();
    const work = tempDir("outpost-verify-");
    await expect(verifyBackupFile(path.join(w.folder, listed!.name), work)).resolves.toMatchObject({ readFrom: "memory" });
    fs.rmSync(work, { recursive: true, force: true });
  });

  it("records how it read the backup, and lists one read through memory as a weaker check", async () => {
    const w = await world();
    shareKeeps(() => false);
    expect((await backUpNow(w, hour(1))).state).toBe("succeeded");
    const [fromShare] = await w.stored();
    expect(fromShare).toMatchObject({ check: "verified", readFrom: "storage", verifiedBefore: null, problem: null });
    const record = JSON.parse(fs.readFileSync(path.join(w.folder, recordName(fromShare!.name)), "utf8"));
    expect(record).toMatchObject({ format: "outpost-backup-check", version: 1, readFrom: "storage" });

    // A system that cannot read past its memory (macOS; a file system that refuses O_DIRECT): verified, and said so.
    vi.restoreAllMocks();
    const open = storageRead.open;
    vi.spyOn(storageRead, "open").mockImplementation(async (file: string) => ({ ...(await open(file)), direct: false }));
    expect((await backUpNow(w, hour(2))).state).toBe("succeeded");
    expect((await w.stored())[0]).toMatchObject({ check: "verified", readFrom: "memory" });
    // A record from before 25 December says nothing of how it was read: it was read through memory.
    asRecordedTheOldWay(w.folder, fromShare!.name);
    expect((await w.stored()).find((backup) => backup.name === fromShare!.name)).toMatchObject({ check: "verified", readFrom: "memory" });
  });
});

describe("checking stored backups again", () => {
  /** Three backups recorded verified the old way, the middle one damaged on the share. */
  async function threeOldBackups() {
    const w = await world();
    for (const day of [1, 2, 3]) expect((await backUpNow(w, hour(day))).state).toBe("succeeded");
    const names = (await w.stored()).map((backup) => backup.name).reverse();
    for (const name of names) asRecordedTheOldWay(w.folder, name);
    const damaged = names[1]!;
    return { w, names, damaged };
  }

  it("finds a backup recorded as verified that the share kept damaged, and records it beside it, changing nothing else", async () => {
    const { w, names, damaged } = await threeOldBackups();
    const before = snapshot(w.folder);
    const verifiedAt = JSON.parse(fs.readFileSync(path.join(w.folder, recordName(damaged)), "utf8")).checkedAt as number;
    shareKeeps((file) => file.endsWith(damaged));

    const { job, result } = await recheck(w);
    expect(job.state).toBe("succeeded");
    expect(result).toMatchObject({
      automatic: false,
      scope: "own",
      locationName: "NAS",
      checked: 3,
      verified: 2,
      damaged: 1,
      damagedThatWereVerified: 1,
      readThroughMemory: 0,
      passedOver: [],
      stopped: null,
      others: [],
    });

    const listed = await w.stored();
    const found = listed.find((backup) => backup.name === damaged)!;
    expect(found).toMatchObject({ check: "damaged", readFrom: "storage", verifiedBefore: verifiedAt });
    expect(found.checkedAt).toBeGreaterThan(verifiedAt);
    expect(found.problem).toMatch(/checksum|could not be read back/);
    for (const name of names.filter((name) => name !== damaged)) {
      expect(listed.find((backup) => backup.name === name)).toMatchObject({ check: "verified", readFrom: "storage" });
    }
    // Not counted as a backup.
    expect((await w.schedule()).kept).toMatchObject({ verified: 2 });

    // Every file that was there is there, byte for byte; beside each backup one record has been added.
    const after = snapshot(w.folder);
    for (const [name, hash] of Object.entries(before)) expect(after[name], name).toBe(hash);
    expect(Object.keys(after).sort()).toEqual([...Object.keys(before), ...names.map(recheckRecordName)].sort());
    const record = JSON.parse(fs.readFileSync(path.join(w.folder, recheckRecordName(damaged)), "utf8"));
    expect(record).toMatchObject({
      format: "outpost-backup-recheck",
      version: 1,
      file: damaged,
      bytes: fs.statSync(path.join(w.folder, damaged)).size,
      checks: [{ result: "damaged", readFrom: "storage", entries: null, appVersion: "0.1.0" }],
    });
    expect(record.checks[0].libraryId).toEqual(expect.any(String));

    // Checked again later, the share now reading whole: the earlier finding is kept under the new one.
    vi.restoreAllMocks();
    shareKeeps(() => false);
    await recheck(w);
    const again = JSON.parse(fs.readFileSync(path.join(w.folder, recheckRecordName(damaged)), "utf8"));
    expect(again.checks.map((check: { result: string }) => check.result)).toEqual(["verified", "damaged"]);
    expect((await w.stored()).find((backup) => backup.name === damaged)).toMatchObject({ check: "verified", readFrom: "storage" });
  });

  it("never deletes a backup found damaged to keep fewer, and does not count it as the newest verified one", async () => {
    const { w, names, damaged } = await threeOldBackups();
    shareKeeps((file) => file.endsWith(names[2]!) || file.endsWith(damaged));
    await recheck(w);
    vi.restoreAllMocks();
    shareKeeps(() => false);
    // Keep one of each: the next backup is the one kept, the oldest goes, and the two found damaged stay.
    await w.app.api("PATCH", "/api/backup/schedule", { keep: 1 });
    expect((await backUpNow(w, hour(4))).state).toBe("succeeded");
    const listed = await w.stored();
    expect(listed.map((backup) => [backup.createdAt, backup.check])).toEqual([
      [hour(4), "verified"],
      [hour(3), "damaged"],
      [hour(2), "damaged"],
    ]);
    expect(fs.existsSync(path.join(w.folder, names[0]!))).toBe(false);

    const backup = (day: number, check: StoredBackup["check"]): StoredBackup => ({
      name: backupFileName(at(day, 3), "scheduled"),
      kind: "scheduled",
      createdAt: at(day, 3),
      sizeBytes: 1,
      appVersion: "0.1.0",
      check,
      checkedAt: null,
      readFrom: null,
      verifiedBefore: null,
      problem: null,
      protected: false,
      currentPassphrase: null,
      madeBy: "this",
    });
    // The newest is found damaged: the newest verified one is the one before it, and it stays.
    expect(retentionPlan([backup(5, "damaged"), backup(4, "verified"), backup(3, "verified")], "scheduled", 1)).toEqual([
      backupFileName(at(3, 3), "scheduled"),
    ]);
    // Only one verified, and the rest damaged: nothing goes.
    expect(retentionPlan([backup(5, "verified"), backup(4, "damaged"), backup(3, "damaged")], "scheduled", 1)).toEqual([]);
    expect(retentionPlan([backup(5, "damaged"), backup(4, "damaged")], "scheduled", 1)).toEqual([]);
  });

  it("stops, keeping what it found, when the share goes away part-way", async () => {
    const { w, names } = await threeOldBackups();
    const unplugged = path.join(w.app.dir, "unplugged");
    const open = storageRead.open;
    let opens = 0;
    vi.spyOn(storageRead, "open").mockImplementation(async (file: string) => {
      // The share is unmounted once the first backup has been read: the folder it was mounted on is left, empty.
      opens += 1;
      if (opens === 2) {
        fs.renameSync(w.nas.path, unplugged);
        fs.mkdirSync(w.nas.path);
      }
      return { ...(await open(file)), direct: true };
    });
    const { job, result } = await recheck(w);
    expect(job.state).toBe("succeeded");
    expect(result.checked).toBe(1);
    expect(result.stopped).toMatch(/"NAS" was disconnected part-way, so 2 of 3 were not checked/);
    // Nothing was written into the empty folder the share was mounted on.
    expect(fs.readdirSync(w.nas.path)).toEqual([]);
    fs.rmdirSync(w.nas.path);
    fs.renameSync(unplugged, w.nas.path);
    expect(fs.existsSync(path.join(w.folder, recheckRecordName(names[0]!)))).toBe(true);
    expect(fs.existsSync(path.join(w.folder, recheckRecordName(names[1]!)))).toBe(false);
  });

  it("passes over a protected backup without its passphrase, and checks it with one", async () => {
    const w = await world();
    w.app.ctx.services.backups.setPassphraseCost(15);
    expect((await w.app.api("PUT", "/api/backup/protection", { passphrase: "correct horse battery staple" })).status).toBe(200);
    shareKeeps(() => false);
    expect((await backUpNow(w, hour(1))).state).toBe("succeeded");
    const [sealed] = await w.stored();
    expect(sealed).toMatchObject({ protected: true, check: "verified", readFrom: "storage" });

    const without = await recheck(w);
    expect(without.result).toMatchObject({ checked: 0, passedOver: [{ name: sealed!.name, reason: expect.stringMatching(/protected/) }] });

    vi.restoreAllMocks();
    shareKeeps((file) => file.endsWith(sealed!.name));
    const withIt = await recheck(w, { passphrase: "correct horse battery staple" });
    expect(withIt.result).toMatchObject({ checked: 1, damaged: 1, damagedThatWereVerified: 1 });
    expect((await w.stored())[0]).toMatchObject({ check: "damaged" });
  });

  it("refuses a second check while one is under way, and needs the location connected", async () => {
    const w = await world();
    const job = w.app.ctx.jobs.enqueue(
      "backup.recheck",
      { scope: "own", automatic: false, token: "t" },
      { title: "x", subject: "backup-recheck", paused: true },
    );
    expect((await w.app.api("POST", "/api/backup/stored/recheck")).status).toBe(409);
    w.app.ctx.jobs.cancel(job.id);
    fs.renameSync(w.nas.path, path.join(w.app.dir, "unplugged"));
    fs.mkdirSync(w.nas.path);
    const refused = await w.app.api("POST", "/api/backup/stored/recheck");
    expect(refused.status).toBe(503);
    expect((await w.app.api("POST", "/api/backup/stored/recheck", { scope: "everything" })).status).toBe(400);
  });
});

describe("the check made by itself after the update", () => {
  it("runs once, as a queued job, for backups on a network share recorded the old way", async () => {
    const w = await world();
    shareKeeps(() => false);
    for (const day of [1, 2]) await backUpNow(w, hour(day));
    const names = (await w.stored()).map((backup) => backup.name);
    // Recorded from storage now: nothing is owed for those.
    await w.app.ctx.services.backups.lookForOldRecords();
    await w.app.ctx.jobs.whenIdle();
    expect(w.app.ctx.jobs.findBySubject("backup-recheck")).toEqual([]);

    // A fresh Outpost on this version, with backups recorded the old way (the settled note above is cleared).
    w.app.ctx.sqlite.prepare("DELETE FROM library_meta WHERE key = 'backup.recheckAfterUpdate'").run();
    for (const name of names) asRecordedTheOldWay(w.folder, name);
    await w.app.ctx.services.backups.lookForOldRecords();
    await w.app.ctx.jobs.whenIdle();
    const jobs = w.app.ctx.jobs.findBySubject("backup-recheck");
    expect(jobs.map((job) => job.state)).toEqual(["succeeded"]);
    expect((await w.schedule()).recheck).toMatchObject({ automatic: true, checked: 2, verified: 2 });
    expect((await w.stored()).map((backup) => backup.readFrom)).toEqual(["storage", "storage"]);

    // Once only.
    for (const name of names) fs.rmSync(path.join(w.folder, recheckRecordName(name)));
    await w.app.ctx.services.backups.lookForOldRecords();
    await w.app.ctx.jobs.whenIdle();
    expect(w.app.ctx.jobs.findBySubject("backup-recheck")).toHaveLength(1);
  });

  it("is not made for a disk of this computer's own, nor while the share is away", async () => {
    const w = await world("external");
    await backUpNow(w, hour(1));
    asRecordedTheOldWay(w.folder, (await w.stored())[0]!.name);
    await w.app.ctx.services.backups.lookForOldRecords();
    await w.app.ctx.jobs.whenIdle();
    expect(w.app.ctx.jobs.findBySubject("backup-recheck")).toEqual([]);
  });

  it("is not started at start-up itself, but a few minutes after", async () => {
    const { AUTO_RECHECK_DELAY_MS } = await import("../src/modules/backup/recheck.ts");
    expect(AUTO_RECHECK_DELAY_MS).toBeGreaterThanOrEqual(MINUTE);
  });
});
