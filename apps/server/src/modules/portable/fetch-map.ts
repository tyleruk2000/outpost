/**
 * "Also get for this drive", for maps: the map of a ready-made area, or its hills and heights, cut from its source
 * straight onto a portable drive while it is written, and never kept at home. The rules of `fetch.ts` hold here; this
 * says what differs for a map.
 *
 * Why these two kinds. At home a map or hills and heights is one PMTiles archive in `collections/maps` or
 * `collections/terrain` and one row in `collections` whose `meta.map` is read from the archive itself
 * (`maps/extract-download.ts`): no index, no other table, nothing in the data folder. So the same archive on the
 * drive, with the same row in the drive's database (`database.ts`), is all the drive's own Outpost needs.
 *
 * What runs. The fetcher is the one a map download at home runs (`maps.extractFetcher`: range requests to the map
 * source through the shared HTTP client, the first only to the source's host), given a place on the drive to fill
 * in. The source is asked where the area is cut from and how large it is when the write reaches the map, because
 * the person pressed Write; the wizard's Check size asks the same on its own press, and nothing asks before either.
 *
 * What is on the drive meanwhile, all in the folder the map goes to and all Outpost's own: `<name>.part` (filled in
 * by position, its header last, so it is never taken for a whole map), the three working files the fetcher keeps
 * beside it (`.part.plan.json`, `.part.head`, `.part.progress.json`), and `<name>.fetch.json`, which says which area
 * it is and the address it is cut from. Nothing is on Outpost's own disk.
 *
 * How it continues. An attempt that finds the partial files carries on from the recorded progress when the source
 * is still the archive it started from (the same address, as asked for now, and the fetcher's own check of the
 * archive's ETag and header). An address is never taken from the drive: with a newer daily build published since,
 * the partial is let go and the map starts again from that build.
 *
 * What is checked. The map sources publish no checksum. What was written is held against what the drive gives back
 * (`core/written.ts`), the finished file must open as an archive of the right kind of tile, and its bounds and zooms
 * are read from it, not from the request. Its SHA-256, read from the drive, is recorded for later checks.
 */
import fs from "node:fs";
import path from "node:path";
import { type Bbox, FAT32_LIMIT, fat32CannotHoldWords, type PortableMapPart, portableMapTitle } from "@outpost/shared";
import { entryExists, placeWithoutReplacing } from "../../core/fs-safe.ts";
import { hashFile } from "../../core/hashing.ts";
import { newId } from "../../core/ids.ts";
import { PermanentJobError } from "../../core/jobs.ts";
import { WrittenRecord } from "../../core/written.ts";
import type { DownloadRow, Fetcher } from "../downloads/types.ts";
import { describeArchive, type ExtractMeta, tileTypeMatches } from "../maps/extract-download.ts";
import type { PlanSummary } from "../maps/planner.ts";
import { removeExtractSidecars } from "../maps/pmtiles/extract.ts";
import { PmtilesError } from "../maps/pmtiles/header.ts";
import type { ExtractRequest } from "../maps/pmtiles/plan.ts";
import { readLocalHeader } from "../maps/pmtiles/reader.ts";
import { slugify } from "../maps/regions.ts";
import { attributionFor, type TileSource, todayStamp } from "../maps/source.ts";
import {
  checksumOf,
  DRIVE_RESERVE_BYTES,
  driveCheck,
  EXTRACT_WORKING,
  type FetchedItem,
  fileInLibrary,
  freeBytesOf,
  freeName,
  MAX_STORAGE_REPAIRS,
  makeInLibrary,
  PART,
  type PartialState,
  partialsOnDrive,
  regularFileIn,
  removePartial,
  SIDECAR,
  writeOwnJson,
} from "./fetch.ts";
import type { DriveFileSystem } from "./file-system.ts";

/** How a part of a map area is known on a drive's list of what was got for it: never the id of a catalogue entry. */
export const mapKey = (regionId: string, part: PortableMapPart): string => `${part}:${regionId}`;

/** The folder of the drive's library each part goes to: where home keeps the same. */
export const MAP_FOLDERS = { map: "collections/maps", terrain: "collections/terrain" } as const;

/** One part of a ready-made map area to get for a drive. */
export interface MapToFetch {
  key: string;
  regionId: string;
  part: PortableMapPart;
  /** The area's name, "France". */
  name: string;
  bbox: Bbox;
  /** The detail the map is cut at: the one Outpost suggests for the area. */
  maxZoom: number;
}

/** What the source says of an area now: where it is cut from, exactly what is asked of it, and how large it comes. */
export interface MapPlan {
  source: TileSource;
  request: ExtractRequest;
  summary: PlanSummary;
}

export interface FetchMapOptions {
  library: string;
  map: MapToFetch;
  /** Asks the source where the area is cut from now and how large it would be: the network, at the person's request. */
  plan(): Promise<MapPlan>;
  /** The fetcher a map download at home runs (`maps.extractFetcher`). */
  fetcher: Fetcher;
  fileSystem: DriveFileSystem;
  signal: AbortSignal;
  throttle(bytes: number): Promise<void>;
  /** Refuses when the drive is no longer there, or no longer the drive being written: called before anything is written. */
  check(): Promise<void>;
  progress(received: number, total: number | null, message?: string): void;
  /** Notes the file on the drive's list once it is in place, before the note beside it goes (as `fetchOne`). */
  placed(item: FetchedItem): Promise<void>;
}

const buildOf = (state: PartialState): string | null => (typeof state.meta.sourceBuild === "string" ? state.meta.sourceBuild : null);

/** The archive as the drive's database will list it: what home's installer records of the same file. */
async function itemOf(
  map: MapToFetch,
  file: string,
  relPath: string,
  sizeBytes: number,
  sha256: string,
  build: string | null,
): Promise<FetchedItem> {
  const tileType = map.part === "map" ? "vector" : "terrain";
  if (!tileTypeMatches(await readLocalHeader(file), tileType)) {
    throw new PmtilesError(
      map.part === "map" ? "The archive does not hold vector map tiles." : "The archive does not hold terrain image tiles.",
    );
  }
  const described = await describeArchive(file, tileType, build);
  const attribution = attributionFor(tileType);
  return {
    id: newId(),
    entryId: map.key,
    kind: map.part,
    relPath,
    sizeBytes,
    sha256,
    // Named as home names the same download, so the drive's Offline maps reads as home's would.
    title: map.part === "map" ? map.name : `${map.name} (terrain)`,
    description: map.part === "map" ? "Offline map tiles" : "Offline terrain (elevation) tiles",
    category: "Maps",
    language: null,
    publisher: attribution.name,
    license: attribution.license,
    attribution: attribution.html,
    version: described.sourceBuild ?? null,
    meta: { map: described, regionId: map.regionId, fetchedForDrive: true },
    fetchedAt: Date.now(),
  };
}

/** Cuts one part of a map area from its source onto the drive, continuing a partial file left there, and returns its record. */
export async function fetchMapOne(options: FetchMapOptions): Promise<FetchedItem> {
  const { library, map, signal } = options;
  const title = portableMapTitle(map.name, map.part);
  const { source, request, summary } = await options.plan();
  const size = summary.sizeBytes;
  if (options.fileSystem === "fat" && size > FAT32_LIMIT) {
    throw new PermanentJobError(fat32CannotHoldWords(title, "writing"), "too_large");
  }
  const folder = MAP_FOLDERS[map.part];
  // Asking the source took a while: is the drive still there, before anything is made on it?
  await options.check();
  await makeInLibrary(library, folder);

  const earlier = (await partialsOnDrive(library)).get(map.key);
  if (earlier && earlier.bytes === 0 && earlier.state.sha256 !== null && (await entryExists(fileInLibrary(library, earlier.relPath)))) {
    // A write stopped after the map was put in place and before its note went: the file is taken as got when it is a
    // regular file of the size and checksum the note gives and opens as the map it should be; otherwise the note is
    // stale and goes, and the file stays.
    const found = await regularFileIn(library, earlier.relPath);
    if (found && found.size === earlier.state.sizeBytes && (await checksumOf(found)) === earlier.state.sha256) {
      const item = await itemOf(map, found.file, earlier.relPath, found.size, earlier.state.sha256, buildOf(earlier.state)).catch(
        (error: unknown) => {
          if (error instanceof PmtilesError) return undefined;
          throw error;
        },
      );
      if (item) {
        await options.placed(item);
        await removePartial(library, earlier.relPath);
        return item;
      }
    }
  }
  // Continued only from the address the source gives now: one read from the drive is never asked for.
  const continuing = earlier !== undefined && earlier.state.url === source.url && earlier.state.sha256 === null;
  let relPath: string;
  let state: PartialState;
  if (earlier && continuing && !(await entryExists(fileInLibrary(library, earlier.relPath)))) {
    relPath = earlier.relPath;
    state = earlier.state;
  } else {
    if (earlier) await removePartial(library, earlier.relPath);
    relPath = await freeName(library, folder, `${slugify(map.name)}-${source.build ?? todayStamp()}.pmtiles`, undefined);
    state = {
      format: "outpost-drive-fetch",
      entryId: map.key,
      url: source.url,
      sha256: null,
      sizeBytes: size,
      etag: null,
      lastModified: null,
      meta: { sourceBuild: source.build },
    };
  }
  // Through the checked resolution: no link on the drive may lead the write elsewhere, the fetcher's working files included.
  const finalPath = fileInLibrary(library, relPath);
  const partPath = fileInLibrary(library, `${relPath}${PART}`);
  const sidecarPath = fileInLibrary(library, `${relPath}${SIDECAR}`);
  const working = EXTRACT_WORKING.map((suffix) => fileInLibrary(library, `${relPath}${suffix}`));
  for (const target of [finalPath, partPath, sidecarPath, ...working]) {
    if ((await fs.promises.lstat(target).catch(() => undefined))?.isSymbolicLink()) {
      throw new PermanentJobError(`Something on the drive has been replaced by a link where “${title}” goes, so it was not downloaded.`);
    }
  }
  if (await entryExists(finalPath)) {
    throw new PermanentJobError(`A file named ${path.basename(finalPath)} is already on the drive. Outpost will not replace it.`);
  }

  // What the partial file takes already is not needed twice: it is filled in by position, so its length says little.
  const have = Math.min((await regularFileIn(library, `${relPath}${PART}`))?.held ?? 0, size);
  const free = await freeBytesOf(path.dirname(partPath));
  if (free !== null && free < size - have + DRIVE_RESERVE_BYTES) {
    throw new PermanentJobError(`There is not enough free space on the drive for “${title}”. Free some space or choose less.`);
  }
  // Again just before the first thing is written for this map.
  await options.check();
  await writeOwnJson(sidecarPath, state);

  // And now and then while it is cut: a drive gone stops it, whatever the writes themselves say.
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
    return await cut();
  } finally {
    signal.removeEventListener("abort", onStop);
  }

  async function cut(): Promise<FetchedItem> {
    const record = new WrittenRecord();
    let saving: Promise<void> = Promise.resolve();
    const meta = (): ExtractMeta => ({
      bbox: request.bbox,
      minZoom: request.minZoom,
      maxZoom: request.maxZoom,
      tileType: map.part === "map" ? "vector" : "terrain",
      regionId: map.regionId,
      regionName: title,
      sourceBuild: buildOf(state),
      // A day's build that is no longer published is left for the newest, as a download at home is.
      followsNewest: source.followsNewest,
    });
    let sha256 = "";
    let sizeBytes = 0;
    for (let repairs = 0; ; ) {
      await options
        .fetcher({
          download: { id: `drive:${map.key}`, url: state.url, title, etag: state.etag, meta: meta() } as unknown as DownloadRow,
          partPath,
          allowedHosts: [source.host],
          signal: stopped.signal,
          throttle: options.throttle,
          progress: (received, total) => {
            checkNowAndThen(received);
            options.progress(received, total ?? size, `Downloading ${title}`);
          },
          remember(patch) {
            if (patch.etag !== undefined) state.etag = patch.etag;
            // The fetcher moved on to the newest build: that is the address this map is cut from now.
            if (typeof patch.meta?.sourceUrl === "string") state.url = patch.meta.sourceUrl;
            if (patch.meta && "sourceBuild" in patch.meta) state.meta = { ...state.meta, sourceBuild: patch.meta.sourceBuild ?? null };
            // One at a time, in order: the last word on the drive is the latest.
            saving = saving.then(() => writeOwnJson(sidecarPath, state)).catch(() => undefined);
          },
          written: record,
        })
        .catch(async (error: unknown) => {
          await saving;
          if (gone !== undefined) throw gone;
          // A full drive, a file too large for it, or one refused for good: what was written of it only takes room,
          // so it goes. A lost connection keeps it, to carry on from.
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "ENOSPC" || code === "EFBIG" || error instanceof PermanentJobError) await removePartial(library, relPath);
          if (error instanceof PermanentJobError && error.kind === "not_found") {
            throw new PermanentJobError(
              `The map source no longer has the archive “${title}” is cut from. Check the map source under Settings, or write the drive again later.`,
              "not_found",
            );
          }
          throw error;
        });
      await saving;
      if (gone !== undefined) throw gone;
      sizeBytes = (await fs.promises.stat(partPath)).size;
      if (options.fileSystem === "fat" && sizeBytes > FAT32_LIMIT) {
        await removePartial(library, relPath);
        throw Object.assign(new Error("too large"), { code: "EFBIG" });
      }
      options.progress(sizeBytes, sizeBytes, `Checking ${title}`);
      const readBack = record.check();
      // Read from the drive itself, not from memory: what matters is what the drive kept.
      sha256 = (await hashFile(partPath, ["sha256"], { signal, fromStorage: true, onChunk: (chunk) => readBack.update(chunk) })).sha256;
      if (readBack.damagedAt() === null) break;
      // Filled in by position, it cannot be cut back to before the damage: it is cut from the source again.
      await fs.promises.rm(partPath, { force: true });
      await removeExtractSidecars(partPath);
      record.clear();
      checkedAt = 0;
      if (repairs >= MAX_STORAGE_REPAIRS) {
        await removePartial(library, relPath);
        throw new PermanentJobError(
          `The drive is not keeping what is written to it: part of “${title}” read back differently from what was written. Check the drive.`,
        );
      }
      repairs += 1;
    }
    signal.throwIfAborted();
    const item = await itemOf(map, partPath, relPath, sizeBytes, sha256, buildOf(state)).catch(async (error: unknown) => {
      if (!(error instanceof PmtilesError)) throw error;
      // Not a map, and trying again will not make it one.
      await removePartial(library, relPath);
      throw new PermanentJobError(
        `What the map source sent for “${title}” cannot be read as a map, so it was removed from the drive. ${error.message}`,
      );
    });
    // Its checksum noted beside it before it is put in place: stopped between the two, the next write knows the file for its own.
    state.sha256 = sha256;
    state.sizeBytes = sizeBytes;
    await writeOwnJson(sidecarPath, state);
    // Never over a file put there meanwhile, not even in the instant before the rename.
    await placeWithoutReplacing(partPath, finalPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST")
        throw new PermanentJobError(`A file named ${path.basename(finalPath)} is already on the drive. Outpost will not replace it.`);
      throw error;
    });
    // On the drive's list first, then the note goes: stopped between the two, the next write lets the note go.
    await options.placed(item);
    await fs.promises.rm(sidecarPath, { force: true });
    return item;
  }
}
