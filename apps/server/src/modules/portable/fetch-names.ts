/**
 * "Also get for this drive", for place names: a list of place names downloaded from its publisher straight onto a
 * portable drive, and read into the drive's own database when that is made. The rules of `fetch.ts` hold here; this
 * says what differs for place names.
 *
 * What differs. A reference collection or a map is a file and a row: on the drive, it is whole. Place names are a
 * zip that nothing reads as it is; what search uses is the rows read from it into `places`. So there are two steps:
 *
 *  1. The download (`fetchNamesOne`), with the catalogue items and maps: the zip goes to `collections/places` in the
 *     drive's library, where home keeps the same, by the fetcher every download to a drive uses. Before it is put in
 *     place it is read through once without writing anything, by the reader that installs it at home: a file that is
 *     not place names is removed and said, and what is listed says how many places it holds.
 *  2. The reading (`readNamesIntoDrive`), once the drive's database has been staged on the drive and narrowed
 *     (`database.ts`): each list, the ones an earlier write got and this one keeps among them, is read from the zip
 *     on the drive into the staged database, by that same reader.
 *
 * One reader, two databases. The reader is `maps/places.ts`'s `readGeoNames` (and for Great Britain's list from
 * Ordnance Survey, `maps/os-names`' `readOsNames`): a function of a database handle and a file. Installing at home
 * hands it home's handle; this hands it a handle opened on the staged file, `<drive>/data-incoming/outpost.db`, and
 * nothing here is ever given home's. No service bound to home's database is called while a list is read.
 *
 * Why read at home, not on the drive's first start. A drive is made to be handed on and started with no connection
 * and perhaps no time: place search must work the first time it starts, on whatever computer that is.
 *
 * Why every write reads again. A drive's database is made afresh from home's each time the drive is written; the
 * zip kept on the drive is what the rows are read from, as home's zip is what an installed list was read from. The
 * zip is held to the size and SHA-256 noted when it was downloaded before it is read: a file changed on the drive
 * since is not read, and is said.
 *
 * Each list is read in one transaction of the staged database: read whole, or not at all. One that cannot be read
 * leaves the drive's library index without it, is named with the reason, and the drive is finished from the rest.
 */
import { PORTABLE_NAMES_DATABASE_FACTOR, type PortableNamesSource } from "@outpost/shared";
import Database from "better-sqlite3";
import { hashFile } from "../../core/hashing.ts";
import { newId } from "../../core/ids.ts";
import { PermanentJobError } from "../../core/jobs.ts";
import { GEONAMES_DATASET, geonamesDescription, geonamesTitle, readGeoNames } from "../maps/places.ts";
import { ATTRIBUTIONS } from "../maps/source.ts";
import { type FetchedItem, type FetchFileOptions, fetchFile, freeBytesOf, regularFileIn } from "./fetch.ts";

/** How a list of place names is known on a drive's list of what was got for it: never the id of a catalogue entry. */
export const namesKey = (dataset: string): string => `names:${dataset}`;

/** The folder of the drive's library the zip goes to: where home keeps the same. */
export const NAMES_FOLDER = "collections/places" as const;

/**
 * The room a list's rows may take in the drive's database, for the check of the drive's free space before anything
 * is downloaded: so many times the size of the zip. Worked out, not measured against GeoNames' own files: a line of
 * a dump is about 160 bytes and packs to about a third; a row kept, with its share of the full-text index, takes
 * 300 to 400.
 */
export const NAMES_DATABASE_FACTOR = PORTABLE_NAMES_DATABASE_FACTOR;
/** The same, for the check made just before a list is read, when the zip says what it unpacks to. */
const UNPACKED_FACTOR = 2.5;
const READ_RESERVE_BYTES = 16 * 1024 * 1024;

/** One list of place names to get for a drive. */
export interface NamesToFetch {
  key: string;
  /** GeoNames' own name for the list: "cities500", or a country's two letters. */
  dataset: string;
  source: PortableNamesSource;
  /** As the wizard, the plan and the task name it: "Place names: France". */
  name: string;
  /** Where it is downloaded from. */
  url: string;
  /** What its publisher said it is when asked (Check size); the download itself says exactly. */
  sizeBytes: number | null;
}

/** What the reader found in a zip, read through without writing. */
interface Inspected {
  count: number;
  countries: string[];
  unpackedBytes: number;
}

/** A zip of place names on the drive, read through by the reader without writing anywhere. */
async function inspect(names: NamesToFetch, file: string, signal: AbortSignal): Promise<Inspected> {
  let unpackedBytes = 0;
  try {
    const read = await readGeoNames(null, {
      filePath: file,
      dataset: names.dataset,
      owner: names.key,
      signal,
      progress: (_read, total) => {
        unpackedBytes = total;
      },
    });
    return { ...read, unpackedBytes };
  } catch (error) {
    if (signal.aborted) throw error;
    // Not a zip, or no places in it: trying again will not make it one.
    const why = error instanceof PermanentJobError ? error.message : "It could not be read as a zip of place names.";
    throw new PermanentJobError(`What was sent for “${names.name}” is not a list of place names, so it was removed from the drive. ${why}`);
  }
}

export interface FetchNamesOptions extends Omit<FetchFileOptions, "what" | "resolve"> {
  names: NamesToFetch;
}

/** Downloads one list of place names onto the drive, continuing a partial file left there, and returns its record. */
export function fetchNamesOne(options: FetchNamesOptions): Promise<FetchedItem> {
  const { names } = options;
  const day = new Date().toISOString().slice(0, 10);
  return fetchFile({
    ...options,
    // The address is Outpost's own for the list, and its size the one its publisher gave on Check size: nothing more
    // is asked before the download itself.
    resolve: async () => ({
      url: names.url,
      fileName: `${names.dataset}.zip`,
      ...(names.sizeBytes !== null ? { sizeBytes: names.sizeBytes, sizeExact: false } : {}),
      version: day,
    }),
    what: {
      key: names.key,
      name: names.name,
      folder: NAMES_FOLDER,
      inspect: (file, signal) => inspect(names, file, signal),
      item(_resolution, relPath, sizeBytes, sha256, inspected): FetchedItem {
        const found = inspected as Inspected;
        return {
          id: newId(),
          entryId: names.key,
          kind: "places",
          relPath,
          sizeBytes,
          sha256,
          // Named and described as home names the same download, so the drive's Offline maps reads as home's would.
          title: geonamesTitle(names.dataset),
          description: geonamesDescription(found.count),
          category: "Maps",
          language: null,
          publisher: ATTRIBUTIONS.places.name,
          license: ATTRIBUTIONS.places.license,
          attribution: ATTRIBUTIONS.places.html,
          version: day,
          meta: {
            places: { countries: found.countries, count: found.count },
            dataset: names.dataset,
            unpackedBytes: found.unpackedBytes,
            fetchedForDrive: true,
          },
          fetchedAt: Date.now(),
        };
      },
    },
  });
}

/** The list a record on the drive is of, when it is one this Outpost reads. */
export function datasetOf(item: Pick<FetchedItem, "kind" | "entryId" | "meta">): string | null {
  const dataset = item.meta.dataset;
  if (item.kind !== "places" || typeof dataset !== "string" || item.entryId !== namesKey(dataset)) return null;
  return GEONAMES_DATASET.test(dataset) ? dataset : null;
}

export interface ReadNamesOptions {
  /** The drive's staged database: `<drive>/data-incoming/outpost.db`. Never home's. */
  database: string;
  library: string;
  /** The lists on the drive that this write keeps, each with where its zip is in the drive's library now. */
  items: Array<FetchedItem & { at: string }>;
  signal: AbortSignal;
  /** Refuses when the drive is no longer there, or no longer the drive being written. */
  check(): Promise<void>;
  progress(message: string): void;
}

/** A list that could not be read into the drive's database, and why. */
export interface NamesNotRead {
  entryId: string;
  error: string;
}

/**
 * Reads each list of place names from its zip on the drive into the drive's staged database, where `database.ts`
 * has recorded it as installed. One that cannot be read loses that record, and is returned with the reason.
 */
export async function readNamesIntoDrive(options: ReadNamesOptions): Promise<NamesNotRead[]> {
  const { library, signal } = options;
  const failed: NamesNotRead[] = [];
  if (options.items.length === 0) return failed;
  const db = new Database(options.database);
  try {
    db.pragma("journal_mode = DELETE");
    db.pragma("foreign_keys = ON");
    const unlist = db.transaction((id: string) => {
      // The search entry first: deleting it cascades to its passages, and the triggers keep the index in step.
      db.prepare("DELETE FROM search_entities WHERE kind = 'collection' AND entity_id = ?").run(id);
      db.prepare("DELETE FROM collections WHERE id = ?").run(id);
    });
    const describe = db.prepare("UPDATE collections SET description = ?, meta = ? WHERE id = ?");
    for (const item of options.items) {
      signal.throwIfAborted();
      await options.check();
      const name = item.title;
      const dataset = datasetOf(item);
      try {
        if (dataset === null) throw new PermanentJobError("This Outpost does not know how to read this list.");
        const found = await regularFileIn(library, item.at);
        const same =
          found !== null &&
          found.size === item.sizeBytes &&
          (await hashFile(found.file, ["sha256"], { signal, fromStorage: true })).sha256 === item.sha256;
        if (!found || !same) {
          throw new PermanentJobError(
            "Its file on the drive is not the one that was downloaded: it has changed since. Remove the file from the drive and write the drive again to get it afresh.",
          );
        }
        const unpacked = typeof item.meta.unpackedBytes === "number" ? item.meta.unpackedBytes : item.sizeBytes * 3;
        const free = await freeBytesOf(library);
        if (free !== null && free < unpacked * UNPACKED_FACTOR + READ_RESERVE_BYTES) {
          throw new PermanentJobError("There is not enough free space on the drive to read it into the drive’s database.");
        }
        db.exec("BEGIN IMMEDIATE");
        try {
          const read = await readGeoNames(db, {
            filePath: found.file,
            dataset,
            // Its rows belong to its record from the first: the staged database is nobody's until the drive is whole.
            owner: item.id,
            signal,
            progress: (readBytes, total, count) =>
              options.progress(
                `Reading ${name} into the drive’s database: ${count.toLocaleString("en-GB")} places${total > 0 ? `, ${Math.min(100, Math.round((readBytes / total) * 100))}%` : ""}`,
              ),
          });
          // What this reader keeps of the file now, where that differs from what was noted when it was downloaded.
          describe.run(
            geonamesDescription(read.count),
            JSON.stringify({ ...item.meta, places: { countries: read.countries, count: read.count } }),
            item.id,
          );
          db.exec("COMMIT");
        } catch (error) {
          if (db.inTransaction) db.exec("ROLLBACK");
          throw error;
        }
      } catch (error) {
        if (signal.aborted) throw error;
        const code = (error as { code?: string }).code;
        // A full drive stops the write, as it does anywhere else in it: what the drive held is as it was.
        if (code === "ENOSPC" || code === "SQLITE_FULL") throw Object.assign(new Error("no room"), { code: "ENOSPC" });
        // A drive gone is not a list that failed.
        await options.check();
        unlist(item.id);
        const why = error instanceof PermanentJobError ? error.message : "Its file could not be read.";
        failed.push({ entryId: item.entryId, error: `It is on the drive, but could not be read into the drive’s place search. ${why}` });
      }
    }
  } finally {
    db.close();
  }
  return failed;
}
