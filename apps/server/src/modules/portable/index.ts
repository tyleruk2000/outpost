/**
 * Portable drives: a complete, runnable copy of Outpost on a USB disk.
 *
 * A running Outpost writes the packaged app, a Node runtime for each chosen kind of
 * computer, launch scripts, a narrowed copy of its database and the chosen content to
 * a folder on a removable drive. Plugged into another computer, the drive starts with
 * a double-click and needs no installation, no Docker and no network.
 *
 * Writing a drive again updates it: unchanged files are skipped. Outpost only writes
 * inside the folder it was pointed at, and only into an empty folder or one that is
 * already an Outpost drive. The data the drive held before an update is kept on the
 * drive, never discarded.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import {
  CATALOG_CATEGORIES,
  FAT32_LIMIT,
  fat32CannotHoldWords,
  fat32MayNotHoldWords,
  formatBytes,
  OS_NAMES_DATASET,
  type PortableEarlierCopy,
  type PortableFetchable,
  type PortableFetchableNames,
  type PortableFetchOutcome,
  type PortableInspection,
  type PortableMapSizes,
  type PortablePlanFetch,
  portableMapTitle,
  portableNamesTitle,
} from "@outpost/shared";
import { inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest, classifyNetworkError, conflict } from "../../core/errors.ts";
import {
  assertMayOpen,
  CREATE_NEW_NO_FOLLOW,
  isInside,
  openRegularFile,
  ownTemporaryFor,
  readRegularFile,
  resolveInside,
  resolveInsideReal,
  sizeOnDisk,
  writeOwnFile,
} from "../../core/fs-safe.ts";
import { createHttpClient, type HttpClient } from "../../core/http.ts";
import { newId } from "../../core/ids.ts";
import { DRIVE_RUNNING_MESSAGE, driveRunning } from "../../core/instance-lock.ts";
import { type JobRun, PermanentJobError, toJobDto } from "../../core/jobs.ts";
import { RateLimiter } from "../../core/throttle.ts";
import { type CollectionMeta, collections, documents, roadNetworks } from "../../db/schema.ts";
import { COUNTRIES } from "../layers/countries.ts";
import { OS_NAMES_LICENCE } from "../maps/os-names/credit.ts";
import { apiBase, fetchOffer } from "../maps/os-names/source.ts";
import { ATTRIBUTIONS, hostOf } from "../maps/source.ts";
import { networkName } from "../roads/service.ts";
import { isInsideRoots, SPACE_RESERVE_BYTES } from "../storage/service.ts";
import { VERSION } from "../system/index.ts";
import { prepareDriveDatabase } from "./database.ts";
import {
  classifyFetchFailure,
  FETCH_FOLDERS,
  FETCH_RECORD,
  type FetchedItem,
  fetchOne,
  isFetchable,
  kindOfEntry,
  locateOnDrive,
  NOT_OFFERED,
  partialsOnDrive,
  readFetchRecord,
  removeFetchedDuplicate,
  removePartial,
  writeFetchRecord,
} from "./fetch.ts";
import { fetchMapOne, type MapToFetch, mapKey } from "./fetch-map.ts";
import { datasetOf, fetchNamesOne, NAMES_DATABASE_FACTOR, type NamesToFetch, namesKey, readNamesIntoDrive } from "./fetch-names.ts";
import { type DriveFileSystem, driveFileSystem } from "./file-system.ts";
import {
  currentPlatform,
  linuxLauncher,
  macLauncher,
  PORTABLE_PLATFORMS,
  type PortablePlatform,
  platformLabels,
  readme,
  windowsLauncher,
} from "./launchers.ts";
import {
  binaryName,
  ensureKiwix,
  ensureRuntime,
  KIWIX_DIST_HOST,
  kiwixSupports,
  localKiwix,
  localRuntime,
  NODE_DIST_HOST,
} from "./runtimes.ts";

const MANIFEST = "outpost-portable.json";
const LOCATION_MARKER = ".outpost-location.json";
/** The most a drive's manifest is read to: Outpost's own is a few kilobytes. */
const MAX_MANIFEST_BYTES = 256 * 1024;
/** The most the drive's library marker is read to: Outpost's own is well under a kilobyte. */
const MAX_MARKER_BYTES = 64 * 1024;
/**
 * Put in a new drive's folder when writing starts and taken away when it ends: a folder
 * holding it and nothing but Outpost's own names is a write that stopped part-way, and
 * carries on, where any other folder with files in it is refused.
 */
const WRITING_MARKER = ".outpost-writing.json";
const OWN_NAMES = new Set([
  "app",
  "runtime",
  "library",
  "data",
  "data-incoming",
  "README.txt",
  "Start Outpost.command",
  "Start Outpost.bat",
  "start-outpost.sh",
  MANIFEST,
]);
/** Rough size of one downloaded runtime, for space planning before it is cached. */
const RUNTIME_ESTIMATE_BYTES = 120 * 1024 * 1024;

const mapChoiceSchema = z.object({
  regionId: z.string().min(1).max(100),
  part: z.enum(["map", "terrain"]),
});

const namesChoiceSchema = z.object({
  dataset: z.string().regex(/^([A-Z]{2}|cities500|os-open-names)$/, "That is not a list of place names."),
});

const requestSchema = z.object({
  targetPath: z.string().min(1).max(1000),
  platforms: z.array(z.enum(PORTABLE_PLATFORMS)).min(1).max(PORTABLE_PLATFORMS.length),
  collectionIds: z.array(z.string().max(64)).max(5000).default([]),
  documents: z.enum(["all", "none"]).default("all"),
  /** Contacts travel as notes do unless they are left off: a drive may be handed to someone else. */
  contacts: z.enum(["all", "none"]).default("all"),
  /**
   * The person says the drive is encrypted (BitLocker, FileVault, LUKS, VeraCrypt); Outpost cannot tell. Only then
   * do earlier versions of pages travel: they hold words since taken out of a page.
   */
  driveEncrypted: z.boolean().default(false),
  /** Also put kiwix-serve on the drive, so reference collections can be read from it. */
  reader: z.boolean().default(false),
  /** Required when the folder is already an Outpost drive: its notes and index will be replaced. */
  replaceExisting: z.boolean().default(false),
  /** Outpost's earlier copies of the drive's data, once the new is in place: left out, decided as `earlierDefault` says. */
  earlierCopy: z.enum(["remove", "keep"]).optional(),
  /**
   * Routes held at home to take: each is a road network, one file in the data folder and one row. Copied into the
   * drive's own data folder, so that the drive plans a drive with no connection.
   */
  roadNetworkIds: z.array(z.string().min(1).max(64)).max(500).default([]),
  /** Catalogue entries not held at home, downloaded straight onto the drive (`fetch.ts`). */
  fetchEntryIds: z.array(z.string().min(1).max(120)).max(500).default([]),
  /**
   * Parts of ready-made map areas not held at home, cut from the map source straight onto the drive (`fetch-map.ts`).
   * `sizeBytes` is what the source said when asked (`/api/portable/map-sizes`): what the plan checks the drive's room
   * against. The write asks again and checks against that.
   */
  fetchMaps: z
    .array(mapChoiceSchema.extend({ sizeBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional() }))
    .max(200)
    .default([]),
  /**
   * Lists of place names not held at home, downloaded straight onto the drive and read into its database
   * (`fetch-names.ts`). `sizeBytes` as for a map: what the publisher said when asked.
   */
  fetchNames: z
    .array(namesChoiceSchema.extend({ sizeBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional() }))
    .max(300)
    .default([]),
});
export type PortableRequest = z.infer<typeof requestSchema>;

interface DriveManifest {
  format: "outpost-portable";
  version: 1;
  appVersion: string;
  nodeVersion: string;
  createdAt: string;
  updatedAt: string;
  platforms: PortablePlatform[];
  locationId: string;
  /** `contacts` is left out by drives written before it was recorded. */
  contents: { collections: number; documents: number; notes: number; contacts?: number; versions?: number; bytes: number };
  /**
   * True when home put earlier versions of pages on the drive and they may still be there: in its data, or in an
   * earlier copy of its data kept on the drive. Left out by drives written before versions travelled.
   */
  earlierVersions?: boolean;
}

/** What a drive may carry that a write leaves off, in the words the plan and the wizard use. */
type LeftOff = "contacts" | "documents" | "earlier versions of pages";

/** Outpost's own earlier copy of a drive's data, set aside by an update: only these are ever removed. */
const EARLIER_COPY = /^data-before-update-(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})$/;

/** The earlier copies in a drive's folder, oldest first: real folders by that exact name, never a link or a file. */
async function earlierCopiesIn(target: string): Promise<PortableEarlierCopy[]> {
  const entries = await fs.promises.readdir(target, { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
  const copies: PortableEarlierCopy[] = [];
  for (const entry of entries) {
    const match = EARLIER_COPY.exec(entry.name);
    if (!match || !entry.isDirectory()) continue;
    const [, y, mo, d, h, mi, s] = match;
    copies.push({ name: entry.name, savedAt: `${y}-${mo}-${d}T${h}:${mi}:${s}.000Z` });
  }
  return copies.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * What the drive carries now that this write leaves off. A drive written before contacts
 * were counted may hold them, so it is taken to.
 */
function leftOffBy(manifest: DriveManifest | undefined, request: PortableRequest): LeftOff[] {
  if (!manifest) return [];
  const left: LeftOff[] = [];
  if (request.contacts === "none" && (manifest.contents.contacts ?? 1) > 0) left.push("contacts");
  if (request.documents === "none" && manifest.contents.documents > 0) left.push("documents");
  if (!request.driveEncrypted && manifest.earlierVersions === true) left.push("earlier versions of pages");
  return left;
}

interface FileCopy {
  from: string;
  to: string;
  bytes: number;
  label: string;
  /**
   * A document's file, which may be kept where a person put it: read by its own name, never
   * through a link or a pipe put there, so that nothing from elsewhere on the computer is
   * copied onto the drive. A collection may be a link on purpose (to a share), so it is not.
   */
  ownFile?: true;
  /**
   * Where the drive holds the same file now, in the data folder an update sets aside (`data/roads/…`): when that
   * is current it is moved into the new data folder once that is in place, and not copied again.
   */
  reuse?: string;
}

export interface PortablePlan {
  target: {
    path: string;
    exists: boolean;
    isOutpostDrive: boolean;
    freeBytes: number | null;
    totalBytes: number | null;
    lastWritten: string | null;
  };
  app: { available: boolean; bytes: number };
  runtimes: Array<{ platform: PortablePlatform; label: string; cached: boolean }>;
  /** kiwix-serve per chosen platform, when the reader was asked for. */
  reader: Array<{ platform: PortablePlatform; label: string; supported: boolean; cached: boolean }>;
  collections: Array<{ id: string; title: string; kind: string; bytes: number; available: boolean; alreadyOnDrive: boolean }>;
  /** The routes (road networks) ticked. */
  roads: Array<{ id: string; name: string; bytes: number; alreadyOnDrive: boolean }>;
  documents: { count: number; bytes: number };
  fetch: PortablePlanFetch[];
  fileSystem: DriveFileSystem;
  /** Bytes that still have to be written, after skipping what is already on the drive. */
  bytesToWrite: number;
  enoughSpace: boolean;
  needsConnection: boolean;
  earlierCopies: { copies: PortableEarlierCopy[]; leftOff: LeftOff[]; removeByDefault: boolean };
  problems: string[];
  warnings: string[];
}

/**
 * Copies a program onto the drive: to a new file under an unguessable name, made exclusively
 * (so never through a link), then put in place.
 */
async function copyIntoPlace(from: string, to: string, mode: number): Promise<void> {
  const temporary = path.join(path.dirname(to), `.${path.basename(to)}.${randomUUID()}.tmp`);
  try {
    await fs.promises.copyFile(from, temporary, fs.constants.COPYFILE_EXCL);
    await fs.promises.chmod(temporary, mode).catch(() => undefined);
    await fs.promises.rename(temporary, to);
  } catch (error) {
    await fs.promises.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Which drive a write is for, recorded when it is queued: the device of the nearest folder that exists on the way to
 * the drive's folder, and the id in the drive's library marker when it has one. A drive pulled out and unmounted
 * leaves its mount point behind, an empty folder on the computer's own disk: the device then differs, and without
 * this an attempt tried again would write the whole drive onto that disk. Plugged back in, a drive may come back
 * under another device number; its marker, which only the drive holds, still says it is the same one.
 */
interface DriveIdentity {
  dev: string;
  marker: string | null;
}
const driveIdentitySchema = z.object({ dev: z.string().min(1).max(40), marker: z.string().max(64).nullable() });

const MARKER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The id in the drive's library marker, read as a regular file never through a link; null when there is none or it
 * is not Outpost's. A read that fails for another reason (EIO, EMFILE: a busy or failing drive) is tried once more,
 * and then throws: it says nothing about which drive this is.
 */
async function markerIdOf(target: string): Promise<string | null> {
  const file = path.join(target, "library", LOCATION_MARKER);
  for (let tries = 1; ; tries += 1) {
    let bytes: Buffer;
    try {
      bytes = await readRegularFile(file, MAX_MARKER_BYTES);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Not there, or not a regular file Outpost wrote (a link, a folder, a pipe): no marker.
      if (code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP" || error instanceof AppError) return null;
      if (tries >= 2)
        throw new AppError(
          "storage_unavailable",
          "The drive could not be read just now, so Outpost stopped before writing more on it. Check that it is connected, then choose Try again under Downloads and tasks.",
          { code: code ?? null },
        );
      continue;
    }
    try {
      const marker = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")) as { id?: unknown };
      return typeof marker.id === "string" && MARKER_ID.test(marker.id) ? marker.id : null;
    } catch {
      return null;
    }
  }
}

/** The device of the nearest folder that exists on the way to `target`. */
async function deviceOf(target: string): Promise<string> {
  for (let probe = target; ; probe = path.dirname(probe)) {
    try {
      return (await fs.promises.stat(probe, { bigint: true })).dev.toString();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code !== "ENOENT" && code !== "ENOTDIR") || path.dirname(probe) === probe) throw error;
    }
  }
}

async function driveIdentityOf(target: string): Promise<DriveIdentity> {
  return { dev: await deviceOf(target), marker: await markerIdOf(target) };
}

const NOT_THE_DRIVE =
  "The folder this write was for is no longer the drive this write started on: the drive may have been unplugged, leaving an empty folder of this computer's own in its place. Nothing was written there. Plug the drive back in, then choose Try again under Downloads and tasks, or write the drive again.";

const DISCONNECTED =
  "The drive was disconnected while it was being written. What was written is kept on it: plug it back in, then choose Try again under Downloads and tasks, or write the drive again. Downloads continue from where they stopped.";

/**
 * Refuses when the folder is no longer on the drive the write was queued for: by its marker where one was noted
 * (whatever device number the drive has now), else by the device. Returns what it found.
 */
async function assertSameDrive(target: string, recorded: DriveIdentity): Promise<DriveIdentity> {
  // A marker that could not be read (a busy or failing drive) is not a different drive: said so, and not for good.
  const now = await driveIdentityOf(target).catch((error: unknown) => {
    if (error instanceof AppError) throw error;
    return undefined;
  });
  const same = now !== undefined && (recorded.marker !== null ? now.marker === recorded.marker : now.dev === recorded.dev);
  if (!same) throw new PermanentJobError(NOT_THE_DRIVE, "storage_unavailable");
  return now;
}

/**
 * Removes the temporary files a write stopped part-way left on the drive (`writeOwnFile`, `copyIntoPlace`): only
 * regular files, never a link or a folder, named exactly `.<name>.<uuid>.tmp` beside a name Outpost writes in that
 * folder. Nothing of a person's has that name, and nothing else on the drive is looked at.
 */
async function removeOwnTemporaries(target: string): Promise<void> {
  type IsOwn = (name: string, siblings: string[]) => boolean;
  const ownNames: Array<[string, IsOwn]> = [
    [
      "",
      (name) => [WRITING_MARKER, MANIFEST, "README.txt", "Start Outpost.command", "Start Outpost.bat", "start-outpost.sh"].includes(name),
    ],
    ["library", (name) => name === LOCATION_MARKER || name === FETCH_RECORD],
    ...PORTABLE_PLATFORMS.map((platform): [string, IsOwn] => [
      path.join("runtime", platform),
      (name) => [binaryName(platform), "kiwix-serve", "kiwix-serve.exe"].includes(name),
    ]),
    // A download's note, `<file>.fetch.json`; one with a long name is cut to 80 characters in the temporary name.
    ...FETCH_FOLDERS.map((folder): [string, IsOwn] => [
      path.join("library", folder),
      (name, siblings) =>
        name.endsWith(".fetch.json") ||
        (name.length === 80 && siblings.some((sibling) => sibling.startsWith(name) && /\.(fetch\.json|part)$/.test(sibling))),
    ]),
  ];
  for (const [folder, isOwn] of ownNames) {
    let where: string;
    try {
      where = resolveInsideReal(target, folder);
    } catch {
      continue;
    }
    const entries = await fs.promises.readdir(where, { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
    const names = entries.map((entry) => entry.name);
    for (const entry of entries) {
      const forName = ownTemporaryFor(entry.name);
      if (forName === null || !entry.isFile() || !isOwn(forName, names)) continue;
      // Looked at again by its own name, without following it: only a regular file goes.
      const file = path.join(where, entry.name);
      if ((await fs.promises.lstat(file).catch(() => undefined))?.isFile()) await fs.promises.unlink(file).catch(() => undefined);
    }
  }
}

/** The drive's manifest, read as a regular file at its own name (never through a link); undefined when it is not Outpost's. */
async function readManifest(target: string): Promise<DriveManifest | undefined> {
  try {
    const bytes = await readRegularFile(path.join(target, MANIFEST), MAX_MANIFEST_BYTES);
    // Saved again by a text editor, it may start with a byte order mark.
    const parsed = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")) as DriveManifest | null;
    return parsed !== null && typeof parsed === "object" && parsed.format === "outpost-portable" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the drive's data folder holds this file already, as a regular file at its own name (never a link), of the
 * same size and not older than its source: it can then be moved into the new data folder instead of copied again.
 */
async function reusable(copy: FileCopy): Promise<boolean> {
  if (!copy.reuse) return false;
  try {
    const [source, held] = await Promise.all([fs.promises.stat(copy.from), fs.promises.lstat(copy.reuse)]);
    return held.isFile() && held.size === source.size && held.mtimeMs + 2000 >= source.mtimeMs;
  } catch {
    return false;
  }
}

/** A file is taken as already copied when it is the same size and not older than its source. */
async function isCurrent(copy: FileCopy): Promise<boolean> {
  try {
    const [source, target] = await Promise.all([fs.promises.stat(copy.from), fs.promises.stat(copy.to)]);
    return target.size === source.size && target.mtimeMs + 2000 >= source.mtimeMs;
  } catch {
    return false;
  }
}

async function listFiles(root: string, relative = ""): Promise<Array<{ rel: string; bytes: number }>> {
  const found: Array<{ rel: string; bytes: number }> = [];
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(path.join(root, relative), { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const rel = path.join(relative, entry.name);
    if (entry.isDirectory()) found.push(...(await listFiles(root, rel)));
    else if (entry.isFile()) found.push({ rel, bytes: (await fs.promises.stat(path.join(root, rel))).size });
  }
  return found;
}

export async function registerPortable(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { config, db, jobs } = ctx;
  const { storage } = ctx.services;
  const nodeVersion = process.version;
  let http: HttpClient | undefined;
  const client = () => (http ??= createHttpClient({ allowPrivate: config.allowPrivateDownloads }));
  ctx.onClose.push(() => http?.close());

  /**
   * The lists of place names a drive can be given, by GeoNames' own name for each: the world's towns and cities, and
   * each country of Outpost's own list of countries. The address of each is worked out here, never taken from a request.
   */
  function namesLists(): Map<string, PortableFetchableNames & { url: string }> {
    const lists = new Map<string, PortableFetchableNames & { url: string }>();
    const add = (dataset: string, name: string, detail: string, world: boolean) => {
      const url = ctx.services.maps.places.sourceUrl(dataset);
      lists.set(dataset, { dataset, name, detail, source: "geonames", host: hostOf(url), world, url });
    };
    add("cities500", "Towns and cities of the world", "Every town of more than 500 people · GeoNames, CC BY 4.0", true);
    // Great Britain's from Ordnance Survey: its Downloads API is asked for the edition, the size and the address.
    const os = apiBase(config.osDownloadsUrl);
    lists.set(OS_NAMES_DATASET, {
      dataset: OS_NAMES_DATASET,
      name: "Great Britain (OS Open Names)",
      detail: "Every road, village, hill and postcode · Ordnance Survey, Open Government Licence",
      source: "os",
      host: hostOf(os),
      world: false,
      url: os,
    });
    for (const country of COUNTRIES) {
      if (!/^[A-Z]{2}$/.test(country.code)) continue;
      add(country.code, country.name, "Towns, villages, hills, lakes and landmarks · GeoNames, CC BY 4.0", false);
    }
    return lists;
  }
  /** The lists of place names home holds, by GeoNames' name for each. */
  const namesAtHome = () =>
    new Set(
      ctx.services.collections.list({ kind: "places" }).flatMap((row) => (typeof row.meta.dataset === "string" ? [row.meta.dataset] : [])),
    );

  const bundleAvailable = () => fs.existsSync(path.join(config.appBundleDir, "server", "outpost.mjs"));

  /**
   * This library's identity, made the first time a drive is written. The drive records
   * it, so that when the drive comes home Outpost knows it is its own (modules/merge).
   */
  function libraryId(): string {
    ctx.sqlite.prepare("INSERT OR IGNORE INTO library_meta (key, value) VALUES ('library.id', ?)").run(newId());
    return (ctx.sqlite.prepare("SELECT value FROM library_meta WHERE key = 'library.id'").get() as { value: string }).value;
  }

  /** The folder must be inside a storage root, and must not be somewhere Outpost itself lives. */
  function resolveTarget(input: string): string {
    const target = path.resolve(input);
    if (config.storageRoots.includes(target) || !isInsideRoots(config.storageRoots, target)) {
      throw new AppError("forbidden", "Choose a folder on a drive that is inside one of the storage roots this server allows.");
    }
    if (isInside(config.dataDir, target) || isInside(target, config.dataDir)) {
      throw badRequest("That folder holds Outpost's own data. Choose a folder on the drive you want to take away.");
    }
    for (const location of storage.list()) {
      if (isInside(location.path, target) || isInside(target, location.path)) {
        throw badRequest(`That folder overlaps the storage location "${location.name}". Choose a separate folder on the drive.`);
      }
    }
    // The drive's own Outpost holds its data folder while it runs; writing the drive under it would corrupt both.
    if (driveRunning(path.join(target, "data"), config.dataDir)) throw conflict(DRIVE_RUNNING_MESSAGE);
    return target;
  }

  async function gather(request: PortableRequest) {
    const target = resolveTarget(request.targetPath);
    const problems: string[] = [];
    const warnings: string[] = [];
    const manifest = await readManifest(target);
    const existing = await fs.promises.readdir(target).catch(() => undefined);
    const exists = existing !== undefined;
    // A new drive whose writing stopped part-way (a restart, the drive pulled out) holds only Outpost's own names.
    const resuming =
      !manifest &&
      Boolean((await fs.promises.lstat(path.join(target, WRITING_MARKER)).catch(() => undefined))?.isFile()) &&
      (existing ?? []).every((name) => name.startsWith(".") || OWN_NAMES.has(name));
    if (exists && !manifest && !resuming && existing.filter((name) => !name.startsWith(".")).length > 0) {
      problems.push(
        "That folder already has files in it that are not an Outpost drive. Choose an empty folder, or make a new one, so nothing of yours is mixed up or overwritten.",
      );
    }
    if (manifest && !request.replaceExisting) {
      warnings.push(
        "This folder is already an Outpost drive. Updating it replaces the notes and library index on the drive with this Outpost's. What the drive holds now is kept in a dated folder on the drive.",
      );
    }
    const earlier = await earlierCopiesIn(target);
    const leftOff = leftOffBy(manifest, request);
    // Earlier versions are never left on a drive that is not said to be encrypted: the earlier copy that holds them
    // cannot be kept. Asked to keep it, the write is refused, not the copy removed against what was asked.
    const versionsLeftOff = leftOff.includes("earlier versions of pages");
    if (versionsLeftOff && request.earlierCopy === "keep") {
      problems.push(
        'This drive carries earlier versions of pages, which travel only on an encrypted drive. The earlier copy of the drive\'s data still holds them, so it cannot be kept: choose "Remove the earlier copy", or say that the drive is encrypted.',
      );
    }
    const removeEarlier = versionsLeftOff || (request.earlierCopy ? request.earlierCopy === "remove" : leftOff.length > 0);
    if (manifest) {
      const what = leftOff.length > 2 ? `${leftOff.slice(0, -1).join(", ")} and ${leftOff.at(-1)}` : leftOff.join(" and ");
      warnings.push(
        leftOff.length > 0
          ? removeEarlier
            ? `This write leaves off the ${what}, but the earlier copy of the drive's data kept on the drive still holds them. It is removed once the new copy is in place, with any earlier copies before it, so anything written on the drive since it was last written and not yet brought back goes with it.`
            : `This write leaves off the ${what}, but the earlier copy of the drive's data kept on the drive still holds them, and is kept: anyone with the drive can read them there. Choose "Remove the earlier copy" to take them off.`
          : removeEarlier
            ? "The earlier copy of the drive's data, which still holds everything that was on it before, is removed once the new copy is in place, with any earlier copies before it."
            : "What the drive holds now is kept on the drive in a dated folder, with everything that was on it, until it is removed.",
      );
    }

    // Space is measured on the nearest existing folder: the target may not exist yet.
    let probe = target;
    while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
    const space = await fs.promises.statfs(probe).then(
      (stats) => ({ freeBytes: stats.bavail * stats.bsize, totalBytes: stats.blocks * stats.bsize }),
      () => ({ freeBytes: null, totalBytes: null }),
    );
    const fileSystem = await driveFileSystem.of(target);

    const copies: FileCopy[] = [];

    // The app itself.
    const appFiles = bundleAvailable() ? await listFiles(config.appBundleDir) : [];
    if (!bundleAvailable()) {
      problems.push(
        "This Outpost is running from source, so there is no packaged app to put on a drive. Run `node scripts/build-app.mjs` first, or use the Docker image or a release build.",
      );
    }
    for (const file of appFiles)
      copies.push({
        from: path.join(config.appBundleDir, file.rel),
        to: path.join(target, "app", file.rel),
        bytes: file.bytes,
        label: "Outpost",
      });

    // Runtimes.
    const runtimes = request.platforms.map((platform) => ({
      platform,
      label: platformLabels[platform],
      cached: Boolean(localRuntime(config.dataDir, nodeVersion, platform)),
    }));

    const reader = request.reader
      ? request.platforms.map((platform) => ({
          platform,
          label: platformLabels[platform],
          supported: kiwixSupports(platform),
          cached: Boolean(localKiwix(config.dataDir, platform)),
        }))
      : [];
    const unsupportedReader = reader.filter((item) => !item.supported);
    if (unsupportedReader.length > 0) {
      warnings.push(
        `Reference collections such as Wikipedia cannot be opened from this drive on ${unsupportedReader.map((item) => item.label).join(" or ")}: the Kiwix project does not publish its reader for that system. Documents, notes, maps and search still work there.`,
      );
    }

    // Collections.
    const wanted = request.collectionIds.length
      ? db.select().from(collections).where(inArray(collections.id, request.collectionIds)).all()
      : [];
    const collectionPlan: PortablePlan["collections"] = [];
    const includedCollectionIds: string[] = [];
    /** Catalogue entries copied from home as one file, with where each goes in the drive's library. */
    const copiedFiles: Array<{ entryId: string; relPath: string }> = [];
    for (const row of wanted) {
      const available = storage.isAvailable(row.locationId) && row.status === "installed";
      let alreadyOnDrive = false;
      if (available) {
        const from = storage.resolve(row.locationId, row.relPath);
        const stat = await fs.promises.stat(from).catch(() => undefined);
        if (!stat) {
          problems.push(`"${row.title}" is missing from its storage location and cannot be copied.`);
        } else {
          const files = stat.isDirectory()
            ? (await listFiles(from)).map((file) => ({ rel: path.join(row.relPath, file.rel), bytes: file.bytes }))
            : [{ rel: row.relPath, bytes: stat.size }];
          const location = storage.get(row.locationId);
          const mine = files.map((file) => ({
            from: resolveInside(location.path, file.rel),
            to: resolveInside(path.join(target, "library"), file.rel),
            bytes: file.bytes,
            label: row.title,
          }));
          alreadyOnDrive = (await Promise.all(mine.map(isCurrent))).every(Boolean);
          copies.push(...mine);
          includedCollectionIds.push(row.id);
          if (row.catalogEntryId && !stat.isDirectory()) copiedFiles.push({ entryId: row.catalogEntryId, relPath: row.relPath });
          for (const file of files) {
            if (file.bytes <= FAT32_LIMIT) continue;
            if (fileSystem === "fat") problems.push(fat32CannotHoldWords(row.title, "planning"));
            else if (fileSystem !== "other") warnings.push(fat32MayNotHoldWords([row.title]));
          }
        }
      } else {
        const away = `"${row.title}" is on a storage location that is not connected, so it cannot be copied.`;
        const reason = storage.unavailableMessage(storage.get(row.locationId), "");
        problems.push(reason ? `"${row.title}" cannot be copied. ${reason}` : away);
      }
      collectionPlan.push({ id: row.id, title: row.title, kind: row.kind, bytes: row.sizeBytes, available, alreadyOnDrive });
    }

    // Documents.
    const documentRows = request.documents === "all" ? db.select().from(documents).all() : [];
    const includedDocumentIds: string[] = [];
    let documentBytes = 0;
    let skippedDocuments = 0;
    const unusedReasons = new Map<string, number>();
    for (const row of documentRows) {
      if (!storage.isAvailable(row.locationId)) {
        // One that is, or holds, the data folder is said with its own reason, below.
        const reason = storage.unavailableMessage(storage.get(row.locationId), "");
        if (reason) unusedReasons.set(reason, (unusedReasons.get(reason) ?? 0) + 1);
        else skippedDocuments += 1;
        continue;
      }
      const location = storage.get(row.locationId);
      // Through resolveInside on both sides: a record must never be able to point the copy outside its folder.
      copies.push({
        from: resolveInside(location.path, row.relPath),
        to: resolveInside(path.join(target, "library"), row.relPath),
        bytes: row.sizeBytes,
        label: row.title,
        ownFile: true,
      });
      includedDocumentIds.push(row.id);
      documentBytes += row.sizeBytes;
    }
    if (skippedDocuments > 0)
      warnings.push(
        `${skippedDocuments} document${skippedDocuments === 1 ? " is" : "s are"} on a storage location that is not connected and will be left out.`,
      );
    for (const [reason, count] of unusedReasons) warnings.push(`${count} document${count === 1 ? " is" : "s are"} left out. ${reason}`);

    // Routes: each road network ticked, a file of this Outpost's own data folder, into the drive's.
    const roadsPlan: PortablePlan["roads"] = [];
    const includedRoadIds: string[] = [];
    if (request.roadNetworkIds.length > 0) {
      const networks = db
        .select()
        .from(roadNetworks)
        .where(inArray(roadNetworks.id, request.roadNetworkIds))
        .orderBy(roadNetworks.name)
        .all();
      if (networks.length < new Set(request.roadNetworkIds).size) {
        problems.push("One of the routes chosen is no longer held here. Go back and choose again.");
      }
      for (const row of networks) {
        const name = `Routes: ${networkName(row)}`;
        // Through resolveInside on both sides: a record must never be able to point the copy outside its folder.
        const from = resolveInside(config.dataDir, row.relPath);
        const stat = await fs.promises.lstat(from).catch(() => undefined);
        if (!stat?.isFile() || !row.relPath.startsWith("roads/")) {
          problems.push(
            `“${name}” cannot be copied: its file is missing from this Outpost’s data folder. Add its routes again under Offline maps.`,
          );
          continue;
        }
        if (stat.size > FAT32_LIMIT) {
          if (fileSystem === "fat") problems.push(fat32CannotHoldWords(name, "planning"));
          else if (fileSystem !== "other") warnings.push(fat32MayNotHoldWords([name]));
        }
        const copy: FileCopy = {
          from,
          to: resolveInside(path.join(target, "data-incoming"), row.relPath),
          bytes: stat.size,
          label: name,
          reuse: resolveInside(path.join(target, "data"), row.relPath),
        };
        copies.push(copy);
        includedRoadIds.push(row.id);
        roadsPlan.push({ id: row.id, name: networkName(row), bytes: stat.size, alreadyOnDrive: await reusable(copy) });
      }
    }

    // Notes attachments and extracted text travel with the database, and so do the covers
    // kept for books from Calibre (named by the document's id), and the copy of VOACAP's
    // coefficients the planner reads, so that the drive predicts offline.
    const carried = new Set(includedDocumentIds);
    for (const folder of ["attachments", "extracted", "covers", "propagation/voacap-coefficients"]) {
      const root = path.join(config.dataDir, folder);
      for (const file of await listFiles(root)) {
        if (folder === "extracted" && !carried.has(path.basename(file.rel, ".json"))) continue;
        if (folder === "covers" && !carried.has(path.basename(file.rel, path.extname(file.rel)))) continue;
        copies.push({
          from: path.join(root, file.rel),
          to: path.join(target, "data-incoming", folder, file.rel),
          bytes: file.bytes,
          label: folder.startsWith("propagation/") ? "HF propagation data" : folder === "covers" ? "Book covers" : "Notes and index",
        });
      }
    }

    // Catalogue entries to download straight onto the drive. Nothing here asks the network:
    // sizes are the catalogue's, as last refreshed.
    const library = path.join(target, "library");
    const record = await readFetchRecord(library);
    const partials = await partialsOnDrive(library);
    const located = new Map<string, string>();
    for (const item of record) {
      const at = await locateOnDrive(library, item);
      if (at) located.set(item.entryId, at);
    }
    const catalog = ctx.services.catalog;
    const listed = request.fetchEntryIds.length
      ? new Map(catalog.list({ adopt: false }).entries.map((entry) => [entry.id, entry]))
      : new Map();
    const fetchPlan: PortablePlanFetch[] = [];
    const noted: string[] = [];
    /** Entries whose catalogue gives no checksum: taken as they arrive. */
    const unchecked: string[] = [];
    // Entries copied from home with the collections: the drive lists each once, as copied.
    const copiedEntries = new Set(
      wanted.filter((row) => includedCollectionIds.includes(row.id) && row.catalogEntryId).map((row) => row.catalogEntryId),
    );
    for (const entryId of new Set(request.fetchEntryIds)) {
      if (copiedEntries.has(entryId)) continue;
      const entry = catalog.getEntry(entryId);
      const dto = listed.get(entryId);
      if (!entry || !dto) {
        problems.push("One of the catalogue items chosen to get for the drive is no longer in the catalogue. Go back and choose again.");
        continue;
      }
      if (!isFetchable(entry)) {
        problems.push(`"${entry.name}" ships with Outpost, so there is nothing to download. Add it on the drive from Explore.`);
        continue;
      }
      const onDrive = located.has(entryId);
      if (!onDrive && ctx.services.collections.list({ catalogEntryId: entryId }).length > 0) {
        problems.push(`"${entry.name}" is already here at home. Tick it under collections and maps to copy it instead.`);
        continue;
      }
      const bytes = onDrive ? (record.find((item) => item.entryId === entryId)?.sizeBytes ?? dto.sizeBytes) : dto.sizeBytes;
      if (!onDrive && bytes !== null && bytes > FAT32_LIMIT) {
        if (fileSystem === "fat") problems.push(fat32CannotHoldWords(entry.name, "planning"));
        else if (fileSystem !== "other") warnings.push(fat32MayNotHoldWords([entry.name]));
      }
      if (!onDrive && dto.availability === "unavailable")
        warnings.push(`"${entry.name}" was not available from its source when the catalogue was last refreshed: ${dto.unavailableReason}`);
      if (entry.licenseNote) noted.push(entry.name);
      if (!onDrive && entry.source.type === "http" && !entry.source.sha256) unchecked.push(entry.name);
      fetchPlan.push({
        entryId,
        title: entry.name,
        kind: kindOfEntry(entry),
        bytes,
        sizeIsEstimate: !onDrive && dto.sizeIsEstimate,
        alreadyOnDrive: onDrive,
        partialBytes: onDrive ? 0 : (partials.get(entryId)?.bytes ?? 0),
        license: entry.license,
        licenseNote: entry.licenseNote ?? null,
      });
    }
    // Parts of ready-made map areas to cut from the map source straight onto the drive. Nothing here asks the
    // network either: each size is the one the source gave when the person pressed Check size.
    const mapsToFetch = new Map<string, MapToFetch>();
    if (request.fetchMaps.length > 0) {
      const { regions } = ctx.services.maps;
      const presets = new Map(regions.presets().map((preset) => [preset.id, preset]));
      const hosts = regions.sourceHosts();
      const regionOf = (row: { meta: CollectionMeta }) => (typeof row.meta.regionId === "string" ? row.meta.regionId : null);
      for (const choice of request.fetchMaps) {
        const key = mapKey(choice.regionId, choice.part);
        if (mapsToFetch.has(key)) continue;
        const preset = presets.get(choice.regionId);
        if (!preset) {
          problems.push("One of the maps chosen to get for the drive is no longer in Outpost’s list of areas. Go back and choose again.");
          continue;
        }
        // Copied from home with the collections: the drive lists it once, as copied.
        if (wanted.some((row) => includedCollectionIds.includes(row.id) && row.kind === choice.part && regionOf(row) === preset.id))
          continue;
        const title = portableMapTitle(preset.name, choice.part);
        const onDrive = located.has(key);
        if (!onDrive && ctx.services.collections.list({ kind: choice.part }).some((row) => regionOf(row) === preset.id)) {
          problems.push(`“${title}” is already here at home. Tick it under collections and maps to copy it instead.`);
          continue;
        }
        if (!onDrive && choice.part === "terrain" && hosts.terrain === null) {
          problems.push(`No source of hills and heights is set (Settings, Maps), so “${title}” cannot be got.`);
          continue;
        }
        const bytes = onDrive ? (record.find((item) => item.entryId === key)?.sizeBytes ?? null) : (choice.sizeBytes ?? null);
        if (!onDrive && bytes === null) {
          problems.push(
            `The size of “${title}” has not been checked, so the drive’s free space cannot be. Go back a step and press Check size.`,
          );
          continue;
        }
        if (!onDrive && bytes !== null && bytes > FAT32_LIMIT) {
          if (fileSystem === "fat") problems.push(fat32CannotHoldWords(title, "planning"));
          else if (fileSystem !== "other") warnings.push(fat32MayNotHoldWords([title]));
        }
        mapsToFetch.set(key, {
          key,
          regionId: preset.id,
          part: choice.part,
          name: preset.name,
          bbox: preset.bbox,
          maxZoom: preset.recommendedMaxZoom,
        });
        fetchPlan.push({
          entryId: key,
          title,
          kind: choice.part,
          bytes,
          // As the source said when asked: a newer day's build may come a little larger or smaller.
          sizeIsEstimate: !onDrive,
          alreadyOnDrive: onDrive,
          partialBytes: onDrive ? 0 : Math.min(partials.get(key)?.bytes ?? 0, bytes ?? 0),
          license: (choice.part === "map" ? ATTRIBUTIONS.basemap : ATTRIBUTIONS.terrain).license,
          licenseNote: null,
        });
      }
    }
    // Lists of place names to download onto the drive and read into its database. Nothing here asks the network.
    const namesToFetch = new Map<string, NamesToFetch>();
    if (request.fetchNames.length > 0) {
      const lists = namesLists();
      const atHome = namesAtHome();
      for (const choice of request.fetchNames) {
        const key = namesKey(choice.dataset);
        if (namesToFetch.has(key)) continue;
        const list = lists.get(choice.dataset);
        if (!list) {
          problems.push("One of the lists of place names chosen to get for the drive is not one Outpost knows. Go back and choose again.");
          continue;
        }
        // Copied from home with the collections: the drive lists it once, as copied.
        if (wanted.some((row) => includedCollectionIds.includes(row.id) && row.kind === "places" && row.meta.dataset === list.dataset))
          continue;
        const title = portableNamesTitle(list.name);
        const onDrive = located.has(key);
        if (!onDrive && atHome.has(list.dataset)) {
          problems.push(`“${title}” is already here at home. Tick it under collections and maps to copy it instead.`);
          continue;
        }
        const bytes = onDrive ? (record.find((item) => item.entryId === key)?.sizeBytes ?? null) : (choice.sizeBytes ?? null);
        if (!onDrive && bytes === null) {
          problems.push(
            `The size of “${title}” has not been checked, so the drive’s free space cannot be. Go back a step and press Check size.`,
          );
          continue;
        }
        if (!onDrive && bytes !== null && bytes > FAT32_LIMIT) {
          if (fileSystem === "fat") problems.push(fat32CannotHoldWords(title, "planning"));
          else if (fileSystem !== "other") warnings.push(fat32MayNotHoldWords([title]));
        }
        namesToFetch.set(key, { key, dataset: list.dataset, source: list.source, name: title, url: list.url, sizeBytes: bytes });
        fetchPlan.push({
          entryId: key,
          title,
          kind: "places",
          bytes,
          // As its publisher said when asked: the list is made again each day.
          sizeIsEstimate: !onDrive,
          alreadyOnDrive: onDrive,
          partialBytes: onDrive ? 0 : Math.min(partials.get(key)?.bytes ?? 0, bytes ?? 0),
          license: list.source === "os" ? OS_NAMES_LICENCE : ATTRIBUTIONS.places.license,
          licenseNote: null,
        });
      }
    }
    if (unchecked.length > 0) {
      warnings.push(
        `The catalogue gives no checksum for ${unchecked.map((name) => `"${name}"`).join(", ")}, so ${unchecked.length === 1 ? "it is" : "they are"} taken as ${unchecked.length === 1 ? "it arrives" : "they arrive"}, checked only for size and against what was written to the drive.`,
      );
    }
    if (noted.length > 0) {
      warnings.push(
        `Outpost gets what you tick without checking licences. The catalogue notes conditions for ${noted.map((name) => `"${name}"`).join(", ")}: check them before you pass the drive on.`,
      );
    }

    return {
      target,
      manifest,
      exists,
      space,
      fileSystem,
      library,
      record,
      located,
      partials,
      fetchPlan,
      mapsToFetch,
      namesToFetch,
      copies,
      runtimes,
      reader,
      collectionPlan,
      roadsPlan,
      includedRoadIds,
      includedCollectionIds,
      copiedFiles,
      includedDocumentIds,
      documentBytes,
      problems,
      warnings,
      earlier,
      leftOff,
      removeEarlier,
      appBytes: appFiles.reduce((sum, file) => sum + file.bytes, 0),
    };
  }

  async function plan(request: PortableRequest): Promise<PortablePlan> {
    const gathered = await gather(request);
    const pending = (
      await Promise.all(gathered.copies.map(async (copy) => ((await isCurrent(copy)) || (await reusable(copy)) ? 0 : copy.bytes)))
    ).reduce((sum, bytes) => sum + bytes, 0);
    const databaseBytes = await sizeOnDisk(path.join(config.dataDir, "outpost.db"));
    const missingRuntimes = gathered.runtimes.filter((runtime) => !runtime.cached);
    const missingReader = gathered.reader.filter((item) => item.supported && !item.cached);
    if (missingReader.length > 0) {
      gathered.warnings.push(
        `The reader for reference collections will be downloaded from ${KIWIX_DIST_HOST} for ${missingReader.map((item) => item.label).join(", ")} and kept for next time. This step needs a connection.`,
      );
    }
    const runtimeBytes = gathered.runtimes.length * RUNTIME_ESTIMATE_BYTES;
    const toFetch = gathered.fetchPlan.filter((item) => !item.alreadyOnDrive);
    const fetchBytes = toFetch.reduce((sum, item) => sum + Math.max(0, (item.bytes ?? 0) - item.partialBytes), 0);
    // Place names are read into the drive's database each time it is made, those kept from an earlier write too.
    const names = gathered.fetchPlan.filter((item) => gathered.namesToFetch.has(item.entryId));
    const namesBytes = names.reduce((sum, item) => sum + (item.bytes ?? 0) * NAMES_DATABASE_FACTOR, 0);
    const bytesToWrite = pending + databaseBytes + runtimeBytes + fetchBytes + namesBytes;
    const enoughSpace = gathered.space.freeBytes === null || gathered.space.freeBytes >= bytesToWrite + SPACE_RESERVE_BYTES;
    if (!enoughSpace) gathered.problems.push("The drive does not have enough free space for this selection.");
    const unsized = toFetch.filter((item) => item.bytes === null);
    if (unsized.length > 0) {
      gathered.warnings.push(
        `The size of ${unsized.map((item) => `"${item.title}"`).join(", ")} is not known until the download starts, so it is not counted above. The drive's free space is checked again then.`,
      );
    }
    const entriesToFetch = toFetch.filter((item) => !gathered.mapsToFetch.has(item.entryId) && !gathered.namesToFetch.has(item.entryId));
    const namesToFetch = toFetch.filter((item) => gathered.namesToFetch.has(item.entryId));
    const mapsToFetch = toFetch.filter((item) => gathered.mapsToFetch.has(item.entryId));
    if (entriesToFetch.length > 0) {
      const n = entriesToFetch.length;
      gathered.warnings.push(
        `${n === 1 ? "The catalogue item" : `The ${n} catalogue items`} to get for this drive ${n === 1 ? "is" : "are"} downloaded from ${n === 1 ? "its publisher" : "their publishers"} straight onto the drive while it is written, and not kept here. This step needs a connection.`,
      );
    }
    if (mapsToFetch.length > 0) {
      const hosts = ctx.services.maps.regions.sourceHosts();
      const asked = [...new Set(mapsToFetch.map((item) => (item.kind === "terrain" ? hosts.terrain : hosts.map)))].filter(Boolean);
      const n = mapsToFetch.length;
      gathered.warnings.push(
        `${n === 1 ? `“${mapsToFetch[0]!.title}” is` : `The ${n} maps to get for this drive are`} cut from the map ${asked.length === 1 ? "source" : "sources"} (${asked.join(" and ")}) straight onto the drive while it is written, and not kept here. No checksum is published for ${n === 1 ? "it, so it" : "them, so each"} is checked against what was written to the drive and opened as a map before the drive lists it. This step needs a connection.`,
      );
    }
    if (namesToFetch.length > 0) {
      const n = namesToFetch.length;
      const sources = namesToFetch.map((item) => gathered.namesToFetch.get(item.entryId)!);
      const hosts = [...new Set(sources.map((names) => hostOf(names.url)))];
      const unchecked = sources.filter((names) => names.source === "geonames").length;
      const checked = sources.length - unchecked;
      gathered.warnings.push(
        `${n === 1 ? `“${namesToFetch[0]!.title}” is` : `The ${n} lists of place names to get for this drive are`} downloaded from ${hosts.join(" and ")} straight onto the drive while it is written, and not kept here. ${
          unchecked === 0
            ? "Ordnance Survey’s is checked against the checksum it publishes."
            : `GeoNames publishes no checksum${checked > 0 ? " (Ordnance Survey’s is checked against the one it publishes)" : ""}.`
        } ${n === 1 ? "It is" : "Each is"} checked against what was written to the drive and read through as place names before the drive lists it. This step needs a connection.`,
      );
    }
    if (names.length > 0) {
      gathered.warnings.push(
        `Place names are read into the drive’s own database as it is written, which takes a few minutes and up to ${formatBytes(namesBytes)} more of the drive than the ${names.length === 1 ? "download" : "downloads"}: that room is counted above.`,
      );
    }
    if (missingRuntimes.length > 0) {
      gathered.warnings.push(
        `The programs that run Outpost on ${missingRuntimes.map((runtime) => runtime.label).join(", ")} will be downloaded from nodejs.org (about 50 MB each) and kept for next time. This step needs a connection.`,
      );
    }
    return {
      target: {
        path: gathered.target,
        exists: gathered.exists,
        isOutpostDrive: Boolean(gathered.manifest),
        freeBytes: gathered.space.freeBytes,
        totalBytes: gathered.space.totalBytes,
        lastWritten: gathered.manifest?.updatedAt ?? null,
      },
      app: { available: bundleAvailable(), bytes: gathered.appBytes },
      runtimes: gathered.runtimes,
      reader: gathered.reader,
      collections: gathered.collectionPlan,
      roads: gathered.roadsPlan,
      documents: { count: gathered.includedDocumentIds.length, bytes: gathered.documentBytes },
      fetch: gathered.fetchPlan,
      fileSystem: gathered.fileSystem,
      bytesToWrite,
      enoughSpace,
      needsConnection: missingRuntimes.length > 0 || missingReader.length > 0 || toFetch.length > 0,
      earlierCopies: { copies: gathered.earlier, leftOff: gathered.leftOff, removeByDefault: gathered.leftOff.length > 0 },
      problems: gathered.problems,
      warnings: [...new Set(gathered.warnings)],
    };
  }

  const buildRunning = () => jobs.list({ states: ["queued", "running"], types: ["portable.build"], limit: 1 }).length > 0;

  jobs.register<PortableRequest>("portable.build", {
    queue: "transfer",
    access: "anyone",
    beforeResume() {
      if (buildRunning()) {
        throw conflict("A drive is already being written. Wait for it to finish, or cancel it on the Downloads and tasks screen.");
      }
    },
    async run(run) {
      try {
        return await build(run);
      } catch (error) {
        // A drive pulled out mid-write: say so, rather than whatever the file system said about it.
        const target = path.resolve(String((run.payload as { targetPath?: unknown }).targetPath ?? ""));
        if (!run.signal.aborted && !(error instanceof PermanentJobError) && !fs.existsSync(target)) {
          throw new PermanentJobError(DISCONNECTED, "storage_unavailable");
        }
        // A full drive, or a file its format cannot hold, in words, and not tried again: trying again cannot help.
        // The half-made data folder goes (it is Outpost's own); the drive's data, if it had any, is untouched.
        const code = (error as NodeJS.ErrnoException).code;
        if (!run.signal.aborted && (code === "ENOSPC" || code === "EFBIG")) {
          await fs.promises.rm(path.join(target, "data-incoming"), { recursive: true, force: true }).catch(() => undefined);
          throw new PermanentJobError(
            code === "ENOSPC"
              ? "The drive is full. What it held before is as it was; free some space on it or choose less, then write the drive again."
              : "The drive's format cannot hold a file this large. Reformat the drive as exFAT, then write it again.",
            code === "ENOSPC" ? "insufficient_space" : "too_large",
          );
        }
        throw error;
      }
    },
  });

  async function build({ payload, signal, progress, job, log }: JobRun<PortableRequest>): Promise<Record<string, unknown>> {
    const request = requestSchema.parse(payload);
    // On every attempt, before anything is read or made there: is the folder still on the drive it was queued for?
    const recordedDrive = driveIdentitySchema.safeParse((payload as { drive?: unknown }).drive);
    if (!recordedDrive.success) {
      throw new PermanentJobError(
        "This write was queued by an earlier version of Outpost, which did not note which drive it was for, so it is not carried on. Nothing was written. Write the drive again.",
      );
    }
    let recorded: DriveIdentity = recordedDrive.data;
    await assertSameDrive(resolveTarget(request.targetPath), recorded);
    const gathered = await gather(request);
    // Again once the folder has been looked at, which takes a while on a large drive: it may have gone meanwhile.
    await assertSameDrive(gathered.target, recorded);
    if (gathered.problems.length > 0) throw new PermanentJobError(gathered.problems[0]!);
    if (gathered.manifest && !request.replaceExisting) {
      throw new PermanentJobError(
        "This folder is already an Outpost drive. Confirm that its notes and index may be replaced, then try again.",
      );
    }
    const { target } = gathered;
    const toFetch = gathered.fetchPlan.filter((item) => !item.alreadyOnDrive);
    const total = gathered.copies.reduce((sum, copy) => sum + copy.bytes, 0) + toFetch.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
    let done = 0;
    const step = (message: string) => progress({ current: done, total, message });

    // Only the drive's own folder is made, never a folder above it: a missing parent is a drive that is not there.
    await fs.promises.mkdir(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    // And once it is made, before anything is written in it. The device it is on now holds for the rest of this
    // attempt, checked again before each step that writes.
    const found = await assertSameDrive(target, recorded);
    const deviceNow = found.dev;
    const stillOnTheDrive = async () => {
      if (!fs.existsSync(target)) throw new PermanentJobError(DISCONNECTED, "storage_unavailable");
      if ((await deviceOf(target).catch(() => undefined)) !== deviceNow) throw new PermanentJobError(NOT_THE_DRIVE, "storage_unavailable");
      await assertSameDrive(target, recorded);
    };
    /** Makes a folder in the drive's folder, one level at a time below it: never the drive's folder or one above it. */
    const makeOnDrive = async (folder: string) => {
      const root = fs.realpathSync(target);
      const relative = path.relative(root, folder);
      if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error(`${folder} is not inside the drive's folder`);
      let at = root;
      for (const part of relative.split(path.sep).filter(Boolean)) {
        at = path.join(at, part);
        await fs.promises.mkdir(at).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "EEXIST") throw error;
        });
      }
    };
    /**
     * A place in the drive's folder, resolved before anything is made or written there: the folders on the way with
     * their links followed and held inside the drive, the last name as it is (a link left at it is replaced by a
     * write, never followed).
     */
    const onDrive = (...parts: string[]) => {
      const relative = path.join(...parts);
      return path.join(resolveInsideReal(target, path.dirname(relative)), path.basename(relative));
    };
    await removeOwnTemporaries(target);
    // Clearing took a moment: the drive is checked again before the first thing is written on it.
    await stillOnTheDrive();
    if (!gathered.manifest) await writeOwnFile(onDrive(WRITING_MARKER), `${JSON.stringify({ startedAt: Date.now() })}\n`);
    await makeOnDrive(onDrive("library"));
    // The drive's library marker, made first of all on a new drive: it tells this drive from any other when the write
    // is tried again, under whatever device number the drive comes back. A marker noted already is never replaced (it
    // was checked above); one is taken up only when none was noted and the device has just been found the same.
    const markerFile = onDrive("library", LOCATION_MARKER);
    let locationId: string;
    if (recorded.marker !== null) {
      locationId = recorded.marker;
    } else {
      const existing = await markerIdOf(target);
      locationId = existing ?? newId();
      if (existing === null)
        await writeOwnFile(markerFile, `${JSON.stringify({ id: locationId, name: "This drive", createdAt: Date.now() }, null, 2)}\n`);
      // Noted only if the folder is still on the drive's device now that the marker is there: a marker made on
      // whatever took the drive's place must never become the drive's identity, or Try again would refuse the drive.
      await stillOnTheDrive();
      recorded = { dev: recorded.dev, marker: locationId };
      jobs.annotate(job.id, { ...(payload as Record<string, unknown>), drive: recorded });
    }
    await fs.promises.rm(path.join(target, "data-incoming"), { recursive: true, force: true });

    // 1. Runtimes: the only step that may need the network, so it goes first.
    for (const { platform, label } of gathered.runtimes) {
      signal.throwIfAborted();
      step(`Getting the program that runs Outpost on ${label}`);
      const source = await ensureRuntime({
        dataDir: config.dataDir,
        version: nodeVersion,
        platform,
        http: client(),
        distBase: config.nodeDistUrl,
        signal,
      }).catch((error) => {
        throw error instanceof AppError ? new PermanentJobError(error.message) : error;
      });
      await stillOnTheDrive();
      const destination = onDrive("runtime", platform, binaryName(platform));
      await makeOnDrive(path.dirname(destination));
      if (!(await isCurrent({ from: source, to: destination, bytes: 0, label }))) await copyIntoPlace(source, destination, 0o755);
    }

    for (const item of gathered.reader) {
      if (!item.supported) continue;
      signal.throwIfAborted();
      step(`Getting the reader for reference collections on ${item.label}`);
      const source = await ensureKiwix({
        dataDir: config.dataDir,
        platform: item.platform,
        http: client(),
        distBase: config.kiwixDistUrl,
        signal,
      }).catch((error) => {
        throw error instanceof AppError ? new PermanentJobError(error.message) : error;
      });
      await stillOnTheDrive();
      const destination = onDrive("runtime", item.platform, "kiwix-serve");
      await makeOnDrive(path.dirname(destination));
      if (!(await isCurrent({ from: source, to: destination, bytes: 0, label: item.label })))
        await copyIntoPlace(source, destination, 0o755);
    }

    // 2. Files: the app, then content. Each is written to a temporary name and
    //    renamed, so an interrupted copy never leaves a half file under its real name.
    /** Road networks the drive holds already, as they are at home: moved into the new data folder, not copied again. */
    const reused: FileCopy[] = [];
    for (const copy of gathered.copies) {
      signal.throwIfAborted();
      if (await isCurrent(copy)) {
        done += copy.bytes;
        continue;
      }
      if (await reusable(copy)) {
        reused.push(copy);
        done += copy.bytes;
        continue;
      }
      step(`Copying ${copy.label}`);
      if ((await deviceOf(target).catch(() => undefined)) !== deviceNow) throw new PermanentJobError(NOT_THE_DRIVE, "storage_unavailable");
      const to = onDrive(path.relative(target, copy.to));
      await makeOnDrive(path.dirname(to));
      const partial = `${to}.part`;
      // Never written through a link put at the temporary name: anything there (Outpost's own, from an earlier try) goes first.
      await fs.promises.rm(partial, { force: true });
      const before = done;
      try {
        assertMayOpen(copy.from);
        await pipeline(
          copy.ownFile
            ? (await openRegularFile(copy.from)).handle.createReadStream({ highWaterMark: 1024 * 1024 })
            : fs.createReadStream(copy.from, { highWaterMark: 1024 * 1024 }),
          async function* (source) {
            for await (const chunk of source) {
              done += (chunk as Buffer).length;
              progress({ current: done, total, message: `Copying ${copy.label}` });
              yield chunk;
            }
          },
          (await fs.promises.open(partial, CREATE_NEW_NO_FOLLOW, 0o644)).createWriteStream(),
          { signal },
        );
        await fs.promises.rename(partial, to);
      } catch (error) {
        await fs.promises.rm(partial, { force: true });
        done = before;
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "EFBIG")
          throw new PermanentJobError(`"${copy.label}" is too large for this drive's format. Reformat the drive as exFAT and try again.`);
        if (code === "ENOSPC") throw new PermanentJobError("The drive is full. Free some space or choose less to take with you.");
        if (copy.ownFile && error instanceof AppError)
          throw new PermanentJobError(`"${copy.label}" was not copied. ${error.message}`, error.code);
        throw error;
      }
    }

    // 3. Catalogue entries got for the drive: downloaded straight onto it (`fetch.ts`). One that
    //    fails is reported, and the drive is made from the rest.
    const { library } = gathered;
    const wanted = new Set(gathered.fetchPlan.map((item) => item.entryId));
    // Partial downloads of what is no longer ticked are Outpost's own, and only take room.
    for (const [entryId, partial] of gathered.partials) {
      if (!wanted.has(entryId) || gathered.located.has(entryId)) await removePartial(library, partial.relPath);
    }
    const record = new Map(gathered.record.map((item) => [item.entryId, item]));
    // Got for the drive by an earlier write, and since got at home too and copied above with the collections: the
    // drive lists the copy, and the earlier download, where it is the very same file, would only take room
    // (`removeFetchedDuplicate` says when it goes; anything else at its name stays).
    const duplicatesRemoved: Array<{ title: string; relPath: string }> = [];
    for (const copied of gathered.copiedFiles) {
      const item = record.get(copied.entryId);
      if (!item) continue;
      signal.throwIfAborted();
      await stillOnTheDrive();
      const removed = await removeFetchedDuplicate(library, item, copied.relPath, signal).catch((error: unknown) => {
        if (signal.aborted) throw error;
        // Not read just now (a failing drive, say): it stays, and the next step says so if the drive has gone.
        log.warn({ entry: item.entryId, err: error }, "an earlier download on a portable drive could not be compared with its copy");
        return false;
      });
      if (!removed) continue;
      record.delete(item.entryId);
      gathered.located.delete(item.entryId);
      await writeFetchRecord(library, [...record.values()]);
      duplicatesRemoved.push({ title: item.title, relPath: item.relPath });
      progress({ stage: `Removed the earlier download of ${item.title}: the copy from home is the same file` });
    }
    const outcomes: PortableFetchOutcome[] = [];
    const lastAttempt = job.attempts >= job.maxAttempts;
    const limiter = new RateLimiter();
    limiter.setLimit(ctx.services.settings.get("downloads.rateLimitKbps") * 1000);
    for (const item of gathered.fetchPlan) {
      if (item.alreadyOnDrive) {
        outcomes.push({ entryId: item.entryId, title: item.title, state: "kept", bytes: item.bytes ?? 0 });
        continue;
      }
      signal.throwIfAborted();
      await stillOnTheDrive();
      const before = done;
      progress({ current: done, total, message: `Downloading ${item.title}`, stage: `Downloading ${item.title}` });
      const shared = {
        library,
        fileSystem: gathered.fileSystem,
        signal,
        throttle: (bytes: number) => limiter.take(bytes, signal),
        check: stillOnTheDrive,
        progress: (received: number, _total: number | null, message?: string) => progress({ current: before + received, total, message }),
        // On the drive's list before the download's note beside it goes.
        placed: async (item: FetchedItem) => {
          record.set(item.entryId, item);
          await writeFetchRecord(library, [...record.values()]);
        },
      };
      const map = gathered.mapsToFetch.get(item.entryId);
      const names = gathered.namesToFetch.get(item.entryId);
      try {
        const fetched = names
          ? await fetchNamesOne({
              ...shared,
              names,
              client: client(),
              // Ordnance Survey is asked what it offers now, because the person pressed Write.
              ...(names.source === "os" ? { offer: await fetchOffer(client(), { base: config.osDownloadsUrl, signal }) } : {}),
            })
          : map
            ? await fetchMapOne({
                ...shared,
                map,
                // Asked of the map source now, because the person pressed Write.
                plan: () =>
                  ctx.services.maps.regions.planOf(
                    map.part === "map" ? "vector" : "terrain",
                    { bbox: map.bbox, maxZoom: map.maxZoom },
                    signal,
                  ),
                fetcher: ctx.services.maps.extractFetcher,
              })
            : await fetchOne({
                ...shared,
                entry: ctx.services.catalog.getEntry(item.entryId)!,
                resolve: () => ctx.services.catalog.resolveForDownload(item.entryId, { record: false }),
                client: client(),
                allowedHosts: ctx.services.catalog.allowedHosts(),
              });
        gathered.located.set(fetched.entryId, fetched.relPath);
        done = before + fetched.sizeBytes;
        outcomes.push({ entryId: item.entryId, title: item.title, state: "fetched", bytes: fetched.sizeBytes });
      } catch (error) {
        if (signal.aborted || !fs.existsSync(target)) throw error;
        // A drive gone from under the download is not an item that failed: nothing more is written.
        await stillOnTheDrive();
        const failure = classifyFetchFailure(error);
        if (failure.kind === "retry" && !lastAttempt) throw failure.error;
        const message =
          failure.kind === "item"
            ? failure.message
            : "The connection kept failing. What was downloaded is kept on the drive: write the drive again to continue from there.";
        log.warn({ entry: item.entryId, err: error }, "a catalogue item could not be got for a portable drive");
        progress({ stage: `Could not get ${item.title}: ${message}` });
        outcomes.push({ entryId: item.entryId, title: item.title, state: "failed", bytes: 0, error: message });
        done = before + (item.bytes ?? 0);
      }
    }

    // 4. The database, narrowed to what is on the drive.
    signal.throwIfAborted();
    step("Writing notes and the library index");
    // Room for the database first: a drive filled by what was got for it says so, and keeps what it held.
    const databaseBytes = await sizeOnDisk(path.join(config.dataDir, "outpost.db"));
    const freeNow = await fs.promises.statfs(target).then(
      (stats) => stats.bavail * stats.bsize,
      () => null,
    );
    if (freeNow !== null && freeNow < databaseBytes + 16 * 1024 * 1024) throw Object.assign(new Error("no room"), { code: "ENOSPC" });
    await stillOnTheDrive();
    const incoming = onDrive("data-incoming");
    await makeOnDrive(incoming);
    const stagedDb = path.join(incoming, "outpost.db");
    await fs.promises.rm(stagedDb, { force: true });
    await ctx.sqlite.backup(stagedDb);
    const summary = prepareDriveDatabase(stagedDb, {
      locationId,
      locationName: "This drive",
      locationPath: path.join(target, "library"),
      collectionIds: gathered.includedCollectionIds,
      documentIds: gathered.includedDocumentIds,
      roadNetworkIds: gathered.includedRoadIds,
      madeFrom: libraryId(),
      contacts: request.contacts !== "none",
      earlierVersions: request.driveEncrypted,
      // What was got for the drive, where it is on the drive now; and the list of it brought up to date.
      fetched: [...wanted].flatMap((entryId) => {
        const item = record.get(entryId);
        const at = gathered.located.get(entryId);
        return item && at ? [{ ...item, at }] : [];
      }),
      chunk: { size: ctx.services.settings.get("indexing.chunkSize"), overlap: ctx.services.settings.get("indexing.chunkOverlap") },
    });
    await writeFetchRecord(
      library,
      [...record.values()].flatMap((item) => {
        const at = gathered.located.get(item.entryId);
        return at ? [{ ...item, relPath: at }] : [];
      }),
    );
    // Place names got for the drive, by this write or an earlier one: read from their zips on the drive into the
    // drive's staged database, and no other (`fetch-names.ts`). One that cannot be read is said, and left out.
    const notRead = await readNamesIntoDrive({
      database: stagedDb,
      library,
      items: [...wanted].flatMap((entryId) => {
        const item = record.get(entryId);
        const at = gathered.located.get(entryId);
        return item && at && item.kind === "places" ? [{ ...item, at }] : [];
      }),
      signal,
      check: stillOnTheDrive,
      progress: (message) => progress({ current: done, total, message }),
    });
    for (const failure of notRead) {
      const outcome = outcomes.find((item) => item.entryId === failure.entryId);
      if (!outcome) continue;
      log.warn({ entry: failure.entryId, reason: failure.error }, "place names could not be read into a portable drive's database");
      progress({ stage: `Could not read ${outcome.title}: ${failure.error}` });
      Object.assign(outcome, { state: "failed", bytes: 0, error: failure.error });
      summary.collections -= 1;
    }

    // 5. Swap the data folder in. Whatever the drive held is kept beside it.
    const dataDir = path.join(target, "data");
    let setAside: string | undefined;
    if (fs.existsSync(dataDir)) {
      // Named for the second it was set aside; two updates within one second take the next free second.
      let at = Date.now();
      const named = () => path.join(target, `data-before-update-${new Date(at).toISOString().slice(0, 19).replace(/[:T]/g, "-")}`);
      while (fs.existsSync(named())) at += 1000;
      await fs.promises.rename(dataDir, named());
      setAside = path.basename(named());
    }
    await fs.promises.rename(incoming, dataDir);
    // Road networks the drive held already, unchanged at home: each moved from the data folder just set aside into
    // the new one, so that a file of hundreds of megabytes is neither written again nor kept twice. Outpost's own
    // file, built from map data; the earlier copy keeps everything a person wrote. One that cannot be moved is copied.
    for (const copy of reused) {
      signal.throwIfAborted();
      await stillOnTheDrive();
      const relative = path.relative(path.join(target, "data"), copy.reuse!);
      const to = onDrive("data", relative);
      await makeOnDrive(path.dirname(to));
      const from = setAside ? onDrive(setAside, relative) : undefined;
      const held = from ? await fs.promises.lstat(from).catch(() => undefined) : undefined;
      const moved =
        from !== undefined &&
        held?.isFile() === true &&
        (await fs.promises.rename(from, to).then(
          () => true,
          () => false,
        ));
      if (!moved) {
        step(`Copying ${copy.label}`);
        await copyIntoPlace(copy.from, to, 0o644);
      }
    }
    // Asked for before it started (the plan said so): Outpost's own earlier copies go, now that the new one is in place.
    // Only folders by their exact name, made by an update; nothing else on the drive is touched.
    const removedEarlier: string[] = [];
    if (gathered.removeEarlier) {
      for (const copy of await earlierCopiesIn(target)) {
        step("Removing the earlier copy of the drive's data");
        await fs.promises.rm(path.join(target, copy.name), { recursive: true, force: true });
        removedEarlier.push(copy.name);
      }
    }

    await stillOnTheDrive();
    // 6. Launchers, notes for the person holding the drive, and the manifest last:
    //    its presence is what marks the drive as complete.
    const now = new Date().toISOString();
    const hasKiwix = gathered.runtimes.some(({ platform }) =>
      fs.existsSync(path.join(target, "runtime", platform, platform.startsWith("win-") ? "kiwix-serve.exe" : "kiwix-serve")),
    );
    // Each written whole under a new name and put in place: never through a link someone left at the name.
    await writeOwnFile(onDrive("Start Outpost.command"), macLauncher, 0o755);
    await writeOwnFile(onDrive("start-outpost.sh"), linuxLauncher, 0o755);
    await writeOwnFile(onDrive("Start Outpost.bat"), windowsLauncher);
    const platforms = PORTABLE_PLATFORMS.filter((platform) => fs.existsSync(path.join(target, "runtime", platform, binaryName(platform))));
    await writeOwnFile(onDrive("README.txt"), readme({ version: VERSION, createdAt: now.slice(0, 10), platforms, hasKiwix }));
    const manifest: DriveManifest = {
      format: "outpost-portable",
      version: 1,
      appVersion: VERSION,
      nodeVersion,
      createdAt: gathered.manifest?.createdAt ?? now,
      updatedAt: now,
      platforms,
      locationId,
      contents: { ...summary, bytes: total },
      // Still on the drive: written now, or in an earlier copy of its data that this write did not remove.
      earlierVersions: summary.versions > 0 || (gathered.manifest?.earlierVersions === true && !gathered.removeEarlier),
    };
    await writeOwnFile(onDrive(MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
    await fs.promises.rm(path.join(target, WRITING_MARKER), { force: true });
    const failed = outcomes.filter((item) => item.state === "failed");
    progress({
      current: total,
      total,
      message: failed.length > 0 ? `Drive is ready, without ${failed.map((item) => item.title).join(", ")}` : "Drive is ready",
    });
    ctx.events.publish({ type: "portable.changed" });
    return { target, ...summary, platforms, bytes: total, removedEarlier, fetched: outcomes, duplicatesRemoved };
  }

  jobs.register<{ platforms: PortablePlatform[] }>("portable.runtimes", {
    queue: "download",
    access: "anyone",
    async run({ payload, signal, progress }) {
      let index = 0;
      for (const platform of payload.platforms) {
        progress({ current: index, total: payload.platforms.length, message: `Downloading for ${platformLabels[platform]}` });
        await ensureRuntime({
          dataDir: config.dataDir,
          version: nodeVersion,
          platform,
          http: client(),
          distBase: config.nodeDistUrl,
          signal,
        });
        index += 1;
      }
      ctx.events.publish({ type: "portable.changed" });
      return { platforms: payload.platforms };
    },
  });

  // ── Routes ──
  app.get("/api/portable/status", async () => {
    return {
      runningFromDrive: config.portable,
      packagedAppAvailable: bundleAvailable(),
      nodeVersion,
      thisComputer: currentPlatform() ?? null,
      runtimeSource: NODE_DIST_HOST,
      platforms: PORTABLE_PLATFORMS.map((platform) => ({
        platform,
        label: platformLabels[platform],
        cached: Boolean(localRuntime(config.dataDir, nodeVersion, platform)),
      })),
    };
  });

  const inspectQuery = z.object({ path: z.string().max(4096, "That path is too long.").optional() });
  app.get("/api/portable/inspect", async (request) => {
    const query = inspectQuery.parse(request.query);
    if (!query.path) throw badRequest("Say which folder to look at with ?path=.");
    const target = resolveTarget(query.path);
    const drive = (await readManifest(target)) ?? null;
    const library = path.join(target, "library");
    // What earlier writes got for this drive and is still there: the wizard ticks it again.
    const fetched: PortableInspection["fetched"] = [];
    if (drive) {
      for (const item of await readFetchRecord(library)) {
        if (!(await locateOnDrive(library, item))) continue;
        // The note kept with the item when it was got; a drive's list from before notes were kept has the catalogue's.
        const noted = item.meta.licenseNote;
        if (item.kind === "map" || item.kind === "terrain") {
          // A part of a map area: named as the wizard names it, with what to send to keep it.
          const regionId = typeof item.meta.regionId === "string" ? item.meta.regionId : null;
          if (regionId === null || item.entryId !== mapKey(regionId, item.kind)) continue;
          const preset = ctx.services.maps.regions.presets().find((candidate) => candidate.id === regionId);
          fetched.push({
            entryId: item.entryId,
            map: { regionId, part: item.kind },
            title: preset ? portableMapTitle(preset.name, item.kind) : item.title,
            sizeBytes: item.sizeBytes,
            kind: item.kind,
            licenseNote: null,
          });
          continue;
        }
        if (item.kind === "places") {
          // A list of place names: named as the wizard names it, with what to send to keep it.
          const dataset = datasetOf(item);
          const list = dataset === null ? undefined : namesLists().get(dataset);
          if (!list) continue;
          fetched.push({
            entryId: item.entryId,
            names: { dataset: list.dataset },
            title: portableNamesTitle(list.name),
            sizeBytes: item.sizeBytes,
            kind: "places",
            licenseNote: null,
          });
          continue;
        }
        fetched.push({
          entryId: item.entryId,
          title: item.title,
          sizeBytes: item.sizeBytes,
          kind: item.kind === "zim" ? "reference" : "document",
          licenseNote:
            typeof noted === "string" && noted.trim() ? noted : (ctx.services.catalog.getEntry(item.entryId)?.licenseNote ?? null),
        });
      }
    }
    return { path: target, drive: drive as unknown as Record<string, unknown> | null, fetched } satisfies PortableInspection;
  });

  // "Also get for this drive": catalogue entries not held at home, grouped as Explore groups them. Reads no network.
  app.get("/api/portable/fetchable", async (): Promise<PortableFetchable> => {
    const { catalog, collections: installed } = ctx.services;
    const atHome = new Set(installed.list().map((row) => row.catalogEntryId));
    const groups = new Map<string, PortableFetchable["groups"][number]>();
    let unavailable = 0;
    for (const dto of catalog.list({ adopt: false }).entries) {
      const entry = catalog.getEntry(dto.id);
      if (!entry || !isFetchable(entry) || atHome.has(dto.id)) continue;
      // Not what is on its way home, nor what its source no longer has.
      if (dto.status !== "not_installed" && dto.status !== "failed") continue;
      if (dto.availability === "unavailable") {
        unavailable += 1;
        continue;
      }
      const label = CATALOG_CATEGORIES.find((category) => category.slug === dto.category)?.label ?? dto.category;
      const group = groups.get(dto.category) ?? { slug: dto.category, label, entries: [] };
      group.entries.push({
        id: dto.id,
        name: dto.name,
        publisher: dto.publisher,
        kind: kindOfEntry(dto),
        format: dto.format,
        sizeBytes: dto.sizeBytes,
        sizeIsEstimate: dto.sizeIsEstimate,
        license: dto.license,
        licenseNote: dto.licenseNote ?? null,
      });
      groups.set(dto.category, group);
    }
    // Ready-made map areas: the map of each, and its hills and heights, where home holds neither. In the list's own order.
    const { regions } = ctx.services.maps;
    const sources = regions.sourceHosts();
    const held = { map: new Set<string>(), terrain: new Set<string>() };
    for (const part of ["map", "terrain"] as const) {
      for (const row of installed.list({ kind: part })) if (typeof row.meta.regionId === "string") held[part].add(row.meta.regionId);
    }
    const mapGroups = new Map<string, PortableFetchable["maps"]["groups"][number]>();
    for (const preset of regions.presets()) {
      const parts = (["map", "terrain"] as const).filter(
        (part) => !held[part].has(preset.id) && (part === "map" || sources.terrain !== null),
      );
      if (parts.length === 0) continue;
      const group = mapGroups.get(preset.group) ?? { name: preset.group, areas: [] };
      group.areas.push({ regionId: preset.id, name: preset.name, maxZoom: preset.recommendedMaxZoom, parts });
      mapGroups.set(preset.group, group);
    }
    // In Explore's order of categories.
    const order: string[] = CATALOG_CATEGORIES.map((category) => category.slug);
    return {
      groups: [...groups.values()].sort((a, b) => order.indexOf(a.slug) - order.indexOf(b.slug)),
      maps: { sources, groups: [...mapGroups.values()] },
      names: (() => {
        const atHome = namesAtHome();
        return [...namesLists().values()].filter((list) => !atHome.has(list.dataset)).map(({ url: _url, ...list }) => list);
      })(),
      notOffered: NOT_OFFERED,
      unavailable,
    };
  });

  // "Check size", for the maps ticked in that step: asks the map source how large each would be, on that press only.
  // Nothing is downloaded, and nothing is kept of the answer here: the wizard sends it back with what it asks to write.
  app.post("/api/portable/map-sizes", async (request): Promise<PortableMapSizes> => {
    const body = z
      .object({ items: z.array(mapChoiceSchema).max(200).default([]), names: z.array(namesChoiceSchema).max(300).default([]) })
      .refine((value) => value.items.length + value.names.length > 0, "Say what to check the size of.")
      .parse(request.body);
    const { regions } = ctx.services.maps;
    const presets = new Map(regions.presets().map((preset) => [preset.id, preset]));
    const items: PortableMapSizes["items"] = [];
    // Each thing once, however often it was named: a source is never asked twice for the same answer on one press.
    const distinctItems = [...new Map(body.items.map((item) => [mapKey(item.regionId, item.part), item])).values()];
    const distinctNames = [...new Map(body.names.map((item) => [item.dataset, item])).values()];
    for (const item of distinctItems) {
      const preset = presets.get(item.regionId);
      if (!preset) {
        items.push({ ...item, sizeBytes: null, error: "This area is no longer in Outpost’s list of areas. Choose again." });
        continue;
      }
      try {
        const { summary } = await regions.planOf(
          item.part === "map" ? "vector" : "terrain",
          { bbox: preset.bbox, maxZoom: preset.recommendedMaxZoom },
          ctx.stopping,
        );
        items.push({ ...item, sizeBytes: summary.sizeBytes, error: null });
      } catch (error) {
        // Said beside the area it is about; the others are still asked.
        if (!(error instanceof AppError)) throw error;
        items.push({ ...item, sizeBytes: null, error: error.message });
      }
    }
    // A list of place names: its publisher is asked for the file's size alone (a HEAD request), as an update at home asks.
    const lists = namesLists();
    const names: PortableMapSizes["names"] = [];
    for (const { dataset } of distinctNames) {
      const list = lists.get(dataset);
      if (!list) {
        names.push({ dataset, sizeBytes: null, error: "This is not a list of place names Outpost knows. Choose again." });
        continue;
      }
      try {
        if (list.source === "os") {
          // Ordnance Survey's Downloads API says the current edition's size; nothing of the file is asked for.
          const offer = await fetchOffer(client(), { base: config.osDownloadsUrl, signal: ctx.stopping });
          names.push({ dataset, sizeBytes: offer.sizeBytes, error: null });
          continue;
        }
        const { response } = await client().fetch(list.url, { method: "HEAD", allowedHosts: [list.host], signal: ctx.stopping });
        await response.body?.cancel().catch(() => undefined);
        const length = Number(response.headers.get("content-length"));
        if (!response.ok)
          names.push({ dataset, sizeBytes: null, error: `${list.host} answered ${response.status} for this list. Try again later.` });
        else if (!Number.isFinite(length) || length <= 0)
          names.push({ dataset, sizeBytes: null, error: `${list.host} did not say how large this list is. Try again later.` });
        else names.push({ dataset, sizeBytes: length, error: null });
      } catch (error) {
        if (error instanceof AppError) names.push({ dataset, sizeBytes: null, error: error.message });
        else if (classifyNetworkError(error) === "offline")
          names.push({ dataset, sizeBytes: null, error: `Outpost could not reach ${list.host}. Checking a size needs a connection.` });
        else names.push({ dataset, sizeBytes: null, error: `${list.host} could not be asked. Try again later.` });
      }
    }
    return { items, names };
  });

  app.post("/api/portable/plan", async (request) => {
    return plan(requestSchema.parse(request.body));
  });

  app.post("/api/portable/build", async (request) => {
    const body = requestSchema.parse(request.body);
    const current = await plan(body);
    if (current.problems.length > 0) throw conflict(current.problems[0]!, { problems: current.problems });
    if (current.target.isOutpostDrive && !body.replaceExisting) {
      throw conflict("This folder is already an Outpost drive. Confirm that its notes and index may be replaced.", {
        needsConfirmation: true,
      });
    }
    if (buildRunning()) {
      throw conflict("A drive is already being written. Wait for it to finish, or cancel it on the Downloads and tasks screen.");
    }
    // Which drive this is, so that an attempt tried again never writes elsewhere (`assertSameDrive`).
    const drive = await driveIdentityOf(current.target.path);
    const job = jobs.enqueue(
      "portable.build",
      { ...body, drive },
      {
        title: `Write portable drive to ${path.basename(current.target.path)}`,
        subject: "portable",
        // A download to the drive that loses its connection is tried again, from where it stopped; on the last
        // attempt it is reported and the drive is finished without it.
        maxAttempts: current.fetch.some((item) => !item.alreadyOnDrive) ? 3 : 1,
      },
    );
    return { job: toJobDto(job) };
  });

  // The drive's screen: an earlier copy of its data, removed when the person asks.
  app.post("/api/portable/earlier-copies/remove", async (request) => {
    const body = z.object({ targetPath: z.string().min(1).max(1000), name: z.string().max(100) }).parse(request.body);
    const target = resolveTarget(body.targetPath);
    if (!(await readManifest(target))) throw badRequest("That folder is not an Outpost drive.");
    if (jobs.list({ states: ["queued", "running"], types: ["portable.build"], limit: 1 }).length > 0) {
      throw conflict("A drive is being written. Wait for it to finish, then remove the earlier copy.");
    }
    const copy = (await earlierCopiesIn(target)).find((item) => item.name === body.name);
    if (!copy) throw badRequest("That is not an earlier copy Outpost kept on this drive, so it was left alone.");
    await fs.promises.rm(path.join(target, copy.name), { recursive: true, force: true });
    return { removed: copy.name, earlierCopies: await earlierCopiesIn(target) };
  });

  app.post("/api/portable/runtimes", async (request) => {
    const body = z.object({ platforms: z.array(z.enum(PORTABLE_PLATFORMS)).min(1) }).parse(request.body);
    const job = jobs.enqueue("portable.runtimes", body, {
      title: "Download programs for portable drives",
      subject: "portable-runtimes",
      maxAttempts: 3,
    });
    return { job: toJobDto(job) };
  });
}
