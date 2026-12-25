/**
 * A set's own figures, as the list of sets shows them: its records, how many are
 * duplicates, its layers, and about what they take in the database. Read on the server's
 * thread when asked (`store.countsOf`, `store.layersOf`), or in a worker once a set has
 * been installed (`summary.worker.ts`), so that the list asked for next finds them ready:
 * for a country's set (523,614 records) they took about 0.9 s of the server's thread on
 * a Mac, longer on a Raspberry Pi (outpost-g1h3).
 */
import type { ReferenceLayerId } from "@outpost/shared";
import type Database from "better-sqlite3";

/**
 * A test that a record's set is shown: not a set still being read in, nor one replaced and being taken away, both listed
 * in `reference_unpublished` (db/schema.ts).
 */
export const shownSql = (column = "collection_id") => `${column} NOT IN (SELECT id FROM reference_unpublished)`;

/** The characters a record's text takes, counting its name twice (once more in the search index). */
const TEXT = `length(source_id) + length(kind) + 2 * (length(name) + length(alt_names)) + coalesce(length(geometry), 0)
  + length(props) + length(accuracy) + length(publisher) + length(license) + coalesce(length(source_url), 0)`;

export const PACK_TEXT_SQL = `SELECT coalesce(sum(${TEXT}), 0) AS n FROM reference_features WHERE collection_id = ?`;
export const PACK_LAYERS_SQL = `SELECT layer, count(*) AS records, coalesce(sum(${TEXT}), 0) AS text
  FROM reference_features WHERE collection_id = ? GROUP BY layer ORDER BY layer`;
export const PACK_RECORDS_SQL = "SELECT count(*) AS n FROM reference_features WHERE collection_id = ?";
export const PACK_DUPLICATES_SQL = "SELECT count(*) AS n FROM reference_features WHERE collection_id = ? AND duplicate_of IS NOT NULL";
export const PACK_DISTINCT_LAYERS_SQL = "SELECT DISTINCT layer FROM reference_features WHERE collection_id = ?";
export const PACK_FIGURES_SQL = "SELECT count(*) AS n FROM country_figures WHERE collection_id = ?";

export interface PackFigures {
  records: number;
  figures: number;
  duplicates: number;
  layers: ReferenceLayerId[];
  text: number;
  byLayer: Array<{ layer: ReferenceLayerId; records: number; text: number }>;
}

/** Every figure of one set, in one read transaction so that they are of the same moment. */
export function readPackFigures(db: Database.Database, collectionId: string): PackFigures {
  return db.transaction(() => ({
    records: (db.prepare(PACK_RECORDS_SQL).get(collectionId) as { n: number }).n,
    figures: (db.prepare(PACK_FIGURES_SQL).get(collectionId) as { n: number }).n,
    duplicates: (db.prepare(PACK_DUPLICATES_SQL).get(collectionId) as { n: number }).n,
    layers: (db.prepare(PACK_DISTINCT_LAYERS_SQL).all(collectionId) as Array<{ layer: ReferenceLayerId }>).map((row) => row.layer),
    text: (db.prepare(PACK_TEXT_SQL).get(collectionId) as { n: number }).n,
    byLayer: db.prepare(PACK_LAYERS_SQL).all(collectionId) as PackFigures["byLayer"],
  }))();
}
