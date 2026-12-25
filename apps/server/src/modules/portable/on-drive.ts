/**
 * What is on a portable drive, as Outpost finds it: the drive's own record of what it holds,
 * the names Outpost itself makes there, which drive a folder is on, and whether a file
 * already there can be kept. Shared by the plan (planning.ts), the job that writes a drive
 * (build.ts) and the routes (index.ts).
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PortableEarlierCopy, PortableRequest } from "@outpost/shared";
import { z } from "zod";
import type { Parsed } from "../../core/contract.ts";
import { AppError } from "../../core/errors.ts";
import { flushFile, ownTemporaryFor, readRegularFile, resolveInsideReal } from "../../core/fs-safe.ts";
import { PermanentJobError } from "../../core/jobs.ts";
import { FETCH_FOLDERS, FETCH_RECORD } from "./fetch.ts";
import { PORTABLE_PLATFORMS, type PortablePlatform } from "./launchers.ts";
import { binaryName } from "./runtimes.ts";

export const MANIFEST = "outpost-portable.json";
export const LOCATION_MARKER = ".outpost-location.json";
/** The most a drive's manifest is read to: Outpost's own is a few kilobytes. */
const MAX_MANIFEST_BYTES = 256 * 1024;
/** The most the drive's library marker is read to: Outpost's own is well under a kilobyte. */
const MAX_MARKER_BYTES = 64 * 1024;
/**
 * Put in a new drive's folder when writing starts and taken away when it ends: a folder
 * holding it and nothing but Outpost's own names is a write that stopped part-way, and
 * carries on, where any other folder with files in it is refused.
 */
export const WRITING_MARKER = ".outpost-writing.json";
export const OWN_NAMES = new Set([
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
export const RUNTIME_ESTIMATE_BYTES = 120 * 1024 * 1024;

export const mapChoiceSchema = z.object({
  regionId: z.string().min(1).max(100),
  part: z.enum(["map", "terrain"]),
});

export const namesChoiceSchema = z.object({
  dataset: z.string().regex(/^([A-Z]{2}|cities500|os-open-names)$/, "That is not a list of place names."),
});

export const requestSchema = z.object({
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
/** A request as the schema leaves it, every default filled in. What the web app sends is the shared `PortableRequest`. */
export type DriveRequest = Parsed<typeof requestSchema, PortableRequest>;

export interface DriveManifest {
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
export async function earlierCopiesIn(target: string): Promise<PortableEarlierCopy[]> {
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
export function leftOffBy(manifest: DriveManifest | undefined, request: DriveRequest): LeftOff[] {
  if (!manifest) return [];
  const left: LeftOff[] = [];
  if (request.contacts === "none" && (manifest.contents.contacts ?? 1) > 0) left.push("contacts");
  if (request.documents === "none" && manifest.contents.documents > 0) left.push("documents");
  if (!request.driveEncrypted && manifest.earlierVersions === true) left.push("earlier versions of pages");
  return left;
}

export interface FileCopy {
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

/**
 * Copies a program onto the drive: to a new file under an unguessable name, made exclusively
 * (so never through a link), then put in place.
 */
export async function copyIntoPlace(from: string, to: string, mode: number): Promise<void> {
  const temporary = path.join(path.dirname(to), `.${path.basename(to)}.${randomUUID()}.tmp`);
  try {
    await fs.promises.copyFile(from, temporary, fs.constants.COPYFILE_EXCL);
    await fs.promises.chmod(temporary, mode).catch(() => undefined);
    // On the drive before it takes its name, and so before the manifest says the drive is complete.
    await flushFile(temporary);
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
export interface DriveIdentity {
  dev: string;
  marker: string | null;
}
export const driveIdentitySchema = z.object({ dev: z.string().min(1).max(40), marker: z.string().max(64).nullable() });

const MARKER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The id in the drive's library marker, read as a regular file never through a link; null when there is none or it
 * is not Outpost's. A read that fails for another reason (EIO, EMFILE: a busy or failing drive) is tried once more,
 * and then throws: it says nothing about which drive this is.
 */
export async function markerIdOf(target: string): Promise<string | null> {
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
export async function deviceOf(target: string): Promise<string> {
  for (let probe = target; ; probe = path.dirname(probe)) {
    try {
      return (await fs.promises.stat(probe, { bigint: true })).dev.toString();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code !== "ENOENT" && code !== "ENOTDIR") || path.dirname(probe) === probe) throw error;
    }
  }
}

export async function driveIdentityOf(target: string): Promise<DriveIdentity> {
  return { dev: await deviceOf(target), marker: await markerIdOf(target) };
}

export const NOT_THE_DRIVE =
  "The folder this write was for is no longer the drive this write started on: the drive may have been unplugged, leaving an empty folder of this computer's own in its place. Nothing was written there. Plug the drive back in, then choose Try again under Downloads and tasks, or write the drive again.";

export const DISCONNECTED =
  "The drive was disconnected while it was being written. What was written is kept on it: plug it back in, then choose Try again under Downloads and tasks, or write the drive again. Downloads continue from where they stopped.";

/**
 * Refuses when the folder is no longer on the drive the write was queued for: by its marker where one was noted
 * (whatever device number the drive has now), else by the device. Returns what it found.
 */
export async function assertSameDrive(target: string, recorded: DriveIdentity): Promise<DriveIdentity> {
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
export async function removeOwnTemporaries(target: string): Promise<void> {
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
export async function readManifest(target: string): Promise<DriveManifest | undefined> {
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
export async function reusable(copy: FileCopy): Promise<boolean> {
  if (!copy.reuse) return false;
  try {
    const [source, held] = await Promise.all([fs.promises.stat(copy.from), fs.promises.lstat(copy.reuse)]);
    return held.isFile() && held.size === source.size && held.mtimeMs + 2000 >= source.mtimeMs;
  } catch {
    return false;
  }
}

/** A file is taken as already copied when it is the same size and not older than its source. */
export async function isCurrent(copy: FileCopy): Promise<boolean> {
  try {
    const [source, target] = await Promise.all([fs.promises.stat(copy.from), fs.promises.stat(copy.to)]);
    return target.size === source.size && target.mtimeMs + 2000 >= source.mtimeMs;
  } catch {
    return false;
  }
}

export async function listFiles(root: string, relative = ""): Promise<Array<{ rel: string; bytes: number }>> {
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
