/**
 * Restoring: a backup file is unpacked into a staging folder, checked, and marked
 * ready. It is applied on the next start, before the database is opened, and the data
 * it replaces is kept beside it. The same staging serves a file a person uploads and a
 * backup chosen from the ones kept on a storage location.
 *
 * A protected backup is opened with its passphrase and unpacked straight from where it
 * lies: the only decrypted bytes written are the unpacked files in the staging folder,
 * which is removed whole if anything fails.
 */
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { BackupStagedResponse } from "@outpost/shared";
import Database from "better-sqlite3";
import type yauzl from "yauzl";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest, conflict } from "../../core/errors.ts";
import { statfs } from "../../core/free-space.ts";
import { resolveInside } from "../../core/fs-safe.ts";
import { isInstanceFile } from "../../core/instance-lock.ts";
import { syncedWriteStream } from "../../core/synced-write.ts";
import { type BackupManifest, checkDatabaseApart, crcCheck, entryStream, migrationCount, openBackup, parseManifest } from "./archive.ts";
import { readProtection, settleStagedProtection } from "./protection.ts";
import { BackupDamaged, BackupLocked } from "./sealed.ts";

export const PENDING = "restore-pending";
export const READY_MARKER = "READY";
/**
 * Folders a restore puts back. Catalogue manifests are in the backup for safe keeping
 * but are not restored: they decide which hosts Outpost will download from, and a
 * backup file from somewhere else must not be able to change that.
 */
const RESTORED_FOLDERS = ["attachments", "extracted"];
// Files sent on the household board (modules/board): they belong with its rows in the database.
RESTORED_FOLDERS.push("board");
// The covers of books brought in from Calibre (modules/calibre), which their rows refer to.
RESTORED_FOLDERS.push("covers");
const MAX_ENTRIES = 500_000;
export const MAX_TOTAL_BYTES = 64 * 1024 * 1024 * 1024;
/** A backup is mostly a database and images; anything that expands more than this is not one. */
const MAX_RATIO = 200;
export const SPACE_RESERVE = 512 * 1024 * 1024;

/** Written into the staging folder before anything is moved: where the data replaced goes, and what the backup brings. */
const PLAN_FILE = "PLAN.json";
const DATABASE_FILES = ["outpost.db", "outpost.db-wal", "outpost.db-shm"];

interface RestorePlan {
  aside: string;
  staged: string[];
}

/** Anything at all at the path, a link included; never follows one. */
function present(file: string): boolean {
  try {
    fs.lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

/** Hands a file, or a folder's list of names, to the disk. Windows cannot open a folder for this, and needs not. */
function syncPath(file: string): void {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, "r");
    fs.fsyncSync(fd);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EISDIR" && code !== "EPERM" && code !== "EACCES" && code !== "EINVAL") throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Every file under a folder, then the folders themselves, deepest first. */
async function syncTree(folder: string): Promise<void> {
  for (const entry of await fs.promises.readdir(folder, { withFileTypes: true })) {
    // The lock is never opened: closing it would let go of it (core/instance-lock.ts).
    if (isInstanceFile(entry.name)) continue;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) await syncTree(full);
    else if (entry.isFile()) syncPath(full);
  }
  syncPath(folder);
}

const ASIDE_NAME = /^before-restore-[0-9A-Za-z-]+$/;

/** The plan, if it is whole and names only what a restore moves; null when it is damaged. */
function readPlan(file: string): RestorePlan | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<RestorePlan>;
    const known = new Set(["outpost.db", ...RESTORED_FOLDERS]);
    if (typeof parsed.aside !== "string" || !ASIDE_NAME.test(parsed.aside)) return null;
    if (!Array.isArray(parsed.staged) || !parsed.staged.every((name) => typeof name === "string" && known.has(name))) return null;
    return { aside: parsed.aside, staged: parsed.staged };
  } catch {
    return null;
  }
}

export interface ApplyRestoreOptions {
  /** Called after each change to the disk; tests stop the restore there, as a power cut would. */
  onStep?: () => void;
}

/**
 * Called at startup before the database is opened. If a checked restore is waiting,
 * the current files step aside (kept, with a timestamp) and the restored ones take
 * their place.
 *
 * A power cut can stop this after any step, and the next start runs it again: each
 * step is one rename, taken only while what it moves is still where it was, so running
 * it again finishes what was left and never moves the restored files aside or loses the
 * ones they replace. The plan (where the old data goes, and what the backup brings) is
 * written to the disk before the first rename; each phase is handed to the disk before
 * the next begins; and READY goes last, once everything is in place.
 */
export function applyPendingRestore(
  dataDir: string,
  log: (message: string) => void = () => {},
  options: ApplyRestoreOptions = {},
): boolean {
  const step = options.onStep ?? (() => {});
  const pending = path.join(dataDir, PENDING);
  if (!present(path.join(pending, READY_MARKER))) {
    // A half-staged restore from an interrupted upload is discarded, never applied.
    if (present(pending)) fs.rmSync(pending, { recursive: true, force: true });
    return false;
  }

  const planFile = path.join(pending, PLAN_FILE);
  let plan = present(planFile) ? readPlan(planFile) : null;
  if (!plan) {
    const damaged = present(planFile);
    const begun = !present(path.join(pending, "outpost.db"));
    if (damaged) {
      // Only the disk damages a plan written whole and handed to it; set aside, never trusted.
      fs.renameSync(planFile, `${planFile}.damaged`);
      step();
    }
    // Moving had begun when the restored database is no longer staged: the folder its plan named is the newest set aside.
    const earlier = begun
      ? fs
          .readdirSync(dataDir)
          .filter((name) => ASIDE_NAME.test(name))
          .sort()
          .at(-1)
      : undefined;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const asideName = earlier ?? `before-restore-${stamp}`;
    // Every staged restore has a database (staging refuses one without), so it is always
    // in the plan: one staged by an earlier version and stopped after moving it in has
    // no plan, and its database must not then be taken for this machine's old one. So is
    // a folder already moved in, which is no longer staged but has its old one set aside, and
    // one moved in that this machine did not have: the database moves in only once everything
    // here has stepped aside, so after that a folder in place came from the backup.
    plan = {
      aside: asideName,
      staged: [
        "outpost.db",
        ...RESTORED_FOLDERS.filter(
          (name) =>
            present(path.join(pending, name)) ||
            (earlier !== undefined && present(path.join(dataDir, earlier, name))) ||
            (begun && present(path.join(dataDir, name))),
        ),
      ],
    };
    if (damaged) {
      log(
        begun
          ? `The restore's plan was damaged, so what is on disk was read instead: the previous data is in ${asideName}.`
          : "The restore's plan was damaged before anything had been moved, so it was made again.",
      );
    }
    const temporary = `${planFile}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(plan));
    syncPath(temporary);
    fs.renameSync(temporary, planFile);
    syncPath(pending);
    step();
  }
  const aside = path.join(dataDir, plan.aside);
  if (!present(aside)) {
    fs.mkdirSync(aside);
    syncPath(dataDir);
    step();
  }

  /** Puts what is at `name` now into the folder aside, beside (never over) anything already put there. */
  const setAside = (name: string) => {
    let target = path.join(aside, name);
    for (let n = 2; present(target); n += 1) target = path.join(aside, `${name}.${n}`);
    fs.renameSync(path.join(dataDir, name), target);
    step();
  };

  // The backup's database is gone and was never moved in (the one it would replace is still in place,
  // not aside): there is nothing to restore, and the folders without it would not match the database.
  if (!present(path.join(pending, "outpost.db")) && !present(path.join(aside, "outpost.db")) && present(path.join(dataDir, "outpost.db"))) {
    fs.rmSync(path.join(pending, READY_MARKER));
    syncPath(pending);
    step();
    fs.rmSync(pending, { recursive: true, force: true });
    if (fs.readdirSync(aside).length === 0) fs.rmdirSync(aside);
    step();
    log("The backup's database was missing from the restore that was waiting, so nothing was restored.");
    return false;
  }

  // 1. What is here now steps aside: everything, except a name whose restored copy is already in place.
  // The database's log and its index go with it: when the database stays, they stay (a log moved
  // away from the database it belongs to takes with it every change not yet folded in).
  const databaseStays = !present(path.join(pending, "outpost.db"));
  for (const name of [...DATABASE_FILES, ...RESTORED_FOLDERS]) {
    const staged = plan.staged.includes(name);
    if (staged && !present(path.join(pending, name))) continue;
    if (databaseStays && DATABASE_FILES.includes(name)) continue;
    if (present(path.join(dataDir, name))) setAside(name);
  }
  syncPath(aside);
  syncPath(dataDir);

  // 2. The restored files take their place.
  for (const name of plan.staged) {
    const from = path.join(pending, name);
    if (!present(from)) continue;
    if (present(path.join(dataDir, name))) setAside(name);
    fs.renameSync(from, path.join(dataDir, name));
    step();
  }
  // Never a start on no database while the one it would have replaced is kept.
  if (!present(path.join(dataDir, "outpost.db")) && present(path.join(aside, "outpost.db"))) {
    // With the folders that belong with it (what came from the backup kept beside them) and its log, which
    // may hold changes not yet folded into it; the log goes back before the database.
    for (const name of RESTORED_FOLDERS) {
      if (!present(path.join(aside, name))) continue;
      if (present(path.join(dataDir, name))) {
        let kept = path.join(aside, `${name}.from-backup`);
        for (let n = 2; present(kept); n += 1) kept = path.join(aside, `${name}.from-backup.${n}`);
        fs.renameSync(path.join(dataDir, name), kept);
      }
      fs.renameSync(path.join(aside, name), path.join(dataDir, name));
      step();
    }
    for (const name of ["outpost.db-wal", "outpost.db-shm", "outpost.db"]) {
      if (present(path.join(aside, name)) && !present(path.join(dataDir, name))) {
        fs.renameSync(path.join(aside, name), path.join(dataDir, name));
        step();
      }
    }
    log(`The backup's database was missing, so the one in use before was put back from ${aside}.`);
  }
  syncPath(dataDir);
  syncPath(pending);

  // 3. Only now is the restore done: READY goes first, so that what is left is discarded, never applied again.
  fs.rmSync(path.join(pending, READY_MARKER));
  syncPath(pending);
  step();
  fs.rmSync(pending, { recursive: true, force: true });
  step();
  log(`Restored from backup. The previous data was kept in ${aside}.`);
  return true;
}

/** Unpacks a backup into `target`, accepting only the entries a backup can contain. */
async function unpack(file: string, target: string, passphrase?: string): Promise<{ manifest: BackupManifest; sealedTo?: Buffer }> {
  const opened = await openBackup(file, passphrase === undefined ? undefined : { passphrase });
  const { zip } = opened;
  const packedSize = (await fs.promises.stat(file)).size;
  const space = await statfs(target).catch(() => undefined);
  const room = space ? space.bavail * space.bsize - SPACE_RESERVE : Number.POSITIVE_INFINITY;
  let manifest: BackupManifest | undefined;
  let entries = 0;
  let total = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on("error", reject);
      zip.on("end", resolve);
      zip.on("entry", (entry: yauzl.Entry) => {
        void (async () => {
          entries += 1;
          total += entry.uncompressedSize;
          if (entries > MAX_ENTRIES || total > MAX_TOTAL_BYTES) throw badRequest("That backup is larger than Outpost accepts.");
          if (total > Math.max(packedSize, 1024 * 1024) * MAX_RATIO)
            throw badRequest("That file expands far more than a backup does, so it was not unpacked.");
          if (total > room) throw badRequest("There is not enough free space in the data directory to unpack that backup.");
          const name = entry.fileName;
          if (name.endsWith("/")) return zip.readEntry();
          const top = name.split("/")[0]!;
          // A file named as a folder that is restored would be put where that folder goes, and every write into it would fail.
          if (RESTORED_FOLDERS.includes(name)) {
            throw badRequest(`That backup holds a file where the folder "${name}" should be, so it was not restored.`);
          }
          const allowed = name === "manifest.json" || name === "outpost.db" || RESTORED_FOLDERS.includes(top);
          // Unknown entries are skipped, not written: a backup cannot place files elsewhere.
          if (!allowed) return zip.readEntry();
          const destination = resolveInside(target, name);
          await fs.promises.mkdir(path.dirname(destination), { recursive: true });
          // Each file must match the checksum the archive recorded for it: a backup that
          // was damaged where it was kept is refused, not restored in part.
          // Handed to the disk as it goes, as the check's copy is (archive.ts): a restored database is gigabytes.
          await pipeline(await entryStream(zip, entry), crcCheck(entry), syncedWriteStream(destination, { flags: "wx" }));
          if (name === "manifest.json") manifest = parseManifest(await fs.promises.readFile(destination, "utf8"));
          zip.readEntry();
        })().catch(reject);
      });
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
  if (!manifest) throw badRequest("That file is not an Outpost backup.");
  return { manifest, sealedTo: opened.sealed?.publicKey };
}

export interface RestoreStager {
  /**
   * Checks a backup file and stages it for the next start. `prepare` is given the empty
   * staging folder and returns the path of the zip to read: an upload writes itself
   * there first, a stored backup is read where it lies. A file inside the staging
   * folder is removed once it has been unpacked. `passphrase` opens a protected backup.
   */
  stage(prepare: (pending: string) => Promise<string>, passphrase?: string): Promise<BackupStagedResponse>;
  pending(): boolean;
  cancel(): Promise<void>;
}

export function createRestoreStager(ctx: AppContext): RestoreStager {
  const { dataDir } = ctx.config;
  const pending = path.join(dataDir, PENDING);
  /** Two restores staged at once would unpack into each other. */
  let busy = false;

  return {
    pending: () => fs.existsSync(path.join(pending, READY_MARKER)),

    async cancel() {
      if (busy) throw conflict("A backup is being checked right now. Wait for it to finish, then cancel it.");
      await fs.promises.rm(pending, { recursive: true, force: true });
    },

    async stage(prepare, passphrase) {
      if (busy) throw conflict("Another backup is being checked for restore. Wait for it to finish.");
      busy = true;
      try {
        await fs.promises.rm(pending, { recursive: true, force: true });
        await fs.promises.mkdir(pending, { recursive: true });
        const source = await prepare(pending);
        const { manifest, sealedTo } = await unpack(source, pending, passphrase).catch((error) => {
          if (error instanceof AppError) throw error;
          // Told apart, so that a person who mistyped is not told their backup is ruined.
          if (error instanceof BackupLocked) throw badRequest(error.message, { reason: error.reason });
          if (error instanceof BackupDamaged) throw badRequest(`That backup cannot be restored. ${error.message}`, { reason: "damaged" });
          // The zip reader's own words ("End of central directory record signature not found") mean nothing to a person.
          throw badRequest(
            "That file is not an Outpost backup, or it is damaged. Choose the .zip file that Download backup made: its name starts with outpost-backup.",
            { reason: "not_a_backup" },
          );
        });
        if (path.dirname(source) === pending) await fs.promises.rm(source, { force: true });

        const staged = path.join(pending, "outpost.db");
        if (!fs.existsSync(staged)) throw badRequest("That backup does not contain a database.");
        // A file that is not a database, or a damaged one, fails here and is never applied.
        // The check is made in a worker: on the server's thread a large database held every request (outpost-k9zp).
        let stagedMigrations: number;
        try {
          if (!(await checkDatabaseApart(staged))) throw new Error("integrity check failed");
          stagedMigrations = migrationCount(staged);
        } catch {
          throw badRequest("The database inside that backup is damaged or is not an Outpost database, so it was not restored.");
        }
        // A backup carries the state of the machine it was made on. Work in progress does
        // not transfer: its queued jobs must not start running on this machine. Nor do the
        // network shares that machine had connected: this one would try to connect to them.
        const clean = new Database(staged);
        try {
          // A backup made before network shares existed has no such table.
          if (clean.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'network_shares'").get()) {
            clean.exec("DELETE FROM network_shares");
          }
          clean.exec(`
            DELETE FROM jobs;
            UPDATE downloads SET state = 'cancelled', job_id = NULL, error = 'This download was in progress when the backup was made.' WHERE state IN ('queued', 'running', 'verifying', 'paused');
            UPDATE imports SET state = 'discarded' WHERE state NOT IN ('completed', 'discarded');
          `);
          // Nor does the mesh radio link's set-up (modules/mesh): the backup's would open a radio, a
          // port or a connection here that nobody set up from this computer. The one in use here
          // stays, with the passwords file beside it that a backup never holds.
          const meshHere = ctx.sqlite.prepare("SELECT value, updated_at FROM settings WHERE key = 'mesh.config'").get() as
            | { value: string; updated_at: number }
            | undefined;
          clean.exec("DELETE FROM settings WHERE key = 'mesh.config'");
          if (meshHere) {
            clean
              .prepare("INSERT INTO settings (key, value, updated_at) VALUES ('mesh.config', ?, ?)")
              .run(meshHere.value, meshHere.updated_at);
          }
          // Nor does the household PIN of then, or the devices unlocked with it: the one in use here
          // stays (modules/access), so a restore neither brings back an old PIN nor takes away this one.
          const accessHere = ctx.sqlite
            .prepare("SELECT key, value, updated_at FROM settings WHERE key IN ('access.pin', 'access.devices')")
            .all() as Array<{ key: string; value: string; updated_at: number }>;
          clean.exec("DELETE FROM settings WHERE key IN ('access.pin', 'access.devices')");
          const putAccess = clean.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)");
          for (const row of accessHere) putAccess.run(row.key, row.value, row.updated_at);
          // Nor does the passphrase backups were protected with then take over from the one in use here now.
          settleStagedProtection(clean, readProtection(ctx), sealedTo);
        } finally {
          clean.close();
        }
        // An older backup is migrated forward on start. A newer one cannot be read by this version.
        if (stagedMigrations > migrationCount(path.join(dataDir, "outpost.db"))) {
          throw badRequest(`That backup was made by a newer Outpost (${manifest.appVersion}). Update Outpost, then restore it.`);
        }
        // Everything staged is on the disk before READY says it may be applied, and READY itself after.
        await syncTree(pending);
        await fs.promises.writeFile(path.join(pending, READY_MARKER), manifest.createdAt, { flag: "wx" });
        syncPath(path.join(pending, READY_MARKER));
        syncPath(pending);
        return {
          staged: true,
          createdAt: manifest.createdAt,
          appVersion: manifest.appVersion,
          supervised: ctx.config.supervised,
        };
      } catch (error) {
        await fs.promises.rm(pending, { recursive: true, force: true });
        throw error;
      } finally {
        busy = false;
      }
    },
  };
}
