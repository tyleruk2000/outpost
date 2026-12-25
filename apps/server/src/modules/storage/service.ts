/**
 * Storage locations: the folders, drives and network shares that hold content.
 *
 * A location is identified by a small marker file written at its root, not by its
 * path. If a USB drive comes back mounted somewhere else, or a share is remounted
 * under a new name, Outpost finds the marker inside one of the configured roots and
 * carries on with the same library. Nothing is ever moved or deleted here; this module
 * only observes.
 */
import fs from "node:fs";
import path from "node:path";
import { type ContentKind, type ContentKindDefaults, formatBytes, HOLDS_DATA_FOLDER, IS_DATA_FOLDER } from "@outpost/shared";
import { eq, sql } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest, conflict, notFound } from "../../core/errors.ts";
import { statfs } from "../../core/free-space.ts";
import { isInside, openFollowingLinks, readRegularFile, resolveInside, writeOwnFile } from "../../core/fs-safe.ts";
import { newId } from "../../core/ids.ts";
import { SPACE_RESERVE_BYTES } from "../../core/space-reserve.ts";
import { bookChapters, collections, documents, storageLocations } from "../../db/schema.ts";

export type LocationRow = typeof storageLocations.$inferSelect;
export type LocationKind = LocationRow["kind"];

const MARKER = ".outpost-location.json";
/** How deep below a root to look for a location that has moved. */
const RECONNECT_SEARCH_DEPTH = 3;
/** The most folders one search for a moved location will look at, across all roots. */
const RECONNECT_SEARCH_FOLDERS = 3000;

interface Marker {
  id: string;
  name: string;
  createdAt: number;
}

/** The path with every symbolic link in the part of it that exists followed. */
function realPathOf(target: string): string {
  let existing = path.resolve(target);
  const tail: string[] = [];
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    tail.unshift(path.basename(existing));
    existing = parent;
  }
  try {
    return path.join(realPathNative(existing), ...tail);
  } catch {
    return path.resolve(target);
  }
}

/**
 * The real path as the system gives it, which is also how the disk spells it: Node's own
 * `realpathSync` follows links but keeps each name in the letter case it was asked in, so on a
 * disk that takes no notice of case two spellings of one folder came back as two paths. The
 * same call `realPathOfAsync` makes. Paths too long for it are followed the other way.
 */
function realPathNative(existing: string): string {
  try {
    return fs.realpathSync.native(existing);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENAMETOOLONG") throw error;
    return fs.realpathSync(existing);
  }
}

/** Names that a disk which ignores letter case (and the form accents are written in) takes for one name. */
const sameNameIgnoringCase = (a: string, b: string) => a === b || a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

/**
 * `target` as the disk spells it. Where names are compared without regard to letter case
 * (macOS by default, Windows, exFAT and FAT drives) a folder answers to any spelling of its
 * name; each part of the path that exists is given the name it really has, so that one folder
 * is one path. No link is followed: a part that is a link stays that link, under its own name.
 * Parts that do not exist yet stay as written. On a disk that tells case apart nothing changes.
 */
export function asSpelledOnDisk(target: string): string {
  const resolved = path.resolve(target);
  const { root } = path.parse(resolved);
  const parts = resolved.slice(root.length).split(path.sep).filter(Boolean);
  let spelled = root;
  for (const [index, part] of parts.entries()) {
    const typed = path.join(spelled, part);
    let stat: fs.BigIntStats;
    try {
      stat = fs.lstatSync(typed, { bigint: true });
    } catch {
      return path.join(spelled, ...parts.slice(index));
    }
    let name = part;
    try {
      if (!stat.isSymbolicLink()) {
        // Not a link, so the last part of its real path is its own name.
        const real = path.basename(fs.realpathSync.native(typed));
        if (sameNameIgnoringCase(real, part)) name = real;
      } else {
        // A link's own name is only in its folder's list.
        for (const listed of fs.readdirSync(spelled)) {
          if (listed === part || !sameNameIgnoringCase(listed, part)) continue;
          const other = fs.lstatSync(path.join(spelled, listed), { bigint: true });
          if (other.dev === stat.dev && other.ino === stat.ino) name = listed;
        }
      }
    } catch {
      // A folder that cannot be listed or followed: the name stays as written.
    }
    spelled = path.join(spelled, name);
  }
  return spelled;
}

/** `asSpelledOnDisk` without holding up the server. */
export async function asSpelledOnDiskAsync(target: string): Promise<string> {
  const resolved = path.resolve(target);
  const { root } = path.parse(resolved);
  const parts = resolved.slice(root.length).split(path.sep).filter(Boolean);
  let spelled = root;
  for (const [index, part] of parts.entries()) {
    const typed = path.join(spelled, part);
    const stat = await fs.promises.lstat(typed, { bigint: true }).catch(() => undefined);
    if (!stat) return path.join(spelled, ...parts.slice(index));
    let name = part;
    try {
      if (!stat.isSymbolicLink()) {
        const real = path.basename(await fs.promises.realpath(typed));
        if (sameNameIgnoringCase(real, part)) name = real;
      } else {
        for (const listed of await fs.promises.readdir(spelled)) {
          if (listed === part || !sameNameIgnoringCase(listed, part)) continue;
          const other = await fs.promises.lstat(path.join(spelled, listed), { bigint: true });
          if (other.dev === stat.dev && other.ino === stat.ino) name = listed;
        }
      }
    } catch {
      // As in `asSpelledOnDisk`.
    }
    spelled = path.join(spelled, name);
  }
  return spelled;
}

/**
 * Whether a folder between `root` and the last part of `resolved` (which lies inside it) is
 * a symbolic link. One `lstat` for each folder that exists, from the root down; the root
 * itself, and the last part (opened without following a link where that matters), are not
 * looked at. Ordinary paths, with no link on the way, are not followed any further.
 */
function passesThroughLink(root: string, resolved: string): boolean {
  const parts = path.relative(root, resolved).split(path.sep).filter(Boolean).slice(0, -1);
  let at = root;
  for (const part of parts) {
    at = path.join(at, part);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(at);
    } catch {
      // Not there yet: nothing below it is either, so no link.
      return false;
    }
    if (stat.isSymbolicLink()) return true;
  }
  return false;
}

/** `passesThroughLink` without holding up the server: each look is made off its thread. */
async function passesThroughLinkAsync(root: string, resolved: string): Promise<boolean> {
  const parts = path.relative(root, resolved).split(path.sep).filter(Boolean).slice(0, -1);
  let at = root;
  for (const part of parts) {
    at = path.join(at, part);
    const stat = await fs.promises.lstat(at).catch(() => undefined);
    if (!stat) return false;
    if (stat.isSymbolicLink()) return true;
  }
  return false;
}

/**
 * Whether `target` is inside one of the storage roots, both as written and once symbolic
 * links are followed. A link inside a root can lead anywhere: macOS keeps one in the
 * default root itself (`/Volumes/Macintosh HD` is a link to `/`), so a path through it
 * is "inside /Volumes" as written and is really the whole computer.
 */
export function isInsideRoots(roots: readonly string[], target: string): boolean {
  const resolved = path.resolve(target);
  if (!roots.some((root) => isInside(root, resolved))) {
    // Not as written; perhaps as the disk spells it, where it takes no notice of letter case.
    const spelled = asSpelledOnDisk(resolved);
    if (!roots.some((root) => isInside(asSpelledOnDisk(root), spelled))) return false;
  }
  const real = realPathOf(resolved);
  return roots.some((root) => isInside(realPathOf(root), real));
}

/** `realPathOf` without holding up the server: on a share that has stopped answering, the sync one did, for seconds. */
async function realPathOfAsync(target: string): Promise<string> {
  let existing = path.resolve(target);
  const tail: string[] = [];
  while (
    !(await fs.promises.stat(existing).then(
      () => true,
      () => false,
    ))
  ) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    tail.unshift(path.basename(existing));
    existing = parent;
  }
  try {
    return path.join(await fs.promises.realpath(existing), ...tail);
  } catch {
    return path.resolve(target);
  }
}

/** `isInsideRoots`, for what is done often (the regular check of every location) and may meet a share that is out of reach. */
export async function isInsideRootsAsync(roots: readonly string[], target: string): Promise<boolean> {
  const resolved = path.resolve(target);
  if (!roots.some((root) => isInside(root, resolved))) {
    const spelled = await asSpelledOnDiskAsync(resolved);
    let inside = false;
    for (const root of roots) inside ||= isInside(await asSpelledOnDiskAsync(root), spelled);
    if (!inside) return false;
  }
  const real = await realPathOfAsync(resolved);
  for (const root of roots) if (isInside(await realPathOfAsync(root), real)) return true;
  return false;
}

/** Said of a location that did not answer its check in time: a share switched off or out of reach does that, not one unplugged. */
export const NOT_ANSWERING =
  "The location is not answering. A network share whose server is switched off or out of reach does this. Outpost keeps looking, and picks it up again as soon as it answers.";

export { HOLDS_DATA_FOLDER, IS_DATA_FOLDER };

/** How a folder stands to the data folder when it cannot be a location: it is the data folder, or holds it. */
type DataFolderRelation = "is" | "holds";

function relationTo(folder: string, data: string): DataFolderRelation | undefined {
  if (!isInside(folder, data)) return undefined;
  return path.relative(folder, data) === "" ? "is" : "holds";
}

export interface BrowseEntry {
  name: string;
  path: string;
  /** Already an Outpost storage location (has a marker file). */
  locationId?: string;
}

export interface BrowseResult {
  /** Absolute path being listed, or null for the list of roots. */
  path: string | null;
  parent: string | null;
  entries: BrowseEntry[];
  writable: boolean;
  totalBytes: number | null;
  freeBytes: number | null;
}

export interface UsageBreakdown {
  locationId: string;
  byKind: Record<string, { bytes: number; count: number }>;
  totalBytes: number;
}

export interface StorageService {
  list(): LocationRow[];
  get(id: string): LocationRow;
  getDefault(): LocationRow;
  /**
   * Where a new download of this kind of content goes when the person has not chosen:
   * the location set for the kind under Storage, or the default when none is set or the
   * one set has been removed. A location that is set but not connected is still the
   * answer, so that the caller says so rather than putting it somewhere else unasked.
   */
  defaultFor(kind: ContentKind): LocationRow;
  /** The kinds of content set to go to each location. */
  kindDefaults(): ContentKindDefaults;
  add(input: { name: string; path: string; kind: LocationKind; makeDefault?: boolean }): Promise<LocationRow>;
  update(id: string, patch: { name?: string; kind?: LocationKind; isDefault?: boolean }): LocationRow;
  remove(id: string): void;
  /**
   * Re-checks every location: availability, capacity, and whether it has moved. With
   * `search: false` a location that is away is looked for only where it was, not under
   * every root (the regular check does that at most every few minutes).
   */
  refresh(options?: { search?: boolean }): Promise<LocationRow[]>;
  browse(target?: string): Promise<BrowseResult>;
  /** Absolute path for a file in a location. Throws if the location is not connected. */
  resolve(locationId: string, relPath: string): string;
  /**
   * `resolve`, and also checked with symbolic links followed: for a file a request names
   * to be read from a location (an import from storage). A link may lead to another
   * location or under the storage roots, never to the rest of the computer.
   */
  resolveFollowingLinks(locationId: string, relPath: string): Promise<string>;
  /**
   * `resolve`, with the check of folders on the way that are links made on a network share too,
   * without holding up the server (`resolve` leaves it out there), and of the last part: a folder
   * or file at the name that is a link must lead to a location or under the roots. For every path
   * Outpost writes into, moves or deletes. Gives up with `storage_unavailable` after
   * `storageProbeTimeoutMs` when the disk does not answer.
   */
  resolveChecked(locationId: string, relPath: string): Promise<string>;
  /**
   * `resolve`, with the check of folders on the way that are links made on a network share too,
   * without holding up the server: for a file Outpost has on record (a document's original) that
   * is about to be read and handed to whoever asked. On a share `resolve` looks at nothing, so a
   * folder swapped for a link by someone who can write to the share would be read through, into
   * the rest of this computer. The last part is left to the open (`openRegularFile`), which never
   * follows a link there. Gives up with `storage_unavailable` after `storageProbeTimeoutMs`.
   */
  resolveForReading(locationId: string, relPath: string): Promise<string>;
  /**
   * Opens what a request names in a location (a file or a folder) and checks, as
   * `resolveFollowingLinks` does, where what was opened really is. Read it through `handle`
   * or `readPath`, never by `path`: a link swapped in at its name later is not followed.
   * `path` is its name, for words and records. Close it when done.
   */
  openFollowingLinks(locationId: string, relPath: string): Promise<OpenedInLocation>;
  isAvailable(locationId: string): boolean;
  /**
   * What to say of a location that cannot be used now, from one place: when it is, or holds,
   * Outpost's data folder, that and what to do (reconnecting cannot help); otherwise `away`,
   * the caller's own words for a location that is not connected.
   */
  unavailableMessage(row: Pick<LocationRow, "name" | "path" | "kind">, away: string): string;
  /**
   * The location created on first start, so that uploads and downloads have somewhere to go.
   * When its folder is, or holds, the data folder it is recorded as unavailable with the
   * reason, as a location saved before that was refused is shown, and nothing is written in it.
   */
  addFirst(): Promise<LocationRow>;
  /** Throws `insufficient_space` unless the location has room for `bytes` plus a reserve. */
  assertSpace(locationId: string, bytes: number): Promise<void>;
  usage(): UsageBreakdown[];
}

export interface OpenedInLocation {
  /** Its name in the location, as `resolve` gives it. Not to be read by. */
  path: string;
  /**
   * A path naming what was opened (Linux; macOS on APFS and HFS+), else, for a file, a second open
   * of it (/dev/fd/N, one position shared: read it at given positions, or once from the start), and
   * for a folder its path with links followed. See `openFollowingLinks` in core/fs-safe.ts.
   */
  readPath: string;
  handle: fs.promises.FileHandle;
  stat: fs.Stats;
  close(): Promise<void>;
}

declare module "../../core/context.ts" {
  interface Services {
    storage: StorageService;
  }
}

/**
 * Free space moves all the time on a disk in use. A move smaller than this is not
 * recorded or announced by a check. Not a share of the disk: on a large one that would
 * leave the figure a download's choice of location reads gigabytes out.
 */
const FREE_SPACE_STEP_BYTES = 256 * 1024 * 1024;

function freeSpaceMoved(before: number | null, after: number | null): boolean {
  if (before === null || after === null) return before !== after;
  return Math.abs(after - before) >= FREE_SPACE_STEP_BYTES;
}

async function capacity(dir: string): Promise<{ totalBytes: number; freeBytes: number } | undefined> {
  try {
    const stats = await statfs(dir);
    return { totalBytes: stats.blocks * stats.bsize, freeBytes: stats.bavail * stats.bsize };
  } catch {
    return undefined;
  }
}

/** The most a marker file is read to: Outpost's own is well under a kilobyte. */
const MAX_MARKER_BYTES = 64 * 1024;

/**
 * The marker in `dir`, read as a regular file at its own name, never through a link: a link,
 * a folder or anything else there is no marker. Undefined too when it is missing or not Outpost's.
 */
async function readMarker(dir: string): Promise<Marker | undefined> {
  try {
    const bytes = await readRegularFile(path.join(dir, MARKER), MAX_MARKER_BYTES);
    // A marker saved again by a text editor may start with a byte order mark: still Outpost's.
    const parsed = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")) as Marker;
    return parsed !== null && typeof parsed === "object" && typeof parsed.id === "string" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Refuses a folder where something other than a regular file has the marker's name: a link
 * (which would lead the marker's read or write somewhere else), a folder, a pipe. That is
 * left exactly as it is; the person decides what to do with it.
 */
async function assertMarkerNameFree(dir: string): Promise<void> {
  const stat = await fs.promises.lstat(path.join(dir, MARKER)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw new AppError("storage_unavailable", `That folder could not be read: ${error.message}`);
  });
  if (!stat) return;
  if (stat.isSymbolicLink())
    throw conflict(
      `That folder has a link named ${MARKER}, where Outpost keeps its own file. Outpost does not follow it or replace it. Remove the link, or choose another folder.`,
    );
  if (!stat.isFile()) throw notAFileAtMarker();
  // A file is there. Taken up only when it reads as Outpost's own marker; anything else is left exactly as it is.
  if (await readMarker(dir)) return;
  throw conflict(
    stat.size === 0
      ? `That folder has an empty file named ${MARKER}. It is probably Outpost's own marker, cut short when the drive was unplugged or the power went while it was being written. Outpost does not guess: delete the empty file and add the folder again, or choose another folder.`
      : `That folder has a file named ${MARKER} that Outpost cannot read as its own. Outpost leaves it as it is. Rename it, or choose another folder.`,
  );
}

const notAFileAtMarker = () =>
  conflict(
    `That folder has something named ${MARKER} that is not a file, where Outpost keeps its own file. Outpost leaves it alone. Remove or rename it, or choose another folder.`,
  );

/**
 * Something that is the same for one marker file however it is reached, and different
 * for a copy of it. A network share connected twice (once from the Finder, once by
 * Outpost, under two names for the same server) shows one folder at two paths: the
 * file has the same number on the server, the same size and the same times through
 * both. A copied folder gets a new file number and a new creation time.
 */
async function markerIdentity(dir: string): Promise<string> {
  try {
    const stat = await fs.promises.lstat(path.join(dir, MARKER), { bigint: true });
    return `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.birthtimeNs}`;
  } catch {
    return dir;
  }
}

async function isWritable(dir: string): Promise<boolean> {
  try {
    await fs.promises.access(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Collects the folders under `root` that carry the marker of location `id`, looking no
 * deeper than `depth` and stopping once `limit` have been found. A folder that carries
 * the marker is not looked inside: a location never contains another one. `budget` caps
 * the folders looked at, so a root that holds a large network share cannot turn every
 * check into a long crawl of it.
 */
async function findMarkers(
  root: string,
  id: string,
  depth: number,
  found: Set<string>,
  limit: number,
  budget: { folders: number },
): Promise<void> {
  if (found.size >= limit || budget.folders <= 0) return;
  budget.folders -= 1;
  const marker = await readMarker(root);
  if (marker?.id === id) {
    found.add(root);
    return;
  }
  if (depth === 0) return;
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    await findMarkers(path.join(root, entry.name), id, depth - 1, found, limit, budget);
    if (found.size >= limit || budget.folders <= 0) return;
  }
}

export function createStorageService(ctx: AppContext): StorageService {
  const { db, config } = ctx;
  const roots = config.storageRoots;
  /**
   * Where a folder on the way that is a link (put there on a drive or share, or by a person on purpose) may
   * lead, as `resolveFollowingLinks` allows: this location, another, or elsewhere under the storage roots.
   * A file Outpost writes or reads is never reached through one leading anywhere else.
   */
  const placesAmong = (own: string) => [
    own,
    ...db
      .select({ path: storageLocations.path, kind: storageLocations.kind })
      .from(storageLocations)
      .all()
      .filter((other) => !holdsDataFolder(other))
      .map((other) => other.path),
    ...roots,
  ];
  /**
   * Whether a location's folder is the data folder or holds it (its lock and database are
   * there): such a location is never used, whenever it was saved. By name, and for a folder on
   * this computer by real path; a share is not asked, as a share may be out of reach.
   */
  function dataFolderRelation(row: { path: string; kind: string }): DataFolderRelation | undefined {
    const named = relationTo(path.resolve(row.path), path.resolve(config.dataDir));
    if (named) return named;
    return relationTo(row.kind === "network" ? path.resolve(row.path) : realPathOf(row.path), realPathOf(config.dataDir));
  }
  /** `dataFolderRelation`, for the regular check: links followed off the server's thread. */
  async function dataFolderRelationAsync(folder: string, kind: string): Promise<DataFolderRelation | undefined> {
    const named = relationTo(path.resolve(folder), path.resolve(config.dataDir));
    if (named || kind === "network") return named;
    return relationTo(await realPathOfAsync(folder), await realPathOfAsync(config.dataDir));
  }
  function holdsDataFolder(row: { path: string; kind: string }): boolean {
    return dataFolderRelation(row) !== undefined;
  }
  /** Why a location that is, or holds, the data folder is not used, and what to do. */
  function dataFolderReason(row: { name: string; path: string; kind: string }): string | undefined {
    const relation = dataFolderRelation(row);
    if (relation === "is") {
      return `"${row.name}" is Outpost's own data folder, so Outpost does not use it as a storage location. Add a separate folder for your content under Storage, then remove this one.`;
    }
    if (relation === "holds") {
      return `"${row.name}" holds Outpost's own data folder, so Outpost does not use it. Add a folder for your content under Storage, then remove this one.`;
    }
    return undefined;
  }
  const unavailableMessage = (row: { name: string; path: string; kind: string }, away: string) => dataFolderReason(row) ?? away;
  const holdsDataError = (row: LocationRow) =>
    new AppError("storage_unavailable", unavailableMessage(row, ""), {
      locationId: row.id,
    });
  const linkLeadsOut = (relPath: string, name: string) =>
    new AppError(
      "forbidden",
      `"${relPath}" on "${name}" leads through a symbolic link to a folder outside every storage location, so Outpost does not follow it.`,
    );

  function insideRoots(target: string): boolean {
    return isInsideRoots(roots, target);
  }

  function get(id: string): LocationRow {
    const row = db.select().from(storageLocations).where(eq(storageLocations.id, id)).get();
    if (!row) throw notFound("Storage location");
    return row;
  }

  function list(): LocationRow[] {
    return db.select().from(storageLocations).orderBy(storageLocations.createdAt).all();
  }

  function setDefault(id: string): void {
    db.update(storageLocations).set({ isDefault: false }).run();
    db.update(storageLocations).set({ isDefault: true, updatedAt: Date.now() }).where(eq(storageLocations.id, id)).run();
  }

  /** When each location was last found where it should be, between writes of it. */
  const seenAt = new Map<string, number>();

  async function check(row: LocationRow, search: boolean): Promise<boolean> {
    let currentPath = row.path;
    // The storage roots are the boundary set by whoever started the server, and they can
    // change between starts. A folder outside them is not used, even if it is still
    // there with the right marker in it.
    const allowed = await isInsideRootsAsync(roots, row.path);
    // A folder that is, or holds, the data folder is not opened at all: not even for its marker.
    const relation = await dataFolderRelationAsync(row.path, row.kind);
    let marker = allowed && !relation ? await readMarker(currentPath) : undefined;
    let detail: string | null = null;

    if (relation) {
      detail = relation === "is" ? IS_DATA_FOLDER : HOLDS_DATA_FOLDER;
    } else if (marker?.id !== row.id && !search && row.status === "unavailable") {
      // Already away, and the roots were searched for it lately: only where it was is looked at.
      marker = undefined;
      detail = row.statusDetail;
    } else if (marker?.id !== row.id) {
      // Not where it was, or no longer somewhere Outpost may use. Look for the marker
      // under each root before giving up.
      marker = undefined;
      const found = new Set<string>();
      const budget = { folders: RECONNECT_SEARCH_FOLDERS };
      for (const root of roots) await findMarkers(root, row.id, RECONNECT_SEARCH_DEPTH, found, 6, budget);
      // One folder seen through several mounts of the same share is one folder, not a choice.
      const distinct = new Map<string, string>();
      for (const folder of found) {
        const identity = await markerIdentity(folder);
        if (!distinct.has(identity)) distinct.set(identity, folder);
      }
      const [first, second] = [...distinct.values()];
      if (first && second) {
        // Never chosen silently: the two may have drifted apart since one was copied.
        detail = `Two folders carry this location's marker: ${first} and ${second}. Outpost will not choose between them. Remove the copy you do not want, or the file ${MARKER} inside it, then choose Check drives.`;
      } else if (first) {
        currentPath = first;
        marker = { id: row.id, name: row.name, createdAt: row.createdAt };
        ctx.log.info({ location: row.id, from: row.path, to: first }, "storage location found at a new path");
      } else if (!allowed) {
        detail =
          "This folder is outside the folders Outpost is allowed to use. Those are the storage roots, set with OUTPOST_STORAGE_ROOTS when the server starts. Add the folder to that setting, or copy it (with its marker file) to a place inside the roots, then start Outpost again.";
      } else {
        detail = (await fs.promises.stat(row.path).catch(() => undefined))
          ? "The folder is there but is not this Outpost location. The drive mounted at this path may be a different one."
          : "The folder is not reachable. The drive may be unplugged or the share not mounted.";
      }
    }

    // Found at a new path that is, or holds, the data folder.
    const movedRelation = marker && currentPath !== row.path ? await dataFolderRelationAsync(currentPath, row.kind) : undefined;
    if (movedRelation) {
      marker = undefined;
      detail = movedRelation === "is" ? IS_DATA_FOLDER : HOLDS_DATA_FOLDER;
    }

    const space = marker ? await capacity(currentPath) : undefined;
    const patch = {
      path: currentPath,
      status: marker ? ("available" as const) : ("unavailable" as const),
      statusDetail: detail,
      totalBytes: space?.totalBytes ?? row.totalBytes,
      freeBytes: marker ? (space?.freeBytes ?? null) : row.freeBytes,
      lastSeenAt: marker ? Date.now() : Math.max(row.lastSeenAt ?? 0, seenAt.get(row.id) ?? 0) || row.lastSeenAt,
    };
    // What a person would call a change: a location going away or coming back, moving, or
    // a different disk. Only that is announced (as `storage.changed`, which every open
    // screen acts on). Free space is recorded when it has moved noticeably, for the next
    // screen that reads the list, but never announced.
    // Held against the location as it is now, not as it was when the check began: a check of a share that stopped
    // answering ends long after, when the location has been marked not answering meanwhile (`probe`).
    const now = db.select().from(storageLocations).where(eq(storageLocations.id, row.id)).get() ?? row;
    const changed =
      patch.status !== now.status ||
      patch.path !== now.path ||
      patch.statusDetail !== now.statusDetail ||
      patch.totalBytes !== now.totalBytes;
    const spaceMoved = freeSpaceMoved(now.freeBytes, patch.freeBytes);
    // When it was last seen is held here and written when it goes away (or hourly, for a restart).
    if (marker) seenAt.set(row.id, patch.lastSeenAt ?? Date.now());
    const stale = marker !== undefined && Date.now() - (now.lastSeenAt ?? 0) >= 3_600_000;
    if (changed || spaceMoved || stale) db.update(storageLocations).set(patch).where(eq(storageLocations.id, row.id)).run();
    return changed;
  }

  /**
   * The check of each location that is under way. A share that has stopped answering holds its check (on one of the
   * file threads, not the server's own) until the network gives up, ten seconds and more; another is not started
   * on top of it, and the location is said to be not answering meanwhile.
   */
  const probing = new Map<string, Promise<boolean>>();

  /** Marks a location away because it did not answer: what `check` would write, without asking the location anything. */
  function markAway(id: string, detail: string): boolean {
    const row = get(id);
    if (row.status === "unavailable" && row.statusDetail === detail) return false;
    db.update(storageLocations)
      .set({
        status: "unavailable",
        statusDetail: detail,
        lastSeenAt: Math.max(row.lastSeenAt ?? 0, seenAt.get(row.id) ?? 0) || row.lastSeenAt,
      })
      .where(eq(storageLocations.id, row.id))
      .run();
    ctx.log.warn({ location: row.id, name: row.name }, "storage location did not answer its check in time");
    return true;
  }

  /** `check`, held to a time limit, and never two at once for the same location. */
  async function probe(row: LocationRow, search: boolean): Promise<boolean> {
    // An overlapping refresh is not evidence of a lost drive. The first check owns the
    // deadline and the announcement, including when the drive eventually comes back.
    if (probing.has(row.id)) return false;
    let late = false;
    const run = check(row, search).finally(() => {
      if (probing.get(row.id) === run) probing.delete(row.id);
    });
    probing.set(row.id, run);
    // A check that ends after it was given up on still says what it found: a share that has come back is announced then.
    run.then(
      (changed) => {
        if (late && changed) ctx.events.publish({ type: "storage.changed" });
      },
      (error) => {
        if (late) ctx.log.warn({ err: error, location: row.id }, "a late storage check failed");
      },
    );
    let timer: NodeJS.Timeout | undefined;
    const outcome = await Promise.race([
      run,
      new Promise<"late">((resolve) => {
        // Reading a marker takes several turns (realpath, open, read, close, statfs).
        // A single deadline fires ahead of those callbacks after a long SQLite write,
        // even on the internal disk. Count short waits the server actually got to
        // finish. A stalled share still times out while the event loop is responsive.
        const slice = Math.min(50, Math.ceil(config.storageProbeTimeoutMs / 25));
        let remaining = config.storageProbeTimeoutMs;
        timer = setInterval(() => {
          remaining -= slice;
          if (remaining <= 0) resolve("late");
        }, slice);
      }),
    ]).finally(() => clearInterval(timer));
    if (outcome !== "late") return outcome;
    late = true;
    return markAway(row.id, NOT_ANSWERING);
  }

  function getDefault(): LocationRow {
    const row = db.select().from(storageLocations).where(eq(storageLocations.isDefault, true)).get() ?? list()[0];
    if (!row) throw new AppError("storage_unavailable", "No storage location has been set up yet.");
    return row;
  }

  function kindDefaults(): ContentKindDefaults {
    return ctx.services.settings.get("storage.kindDefaults");
  }

  // Checked with symbolic links followed: a link on a stick or share may lead to another
  // storage location or elsewhere under the storage roots, as people set up on purpose,
  // but not to the rest of the computer.
  async function assertLinkStaysIn(locationId: string, relPath: string, resolved: string, real: string) {
    const row = get(locationId);
    if (real === resolved || isInside(await realPathOfAsync(row.path), real)) return;
    for (const other of db.select({ path: storageLocations.path }).from(storageLocations).all()) {
      if (isInside(await realPathOfAsync(other.path), real)) return;
    }
    for (const root of roots) if (isInside(await realPathOfAsync(root), real)) return;
    throw new AppError(
      "forbidden",
      `"${relPath}" on "${row.name}" leads through a symbolic link to a folder outside every storage location, so Outpost does not follow it.`,
    );
  }

  /**
   * `resolve`, then the looks it leaves out, made off the server's thread and given up after
   * `storageProbeTimeoutMs`: on a share, the folders on the way; and before a write, a move or a
   * delete (not a read, whose open never follows a link at the name), the last part.
   */
  async function resolveLooking(locationId: string, relPath: string, purpose: "write" | "read"): Promise<string> {
    const resolved = service.resolve(locationId, relPath);
    const row = get(locationId);
    // Off a share `resolve` has looked at the folders on the way already, and a read needs no more.
    if (purpose === "read" && row.kind !== "network") return resolved;
    const leadsHere = async (target: string) => {
      const real = await realPathOfAsync(target);
      for (const place of placesAmong(row.path)) if (isInside(await realPathOfAsync(place), real)) return true;
      return false;
    };
    const check = async () => {
      // The folders on the way: `resolve` has looked at them already, except on a share.
      if (row.kind === "network" && (await passesThroughLinkAsync(row.path, resolved)) && !(await leadsHere(path.dirname(resolved))))
        throw linkLeadsOut(relPath, row.name);
      // And the last part: a folder or file that is a link is written into, or deleted, where it leads.
      if (purpose === "write" && resolved !== row.path && (await fs.promises.lstat(resolved).catch(() => undefined))?.isSymbolicLink()) {
        // Read as written: a link to something not there yet is judged by where it points.
        const to = await fs.promises.readlink(resolved).catch(() => null);
        if (to === null || !(await leadsHere(path.resolve(path.dirname(resolved), to)))) throw linkLeadsOut(relPath, row.name);
      }
      return resolved;
    };
    // A share or disk that has stopped answering holds up only what asked, and for a few seconds at most.
    const words =
      purpose === "write"
        ? `"${row.name}" is not answering, so nothing was written there. Try again in a moment.`
        : `"${row.name}" is not answering, so nothing was read from it. Try again in a moment.`;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new AppError("storage_unavailable", words, { locationId })), config.storageProbeTimeoutMs);
    });
    try {
      return await Promise.race([check(), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  const service: StorageService = {
    list,
    get,

    getDefault,

    defaultFor(kind) {
      const id = kindDefaults()[kind];
      const row = id ? db.select().from(storageLocations).where(eq(storageLocations.id, id)).get() : undefined;
      return row ?? getDefault();
    },

    kindDefaults,

    async add(input) {
      // Under the names the disk has for the folders that exist, so that one folder is one location however it was typed.
      const target = await asSpelledOnDiskAsync(input.path);
      if (!insideRoots(target)) {
        throw new AppError(
          "forbidden",
          "That folder is outside the storage roots this server allows. Ask whoever runs the server to mount it under one of them.",
        );
      }
      // Everything is checked before anything is made: a refused folder leaves nothing behind.
      // A location is for content: never the data folder, nor a folder holding it (its lock and database are there).
      // A folder inside it, such as the default library, is a location like any other.
      const relation = await dataFolderRelationAsync(target, "internal");
      if (relation === "is") throw badRequest("That folder is Outpost's own data folder. Choose a separate folder for your content.");
      if (relation === "holds") {
        throw badRequest("That folder holds Outpost's own data. Choose a folder for your content instead, or one inside it.");
      }
      const existed = await fs.promises.stat(target).then(
        () => true,
        () => false,
      );
      if (existed && !(await isWritable(target))) {
        throw new AppError("storage_unavailable", "Outpost cannot write to that folder. Check its permissions.");
      }

      await assertMarkerNameFree(target);
      const existing = await readMarker(target);
      const now = Date.now();
      let id = newId();
      if (existing) {
        if (db.select().from(storageLocations).where(eq(storageLocations.id, existing.id)).get()) {
          throw conflict("That folder is already one of your storage locations.");
        }
        // A location created by another Outpost (or before a database restore): adopt its
        // identity so collections that reference it line up again.
        id = existing.id;
      } else {
        // A saved entry that is never used because it holds the data folder may have a location inside it.
        const overlapping = list().find((row) => (isInside(row.path, target) && !holdsDataFolder(row)) || isInside(target, row.path));
        if (overlapping) {
          throw conflict(`That folder overlaps "${overlapping.name}". Choose a separate folder.`);
        }
      }
      await fs.promises.mkdir(target, { recursive: true }).catch((error: NodeJS.ErrnoException) => {
        throw new AppError("storage_unavailable", `That folder could not be created: ${error.message}`);
      });
      if (!existing) {
        const marker: Marker = { id, name: input.name, createdAt: now };
        // Whole or not at all, under a new name first: never through a link, never half written.
        await writeOwnFile(path.join(target, MARKER), `${JSON.stringify(marker, null, 2)}\n`).catch((error: NodeJS.ErrnoException) => {
          // Something else took the name as the marker was being put in place (a folder made there just then).
          if (error.code === "EISDIR" || error.code === "ENOTEMPTY" || error.code === "EEXIST") throw notAFileAtMarker();
          throw error;
        });
      }

      const space = await capacity(target);
      const first = list().length === 0;
      db.insert(storageLocations)
        .values({
          id,
          name: input.name,
          path: target,
          kind: input.kind,
          isDefault: false,
          status: "available",
          totalBytes: space?.totalBytes,
          freeBytes: space?.freeBytes,
          lastSeenAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      if (input.makeDefault || first) setDefault(id);
      ctx.events.publish({ type: "storage.changed" });
      return get(id);
    },

    update(id, patch) {
      const row = get(id);
      // A new default is never one that cannot be used; one that already is stays as it is.
      if (patch.isDefault && !row.isDefault && holdsDataFolder(row)) throw holdsDataError(row);
      const set: Partial<LocationRow> = { updatedAt: Date.now() };
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.kind !== undefined) set.kind = patch.kind;
      db.update(storageLocations).set(set).where(eq(storageLocations.id, id)).run();
      if (patch.isDefault) setDefault(id);
      ctx.events.publish({ type: "storage.changed" });
      return get(id);
    },

    remove(id) {
      const row = get(id);
      const inUse =
        (db.select({ n: sql<number>`count(*)` }).from(collections).where(eq(collections.locationId, id)).get()?.n ?? 0) +
        (db.select({ n: sql<number>`count(*)` }).from(documents).where(eq(documents.locationId, id)).get()?.n ?? 0);
      if (inUse > 0) {
        throw conflict(
          `"${row.name}" still holds ${inUse} item${inUse === 1 ? "" : "s"}. Move or remove them first. Outpost will not delete them for you.`,
        );
      }
      if (list().length === 1) throw conflict("Keep at least one storage location.");
      db.delete(storageLocations).where(eq(storageLocations.id, id)).run();
      // A kind of content set to go here goes to the default from now on.
      const defaults = kindDefaults();
      const kept = Object.fromEntries(Object.entries(defaults).filter(([, locationId]) => locationId !== id));
      if (Object.keys(kept).length !== Object.keys(defaults).length) ctx.services.settings.update({ "storage.kindDefaults": kept });
      if (row.isDefault) {
        const next = list()[0];
        if (next) setDefault(next.id);
      }
      // The folder and its marker stay on disk; only Outpost's record of it goes.
      ctx.events.publish({ type: "storage.changed" });
    },

    async refresh(options) {
      let changed = false;
      // All at once: one location out of reach does not hold up the check of the others.
      const results = await Promise.all(list().map((row) => probe(row, options?.search ?? true)));
      changed = results.some(Boolean);
      if (changed) ctx.events.publish({ type: "storage.changed" });
      return list();
    },

    async browse(target) {
      if (!target) {
        const entries: BrowseEntry[] = [];
        for (const root of roots) {
          if (await fs.promises.stat(root).catch(() => undefined)) {
            entries.push({ name: root, path: root, locationId: (await readMarker(root))?.id });
          }
        }
        return { path: null, parent: null, entries, writable: false, totalBytes: null, freeBytes: null };
      }
      const dir = path.resolve(target);
      if (!insideRoots(dir)) throw new AppError("forbidden", "That folder is outside the allowed storage roots.");
      let dirents: fs.Dirent[];
      try {
        dirents = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch (error) {
        throw new AppError("storage_unavailable", `That folder cannot be read: ${(error as Error).message}`);
      }
      const entries: BrowseEntry[] = [];
      for (const dirent of dirents) {
        if (!dirent.isDirectory() || dirent.name.startsWith(".")) continue;
        const full = path.join(dir, dirent.name);
        entries.push({ name: dirent.name, path: full, locationId: (await readMarker(full))?.id });
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      const space = await capacity(dir);
      const isRoot = roots.includes(dir);
      return {
        path: dir,
        parent: isRoot ? null : path.dirname(dir),
        entries,
        writable: await isWritable(dir),
        totalBytes: space?.totalBytes ?? null,
        freeBytes: space?.freeBytes ?? null,
      };
    },

    resolve(locationId, relPath) {
      const row = get(locationId);
      if (holdsDataFolder(row)) throw holdsDataError(row);
      if (row.status !== "available") {
        throw new AppError("storage_unavailable", `"${row.name}" is not connected. Reconnect it and try again.`, {
          locationId,
        });
      }
      const resolved = resolveInside(row.path, relPath);
      // On a network share a look at each folder can hold up the server for as long as the share takes to
      // answer, even when it has stopped: there the check is left to `resolveChecked`, which does not.
      if (row.kind === "network" || !passesThroughLink(row.path, resolved)) return resolved;
      const real = realPathOf(path.dirname(resolved));
      if (placesAmong(row.path).some((place) => isInside(realPathOf(place), real))) return resolved;
      throw linkLeadsOut(relPath, row.name);
    },

    resolveChecked: (locationId, relPath) => resolveLooking(locationId, relPath, "write"),

    resolveForReading: (locationId, relPath) => resolveLooking(locationId, relPath, "read"),

    async resolveFollowingLinks(locationId, relPath) {
      const resolved = service.resolve(locationId, relPath);
      await assertLinkStaysIn(locationId, relPath, resolved, await realPathOfAsync(resolved));
      return resolved;
    },

    async openFollowingLinks(locationId, relPath) {
      const resolved = service.resolve(locationId, relPath);
      const opened = await openFollowingLinks(resolved);
      try {
        await assertLinkStaysIn(locationId, relPath, resolved, opened.real);
      } catch (error) {
        await opened.close();
        throw error;
      }
      return {
        path: resolved,
        readPath: opened.readPath,
        handle: opened.handle,
        stat: opened.stat,
        close: opened.close,
      };
    },

    isAvailable(locationId) {
      const row = db.select().from(storageLocations).where(eq(storageLocations.id, locationId)).get();
      return row?.status === "available" && !holdsDataFolder(row);
    },

    unavailableMessage,

    async addFirst() {
      const folder = defaultLocationPath(ctx);
      const relation = await dataFolderRelationAsync(folder, "internal");
      if (!relation) {
        return service.add({ name: "Internal storage", path: folder, kind: "internal", makeDefault: true });
      }
      // Recorded and shown with the reason, as on the upgrade path; nothing is made or written in the folder.
      const now = Date.now();
      const id = newId();
      db.insert(storageLocations)
        .values({
          id,
          name: "Internal storage",
          path: path.resolve(folder),
          kind: "internal",
          isDefault: true,
          status: "unavailable",
          statusDetail: relation === "is" ? IS_DATA_FOLDER : HOLDS_DATA_FOLDER,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      ctx.log.warn(
        { path: folder, dataDir: config.dataDir },
        "the default storage location holds Outpost's data folder, so it is not used; add a storage location for content under Storage",
      );
      return get(id);
    },

    async assertSpace(locationId, bytes) {
      const row = get(locationId);
      if (holdsDataFolder(row)) throw holdsDataError(row);
      if (row.status !== "available") {
        throw new AppError("storage_unavailable", `"${row.name}" is not connected.`, { locationId });
      }
      const space = await capacity(row.path);
      if (!space) return;
      const needed = bytes + SPACE_RESERVE_BYTES;
      if (space.freeBytes < needed) {
        // The figures, as the library says them (kiwix/files.ts): what it needs, what is free, and what Outpost keeps clear.
        throw new AppError(
          "insufficient_space",
          `"${row.name}" does not have enough free space for this: ${formatBytes(bytes)} would be needed and ${formatBytes(space.freeBytes)} is free, of which Outpost keeps ${formatBytes(SPACE_RESERVE_BYTES)} clear. Free some space, or choose another storage location.`,
          {
            locationId,
            requiredBytes: bytes,
            freeBytes: space.freeBytes,
            reserveBytes: SPACE_RESERVE_BYTES,
          },
        );
      }
    },

    usage() {
      const byLocation = new Map<string, UsageBreakdown>();
      const add = (locationId: string, kind: string, bytes: number, count: number) => {
        const entry = byLocation.get(locationId) ?? { locationId, byKind: {}, totalBytes: 0 };
        const bucket = entry.byKind[kind] ?? { bytes: 0, count: 0 };
        bucket.bytes += bytes;
        bucket.count += count;
        entry.byKind[kind] = bucket;
        entry.totalBytes += bytes;
        byLocation.set(locationId, entry);
      };
      // A dataset read onto the map (a reference layer) is a map layer, not radio data, as on Manage and clean up.
      const kind = sql<string>`case when ${collections.kind} = 'dataset' and json_extract(${collections.meta}, '$.reference') is not null then 'layer' else ${collections.kind} end`;
      for (const row of db
        .select({
          locationId: collections.locationId,
          kind,
          bytes: sql<number>`coalesce(sum(${collections.sizeBytes}), 0)`,
          count: sql<number>`count(*)`,
        })
        .from(collections)
        // A file that became a document (a reference sheet) is counted with the documents.
        .where(sql`json_extract(${collections.meta}, '$.documentId') is null`)
        .groupBy(collections.locationId, kind)
        .all()) {
        add(row.locationId, row.kind, row.bytes, row.count);
      }
      for (const row of db
        .select({
          locationId: documents.locationId,
          bytes: sql<number>`coalesce(sum(${documents.sizeBytes}), 0)`,
          count: sql<number>`count(*)`,
        })
        .from(documents)
        // A book's chapters are the book, already counted with its collection.
        .where(sql`not exists (select 1 from ${bookChapters} where ${bookChapters.documentId} = ${documents.id})`)
        .groupBy(documents.locationId)
        .all()) {
        add(row.locationId, "document", row.bytes, row.count);
      }
      return [...byLocation.values()];
    },
  };

  return service;
}

/** Folder inside the first root used for the location created on first start. */
export function defaultLocationPath(ctx: AppContext): string {
  const first = ctx.config.storageRoots[0]!;
  // When the first root is the data directory's own library folder, use it directly.
  return isInside(ctx.config.dataDir, first) ? first : path.join(first, "internal");
}
