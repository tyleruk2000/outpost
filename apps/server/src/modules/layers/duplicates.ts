/**
 * A set's duplicate check: which of its records, or of other sets' records, describe a thing another record already
 * does. Its reads are made in a worker on a connection of its own (`duplicates.worker.ts`), a page at a time; the
 * server's thread only writes what each page found (`store.findDuplicates`). On a Raspberry Pi's card the reads, made
 * on the server's thread, held it up to 4.8 s at a time, and health checks waited up to 7 s, through the 44 minutes
 * England's set was checked after its install (outpost-g1h3).
 *
 * A page is looked at in one read transaction. What it marks is not written there: each mark is noted in a table of
 * the connection's own (`temp.duplicate_marks`), and every question asked after it leaves the records noted out, as
 * they would be were the mark written, so that a page decides what it decided when it wrote as it went. The server's
 * thread writes the marks in order once the page is done, each only if both records are still shown and not hidden
 * (as they were when it was decided: they could have changed only by another write in between), and only then is the
 * next page read, which sees them.
 */
import { Worker } from "node:worker_threads";
import { haversineMeters } from "@outpost/shared";
import type Database from "better-sqlite3";
import { foldName } from "../../core/geo/fold-name.ts";
import { SAME_SHOP_POSTCODE_METRES, sameShop } from "../../core/geo/food-tags.ts";
import { workerUrl } from "../../core/paths.ts";
import { endWhenLoaded, SQLITE_LOADED } from "../../core/sqlite-worker.ts";
import { measureWait } from "../../core/wal-checkpoint.ts";
import { shownSql } from "./pack-figures.ts";

/** How far apart two records of one thing from different sources may be placed. */
export const SAME_PLACE_METRES = 1_000;
/** Ids read at a time when looking for the mapped objects that name a set's Wikidata items (about 45 ms on a Mac). */
const LINK_SLICE = 5_000;
/**
 * How long one page of a set's duplicate check works. On the server's thread (should the worker fail) a page is a turn
 * of its own, which must be short; in the worker it is not, and a longer page means fewer commits of its marks.
 */
export const MARK_BUDGET_MS = 25;
export const WORKER_MARK_BUDGET_MS = 100;

/**
 * The ids an import gives a row whose file has none (adapters/imports.ts): its line or its place in the file. They say
 * where the row was, not what it is, so they are never matched between files.
 */
export const MADE_UP_IMPORT_ID = /^(line|feature)-\d+$/;
/** How close two rows of imported files must be placed to be one record told twice (rounding in the files aside). */
const SAME_IMPORTED_METRES = 1;

/** What a row of an imported file is, for telling whether a row of another file is the same record. */
export interface ImportedRow {
  sourceId: string;
  layer: string;
  kind: string;
  name: string;
  publisher: string;
  lat: number | null;
  lon: number | null;
  geometry: string | null;
}

/**
 * Whether two rows of imported files are one record (outpost-loks), always of one layer:
 * - where both files gave the row an id: the same publisher's same id (a newer copy of a council's list may correct a
 *   name or a position, and is still the council's record);
 * - where either has only the id Outpost made up for it: what they say is the same, its kind, name, publisher, place
 *   and shape. A line number says where a row was in its file, not what it is.
 * So the same file brought twice is recognised, and two different files do not hide each other.
 */
export function sameImportedRecord(a: ImportedRow, b: ImportedRow): boolean {
  if (a.layer !== b.layer || a.publisher !== b.publisher) return false;
  if (!MADE_UP_IMPORT_ID.test(a.sourceId) && !MADE_UP_IMPORT_ID.test(b.sourceId)) return a.sourceId === b.sourceId;
  if (a.lat === null || a.lon === null || b.lat === null || b.lon === null) return false;
  return (
    a.kind === b.kind &&
    foldName(a.name) === foldName(b.name) &&
    a.geometry === b.geometry &&
    haversineMeters(a.lat, a.lon, b.lat, b.lon) <= SAME_IMPORTED_METRES
  );
}

/** Whether two names plausibly name the same thing: equal once folded, or one wholly inside the other. */
export function sameName(a: string, b: string): boolean {
  const x = foldName(a);
  const y = foldName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 5 && ` ${long} `.includes(` ${short} `);
}

/** What one page found: how many of the set's records it read and looked at, the last looked at, and its marks. */
export interface DuplicatePage {
  rows: number;
  looked: number;
  lastId: number;
  /** In order: [the record kept, the record hidden under it]. */
  marks: Array<[number, number]>;
  /** How long the page waited, for the disk or anything else (`measureWait`). */
  waitedMs: number;
}

/** A set's duplicate check on a connection: the mapped objects naming its Wikidata items read first, then its pages. */
export interface DuplicateFinder {
  /** Reads, a slice of ids at a time, which mapped object first names each of the set's Wikidata items; yields between. */
  readLinks(): Generator<void, void>;
  /** Looks at the set's records after `after`, in the order of their ids, for about `budgetMs`. */
  page(after: number): DuplicatePage;
}

// CROSS JOIN keeps SQLite from starting at the layer index and visiting the spatial index once per row.
const rtreeJoin = "FROM reference_features_rtree r CROSS JOIN reference_features f ON f.id = r.id";
const rtreeWhere = "r.max_lon >= ? AND r.min_lon <= ? AND r.max_lat >= ? AND r.min_lat <= ?";
/** A record not marked already by the page under way (see above). */
const unmarked = (column = "id") => `${column} NOT IN (SELECT id FROM temp.duplicate_marks)`;

type Candidate = {
  id: number;
  provider: string;
  sourceId: string;
  layer: string;
  kind: string;
  name: string;
  publisher: string;
  lat: number | null;
  lon: number | null;
  props: string;
  geometry: string | null;
};

export function createDuplicateFinder(db: Database.Database, collectionId: string, budgetMs: number): DuplicateFinder {
  db.exec("CREATE TEMP TABLE IF NOT EXISTS duplicate_marks (id INTEGER PRIMARY KEY)");
  db.exec("DELETE FROM temp.duplicate_marks");
  const noteMark = db.prepare("INSERT OR IGNORE INTO temp.duplicate_marks (id) VALUES (?)");
  const clearMarks = db.prepare("DELETE FROM temp.duplicate_marks");

  // A whole country's rows and JSON can exceed the heap that the PBF reader just saved.
  // Page by id, since marking a duplicate changes which records match the next query.
  const pageOf = db.prepare(
    `SELECT id, provider, source_id AS sourceId, layer, kind, name, publisher, lat, lon, props,
       CASE WHEN provider = 'import' THEN geometry END AS geometry FROM reference_features
       WHERE collection_id = ? AND id > ? AND duplicate_of IS NULL ORDER BY id LIMIT 512`,
  );
  const sameRecordOf = db.prepare(
    `SELECT id FROM reference_features WHERE provider = ? AND source_id = ? AND collection_id != ? AND ${shownSql("collection_id")}
     AND duplicate_of IS NULL AND ${unmarked()} LIMIT 1`,
  );
  // One OpenStreetMap object is the same record whether it came by Overpass or in a Geofabrik extract. Asked once a
  // provider: with "provider IN (…)" SQLite left the (provider, source_id) index for a scan of every row, each time.
  const sameRecord = (provider: string, sourceId: string) => {
    for (const each of provider === "osm" || provider === "osm-extract"
      ? [provider, provider === "osm" ? "osm-extract" : "osm"]
      : [provider]) {
      const found = sameRecordOf.get(each, sourceId, collectionId) as { id: number } | undefined;
      if (found) return found.id;
    }
    return undefined;
  };
  // Rows of other imported files: by the id the file gave, or, where it gave none, at the same place.
  const importedColumns =
    "f.id AS id, f.source_id AS sourceId, f.layer AS layer, f.kind AS kind, f.name AS name, f.publisher AS publisher, f.lat AS lat, f.lon AS lon, f.geometry AS geometry";
  const importedById = db.prepare(
    `SELECT ${importedColumns} FROM reference_features f WHERE f.provider = 'import' AND f.source_id = ? AND f.collection_id != ?
     AND ${shownSql("f.collection_id")} AND f.duplicate_of IS NULL AND ${unmarked("f.id")} ORDER BY f.id LIMIT 50`,
  );
  const importedAt = db.prepare(
    `SELECT ${importedColumns} ${rtreeJoin} WHERE ${rtreeWhere} AND f.layer = ? AND f.provider = 'import' AND f.collection_id != ?
     AND ${shownSql("f.collection_id")} AND f.duplicate_of IS NULL AND ${unmarked("f.id")} ORDER BY f.id LIMIT 50`,
  );
  // And an earlier row of the same file that says the same in every way: a place listed twice in one file was drawn
  // and found twice (outpost-x0q9). Rows of one name a little apart are not taken for one: they may be two buildings.
  // The unary + keeps SQLite on the id index and the R-tree: on the pack's own index it read the whole pack for every
  // row, and a set of 30,000 held the server's thread for over a second.
  const repeatedById = db.prepare(
    `SELECT ${importedColumns} FROM reference_features f WHERE f.provider = 'import' AND f.source_id = ? AND +f.collection_id = ?
     AND +f.id < ? AND f.duplicate_of IS NULL AND ${unmarked("f.id")} ORDER BY f.id LIMIT 50`,
  );
  const repeatedAt = db.prepare(
    `SELECT ${importedColumns} ${rtreeJoin} WHERE ${rtreeWhere} AND f.layer = ? AND f.provider = 'import' AND +f.collection_id = ?
     AND +f.id < ? AND f.duplicate_of IS NULL AND ${unmarked("f.id")} ORDER BY f.id LIMIT 50`,
  );
  const sameImported = (row: Candidate): number | undefined => {
    type Other = ImportedRow & { id: number };
    let others: Other[];
    if (!MADE_UP_IMPORT_ID.test(row.sourceId)) {
      others = [
        ...(importedById.all(row.sourceId, collectionId) as Other[]),
        ...(repeatedById.all(row.sourceId, collectionId, row.id) as Other[]),
      ];
    } else {
      if (row.lat === null || row.lon === null) return undefined;
      const d = 0.0001;
      const box = [row.lon - d, row.lon + d, row.lat - d, row.lat + d] as const;
      others = [
        ...(importedAt.all(...box, row.layer, collectionId) as Other[]),
        ...(repeatedAt.all(...box, row.layer, collectionId, row.id) as Other[]),
      ];
    }
    return others.find((other) => sameImportedRecord(row, other))?.id;
  };
  // An OpenStreetMap object that names its Wikidata item, and the item itself.
  const byWikidata = db.prepare(
    `SELECT id FROM reference_features WHERE provider = 'wikidata' AND source_id = ? AND ${shownSql("collection_id")} AND duplicate_of IS NULL
     AND ${unmarked()} LIMIT 1`,
  );
  // And the item to the object: the first mapped object (by id) that names it. Asked of SQLite for each item, this read
  // every mapped record's fields, as nothing indexes what they name: 0.25 s an item for a country's set on a Mac, and
  // a page of items held the server's thread for minutes (outpost-g1h3). Read instead once for the set, before its
  // pages, a slice of ids at a time; checked again when used, in case a page changed the record.
  const linksTo = db.prepare(
    `SELECT id FROM reference_features WHERE provider IN ('osm', 'osm-extract') AND json_extract(props, '$.wikidata') = ?
     AND ${shownSql("collection_id")} AND duplicate_of IS NULL AND ${unmarked()} AND id != ? LIMIT 1`,
  );
  const stillLinks = db.prepare(
    `SELECT id FROM reference_features WHERE id = ? AND provider IN ('osm', 'osm-extract') AND ${shownSql("collection_id")}
     AND duplicate_of IS NULL AND ${unmarked()}`,
  );
  const linked = new Map<string, number>();
  const linkOf = (row: Candidate): number | undefined => {
    const id = linked.get(row.sourceId);
    if (id !== undefined && id !== row.id && stillLinks.get(id)) return id;
    // Gone or changed since it was read: asked as before, for this item alone.
    return id === undefined ? undefined : (linksTo.get(row.sourceId, row.id) as { id: number } | undefined)?.id;
  };
  const near = db.prepare(
    `SELECT f.id AS id, f.name AS name, f.lat AS lat, f.lon AS lon, f.provider AS provider, f.props AS props ${rtreeJoin}
     WHERE ${rtreeWhere} AND f.layer = ? AND f.provider != ? AND f.collection_id != ? AND ${shownSql("f.collection_id")} AND f.duplicate_of IS NULL
     AND ${unmarked("f.id")}`,
  );

  /**
   * A page's records, looked at until it has worked for `budgetMs`; the next page begins after the last record looked
   * at. In a town each shop is compared with every other source's shops near it, and a page of 512 held the server's
   * thread 170 ms on a Mac (outpost-g1h3). Where a page ends changes nothing found, since looking at a record marks
   * only that record or another set's, never a later one of this set.
   */
  const lookAt = db.transaction((after: number): Omit<DuplicatePage, "waitedMs"> => {
    const rows = pageOf.all(collectionId, after) as Candidate[];
    const marks: Array<[number, number]> = [];
    const mark = (kept: number, hidden: number) => {
      noteMark.run(hidden);
      marks.push([kept, hidden]);
    };
    const until = performance.now() + budgetMs;
    let looked = 0;
    for (const row of rows) {
      if (looked > 0 && performance.now() > until) break;
      looked += 1;
      let original: number | undefined;
      original = row.provider === "import" ? sameImported(row) : sameRecord(row.provider, row.sourceId);
      if (original === undefined && (row.provider === "osm" || row.provider === "osm-extract")) {
        const wikidata = (JSON.parse(row.props) as Record<string, string>).wikidata;
        if (wikidata && /^Q\d+$/.test(wikidata)) {
          // The Wikidata item is the duplicate: the mapped object has the outline.
          const item = (byWikidata.get(wikidata) as { id: number } | undefined)?.id;
          if (item !== undefined) mark(row.id, item);
        }
      }
      if (original === undefined && row.provider === "wikidata") {
        original = linkOf(row);
      }
      if (original === undefined && row.layer === "food" && row.lat !== null && row.lon !== null && row.name) {
        // A shop in two sources: its own, stricter test (core/geo/food-tags.ts), as shops of one chain stand close together.
        const dLat = SAME_SHOP_POSTCODE_METRES / 111_000;
        const dLon = dLat / Math.max(0.05, Math.cos((row.lat * Math.PI) / 180));
        const props = JSON.parse(row.props) as Record<string, string>;
        const match = (
          near.all(row.lon - dLon, row.lon + dLon, row.lat - dLat, row.lat + dLat, row.layer, row.provider, collectionId) as Array<{
            id: number;
            name: string;
            lat: number;
            lon: number;
            provider: string;
            props: string;
          }>
        )
          .map((candidate) => ({ candidate, metres: haversineMeters(row.lat!, row.lon!, candidate.lat, candidate.lon) }))
          .sort((a, b) => a.metres - b.metres)
          .find(({ candidate, metres }) =>
            sameShop(
              { provider: row.provider, name: row.name, props },
              { provider: candidate.provider, name: candidate.name, props: JSON.parse(candidate.props) as Record<string, string> },
              metres,
            ),
          )?.candidate;
        if (match) {
          // The mapped record leads, as it says what kind of shop it is and when it opens; the Agency's is listed beside it.
          if (row.provider !== "fsa" && match.provider === "fsa") mark(row.id, match.id);
          else mark(match.id, row.id);
        }
        continue;
      }
      if (original === undefined && row.lat !== null && row.lon !== null && row.name) {
        const dLat = SAME_PLACE_METRES / 111_000;
        const dLon = dLat / Math.max(0.05, Math.cos((row.lat * Math.PI) / 180));
        const candidates = near.all(
          row.lon - dLon,
          row.lon + dLon,
          row.lat - dLat,
          row.lat + dLat,
          row.layer,
          row.provider,
          collectionId,
        ) as Array<{
          id: number;
          name: string;
          lat: number;
          lon: number;
        }>;
        // The nearest of the same name: the spatial index gives them in no useful order, and two stations or two
        // branches of one name may stand within the distance (outpost-bvpm).
        original = candidates
          .map((candidate) => ({ candidate, metres: haversineMeters(row.lat!, row.lon!, candidate.lat, candidate.lon) }))
          .filter(({ candidate, metres }) => metres <= SAME_PLACE_METRES && sameName(candidate.name, row.name))
          .sort((a, b) => a.metres - b.metres || a.candidate.id - b.candidate.id)[0]?.candidate.id;
      }
      if (original !== undefined && original !== row.id) mark(original, row.id);
    }
    // Noted for this page only: written by the server's thread before the next is read.
    clearMarks.run();
    return { rows: rows.length, looked, lastId: looked > 0 ? rows[looked - 1]!.id : after, marks };
  });

  return {
    *readLinks() {
      linked.clear();
      const items = new Set(
        (
          db
            .prepare(
              "SELECT source_id AS q FROM reference_features WHERE collection_id = ? AND provider = 'wikidata' AND duplicate_of IS NULL",
            )
            .all(collectionId) as Array<{ q: string }>
        ).map(({ q }) => q),
      );
      if (items.size === 0) return;
      const { last } = db.prepare("SELECT max(id) AS last FROM reference_features").get() as { last: number | null };
      // The unary + keeps SQLite on the slice of ids, not the index of providers or of duplicates.
      const slice = db.prepare(
        `SELECT id, json_extract(props, '$.wikidata') AS q FROM reference_features WHERE id >= ? AND id < ?
         AND +provider IN ('osm', 'osm-extract') AND ${shownSql("+collection_id")} AND +duplicate_of IS NULL
         AND instr(props, '"wikidata"') > 0 ORDER BY id`,
      );
      for (let from = 0; last !== null && from <= last; from += LINK_SLICE) {
        for (const { id, q } of slice.all(from, from + LINK_SLICE) as Array<{ id: number; q: unknown }>)
          if (typeof q === "string" && items.has(q) && !linked.has(q)) linked.set(q, id);
        yield;
      }
    },
    page(after) {
      const { value, waitedMs } = measureWait(() => lookAt(after));
      return { ...value, waitedMs };
    },
  };
}

/**
 * Reads for the duplicate check in a worker: a set's pages asked for one at a time (`page`, when started for a set),
 * or the rows of a page of some other read (`all`), such as the hidden records looked over after a set is removed.
 */
export interface DuplicateReader {
  page(after: number): Promise<DuplicatePage>;
  all<T>(sql: string, args: unknown[]): Promise<T[]>;
  /** Ends the worker, which closes its connection. */
  close(): void;
}

type Answer =
  | { ready: true }
  | { ok: true; page: DuplicatePage }
  | { ok: true; rows: unknown[] }
  | { ok: false; message: string }
  | typeof SQLITE_LOADED;

/** Starts the worker (for a set's check, once it has read the links its pages need), or rejects if it cannot. */
export function startDuplicateReader(file: string, collectionId: string | null, signal: AbortSignal): Promise<DuplicateReader> {
  return new Promise((resolveStart, rejectStart) => {
    if (signal.aborted) {
      rejectStart(new Error("Stopped"));
      return;
    }
    const worker = new Worker(workerUrl(new URL("./duplicates.worker.ts", import.meta.url), "duplicates"), {
      workerData: { file, collectionId, budgetMs: WORKER_MARK_BUDGET_MS },
    });
    // Never while better-sqlite3 loads in it, which would abort the server (core/sqlite-worker.ts).
    const end = endWhenLoaded(worker, file);
    let failed: Error | null = null;
    let waiting: { resolve: (value: unknown) => void; reject: (error: Error) => void } | null = null;
    let started = false;
    const fail = (error: Error) => {
      if (failed) return;
      failed = error;
      signal.removeEventListener("abort", stop);
      end();
      if (!started) rejectStart(error);
      waiting?.reject(error);
      waiting = null;
    };
    const stop = () => fail(new Error("Stopped"));
    signal.addEventListener("abort", stop, { once: true });
    const ask = <T>(question: { after: number } | { sql: string; args: unknown[] }): Promise<T> => {
      if (failed) return Promise.reject(failed);
      return new Promise((resolve, reject) => {
        waiting = { resolve: resolve as (value: unknown) => void, reject };
        worker.postMessage(question);
      });
    };
    worker.on("message", (message: Answer) => {
      if (message === SQLITE_LOADED) return;
      if ("ready" in message) {
        started = true;
        resolveStart({
          page: (after) => ask<DuplicatePage>({ after }),
          all: <T>(sql: string, args: unknown[]) => ask<T[]>({ sql, args }),
          close() {
            if (failed) return;
            failed = new Error("Closed");
            signal.removeEventListener("abort", stop);
            // Told to close its connection and end by itself; ended all the same should it not.
            worker.postMessage({ end: true });
            const ending = setTimeout(end, 5_000);
            ending.unref();
            worker.once("exit", () => clearTimeout(ending));
          },
        });
        return;
      }
      if (!message.ok) {
        fail(new Error(message.message));
        return;
      }
      const answer = waiting;
      waiting = null;
      answer?.resolve("page" in message ? message.page : message.rows);
    });
    worker.once("error", (error) => fail(error instanceof Error ? error : new Error(String(error))));
    worker.once("exit", (code) => fail(new Error(`The duplicate check stopped unexpectedly (${code}).`)));
  });
}
