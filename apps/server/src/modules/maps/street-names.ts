/**
 * Street names from OpenStreetMap: the named streets of a country's source file, read into
 * the `places` table beside GeoNames and OS Open Names, so that a street missing from those is
 * found by name (street-names-read.ts says what a street is and how ways become streets).
 *
 * Read only on a press: Add a place with "Street names from OpenStreetMap" ticked, "Add street
 * names" on a country's row, or Update of what the country holds, as one more step of the read
 * of its source file (country-files.ts). Nothing is read on upgrade or on its own.
 *
 * Each read is a list of place names of its own (a collection of kind "places", dataset
 * "osm-streets"), one per region. Rows are written under a temporary owner and handed to the
 * collection at the end, so a read that fails or is cancelled leaves nothing that looks held,
 * and the list it would have replaced is used until then; only once the new one is in is the
 * old one removed. The rows are in Outpost's database; the collection's file is a short record
 * of what was read (as a set of nearby places read from a source file has), so that removing
 * the list can never touch the source file, which stays until a person removes it.
 */
import fs from "node:fs";
import path from "node:path";
import { OSM_STREETS_CREDIT, OSM_STREETS_DATASET } from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { yieldToEventLoop } from "../../core/event-loop.ts";
import { newId } from "../../core/ids.ts";
import { PermanentJobError } from "../../core/jobs.ts";
import type { CollectionRow } from "../collections/service.ts";
import { PATH_HIGHWAYS, type StreetRow } from "./street-names-read.ts";

import { readStreetsInWorker } from "./street-names-worker.ts";

export const OSM_STREET_CODE_PREFIX = "osm:";
const DELETE_BATCH = 5_000;
/**
 * What one row takes in the database beyond its text, which the full-text index holds a second
 * time: the row itself, its numbers, the index of its list and the full-text index's own
 * entries. Measured: 400,000 streets of a made-up country took 231 bytes each, of which this
 * is what their text does not account for (`docs/map-places.md`).
 */
export const STREET_ROW_ALLOWANCE = 185;

/** True for a row that is a street read from a source file. */
export function isOsmStreetCode(featureCode: string | null): boolean {
  return Boolean(featureCode?.startsWith(OSM_STREET_CODE_PREFIX));
}

/** What a street read from a source file is, in plain words: a street or road, or a path. */
export function osmStreetLabel(featureCode: string): string {
  return PATH_HIGHWAYS.has(featureCode.slice(OSM_STREET_CODE_PREFIX.length)) ? "Path" : "Street or road";
}

/** Plain letters, for the `ascii_name` the ranking compares with. */
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export interface StreetNamesMeta {
  regionId: string;
  regionName: string;
  country: string | null;
  dataDate: string | null;
  sourceUrl: string;
  fileName: string;
  /** About what the rows take in Outpost's database, in bytes. */
  databaseBytes: number;
  ways: number;
}

export const streetNamesMetaOf = (row: CollectionRow): StreetNamesMeta | null => {
  if (row.kind !== "places" || row.meta.dataset !== OSM_STREETS_DATASET) return null;
  const meta = row.meta.streets as StreetNamesMeta | undefined;
  return meta && typeof meta.regionId === "string" ? meta : null;
};

export interface StreetNamesService {
  /** Reads a source file's streets into place search, replacing the region's held list once the new one is in. */
  read(input: {
    filePath: string;
    regionId: string;
    regionName: string;
    country: string | null;
    sourceUrl: string;
    fileName: string;
    /** Where the short record of the read is written: the source file's storage location. */
    locationId: string;
    signal: AbortSignal;
    progress: (current: number, total: number | null, message: string) => void;
  }): Promise<{ collectionId: string; count: number; dataDate: string | null }>;
  /** The street names held, with what they were read from. */
  held(): Array<{ row: CollectionRow; meta: StreetNamesMeta }>;
}

declare module "../../core/context.ts" {
  interface Services {
    streetNames: StreetNamesService;
  }
}

export function createStreetNames(ctx: AppContext): StreetNamesService {
  const { sqlite } = ctx;
  const { collections, storage } = ctx.services;

  const insert = sqlite.prepare(
    `INSERT INTO places (collection_id, geoname_id, name, ascii_name, alt_names, lat, lon, feature_class, feature_code, country, admin1, population, elevation, reach)
     VALUES (?, NULL, ?, ?, ?, ?, ?, 'R', ?, ?, ?, 0, NULL, ?)`,
  );
  const insertBatch = sqlite.transaction((owner: string, country: string | null, rows: StreetRow[]) => {
    for (const row of rows)
      insert.run(
        owner,
        row.name,
        plain(row.name),
        row.altNames,
        row.lat,
        row.lon,
        `${OSM_STREET_CODE_PREFIX}${row.highway}`,
        country,
        row.settlement,
        row.reach,
      );
  });
  const deleteBatch = sqlite.prepare("DELETE FROM places WHERE id IN (SELECT id FROM places WHERE collection_id = ? LIMIT ?)");
  async function removeRows(owner: string) {
    for (;;) {
      if (deleteBatch.run(owner, DELETE_BATCH).changes < DELETE_BATCH) return;
      await yieldToEventLoop();
    }
  }

  const held = () =>
    collections
      .list({ kind: "places" })
      .map((row) => ({ row, meta: streetNamesMetaOf(row) }))
      .filter((entry): entry is { row: CollectionRow; meta: StreetNamesMeta } => entry.meta !== null);

  return {
    held,

    async read(input) {
      const owner = `pending:streets-${newId()}`;
      let count = 0;
      let textBytes = 0;
      try {
        const result = await readStreetsInWorker(input.filePath, {
          signal: input.signal,
          progress: (current, total, message) => input.progress(current, total, message),
          onStreets: async (rows) => {
            insertBatch(owner, input.country, rows);
            count += rows.length;
            for (const row of rows)
              textBytes +=
                Buffer.byteLength(row.name) * 2 +
                Buffer.byteLength(row.altNames) * 2 +
                Buffer.byteLength(row.settlement ?? "") +
                row.highway.length +
                4;
            input.progress(1, 1, `Indexing street names (${count.toLocaleString("en-GB")})`);
          },
        });
        if (count === 0) throw new PermanentJobError(`${input.regionName}'s source file has no named streets Outpost could use.`);

        // A short record of the read, on the source file's storage location: the list's own file, never the source file.
        const base = input.regionId.replace(/[^a-z0-9-]/gi, "-");
        const relPath = `collections/places/osm-streets-${base}-${newId().toLowerCase()}.read.json`;
        const absolute = await storage.resolveChecked(input.locationId, relPath);
        await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
        const databaseBytes = textBytes + count * STREET_ROW_ALLOWANCE;
        const record = JSON.stringify(
          {
            what: "The record of the street names Outpost read from an OpenStreetMap source file into its place search (they are in its database).",
            source: input.sourceUrl,
            file: input.fileName,
            streets: count,
            ways: result.ways,
            dataOf: result.dataDate,
            readAt: new Date().toISOString(),
            licence: "ODbL 1.0, © OpenStreetMap contributors",
          },
          null,
          2,
        );
        await fs.promises.writeFile(absolute, record, { flag: "wx" });
        const meta: StreetNamesMeta = {
          regionId: input.regionId,
          regionName: input.regionName,
          country: input.country,
          dataDate: result.dataDate,
          sourceUrl: input.sourceUrl,
          fileName: input.fileName,
          databaseBytes,
          ways: result.ways,
        };
        const collection = await collections.create({
          kind: "places",
          title: `Street names from OpenStreetMap: ${input.regionName}`,
          description: `${count.toLocaleString("en-GB")} named streets for offline search, read from ${input.regionName}'s source file`,
          category: "Maps",
          publisher: "OpenStreetMap contributors",
          license: "ODbL 1.0",
          attribution: OSM_STREETS_CREDIT,
          version: result.dataDate,
          locationId: input.locationId,
          relPath,
          sizeBytes: Buffer.byteLength(record),
          sha256: null,
          meta: {
            places: { countries: input.country ? [input.country] : [], count },
            dataset: OSM_STREETS_DATASET,
            streets: meta,
          },
        });
        sqlite.prepare("UPDATE places SET collection_id = ? WHERE collection_id = ?").run(collection.id, owner);
        // The list this replaces goes only now that the new one is in.
        for (const older of held()) {
          if (older.row.id === collection.id || older.meta.regionId !== input.regionId) continue;
          try {
            await collections.remove(older.row.id, { deleteFiles: storage.isAvailable(older.row.locationId) });
          } catch (error) {
            // Both are searched until the old one is removed by hand; nothing is lost.
            ctx.log.warn({ err: error, collection: older.row.id }, "the street names an update replaced could not be removed");
          }
        }
        ctx.events.publish({ type: "maps.changed" });
        return { collectionId: collection.id, count, dataDate: result.dataDate };
      } catch (error) {
        await removeRows(owner);
        throw error;
      }
    },
  };
}
