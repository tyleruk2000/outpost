/**
 * "Also get for this drive": catalogue entries that are not held at home, downloaded
 * straight onto a portable drive while it is written, and never kept at home.
 *
 * What is offered. Explore's own entries with a source to download from: reference
 * collections (ZIM, read by the drive's kiwix-serve) and files (PDF, EPUB, HTML, Markdown
 * and others, which the drive's Outpost makes documents of when it first starts, as it
 * does a file downloaded there). And, in `fetch-map.ts`, the map and the hills and heights
 * of a ready-made map area: each is one archive and one row in `collections`, with no
 * index beside it, so it is cut from its source straight onto the drive and listed in the
 * drive's database as a copied one is. Left out, and said so in the wizard:
 *  - entries that ship with Outpost: there is nothing to download, and the drive's own
 *    Outpost adds them from Explore with no connection;
 *  - street names, nearby places (map layers), routes, walking and cycling and satellite
 *    pictures: their installers read what is downloaded into this Outpost's own database
 *    (`places`, `reference_features`) or data folder (the road graph, which a drive does
 *    not carry at all), through services bound to it (docs/portable.md says what each
 *    would take). Place names are offered (`fetch-names.ts`): their reader takes the
 *    database to write to, and is handed the drive's;
 *  - language models: the catalogue does not list them.
 *
 * What runs where. Everything happens inside the `portable.build` job, after the copies
 * and before the drive's database is made, and only because a person pressed Write: the
 * plan reads nothing from the network (sizes come from the catalogue as last refreshed).
 * Per entry, the job resolves it (the Kiwix library is asked for the file's address and
 * checksum, without recording the answer in home's catalogue cache), checks the drive's
 * free space and file size limit, and fetches it with the download manager's own HTTP
 * fetcher, as home downloads are: pinned DNS; the first request only to the catalogue's
 * hosts, and each redirect after it only to a public address (not held to those hosts:
 * Kiwix sends files from many mirrors); Range requests to continue. It may take no more
 * than the catalogue's size (exact where the size is the file's own, a tenth more where it
 * is an estimate; what the drive can spare where there is none): a server that offers more
 * is refused before a byte is written, and one that sends more is stopped. The file is
 * checked against the catalogue's SHA-256 where it gives one (an entry with none is taken
 * as it arrives, and the plan names it), and against what was written to the drive as it
 * arrived, then put in place with `placeWithoutReplacing`. Every path on the drive is
 * resolved with its links followed and held to the drive's folder before anything is made
 * or written there, and Outpost's own small files are written under new, unguessable names
 * that are never opened through a link (`writeOwnFile`).
 *
 * What is stored where. Nothing on Outpost's own disk: the partial file is
 * `library/collections/<zim|files>/<name>.part` on the drive, beside a small
 * `<name>.fetch.json` that says which entry it is and what the server said about it
 * (address, checksum, validators), so it can be continued. A finished entry is listed in
 * `library/.outpost-fetched.json` on the drive; that list is how a later write knows what
 * it fetched before. Each entry becomes a collection in the drive's database only, with
 * its search entry, inserted before the drive's indexes are rebuilt and the database
 * compacted (`database.ts`). Home's database gains no row about it beyond the write's own
 * job record, as for any drive.
 *
 * How it continues. A restart of Outpost queues the job again (an interruption, not an
 * attempt); a dropped connection is retried by the job queue with backoff (an attempt);
 * on the last attempt a failing entry is reported and the drive is finished without it.
 * A drive pulled out stops the job with words that say so; once it is back, Try again,
 * or writing the drive again, continues each partial file from where it stopped. A
 * failed or cancelled entry never stops the rest of the drive being usable: the drive is
 * made from what is complete. Partial files of entries no longer ticked are removed, and so
 * is the partial file of one refused for good (too large, the drive full, gone at the source).
 *
 * The work streams to disk and is not heavy in the memory gate's sense, so the job stays
 * out of `HEAVY_JOB_TYPES`.
 */
import fs from "node:fs";
import path from "node:path";
import { FAT32_LIMIT, fat32CannotHoldWords, type PortableFetchKind } from "@outpost/shared";
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { statfs } from "../../core/free-space.ts";
import { entryExists, openRegularFile, placeWithoutReplacing, resolveInsideReal, safeFileName, writeOwnFile } from "../../core/fs-safe.ts";
import { hashFile } from "../../core/hashing.ts";
import type { HttpClient } from "../../core/http.ts";
import { newId } from "../../core/ids.ts";
import { PermanentJobError } from "../../core/jobs.ts";
import { WrittenRecord } from "../../core/written.ts";
import type { LoadedEntry } from "../catalog/manifest.ts";
import type { DownloadResolution } from "../catalog/service.ts";
import { createHttpFetcher, mostBytes } from "../downloads/http-fetcher.ts";
import type { DownloadRow } from "../downloads/types.ts";
import type { DriveFileSystem } from "./file-system.ts";

/** The list, in the drive's library folder, of what earlier writes fetched onto it. */
export const FETCH_RECORD = ".outpost-fetched.json";
export const SIDECAR = ".fetch.json";
export const PART = ".part";
const MAX_RECORD_BYTES = 4 * 1024 * 1024;
const MAX_CHECKSUM_REFETCHES = 1;
export const MAX_STORAGE_REPAIRS = 2;
/**
 * How often, in bytes received, a download checks that the drive is still the one being written. Held in an object
 * so that a test can ask for the check sooner than a file of its own size would meet it.
 */
export const driveCheck = { everyBytes: 64 * 1024 * 1024 };
/** Room always left free on the drive, as on a storage location. */
export const DRIVE_RESERVE_BYTES = 256 * 1024 * 1024;

/**
 * Where what is got for a drive goes in its library, by kind: reference collections, files, and (`fetch-map.ts`)
 * maps and hills and heights, in the folders home keeps each in.
 */
export const FETCH_FOLDERS = [
  "collections/zim",
  "collections/files",
  "collections/maps",
  "collections/terrain",
  // Place names (`fetch-names.ts`): the zip as its publisher sends it, read into the drive's database when that is made.
  "collections/places",
] as const;

/** Whether an entry can be fetched for a drive: one with a source to download from. */
export function isFetchable(entry: LoadedEntry): boolean {
  return entry.source.type === "http" || entry.source.type === "kiwix";
}

export const kindOfEntry = (entry: { format: string }): PortableFetchKind => (entry.format === "zim" ? "reference" : "document");

/** Said in the wizard about what it does not offer. */
export const NOT_OFFERED = [
  "Street names, nearby places, routes that are not held here, walking and cycling and satellite pictures are not offered: Offline maps makes them in this Outpost’s own database and data folder, which cannot be done for a drive’s yet. Get them on the drive’s own Outpost when it has a connection. What is held here travels when ticked on the step before, routes too; walking and cycling does not.",
  "Things that ship with Outpost are not listed: the drive's Outpost adds them from Explore with no connection.",
];

const fetchedItemSchema = z.object({
  id: z.string().min(1).max(64),
  entryId: z.string().min(1).max(120),
  kind: z.enum(["zim", "file", "map", "terrain", "places"]),
  relPath: z.string().min(1).max(1000),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  title: z.string().min(1).max(300),
  description: z.string().max(4000).nullable(),
  category: z.string().max(100).nullable(),
  language: z.string().max(40).nullable(),
  publisher: z.string().max(300).nullable(),
  license: z.string().max(400).nullable(),
  attribution: z.string().max(600).nullable(),
  version: z.string().max(100).nullable(),
  meta: z.record(z.string(), z.unknown()),
  fetchedAt: z.number().int(),
});
export type FetchedItem = z.infer<typeof fetchedItemSchema>;

/** The list as a whole; each item is read on its own, so one this version does not know leaves the rest standing. */
const recordSchema = z.object({ format: z.literal("outpost-drive-fetched"), items: z.array(z.unknown()).max(5000) });

export const partialSchema = z.object({
  format: z.literal("outpost-drive-fetch"),
  entryId: z.string().min(1).max(120),
  url: z.string().max(2000),
  sha256: z.string().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  etag: z.string().max(500).nullable(),
  lastModified: z.string().max(200).nullable(),
  meta: z.record(z.string(), z.unknown()),
});
export type PartialState = z.infer<typeof partialSchema>;

/** Reads a small JSON file Outpost wrote on the drive: never through a link, never a large one. */
export async function readOwnJson(file: string): Promise<unknown> {
  let opened: Awaited<ReturnType<typeof openRegularFile>>;
  try {
    opened = await openRegularFile(file);
  } catch {
    return undefined;
  }
  try {
    if (opened.stat.size > MAX_RECORD_BYTES) return undefined;
    return JSON.parse(await opened.handle.readFile("utf8"));
  } catch {
    return undefined;
  } finally {
    await opened.handle.close();
  }
}

/** Writes one of Outpost's own small files on the drive: whole or not at all, never through a link (`writeOwnFile`). */
export async function writeOwnJson(file: string, value: unknown): Promise<void> {
  await writeOwnFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * A path in the drive's library (`<drive>/library`), with every link on the way followed and
 * held to the drive's own folder: a link the drive was given (the library itself, a folder in
 * it) never leads a read or a write elsewhere. Throws a refusal in words.
 */
export function inLibrary(library: string, relPath: string): string {
  try {
    return resolveInsideReal(path.dirname(library), path.join(path.basename(library), relPath));
  } catch (error) {
    // The drive's folder gone (the drive pulled out): said as such by the write, not taken for a link.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw error;
    throw new PermanentJobError(
      "A folder on the drive is a link that leads outside the drive's own folder, so Outpost did not write there. Remove the link and write the drive again.",
      "forbidden",
    );
  }
}

/**
 * A file's place in the drive's library: its folder as `inLibrary` resolves it, and its own
 * name as it is, so that a link left at the name is not followed (it is replaced by a write
 * with `writeOwnFile`, and refused elsewhere).
 */
export function fileInLibrary(library: string, relPath: string): string {
  return path.join(inLibrary(library, path.dirname(relPath)), path.basename(relPath));
}

export async function readFetchRecord(library: string): Promise<FetchedItem[]> {
  let file: string;
  try {
    file = fileInLibrary(library, FETCH_RECORD);
  } catch {
    return [];
  }
  const parsed = recordSchema.safeParse(await readOwnJson(file));
  if (!parsed.success) return [];
  return parsed.data.items.flatMap((item) => {
    const read = fetchedItemSchema.safeParse(item);
    return read.success ? [read.data] : [];
  });
}

/** Writes the list into the drive's library, which the write has made: never makes it, nor a folder above it. */
export async function writeFetchRecord(library: string, items: FetchedItem[]): Promise<void> {
  await writeOwnJson(fileInLibrary(library, FETCH_RECORD), { format: "outpost-drive-fetched", items });
}

/**
 * A regular file (never a link) at `relPath` in the drive's library, with its size, and how much of the drive it
 * takes (`held`): less than its size for a file with holes in it, as a map being cut is until it is whole.
 */
export async function regularFileIn(
  library: string,
  relPath: string,
): Promise<{ file: string; size: number; mtimeMs: number; held: number } | null> {
  let file: string;
  try {
    file = fileInLibrary(library, relPath);
  } catch {
    return null;
  }
  const stat = await fs.promises.lstat(file).catch(() => undefined);
  // `blocks` counts 512-byte units whatever the file system's own block is; where it is not told, the size stands.
  return stat?.isFile()
    ? { file, size: stat.size, mtimeMs: stat.mtimeMs, held: stat.blocks > 0 ? Math.min(stat.size, stat.blocks * 512) : stat.size }
    : null;
}

/**
 * Checksums already worked out, by file, size and time of change: a plan is asked for often,
 * and the documents a drive moved are not read through each time. Bounded.
 */
const checksums = new Map<string, string>();
export async function checksumOf(found: { file: string; size: number; mtimeMs: number }): Promise<string> {
  const key = `${found.file}\0${found.size}\0${found.mtimeMs}`;
  const known = checksums.get(key);
  if (known) return known;
  const sha256 = (await hashFile(found.file, ["sha256"])).sha256;
  if (checksums.size >= 500) checksums.delete(checksums.keys().next().value!);
  checksums.set(key, sha256);
  return sha256;
}

/**
 * Where an item fetched before is on the drive now, or null when it is not there whole.
 * Where it was put, normally; a document the drive's own Outpost has taken into its
 * library has moved to `documents/<id>/`, and is found there by its size and checksum.
 */
export async function locateOnDrive(library: string, item: FetchedItem): Promise<string | null> {
  const where = await regularFileIn(library, item.relPath);
  if (where && where.size === item.sizeBytes) return item.relPath;
  if (item.kind !== "file") return null;
  let documents: string;
  try {
    documents = inLibrary(library, "documents");
  } catch {
    return null;
  }
  const folders = await fs.promises.readdir(documents, { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
  let hashed = 0;
  for (const folder of folders) {
    if (!folder.isDirectory()) continue;
    const files = await fs.promises.readdir(path.join(documents, folder.name), { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
    for (const file of files) {
      if (!file.isFile()) continue;
      const relPath = `documents/${folder.name}/${file.name}`;
      const found = await regularFileIn(library, relPath);
      if (!found || found.size !== item.sizeBytes) continue;
      // Bounded: a drive with many documents of exactly this size is not read through.
      hashed += 1;
      if (hashed > 20) return null;
      if ((await checksumOf(found)) === item.sha256) return relPath;
    }
  }
  return null;
}

/**
 * A partial download on the drive: where it is, what it is, and how much of it is there. For a file downloaded
 * start to end that is its length; for a map, filled in by position, what its partial file takes on the drive.
 */
export interface Partial {
  relPath: string;
  state: PartialState;
  bytes: number;
}

/** Every partial download an earlier write left on the drive, by catalogue entry. */
export async function partialsOnDrive(library: string): Promise<Map<string, Partial>> {
  const found = new Map<string, Partial>();
  for (const folder of FETCH_FOLDERS) {
    let where: string;
    try {
      where = inLibrary(library, folder);
    } catch {
      continue;
    }
    const entries = await fs.promises.readdir(where, { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(SIDECAR)) continue;
      const relPath = `${folder}/${entry.name.slice(0, -SIDECAR.length)}`;
      const parsed = partialSchema.safeParse(await readOwnJson(path.join(where, entry.name)));
      if (!parsed.success) continue;
      const part = await regularFileIn(library, `${relPath}${PART}`);
      const filledIn = folder === "collections/maps" || folder === "collections/terrain";
      found.set(parsed.data.entryId, { relPath, state: parsed.data, bytes: (filledIn ? part?.held : part?.size) ?? 0 });
    }
  }
  return found;
}

/**
 * The names a map being cut keeps beside its partial file (`maps/pmtiles/extract.ts`): its plan, its finished
 * header and its progress, each also under `.tmp` for the moment it is rewritten.
 */
export const EXTRACT_WORKING = [".plan.json", ".head", ".progress.json"].flatMap((name) => [`${PART}${name}`, `${PART}${name}.tmp`]);

/**
 * Removes a partial download Outpost left: its part file, the note beside it and a map's working files, and only
 * those, each only where it is a regular file.
 */
export async function removePartial(library: string, relPath: string): Promise<void> {
  for (const suffix of [PART, SIDECAR, ...EXTRACT_WORKING]) {
    const found = await regularFileIn(library, `${relPath}${suffix}`);
    if (found) await fs.promises.rm(found.file, { force: true });
  }
}

/**
 * Removes a download Outpost made onto the drive once the same file is on the drive a second time, copied from home
 * with the collections (the entry was got at home after the drive had fetched it). The drive's database lists the
 * copy, so the download would only take room. It goes only when all of this holds, and otherwise stays as it is:
 *  - it is on the drive's own list of what was fetched (`item`), and still where the download put it, in
 *    `collections/zim` or `collections/files`: one the drive's own Outpost has taken into its documents is a
 *    document of that library now, and is not looked for;
 *  - it is a regular file whose SHA-256, read from the drive now, is the one noted when it was downloaded: a file
 *    put at its name since is someone's own;
 *  - the copy at `copiedRelPath` is another file (not the same one under a second name, as on a drive that ignores
 *    case) with that same SHA-256, so nothing is lost with it.
 * Both are read as streams. Returns whether the download was removed.
 */
export async function removeFetchedDuplicate(
  library: string,
  item: FetchedItem,
  copiedRelPath: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const folder = path.posix.dirname(item.relPath);
  if (!(FETCH_FOLDERS as readonly string[]).includes(folder) || item.relPath === copiedRelPath) return false;
  let fetchedPath: string;
  let copiedPath: string;
  try {
    fetchedPath = fileInLibrary(library, item.relPath);
    copiedPath = fileInLibrary(library, copiedRelPath);
  } catch {
    return false;
  }
  const regular = async (file: string) => {
    const stat = await fs.promises.lstat(file, { bigint: true }).catch(() => undefined);
    return stat?.isFile() && stat.size === BigInt(item.sizeBytes) ? stat : undefined;
  };
  const [fetched, copied] = [await regular(fetchedPath), await regular(copiedPath)];
  if (!fetched || !copied) return false;
  // One file under two names (a drive that ignores case, a hard link): removing one name could remove the file.
  if (fetched.dev === copied.dev && fetched.ino === copied.ino) return false;
  for (const file of [fetchedPath, copiedPath]) {
    // What the drive holds, not what this computer remembers of a file it has just written.
    if ((await hashFile(file, ["sha256"], { signal, fromStorage: true })).sha256 !== item.sha256) return false;
  }
  // Looked at once more by its own name: only the regular file that was read goes.
  const now = await regular(fetchedPath);
  if (!now || now.ino !== fetched.ino || now.mtimeMs !== fetched.mtimeMs) return false;
  await fs.promises.unlink(fetchedPath);
  return true;
}

export async function freeBytesOf(folder: string): Promise<number | null> {
  return statfs(folder).then(
    (stats) => stats.bavail * stats.bsize,
    () => null,
  );
}

/** Names on the drive, with ".fetch.json" after them, stay within the 255 bytes a file system allows. */
const MAX_NAME_BYTES = 240;

/**
 * `stem` + `suffix` + `extension`, the stem cut (whole characters only) so the whole fits: the
 * cut comes after the version or number is added, so neither is lost and nothing grows past
 * the limit.
 */
export function fitName(stem: string, suffix: string, extension: string): string {
  const room = MAX_NAME_BYTES - Buffer.byteLength(suffix + extension);
  let kept = "";
  for (const character of stem) {
    if (Buffer.byteLength(kept + character) > room) break;
    kept += character;
  }
  return `${kept.trimEnd() || "download"}${suffix}${extension}`;
}

/** A name in the folder nothing has: the file's own, then with the version, then numbered. */
export async function freeName(library: string, folder: string, fileName: string, version: string | undefined): Promise<string> {
  const extension = path.extname(fileName).slice(0, 12);
  const stem = fileName.slice(0, fileName.length - path.extname(fileName).length);
  const suffixes = ["", ...(version ? [`_${safeFileName(version, "")}`] : []), ...Array.from({ length: 49 }, (_, n) => `_${n + 2}`)];
  const candidates = [...new Set(suffixes.map((suffix) => fitName(stem, suffix, extension)))];
  const where = inLibrary(library, folder);
  for (const candidate of candidates) {
    const relPath = `${folder}/${candidate}`;
    const taken = await Promise.all(
      [candidate, `${candidate}${PART}`, `${candidate}${SIDECAR}`].map((name) => entryExists(path.join(where, name))),
    );
    if (!taken.some(Boolean)) return relPath;
  }
  throw new PermanentJobError(`There are already many files called "${fileName}" on the drive. Remove some of them and try again.`);
}

function causeOf(error: unknown): AppError | undefined {
  for (let current: unknown = error, depth = 0; current && depth < 6; current = (current as { cause?: unknown }).cause, depth += 1) {
    if (current instanceof AppError) return current;
  }
  return undefined;
}

/** One file to download onto a drive: what it is called, where it goes, and how the drive's list records it. */
export interface FileToFetch {
  /** How it is known on the drive's list: a catalogue entry's id, or a key of its kind (`names:FR`). */
  key: string;
  /** Its name in messages. */
  name: string;
  /** The folder of the drive's library it goes to: one of `FETCH_FOLDERS`. */
  folder: (typeof FETCH_FOLDERS)[number];
  /**
   * Looks at the file once it is whole and has read back as written, before it is put in place: throws a
   * `PermanentJobError` when it is not what it should be (the partial then goes). What it returns is given to `item`.
   */
  inspect?(file: string, signal: AbortSignal): Promise<unknown>;
  /**
   * The edition of the file, where its address is the same from one edition to the next: a partial file of another
   * edition is let go, not continued.
   */
  edition?(resolution: DownloadResolution): string;
  /** Its record for the drive's list, and so its row in the drive's database. */
  item(resolution: DownloadResolution, relPath: string, sizeBytes: number, sha256: string, inspected: unknown): FetchedItem;
}

interface FetchShared {
  library: string;
  /** Asks the source for the file's address and checksum: the network, at the person's request. */
  resolve(): Promise<DownloadResolution>;
  client: HttpClient;
  allowedHosts: string[];
  /** Hold every redirect to `allowedHosts` too (a publisher whose files come from its own hosts alone). */
  everyHop?: boolean;
  fileSystem: DriveFileSystem;
  signal: AbortSignal;
  throttle(bytes: number): Promise<void>;
  /** Refuses when the drive is no longer there, or no longer the drive being written: called before anything is written. */
  check(): Promise<void>;
  progress(received: number, total: number | null, message?: string): void;
  /**
   * Notes the file on the drive's list once it is in place, before the note beside it goes. Stopped between the two,
   * the next write finds the note beside the whole file and takes it as fetched (`fetchOne`).
   */
  placed(item: FetchedItem): Promise<void>;
}

export interface FetchOneOptions extends FetchShared {
  entry: LoadedEntry;
}

export interface FetchFileOptions extends FetchShared {
  what: FileToFetch;
}

/**
 * Makes a folder in the drive's library. Resolved first, links and all, then made one level at a time below the
 * library, which the write has made: a folder made through a link would be made outside the drive, and a library
 * missing is a drive that is not there.
 */
export async function makeInLibrary(library: string, folder: string): Promise<void> {
  let below = "";
  for (const part of folder.split("/")) {
    below = below ? `${below}/${part}` : part;
    await fs.promises.mkdir(inLibrary(library, below)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
  }
}

/** What a failure of one entry means for the write. */
export type FetchFailure = { kind: "item"; message: string } | { kind: "retry"; error: unknown };

/**
 * Sorts a failure: one only this entry suffers (reported, the rest goes on), or one that
 * trying again may cure (a connection lost). Stopping and a drive gone are not sorted here.
 */
export function classifyFetchFailure(error: unknown): FetchFailure {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOSPC") return { kind: "item", message: "The drive is full. Free some space or choose less, then write the drive again." };
  if (code === "EFBIG")
    return { kind: "item", message: "The drive's format cannot hold a file this large. Reformat it as exFAT and write it again." };
  if (error instanceof PermanentJobError) return { kind: "item", message: error.message };
  const refusal = causeOf(error);
  if (refusal && refusal.code !== "offline") return { kind: "item", message: refusal.message };
  return { kind: "retry", error };
}

/** Downloads one catalogue entry onto the drive, continuing a partial file left there, and returns its record. */
export function fetchOne(options: FetchOneOptions): Promise<FetchedItem> {
  const { entry } = options;
  return fetchFile({
    ...options,
    what: {
      key: entry.id,
      name: entry.name,
      folder: entry.format === "zim" ? FETCH_FOLDERS[0] : FETCH_FOLDERS[1],
      item: (resolution, relPath, sizeBytes, sha256) => fetchedItem(entry, resolution, relPath, sizeBytes, sha256),
    },
  });
}

/**
 * Downloads one file onto the drive, continuing a partial file left there, and returns its record: a catalogue
 * entry (`fetchOne`), or a list of place names (`fetch-names.ts`). Every rule at the top of this file holds for both.
 */
export async function fetchFile(options: FetchFileOptions): Promise<FetchedItem> {
  const { library, signal } = options;
  const entry = { id: options.what.key, name: options.what.name };
  const resolution = await options.resolve();
  const size = resolution.sizeBytes ?? null;
  if (options.fileSystem === "fat" && size !== null && size > FAT32_LIMIT) {
    throw new PermanentJobError(fat32CannotHoldWords(entry.name, "writing"));
  }
  const { folder } = options.what;
  // Asking the source took a while: is the drive still there, before anything is made on it?
  await options.check();
  await makeInLibrary(library, folder);

  // An earlier attempt at the same file continues; one at an older edition is let go.
  const earlier = (await partialsOnDrive(library)).get(entry.id);
  let relPath: string;
  let state: PartialState;
  const edition = options.what.edition?.(resolution);
  const continuing =
    earlier !== undefined &&
    earlier.state.url === resolution.url &&
    earlier.state.sha256 === (resolution.sha256 ?? null) &&
    (edition === undefined || earlier.state.meta.edition === edition);
  if (earlier && continuing && earlier.bytes === 0 && (await entryExists(fileInLibrary(library, earlier.relPath)))) {
    // A write stopped after the file was put in place and before its note went: the file is taken as fetched when it
    // is a regular file of the size and checksum the note gives; otherwise the note is stale and goes, the file stays.
    const found = await regularFileIn(library, earlier.relPath);
    const sha256 = found && earlier.state.sha256 !== null && found.size === earlier.state.sizeBytes ? await checksumOf(found) : undefined;
    if (found && sha256 === earlier.state.sha256) {
      // Looked at as a new download is: one that is not what it should be is no file of Outpost's, and stays.
      const inspected = await inspectOr(found.file, undefined);
      if (inspected.ok) {
        const item = options.what.item(resolution, earlier.relPath, found.size, sha256, inspected.value);
        await options.placed(item);
        await removePartial(library, earlier.relPath);
        return item;
      }
    }
  }
  if (earlier && continuing && (earlier.bytes > 0 || !(await entryExists(fileInLibrary(library, earlier.relPath))))) {
    relPath = earlier.relPath;
    state = earlier.state;
  } else {
    if (earlier) await removePartial(library, earlier.relPath);
    relPath = await freeName(library, folder, safeFileName(resolution.fileName, "download"), resolution.version);
    state = {
      format: "outpost-drive-fetch",
      entryId: entry.id,
      url: resolution.url,
      sha256: resolution.sha256 ?? null,
      sizeBytes: size,
      etag: null,
      lastModified: null,
      meta: edition === undefined ? {} : { edition },
    };
  }
  /** `inspect`, where there is one: its refusal either thrown (`orThrow`), or told. */
  async function inspectOr(file: string, orThrow: true | undefined): Promise<{ ok: true; value: unknown } | { ok: false }> {
    if (!options.what.inspect) return { ok: true, value: undefined };
    try {
      return { ok: true, value: await options.what.inspect(file, signal) };
    } catch (error) {
      if (orThrow || !(error instanceof PermanentJobError)) throw error;
      return { ok: false };
    }
  }
  // Through the checked resolution: no link on the drive may lead the write elsewhere.
  const finalPath = fileInLibrary(library, relPath);
  const partPath = fileInLibrary(library, `${relPath}${PART}`);
  const sidecarPath = fileInLibrary(library, `${relPath}${SIDECAR}`);
  for (const target of [finalPath, partPath, sidecarPath]) {
    if ((await fs.promises.lstat(target).catch(() => undefined))?.isSymbolicLink()) {
      throw new PermanentJobError(
        `Something on the drive has been replaced by a link where "${entry.name}" goes, so it was not downloaded.`,
      );
    }
  }
  if (await entryExists(finalPath)) {
    throw new PermanentJobError(`A file named ${path.basename(finalPath)} is already on the drive. Outpost will not replace it.`);
  }

  const have = (await fs.promises.stat(partPath).catch(() => undefined))?.size ?? 0;
  const free = await freeBytesOf(path.dirname(partPath));
  if (size !== null && free !== null && free < size - have + DRIVE_RESERVE_BYTES) {
    throw new PermanentJobError(`There is not enough free space on the drive for "${entry.name}". Free some space or choose less.`);
  }
  // The most the file may be, whatever a server says or sends: the catalogue's size (exact where it is the file's own,
  // with a tenth's room where it is an estimate), or, with no size at all, what the drive can spare.
  const spare = free === null ? null : Math.max(0, free - DRIVE_RESERVE_BYTES + have);
  let maxBytes = size !== null ? mostBytes(size, resolution.sizeExact === true) : (spare ?? undefined);
  if (spare !== null && maxBytes !== undefined) maxBytes = Math.min(maxBytes, spare);
  if (options.fileSystem === "fat") maxBytes = Math.min(maxBytes ?? FAT32_LIMIT, FAT32_LIMIT);
  // When the limit that holds the file is FAT32's own, a file past it is too large for the drive, not the wrong file.
  const heldByFat32 = options.fileSystem === "fat" && maxBytes === FAT32_LIMIT;
  const tooLargeForFat32 = () => new PermanentJobError(fat32CannotHoldWords(entry.name, "writing"), "too_large");
  // Again just before the first thing is written for this download.
  await options.check();
  await writeOwnJson(sidecarPath, state);

  // And now and then while it streams: a drive gone stops the download, whatever the stream itself says.
  const stopped = new AbortController();
  const onStop = () => stopped.abort(signal.reason);
  if (signal.aborted) onStop();
  else signal.addEventListener("abort", onStop, { once: true });
  let gone: unknown;
  let checkedAt = 0;
  const checkNowAndThen = (received: number) => {
    if (received - checkedAt < driveCheck.everyBytes) return;
    checkedAt = received;
    options.check().catch((error: unknown) => {
      gone ??= error;
      stopped.abort(error);
    });
  };
  try {
    return await download();
  } finally {
    signal.removeEventListener("abort", onStop);
  }

  async function download(): Promise<FetchedItem> {
    const fetcher = createHttpFetcher(options.client);
    const record = new WrittenRecord();
    const row = () =>
      ({
        id: `drive:${entry.id}`,
        url: state.url,
        totalBytes: state.sizeBytes,
        etag: state.etag,
        lastModified: state.lastModified,
        meta: state.meta,
      }) as unknown as DownloadRow;
    let saving: Promise<void> = Promise.resolve();
    let sha256 = "";
    let sizeBytes = 0;
    for (let refetches = 0, repairs = 0; ; ) {
      await fetcher({
        download: row(),
        partPath,
        allowedHosts: options.allowedHosts,
        // As home downloads: the first request to the catalogue's hosts, later redirect hops to public addresses only.
        everyHop: options.everyHop === true,
        network: false,
        ...(maxBytes !== undefined ? { maxBytes } : {}),
        signal: stopped.signal,
        throttle: options.throttle,
        progress: (received, total) => {
          checkNowAndThen(received);
          if (typeof total === "number") state.sizeBytes = total;
          options.progress(received, total ?? state.sizeBytes, `Downloading ${entry.name}`);
        },
        remember(patch) {
          if (patch.etag !== undefined) state.etag = patch.etag;
          if (patch.lastModified !== undefined) state.lastModified = patch.lastModified;
          if (patch.meta) state.meta = { ...state.meta, ...patch.meta };
          // One at a time, in order: the last word on the drive is the latest.
          saving = saving.then(() => writeOwnJson(sidecarPath, state)).catch(() => undefined);
        },
        written: record,
      }).catch(async (error: unknown) => {
        await saving;
        if (gone !== undefined) throw gone;
        // A full drive, a file too large for it, or one refused for good (more than it may be, gone from the source):
        // what was written of it only takes room, so it goes. A lost connection keeps it, to carry on from.
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOSPC" || code === "EFBIG" || error instanceof PermanentJobError) await removePartial(library, relPath);
        if (heldByFat32 && error instanceof PermanentJobError && error.kind === "too_large") throw tooLargeForFat32();
        throw error;
      });
      await saving;
      if (gone !== undefined) throw gone;
      sizeBytes = (await fs.promises.stat(partPath)).size;
      if (options.fileSystem === "fat" && sizeBytes > FAT32_LIMIT) {
        await removePartial(library, relPath);
        throw Object.assign(new Error("too large"), { code: "EFBIG" });
      }
      options.progress(sizeBytes, sizeBytes, `Checking ${entry.name}`);
      const readBack = record.check();
      // Read from the drive itself, not from memory: what matters is what the drive kept.
      sha256 = (await hashFile(partPath, ["sha256"], { signal, fromStorage: true, onChunk: (chunk) => readBack.update(chunk) })).sha256;
      const damagedAt = readBack.damagedAt();
      if (damagedAt !== null) {
        if (repairs >= MAX_STORAGE_REPAIRS) {
          await removePartial(library, relPath);
          throw new PermanentJobError(
            `The drive is not keeping what is written to it: part of "${entry.name}" read back differently from what was written. Check the drive.`,
          );
        }
        repairs += 1;
        await fs.promises.truncate(partPath, damagedAt);
        record.cutTo(damagedAt);
        checkedAt = Math.min(checkedAt, damagedAt);
        continue;
      }
      if (state.sha256 && sha256 !== state.sha256) {
        // No part of a file that failed its check is trusted: from the first byte, once more.
        await fs.promises.rm(partPath, { force: true });
        record.clear();
        // Counted again from the first byte, so the drive is still checked as it streams.
        checkedAt = 0;
        if (refetches >= MAX_CHECKSUM_REFETCHES) {
          await removePartial(library, relPath);
          throw new PermanentJobError(
            `"${entry.name}" did not match its published checksum, twice. It was deleted from the drive; try again later.`,
          );
        }
        refetches += 1;
        continue;
      }
      break;
    }
    signal.throwIfAborted();
    // Not what it should be, and trying again will not make it so: what was written of it only takes room.
    const inspected = await inspectOr(partPath, true).catch(async (error: unknown) => {
      if (error instanceof PermanentJobError) await removePartial(library, relPath);
      throw error;
    });
    // Never over a file put there meanwhile, not even in the instant before the rename.
    await placeWithoutReplacing(partPath, finalPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST")
        throw new PermanentJobError(`A file named ${path.basename(finalPath)} is already on the drive. Outpost will not replace it.`);
      throw error;
    });
    const item = options.what.item(resolution, relPath, sizeBytes, sha256, inspected.ok ? inspected.value : undefined);
    // On the drive's list first, then the note goes: stopped between the two, the next write lets the note go.
    await options.placed(item);
    await fs.promises.rm(sidecarPath, { force: true });
    return item;
  }
}

function fetchedItem(entry: LoadedEntry, resolution: DownloadResolution, relPath: string, sizeBytes: number, sha256: string): FetchedItem {
  const isZim = entry.format === "zim";
  return {
    id: newId(),
    entryId: entry.id,
    kind: isZim ? "zim" : "file",
    relPath,
    sizeBytes,
    sha256,
    title: entry.name,
    description: entry.description,
    category: entry.category,
    language: entry.language,
    publisher: entry.publisher,
    license: entry.license,
    attribution: entry.attribution,
    version: resolution.version ?? null,
    meta: {
      format: entry.format,
      manifestId: entry.manifestId,
      fetchedForDrive: true,
      ...(entry.licenseNote ? { licenseNote: entry.licenseNote } : {}),
      ...(entry.homepage ? { homepage: entry.homepage } : {}),
      ...(resolution.publishedAt ? { publishedAt: resolution.publishedAt } : {}),
      ...(resolution.kiwix
        ? {
            zim: {
              bookName: path.basename(relPath).replace(/\.zim$/, ""),
              uuid: resolution.kiwix.uuid,
              articleCount: resolution.kiwix.articleCount ?? undefined,
              flavour: resolution.kiwix.flavour,
            },
            kiwixName: resolution.kiwix.name,
          }
        : {}),
    },
    fetchedAt: Date.now(),
  };
}
