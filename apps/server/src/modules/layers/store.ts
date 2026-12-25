/**
 * The reference features in SQLite: writing them in batches, finding the same thing
 * described twice, and answering the map's questions through the spatial index.
 *
 * A view of the map is answered from `reference_features_rtree`. Where few enough
 * features are in it, each is sent; where there are more, they are counted by patch,
 * separately for each layer and each provenance class, so that a historical record and
 * a mapped installation are never folded into one mark. Areas (a military range, a
 * country) are sent as shapes, simplified to the view's scale.
 *
 * Nothing here orders places by anything but name or distance from a press. There is
 * no score.
 */
import path from "node:path";
import type {
  Bbox,
  CountryFigureDto,
  FeatureProvenance,
  HistoricalRecordDto,
  HistoricalRecordRow,
  HistoricalRecordsResponse,
  HistoricalRecordType,
  LayerSearchHit,
  NearestHit,
  NearestResponse,
  ReferenceCell,
  ReferenceFeatureDetail,
  ReferenceFilter,
  ReferenceLayerId,
  ReferenceLayerSummary,
  ReferenceOverlayResponse,
  ReferencePoint,
  ReferenceShape,
  ReferenceSourceInfo,
} from "@outpost/shared";
import { FOOD_KINDS, haversineMeters, initialBearingDeg, LINE_LAYER_ZOOM, LINE_LAYERS, ownValue } from "@outpost/shared";
import type { Statement } from "better-sqlite3";
import type { AppContext } from "../../core/context.ts";
import { yieldToEventLoop } from "../../core/event-loop.ts";
import { foldName } from "../../core/geo/fold-name.ts";
import { classifyFood, foodFacts, foodKindSql, SAME_SHOP_POSTCODE_METRES, sameShop } from "../../core/geo/food-tags.ts";
import { checkpointWhileApart, withCheckpointApart } from "../../core/wal-checkpoint.ts";
import { splitFrequencies } from "./adapters/ourairports-frequencies.ts";
import { kindLabel } from "./kinds.ts";
import {
  PACK_DISTINCT_LAYERS_SQL,
  PACK_DUPLICATES_SQL,
  PACK_FIGURES_SQL,
  PACK_LAYERS_SQL,
  PACK_RECORDS_SQL,
  PACK_TEXT_SQL,
  type PackFigures,
  shownSql,
} from "./pack-figures.ts";
import { countLayers, nameLayers, packFiguresInWorker } from "./summary.ts";
import type { FeatureSink, GeoJsonGeometry, NewCountryFigure, NewFeature } from "./types.ts";

const INSERT_BATCH = 2_000;
/** Records written at a time by a set's reader, between turns for the server's other requests. */
const FEATURE_BATCH = 256;
/**
 * Records removed in one go when the server is not answering anything else (at start). Each
 * record's indexes, its place in the map's spatial index and in the search index go with it.
 */
const DELETE_BATCH = 1_000;
/**
 * About how long one turn of removing a set may take, its commit included, before the server's other requests are let
 * through; the records removed in a turn follow what the last turn took. Batches of 5,000 held the server's thread
 * about 190 ms at a time on a Mac, removing a set of 523,614; of 1,000, 50 ms as a rule and up to 234 ms, most of it
 * the commit (outpost-g1h3); a Raspberry Pi's card is slower again. A turn sized by the clock is as short on either.
 */
const REMOVE_TURN_MS = 20;
/**
 * How much a set's reader may add to the log between two copies of it into the database by a worker, by an estimate:
 * `LOG_BYTES_PER_RECORD` for each record and its indexes, and twice the characters of its line and fields. When the log
 * grew past `journal_size_limit` (64 MB, db/client.ts), the next commit, cutting it back, spent 70 to 170 ms in the
 * system on a Mac (outpost-g1h3): 64 batches of 256 paths did that, 16 did not.
 */
const LOG_BYTES_TO_CHECKPOINT = 16 * 2 ** 20;
const LOG_BYTES_PER_RECORD = 4_096;
/** Turns of a removal between two copies of the log by a worker: after 64 the log had grown past that limit, after 16 not. */
const REMOVAL_TURNS_TO_CHECKPOINT = 16;
/** Ids read at a time when looking for the mapped objects that name a set's Wikidata items (about 45 ms on a Mac). */
const LINK_SLICE = 5_000;
/** How long one page of a set's duplicate check works before it commits and lets the server's other requests through. */
const MARK_BUDGET_MS = 25;
/** More features than this in a view are counted by patch rather than sent one by one. */
export const POINT_LIMIT = 1_500;
/** At most this many shapes in one answer. */
const SHAPE_LIMIT = 600;
/** Layers whose areas are the point of them, drawn at every zoom. */
const AREA_LAYERS = new Set<ReferenceLayerId>(["boundaries", "regions", "planning-zones", "flood-zones"]);
/**
 * Flood zones are many detailed areas (about 250 in a box 7 km across round Bedford): drawn
 * only from this zoom in, at most this many in a view, and never as points or patches.
 */
const FLOOD_ZOOM = 11;
const FLOOD_SHAPE_LIMIT = 3_000;
/** Other layers' areas are drawn from this zoom in. */
const SHAPE_ZOOM = 9;
/** Routes and rights of way in one view, at most; past it they are not drawn and the panel says why. */
const LINE_SHAPE_LIMIT = 2_500;
/** The nearest list looks this far and no further. */
export const NEAREST_WITHIN_METRES = 100_000;
/** How far apart two records of one thing from different sources may be placed. */
const SAME_PLACE_METRES = 1_000;

interface FeatureRow {
  id: number;
  collectionId: string;
  provider: string;
  sourceId: string;
  layer: ReferenceLayerId;
  kind: string;
  name: string;
  altNames: string;
  country: string | null;
  lat: number | null;
  lon: number | null;
  minLon: number | null;
  minLat: number | null;
  maxLon: number | null;
  maxLat: number | null;
  geometry: string | null;
  props: string;
  provenance: FeatureProvenance;
  accuracy: string;
  accuracyMeters: number | null;
  publisher: string;
  license: string;
  sourceUrl: string | null;
  publishedAt: string | null;
  retrievedAt: number;
  duplicateOf: number | null;
}

const COLUMNS = `f.id AS id, f.collection_id AS collectionId, f.provider AS provider, f.source_id AS sourceId, f.layer AS layer,
  f.kind AS kind, f.name AS name, f.alt_names AS altNames, f.country AS country, f.lat AS lat, f.lon AS lon,
  f.min_lon AS minLon, f.min_lat AS minLat, f.max_lon AS maxLon, f.max_lat AS maxLat, f.geometry AS geometry, f.props AS props,
  f.provenance AS provenance, f.accuracy AS accuracy, f.accuracy_m AS accuracyMeters, f.publisher AS publisher, f.license AS license,
  f.source_url AS sourceUrl, f.published_at AS publishedAt, f.retrieved_at AS retrievedAt, f.duplicate_of AS duplicateOf`;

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

// ── Geometry helpers ─────────────────────────────────────────────────────────

type Ring = number[][];

function perpendicular(p: number[], a: number[], b: number[]): number {
  const dx = b[0]! - a[0]!;
  const dy = b[1]! - a[1]!;
  if (dx === 0 && dy === 0) return Math.hypot(p[0]! - a[0]!, p[1]! - a[1]!);
  const t = Math.max(0, Math.min(1, ((p[0]! - a[0]!) * dx + (p[1]! - a[1]!) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0]! - (a[0]! + t * dx), p[1]! - (a[1]! + t * dy));
}

/** Douglas–Peucker, iterative so that a long coast cannot overflow the stack. */
export function simplifyLine(points: Ring, tolerance: number): Ring {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop()!;
    let worst = -1;
    let at = -1;
    for (let i = from + 1; i < to; i += 1) {
      const d = perpendicular(points[i]!, points[from]!, points[to]!);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tolerance && at > 0) {
      keep[at] = 1;
      stack.push([from, at], [at, to]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function ringExtent(ring: Ring): number {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    minX = Math.min(minX, x!);
    maxX = Math.max(maxX, x!);
    minY = Math.min(minY, y!);
    maxY = Math.max(maxY, y!);
  }
  return Math.max(maxX - minX, maxY - minY);
}

/** A geometry simplified for drawing at a scale; rings smaller than the tolerance are dropped. Null if nothing is left. */
export function simplifyGeometry(geometry: GeoJsonGeometry, tolerance: number): GeoJsonGeometry | null {
  const ring = (points: Ring, closed: boolean): Ring | null => {
    if (closed && ringExtent(points) < tolerance * 2) return null;
    const simple = simplifyLine(points, tolerance);
    return closed ? (simple.length >= 4 ? simple : null) : simple.length >= 2 ? simple : null;
  };
  const polygon = (rings: Ring[]): Ring[] | null => {
    const outer = rings[0] ? ring(rings[0], true) : null;
    if (!outer) return null;
    return [
      outer,
      ...rings
        .slice(1)
        .map((hole) => ring(hole, true))
        .filter((hole): hole is Ring => hole !== null),
    ];
  };
  switch (geometry.type) {
    case "Polygon": {
      const result = polygon(geometry.coordinates as Ring[]);
      return result ? { type: "Polygon", coordinates: result } : null;
    }
    case "MultiPolygon": {
      const parts = (geometry.coordinates as Ring[][]).map((part) => polygon(part)).filter((part): part is Ring[] => part !== null);
      return parts.length > 0 ? { type: "MultiPolygon", coordinates: parts } : null;
    }
    case "LineString": {
      const result = ring(geometry.coordinates as Ring, false);
      return result ? { type: "LineString", coordinates: result } : null;
    }
    case "MultiLineString": {
      const parts = (geometry.coordinates as Ring[]).map((line) => ring(line, false)).filter((line): line is Ring => line !== null);
      return parts.length > 0 ? { type: "MultiLineString", coordinates: parts } : null;
    }
    default:
      return null;
  }
}

function inRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi! > y !== yj! > y && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) inside = !inside;
  }
  return inside;
}

/** Whether a point is inside a Polygon or MultiPolygon. */
export function containsPoint(geometry: GeoJsonGeometry, lon: number, lat: number): boolean {
  const polygon = (rings: Ring[]) =>
    rings.length > 0 && inRing(lon, lat, rings[0]!) && !rings.slice(1).some((hole) => inRing(lon, lat, hole));
  if (geometry.type === "Polygon") return polygon(geometry.coordinates as Ring[]);
  if (geometry.type === "MultiPolygon") return (geometry.coordinates as Ring[][]).some(polygon);
  return false;
}

/** The box of a geometry's positions. */
export function geometryBbox(geometry: GeoJsonGeometry): Bbox | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const walk = (value: unknown, depth: number): void => {
    if (depth > 6 || !Array.isArray(value)) return;
    if (typeof value[0] === "number") {
      const [x, y] = value as number[];
      minX = Math.min(minX, x!);
      maxX = Math.max(maxX, x!);
      minY = Math.min(minY, y!);
      maxY = Math.max(maxY, y!);
      return;
    }
    for (const child of value) walk(child, depth + 1);
  };
  walk(geometry.coordinates, 0);
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
}

// ── The store ───────────────────────────────────────────────────────────────

export interface FilterQuery extends ReferenceFilter {
  bbox: Bbox;
  zoom: number;
}

export interface ReferenceStore {
  /** A sink that writes under `owner`. `flush` writes what is left. */
  sink(owner: string, provider: string, retrievedAt: number): FeatureSink & { flush(): Promise<void>; problems: string[]; skipped: number };
  removeRows(owner: string): Promise<number>;
  removeRowsNow(owner: string): number;
  /**
   * Keeps `owner`'s records from being shown until it is published: a set is written under its own id from the start.
   * Removing all of its records (`removeRows`) also forgets it.
   */
  hold(owner: string): void;
  /**
   * Shows the records written under `owner` and stops showing those of the `replaced` sets, in one transaction of a few
   * rows, however many records there are (`reference_unpublished`). The replaced sets' records are then removed by
   * `removeRows`, in batches, as the sets are.
   */
  publish(owner: string, replaced: string[]): void;
  /** Whether `owner`'s records are kept from being shown (a set being read in, or one replaced and being taken away). */
  isHeld(owner: string): boolean;
  /** Every owner whose records are kept from being shown. */
  held(): string[];
  /** Marks this pack's records that describe something already held; returns how many. */
  findDuplicates(collectionId: string): Promise<number>;
  /** After a pack has gone: records that were hidden as its duplicates are looked at again. */
  releaseDuplicates(): Promise<void>;
  /**
   * Rows of imported files hidden as duplicates of another file's rows that are not the same record (as an earlier
   * Outpost marked them by line number) are shown again, and their packs checked afresh; returns how many came back.
   */
  repairImportDuplicates(signal?: AbortSignal): Promise<number>;
  overlay(query: FilterQuery): ReferenceOverlayResponse;
  /** Areas that contain a point, for a press on the map where no mark is. */
  at(query: ReferenceFilter & { lat: number; lon: number }): LayerSearchHit[];
  detail(id: number, packs: Map<string, { title: string }>): ReferenceFeatureDetail | null;
  search(query: string, filter: Partial<ReferenceFilter>, limit: number): LayerSearchHit[];
  summary(providerNames: Map<string, string>): ReferenceLayerSummary[];
  /**
   * Reads a set's figures (what `countsOf` and `layersOf` give) in a worker and keeps them, so that the next to ask finds
   * them ready instead of reading every record on the server's thread. Nothing is kept if a record was written meanwhile.
   */
  readFiguresApart(collectionId: string, signal: AbortSignal): Promise<void>;
  /** `heldBytes`: about what its rows take in the database (an estimate). */
  countsOf(collectionId: string): { records: number; duplicates: number; figures: number; layers: ReferenceLayerId[]; heldBytes: number };
  /** Each layer a pack's records are in: how many, and about what they take in the database (as `heldBytes`, by layer). */
  layersOf(collectionId: string): Array<{ layer: ReferenceLayerId; records: number; heldBytes: number }>;
  /** Removes a pack's records of one layer, in batches; returns how many went. */
  removeLayer(collectionId: string, layer: ReferenceLayerId): Promise<number>;
  figures(country?: string): CountryFigureDto[];
  /**
   * The nearest records of a layer to a point, from what is held: of one kind (by any of
   * its roles), or the nearest of each kind. Within `NEAREST_WITHIN_METRES` only.
   */
  nearest(query: {
    lat: number;
    lon: number;
    layer: ReferenceLayerId;
    kind: string | null;
    limit: number;
    anyKind?: boolean;
  }): NearestResponse;
  /** Historical records for the records browser, by period and then name. */
  historical(query: { recordType: HistoricalRecordType | null; limit: number; offset: number }): HistoricalRecordsResponse;
  owners(): string[];
  total(): number;
}

export function createReferenceStore(ctx: AppContext, providerName: (id: string) => string): ReferenceStore {
  const { sqlite } = ctx;
  const databaseFile = path.join(ctx.config.dataDir, "outpost.db");
  /**
   * Answers to recent views, cleared whenever a record is written or removed. Counting a
   * few hundred thousand features into patches for a view of the world takes about a
   * second on a laptop; zooming out and in again asks the same few questions.
   */
  const answers = new Map<string, ReferenceOverlayResponse>();
  const forget = () => {
    answers.clear();
    counted.clear();
  };
  /**
   * Statements for the map's questions, kept by their text: a view asks the same few each
   * time it moves, and preparing one costs several times what running it on a small view does.
   */
  const statements = new Map<string, Statement<unknown[]>>();
  const prepared = (sql: string) => {
    let statement = statements.get(sql);
    if (statement) {
      statements.delete(sql);
    } else {
      statement = sqlite.prepare(sql);
      if (statements.size >= 64) statements.delete(statements.keys().next().value as string);
    }
    statements.set(sql, statement);
    return statement;
  };

  /**
   * About what a pack's records take in the database: the text of each row, its name again in the
   * search index, and a fixed allowance for its numbers and index entries. Kept by pack and count,
   * since the rows of a pack change only when it is read again.
   */
  const held = new Map<string, number>();
  const ROW_ALLOWANCE = 160;
  const heldBytesOf = (collectionId: string, rows: number) => {
    const key = `${collectionId}:${rows}`;
    const known = held.get(key);
    if (known !== undefined) return known;
    const text = (prepared(PACK_TEXT_SQL).get(collectionId) as { n: number }).n;
    const bytes = text + rows * ROW_ALLOWANCE;
    held.set(key, bytes);
    return bytes;
  };

  /** The same allowance, layer by layer, so that a pack's kinds add up to what the pack is said to take. */
  const heldByLayer = new Map<string, Array<{ layer: ReferenceLayerId; records: number; heldBytes: number }>>();
  const layersOf = (collectionId: string, rows: number) => {
    const key = `${collectionId}:${rows}`;
    const known = heldByLayer.get(key);
    if (known) return known;
    const found = (prepared(PACK_LAYERS_SQL).all(collectionId) as PackFigures["byLayer"]).map(({ layer, records, text }) => ({
      layer,
      records,
      heldBytes: text + records * ROW_ALLOWANCE,
    }));
    heldByLayer.set(key, found);
    return found;
  };

  /**
   * A set's duplicates and layers, which change without its count changing (a duplicate check, another set removed): kept
   * only until the next write of any record (`forget`), and only for the count they were read at.
   */
  const counted = new Map<string, { records: number; duplicates: number; layers: ReferenceLayerId[] }>();

  const deleteHistoricalOfLayer = sqlite.prepare(
    "DELETE FROM historical_records WHERE feature_id IN (SELECT id FROM reference_features WHERE collection_id = ? AND layer = ? LIMIT ?)",
  );
  const deleteFeaturesOfLayer = sqlite.prepare(
    "DELETE FROM reference_features WHERE id IN (SELECT id FROM reference_features WHERE collection_id = ? AND layer = ? LIMIT ?)",
  );

  const insertFeature = sqlite.prepare(
    `INSERT INTO reference_features (collection_id, provider, source_id, layer, kind, name, alt_names, country, lat, lon, min_lon, min_lat,
      max_lon, max_lat, geometry, props, provenance, accuracy, accuracy_m, publisher, license, source_url, published_at, retrieved_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertHistorical = sqlite.prepare(
    `INSERT INTO historical_records (feature_id, record_type, period, location_text, document_title, document_publisher, document_date,
      archive_ref, classification, target_category, evidence_quality, geographic_precision, citations, document_url, library_document_id, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertFigure = sqlite.prepare(
    `INSERT INTO country_figures (collection_id, country, indicator, value, value_text, unit, year, source_title, publisher, published_at,
      url, page, license, notes, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const deleteHistorical = sqlite.prepare(
    "DELETE FROM historical_records WHERE feature_id IN (SELECT id FROM reference_features WHERE collection_id = ? LIMIT ?)",
  );
  const deleteFeatures = sqlite.prepare(
    "DELETE FROM reference_features WHERE id IN (SELECT id FROM reference_features WHERE collection_id = ? LIMIT ?)",
  );
  const deleteFigures = sqlite.prepare("DELETE FROM country_figures WHERE collection_id = ?");
  const holdOwner = sqlite.prepare("INSERT INTO reference_unpublished (id, since) VALUES (?, ?) ON CONFLICT (id) DO NOTHING");
  const unhold = sqlite.prepare("DELETE FROM reference_unpublished WHERE id = ?");
  const isHeldOwner = sqlite.prepare("SELECT 1 FROM reference_unpublished WHERE id = ?");

  const writeBatch = sqlite.transaction(
    (owner: string, provider: string, retrievedAt: number, features: NewFeature[], figures: NewCountryFigure[]): number => {
      // The characters of the records' lines and fields, for an estimate of what the batch adds to the log.
      let text = 0;
      for (const f of features) {
        const box = f.bbox;
        const geometry = f.geometry ? JSON.stringify(f.geometry) : null;
        const props = JSON.stringify(f.props);
        text += (geometry?.length ?? 0) + props.length;
        const { lastInsertRowid } = insertFeature.run(
          owner,
          provider,
          f.sourceId,
          f.layer,
          f.kind,
          f.name,
          f.altNames,
          f.country,
          f.lat,
          f.lon,
          box?.[0] ?? null,
          box?.[1] ?? null,
          box?.[2] ?? null,
          box?.[3] ?? null,
          geometry,
          props,
          f.provenance,
          f.accuracy,
          f.accuracyMeters,
          f.publisher,
          f.license,
          f.sourceUrl,
          f.publishedAt,
          retrievedAt,
        );
        const h = f.historical;
        if (h) {
          insertHistorical.run(
            lastInsertRowid,
            h.recordType,
            h.period,
            h.locationText,
            h.documentTitle,
            h.documentPublisher,
            h.documentDate,
            h.archiveRef,
            h.classification,
            h.targetCategory,
            h.evidenceQuality,
            h.geographicPrecision,
            JSON.stringify(h.citations),
            h.documentUrl,
            h.libraryDocumentId,
            h.notes,
          );
        }
      }
      for (const g of figures) {
        insertFigure.run(
          owner,
          g.country,
          g.indicator,
          g.value,
          g.valueText,
          g.unit,
          g.year,
          g.sourceTitle,
          g.publisher,
          g.publishedAt,
          g.url,
          g.page,
          g.license,
          g.notes,
          retrievedAt,
        );
      }
      return text;
    },
  );

  /** One turn of removing a pack's records (or those of one layer), with their historical details, in one transaction. */
  const removeTurn = sqlite.transaction((step: (limit: number) => number, limit: number) => step(limit));
  /**
   * Removes in turns of about `REMOVE_TURN_MS` each, with the server's other requests let through between them, and the
   * log copied into the database by a worker every `REMOVAL_TURNS_TO_CHECKPOINT` turns rather than by a commit here.
   */
  const removeInTurns = (step: (limit: number) => number): Promise<number> =>
    withCheckpointApart(sqlite, databaseFile, async () => {
      let removed = 0;
      let limit = 200;
      for (let turn = 1; ; turn += 1) {
        const started = performance.now();
        const changes = removeTurn(step, limit);
        removed += changes;
        if (changes < limit) return removed;
        const ms = Math.max(1, performance.now() - started);
        limit = Math.max(20, Math.min(2_000, Math.round(limit * Math.min(2, Math.max(0.5, REMOVE_TURN_MS / ms)))));
        if (turn % REMOVAL_TURNS_TO_CHECKPOINT === 0) await checkpointWhileApart(sqlite, databaseFile);
        else await yieldToEventLoop();
      }
    });

  function removeRowsNow(owner: string): number {
    forget();
    let removed = 0;
    for (;;) {
      deleteHistorical.run(owner, DELETE_BATCH);
      const { changes } = deleteFeatures.run(owner, DELETE_BATCH);
      removed += changes;
      if (changes < DELETE_BATCH) break;
    }
    deleteFigures.run(owner);
    unhold.run(owner);
    return removed;
  }

  const filterSql = (filter: Partial<ReferenceFilter>, alias = "f"): { sql: string; args: unknown[] } => {
    const parts = [`${alias}.duplicate_of IS NULL`, shownSql(`${alias}.collection_id`)];
    const args: unknown[] = [];
    const list = (column: string, values: string[] | undefined) => {
      if (!values || values.length === 0) return;
      parts.push(`${alias}.${column} IN (${values.map(() => "?").join(",")})`);
      args.push(...values);
    };
    list("layer", filter.layers);
    list("country", filter.countries);
    list("provider", filter.providers);
    if (filter.kinds && filter.kinds.length > 0) {
      // A place in the food and supplies layer is found under each kind it is mapped as, not only the one it is kept under.
      const roles = filter.kinds.map((kind) => foodKindSql(kind, alias)).filter((sql): sql is string => sql !== null);
      parts.push(
        `(${alias}.kind IN (${filter.kinds.map(() => "?").join(",")})${roles.length > 0 ? ` OR (${alias}.layer = 'food' AND (${roles.join(" OR ")}))` : ""})`,
      );
      args.push(...filter.kinds);
    }
    return { sql: parts.join(" AND "), args };
  };

  /** The R*Tree boxes for a view; a view across the 180° meridian is two. */
  const boxesOf = ([west, south, east, north]: Bbox): Bbox[] =>
    west <= east
      ? [[west, south, east, north]]
      : [
          [west, south, 180, north],
          [-180, south, east, north],
        ];

  // CROSS JOIN keeps SQLite from starting at the layer index and visiting the spatial index once per row.
  const rtreeJoin = "FROM reference_features_rtree r CROSS JOIN reference_features f ON f.id = r.id";
  const rtreeWhere = "r.max_lon >= ? AND r.min_lon <= ? AND r.max_lat >= ? AND r.min_lat <= ?";

  function sourceInfo(row: FeatureRow, packs: Map<string, { title: string }>): ReferenceSourceInfo {
    return {
      provider: row.provider,
      providerName: providerName(row.provider),
      sourceId: row.sourceId,
      publisher: row.publisher,
      license: row.license,
      licenseUrl: licenseUrlOf(row.license),
      sourceUrl: row.sourceUrl,
      publishedAt: row.publishedAt,
      retrievedAt: row.retrievedAt,
      accuracy: row.accuracy,
      accuracyMeters: row.accuracyMeters,
      provenance: row.provenance,
      packId: row.collectionId,
      packTitle: packs.get(row.collectionId)?.title ?? "",
    };
  }

  const markDuplicate = sqlite.prepare("UPDATE reference_features SET duplicate_of = ? WHERE id = ?");

  /**
   * For a set of Wikidata's items, the first mapped object (lowest id) that names each of them, of those shown: read in
   * slices of ids with a turn between, so that no slice holds the server's thread for long. Empty for any other set.
   */
  async function mappedObjectsNaming(collectionId: string): Promise<Map<string, number>> {
    const linked = new Map<string, number>();
    const items = new Set(
      (
        sqlite
          .prepare(
            "SELECT source_id AS q FROM reference_features WHERE collection_id = ? AND provider = 'wikidata' AND duplicate_of IS NULL",
          )
          .all(collectionId) as Array<{ q: string }>
      ).map(({ q }) => q),
    );
    if (items.size === 0) return linked;
    const { last } = sqlite.prepare("SELECT max(id) AS last FROM reference_features").get() as { last: number | null };
    // The unary + keeps SQLite on the slice of ids, not the index of providers or of duplicates.
    const slice = sqlite.prepare(
      `SELECT id, json_extract(props, '$.wikidata') AS q FROM reference_features WHERE id >= ? AND id < ?
       AND +provider IN ('osm', 'osm-extract') AND ${shownSql("+collection_id")} AND +duplicate_of IS NULL
       AND instr(props, '"wikidata"') > 0 ORDER BY id`,
    );
    for (let from = 0; last !== null && from <= last; from += LINK_SLICE) {
      for (const { id, q } of slice.all(from, from + LINK_SLICE) as Array<{ id: number; q: unknown }>)
        if (typeof q === "string" && items.has(q) && !linked.has(q)) linked.set(q, id);
      await yieldToEventLoop();
    }
    return linked;
  }

  async function findDuplicates(collectionId: string): Promise<number> {
    forget();
    const page = sqlite.prepare(
      `SELECT id, provider, source_id AS sourceId, layer, kind, name, publisher, lat, lon, props,
         CASE WHEN provider = 'import' THEN geometry END AS geometry FROM reference_features
         WHERE collection_id = ? AND id > ? AND duplicate_of IS NULL ORDER BY id LIMIT 512`,
    );
    // A whole country's rows and JSON can exceed the heap that the PBF reader just saved.
    // Page by id, since marking a duplicate changes which records match the next query.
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
    const sameRecordOf = sqlite.prepare(
      `SELECT id FROM reference_features WHERE provider = ? AND source_id = ? AND collection_id != ? AND ${shownSql("collection_id")}
       AND duplicate_of IS NULL LIMIT 1`,
    );
    // One OpenStreetMap object is the same record whether it came by Overpass or in a Geofabrik extract. Asked once a
    // provider: with "provider IN (…)" SQLite left the (provider, source_id) index for a scan of every row, each time.
    const sameRecord = (provider: string, sourceId: string, collection: string) => {
      for (const each of provider === "osm" || provider === "osm-extract"
        ? [provider, provider === "osm" ? "osm-extract" : "osm"]
        : [provider]) {
        const found = sameRecordOf.get(each, sourceId, collection) as { id: number } | undefined;
        if (found) return found.id;
      }
      return undefined;
    };
    // Rows of other imported files: by the id the file gave, or, where it gave none, at the same place.
    const importedColumns =
      "f.id AS id, f.source_id AS sourceId, f.layer AS layer, f.kind AS kind, f.name AS name, f.publisher AS publisher, f.lat AS lat, f.lon AS lon, f.geometry AS geometry";
    const importedById = sqlite.prepare(
      `SELECT ${importedColumns} FROM reference_features f WHERE f.provider = 'import' AND f.source_id = ? AND f.collection_id != ?
       AND ${shownSql("f.collection_id")} AND f.duplicate_of IS NULL ORDER BY f.id LIMIT 50`,
    );
    const importedAt = sqlite.prepare(
      `SELECT ${importedColumns} ${rtreeJoin} WHERE ${rtreeWhere} AND f.layer = ? AND f.provider = 'import' AND f.collection_id != ?
       AND ${shownSql("f.collection_id")} AND f.duplicate_of IS NULL ORDER BY f.id LIMIT 50`,
    );
    // And an earlier row of the same file that says the same in every way: a place listed twice in one file was drawn
    // and found twice (outpost-x0q9). Rows of one name a little apart are not taken for one: they may be two buildings.
    // The unary + keeps SQLite on the id index and the R-tree: on the pack's own index it read the whole pack for every
    // row, and a set of 30,000 held the server's thread for over a second.
    const repeatedById = sqlite.prepare(
      `SELECT ${importedColumns} FROM reference_features f WHERE f.provider = 'import' AND f.source_id = ? AND +f.collection_id = ?
       AND +f.id < ? AND f.duplicate_of IS NULL ORDER BY f.id LIMIT 50`,
    );
    const repeatedAt = sqlite.prepare(
      `SELECT ${importedColumns} ${rtreeJoin} WHERE ${rtreeWhere} AND f.layer = ? AND f.provider = 'import' AND +f.collection_id = ?
       AND +f.id < ? AND f.duplicate_of IS NULL ORDER BY f.id LIMIT 50`,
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
    const byWikidata = sqlite.prepare(
      `SELECT id FROM reference_features WHERE provider = 'wikidata' AND source_id = ? AND ${shownSql("collection_id")} AND duplicate_of IS NULL LIMIT 1`,
    );
    // And the item to the object: the first mapped object (by id) that names it. Asked of SQLite for each item, this read
    // every mapped record's fields, as nothing indexes what they name: 0.25 s an item for a country's set on a Mac, and
    // a page of items held the server's thread for minutes (outpost-g1h3). Read instead once for the set, before its
    // pages, a slice of ids at a time with turns between; checked again when used, in case a turn changed the record.
    const linksTo = sqlite.prepare(
      `SELECT id FROM reference_features WHERE provider IN ('osm', 'osm-extract') AND json_extract(props, '$.wikidata') = ?
       AND ${shownSql("collection_id")} AND duplicate_of IS NULL AND id != ? LIMIT 1`,
    );
    const stillLinks = sqlite.prepare(
      `SELECT id FROM reference_features WHERE id = ? AND provider IN ('osm', 'osm-extract') AND ${shownSql("collection_id")}
       AND duplicate_of IS NULL`,
    );
    const linked = await mappedObjectsNaming(collectionId);
    const linkOf = (row: Candidate): number | undefined => {
      const id = linked.get(row.sourceId);
      if (id !== undefined && id !== row.id && stillLinks.get(id)) return id;
      // Gone or changed while this set waited its turn: asked as before, for this item alone.
      return id === undefined ? undefined : (linksTo.get(row.sourceId, row.id) as { id: number } | undefined)?.id;
    };
    const near = sqlite.prepare(
      `SELECT f.id AS id, f.name AS name, f.lat AS lat, f.lon AS lon, f.provider AS provider, f.props AS props ${rtreeJoin}
       WHERE ${rtreeWhere} AND f.layer = ? AND f.provider != ? AND f.collection_id != ? AND ${shownSql("f.collection_id")} AND f.duplicate_of IS NULL`,
    );
    let found = 0;
    let after = 0;
    // A page's marks are written in one transaction: one commit for the page, not one for each duplicate. A page stops
    // early once it has worked for MARK_BUDGET_MS, and the next begins after the last record looked at: in a town each
    // shop is compared with every other source's shops near it, and a page of 512 held the server's thread 170 ms on
    // a Mac (outpost-g1h3). Where a page ends changes nothing found, since looking at a record marks only that record
    // or another set's, never a later one of this set.
    const markPage = sqlite.transaction((rows: Candidate[]): number => {
      const until = performance.now() + MARK_BUDGET_MS;
      let looked = 0;
      for (const row of rows) {
        if (looked > 0 && performance.now() > until) break;
        looked += 1;
        let original: number | undefined;
        original = row.provider === "import" ? sameImported(row) : sameRecord(row.provider, row.sourceId, collectionId);
        if (original === undefined && (row.provider === "osm" || row.provider === "osm-extract")) {
          const wikidata = (JSON.parse(row.props) as Record<string, string>).wikidata;
          if (wikidata && /^Q\d+$/.test(wikidata)) {
            // The Wikidata item is the duplicate: the mapped object has the outline.
            const item = (byWikidata.get(wikidata) as { id: number } | undefined)?.id;
            if (item !== undefined) {
              markDuplicate.run(row.id, item);
              found += 1;
            }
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
            if (row.provider !== "fsa" && match.provider === "fsa") markDuplicate.run(row.id, match.id);
            else markDuplicate.run(match.id, row.id);
            found += 1;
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
        if (original !== undefined && original !== row.id) {
          markDuplicate.run(original, row.id);
          found += 1;
        }
      }
      return looked;
    });
    for (;;) {
      const rows = page.all(collectionId, after) as Candidate[];
      if (rows.length === 0) break;
      after = rows[markPage(rows) - 1]!.id;
      // What a view or a set's count showed before this page may have changed.
      forget();
      await yieldToEventLoop();
    }
    return found;
  }

  const store: ReferenceStore = {
    sink(owner, provider, retrievedAt) {
      // The final PBF pass replays paths from a synchronous spool, and other readers walk a file already parsed. Until
      // the sink flushes, awaiting add() only drains microtasks. Keep the SQLite write (including spatial and full-text
      // indexes) short and let requests and file callbacks run: 2,000 of the Food Standards Agency's shops at a time
      // held the server's thread 90 to 250 ms on a Mac (outpost-g1h3), 256 a tenth of that.
      const batch = FEATURE_BATCH;
      let features: NewFeature[] = [];
      let figures: NewCountryFigure[] = [];
      const problems: string[] = [];
      let skipped = 0;
      let count = 0;
      let logged = 0;
      const flush = async () => {
        if (features.length === 0 && figures.length === 0) return;
        const text = writeBatch(owner, provider, retrievedAt, features, figures);
        forget();
        count += features.length + figures.length;
        logged += (features.length + figures.length) * LOG_BYTES_PER_RECORD + 2 * text;
        features = [];
        figures = [];
        // Read in with SQLite's own checkpoint off (layers/service.ts `ingest`): the log is copied now and then by a worker.
        if (logged >= LOG_BYTES_TO_CHECKPOINT) {
          logged = 0;
          await checkpointWhileApart(sqlite, databaseFile);
        } else await yieldToEventLoop();
      };
      return {
        get count() {
          return count + features.length + figures.length;
        },
        problems,
        get skipped() {
          return skipped;
        },
        async add(feature) {
          features.push(feature);
          if (features.length >= batch) await flush();
        },
        async figure(figure) {
          figures.push(figure);
          if (figures.length >= INSERT_BATCH) await flush();
        },
        skip(reason) {
          skipped += 1;
          if (problems.length < 20) problems.push(reason);
        },
        flush,
      };
    },

    removeRowsNow,

    async removeRows(owner) {
      forget();
      const removed = await removeInTurns((limit) => {
        deleteHistorical.run(owner, limit);
        return deleteFeatures.run(owner, limit).changes;
      });
      deleteFigures.run(owner);
      unhold.run(owner);
      return removed;
    },

    hold(owner) {
      holdOwner.run(owner, Date.now());
    },

    publish(owner, replaced) {
      forget();
      sqlite.transaction(() => {
        for (const old of replaced) holdOwner.run(old, Date.now());
        unhold.run(owner);
      })();
    },

    isHeld(owner) {
      return isHeldOwner.get(owner) !== undefined;
    },

    held() {
      return (sqlite.prepare("SELECT id FROM reference_unpublished").all() as Array<{ id: string }>).map((row) => row.id);
    },

    findDuplicates,

    async releaseDuplicates() {
      forget();
      // Every hidden record, a page at a time in the order of the index of what each is hidden under, so that the server
      // answers between pages: asked at once, SQLite read every record of every set to list the sets (0.45 s on a Mac
      // beside England's set, outpost-g1h3). Those hidden under a record that is gone are shown again, page by page.
      const page = sqlite.prepare(
        `SELECT f.id AS id, f.collection_id AS owner, f.duplicate_of AS duplicateOf,
           EXISTS (SELECT 1 FROM reference_features o WHERE o.id = f.duplicate_of) AS kept
         FROM reference_features f INDEXED BY reference_features_duplicate_idx
         WHERE f.duplicate_of IS NOT NULL AND (f.duplicate_of, f.id) > (?, ?) ORDER BY f.duplicate_of, f.id LIMIT 2000`,
      );
      const clear = sqlite.prepare("UPDATE reference_features SET duplicate_of = NULL WHERE id = ?");
      const owners = new Set<string>();
      let after: [number, number] = [0, 0];
      for (;;) {
        const rows = page.all(...after) as Array<{ id: number; owner: string; duplicateOf: number; kept: number }>;
        if (rows.length === 0) break;
        const last = rows.at(-1)!;
        after = [last.duplicateOf, last.id];
        const gone = rows.filter((row) => row.kept === 0);
        if (gone.length > 0) {
          sqlite.transaction(() => {
            for (const row of gone) clear.run(row.id);
          })();
          for (const row of gone) owners.add(row.owner);
        }
        await yieldToEventLoop();
      }
      forget();
      // Each set they are in is checked again, in the order of the sets' ids, as the one query listed them.
      for (const owner of [...owners].sort()) if (!store.isHeld(owner)) await findDuplicates(owner);
    },

    async repairImportDuplicates(signal) {
      // Every imported row, a page at a time in the order of the index of providers' ids, so that no page reads more
      // than its share of the database (the rows of downloaded packs are never visited) and the server answers between.
      const page = sqlite.prepare(
        `SELECT id, source_id AS sourceId, duplicate_of AS duplicateOf FROM reference_features INDEXED BY reference_features_source_idx
         WHERE provider = 'import' AND (source_id, id) > (?, ?) ORDER BY source_id, id LIMIT 2000`,
      );
      const rowOf = sqlite.prepare(
        `SELECT id, collection_id AS packId, provider, source_id AS sourceId, layer, kind, name, publisher, lat, lon, geometry
         FROM reference_features WHERE id = ?`,
      );
      const clear = sqlite.prepare("UPDATE reference_features SET duplicate_of = NULL WHERE id = ?");
      const touched = new Set<string>();
      let released = 0;
      let after: [string, number] = ["", 0];
      for (;;) {
        if (signal?.aborted) return released;
        const rows = page.all(...after) as Array<{ id: number; sourceId: string; duplicateOf: number | null }>;
        if (rows.length === 0) break;
        const last = rows.at(-1)!;
        after = [last.sourceId, last.id];
        sqlite.transaction(() => {
          for (const { id, duplicateOf } of rows) {
            if (duplicateOf === null) continue;
            const row = rowOf.get(id) as (ImportedRow & { packId: string }) | undefined;
            const original = rowOf.get(duplicateOf) as (ImportedRow & { provider: string }) | undefined;
            // Only one imported row hidden under another: a match with a downloaded record is by name and distance.
            if (!row || !original || original.provider !== "import" || sameImportedRecord(row, original)) continue;
            clear.run(id);
            touched.add(row.packId);
            released += 1;
          }
        })();
        await yieldToEventLoop();
      }
      if (released === 0) return 0;
      forget();
      // What came back may still be the same as a record of another source, by the test of today.
      for (const pack of touched) {
        if (signal?.aborted) break;
        if (!store.isHeld(pack)) released -= await findDuplicates(pack);
      }
      forget();
      return released;
    },

    overlay({ bbox, zoom, ...filter }) {
      const boxes = boxesOf(bbox);
      // Routes and rights of way are lines, drawn as lines only: a mark at the middle of a long-distance path says nothing.
      const pointLayers = filter.layers.filter(
        (layer) => !LINE_LAYERS.has(layer) && (!AREA_LAYERS.has(layer) || layer === "planning-zones"),
      );
      const pointWhere = filterSql({ ...filter, layers: pointLayers });
      // Only whether there are more than can be sent is counted here; when there are, the patches' counts give the total.
      let total = boxes.reduce(
        (sum, box) =>
          sum +
          (pointLayers.length === 0
            ? 0
            : (
                prepared(`SELECT count(*) AS n FROM (SELECT 1 ${rtreeJoin} WHERE ${rtreeWhere} AND ${pointWhere.sql} LIMIT ?)`).get(
                  box[0],
                  box[2],
                  box[1],
                  box[3],
                  ...pointWhere.args,
                  POINT_LIMIT + 1,
                ) as { n: number }
              ).n),
        0,
      );
      let points: ReferencePoint[] = [];
      let cells: ReferenceCell[] = [];
      if (pointLayers.length > 0 && total <= POINT_LIMIT) {
        points = boxes.flatMap(
          (box) =>
            prepared(
              `SELECT f.id AS id, f.layer AS layer, f.provenance AS provenance, f.name AS name, f.kind AS kind, f.lat AS lat, f.lon AS lon
                 ${rtreeJoin} WHERE ${rtreeWhere} AND ${pointWhere.sql} ORDER BY f.id`,
            ).all(box[0], box[2], box[1], box[3], ...pointWhere.args) as ReferencePoint[],
        );
      } else if (pointLayers.length > 0) {
        // Patches a power of two of a degree on a fixed grid, about eight to the height of the view.
        const height = Math.max(bbox[3] - bbox[1], 1e-6);
        const latSize = 2 ** Math.round(Math.log2(height / 8));
        const middle = Math.min(85, Math.abs((bbox[1] + bbox[3]) / 2));
        const lonSize = 2 ** Math.round(Math.log2(latSize / Math.cos((middle * Math.PI) / 180)));
        cells = boxes.flatMap(
          (box) =>
            prepared(
              `SELECT f.layer AS layer, f.provenance AS provenance, count(*) AS count, avg(f.lat) AS lat, avg(f.lon) AS lon
                 ${rtreeJoin} WHERE ${rtreeWhere} AND ${pointWhere.sql}
                 GROUP BY f.layer, f.provenance, CAST((f.lat + 90) / ? AS INTEGER), CAST((f.lon + 180) / ? AS INTEGER)`,
            ).all(box[0], box[2], box[1], box[3], ...pointWhere.args, latSize, lonSize) as ReferenceCell[],
        );
        total = cells.reduce((sum, cell) => sum + cell.count, 0);
      }
      // Areas: those of the area layers at any zoom, the rest from close in, and never more than the limit.
      // A shop's building outline adds nothing to its mark: food and supplies are drawn as marks only.
      const shapeLayers = filter.layers.filter(
        (layer) => layer !== "flood-zones" && layer !== "food" && !LINE_LAYERS.has(layer) && (AREA_LAYERS.has(layer) || zoom >= SHAPE_ZOOM),
      );
      const tolerance = (360 / (256 * 2 ** Math.max(0, zoom))) * 0.75;
      const shapesOf = (layers: ReferenceLayerId[], limit: number): ReferenceShape[] | null => {
        const shapeWhere = filterSql({ ...filter, layers });
        const rows = boxes.flatMap(
          (box) =>
            prepared(
              `SELECT f.id AS id, f.layer AS layer, f.provenance AS provenance, f.name AS name, f.kind AS kind, f.geometry AS geometry
                 ${rtreeJoin} WHERE ${rtreeWhere} AND ${shapeWhere.sql} AND f.geometry IS NOT NULL
                 AND (r.max_lon - r.min_lon > ? OR r.max_lat - r.min_lat > ?) LIMIT ?`,
            ).all(box[0], box[2], box[1], box[3], ...shapeWhere.args, tolerance * 2, tolerance * 2, limit + 1) as Array<{
              id: number;
              layer: ReferenceLayerId;
              provenance: FeatureProvenance;
              name: string;
              kind: string;
              geometry: string;
            }>,
        );
        if (rows.length > limit) return null;
        return rows.flatMap((row) => {
          const simple = simplifyGeometry(JSON.parse(row.geometry) as GeoJsonGeometry, tolerance);
          return simple
            ? [{ id: row.id, layer: row.layer, provenance: row.provenance, name: row.name, kind: row.kind, geometry: simple }]
            : [];
        });
      };
      let shapes: ReferenceShape[] = shapeLayers.length > 0 ? (shapesOf(shapeLayers, SHAPE_LIMIT) ?? []) : [];
      let floodZones: "zoom-in" | "too-many" | null = null;
      if (filter.layers.includes("flood-zones")) {
        if (zoom < FLOOD_ZOOM) floodZones = "zoom-in";
        else {
          const flood = shapesOf(["flood-zones"], FLOOD_SHAPE_LIMIT);
          if (flood) shapes = [...flood, ...shapes];
          else floodZones = "too-many";
        }
      }
      let lines: "zoom-in" | "too-many" | null = null;
      const lineLayers = filter.layers.filter((layer) => LINE_LAYERS.has(layer));
      if (lineLayers.length > 0) {
        const near = lineLayers.filter((layer) => zoom >= (LINE_LAYER_ZOOM[layer] ?? SHAPE_ZOOM));
        if (near.length < lineLayers.length) lines = "zoom-in";
        if (near.length > 0) {
          const drawn = shapesOf(near, LINE_SHAPE_LIMIT);
          if (drawn) shapes = [...shapes, ...drawn];
          else lines = "too-many";
        }
      }
      return { total, points, cells, shapes, floodZones, lines };
    },

    at({ lat, lon, ...filter }) {
      const where = filterSql(filter);
      const rows = prepared(
        `SELECT f.id AS id, f.layer AS layer, f.provenance AS provenance, f.name AS name, f.kind AS kind, f.country AS country,
             f.lat AS lat, f.lon AS lon, f.geometry AS geometry, (r.max_lon - r.min_lon) * (r.max_lat - r.min_lat) AS area
           ${rtreeJoin} WHERE ${rtreeWhere} AND ${where.sql} AND f.geometry IS NOT NULL ORDER BY area LIMIT 200`,
      ).all(lon, lon, lat, lat, ...where.args) as Array<{
        id: number;
        layer: ReferenceLayerId;
        provenance: FeatureProvenance;
        name: string;
        kind: string;
        country: string | null;
        lat: number;
        lon: number;
        geometry: string;
      }>;
      return rows
        .filter((row) => containsPoint(JSON.parse(row.geometry) as GeoJsonGeometry, lon, lat))
        .slice(0, 10)
        .map((row) => ({
          id: row.id,
          layer: row.layer,
          provenance: row.provenance,
          name: row.name,
          kindLabel: kindLabel(row.kind),
          country: row.country,
          lat: row.lat,
          lon: row.lon,
        }));
    },

    detail(id, packs) {
      const row = prepared(`SELECT ${COLUMNS} FROM reference_features f WHERE f.id = ?`).get(id) as FeatureRow | undefined;
      if (!row || store.isHeld(row.collectionId)) return null;
      const primary =
        row.duplicateOf !== null
          ? ((prepared(`SELECT ${COLUMNS} FROM reference_features f WHERE f.id = ?`).get(row.duplicateOf) as FeatureRow | undefined) ?? row)
          : row;
      const others = (
        prepared(`SELECT ${COLUMNS} FROM reference_features f WHERE f.duplicate_of = ? ORDER BY f.id`).all(primary.id) as FeatureRow[]
      ).filter((other) => !store.isHeld(other.collectionId));
      const h = prepared("SELECT * FROM historical_records WHERE feature_id = ?").get(primary.id) as Record<string, unknown> | undefined;
      let historical: HistoricalRecordDto | null = null;
      if (h) {
        const documentId = (h.library_document_id as string | null) ?? null;
        const document = documentId
          ? (prepared("SELECT id, title FROM documents WHERE id = ?").get(documentId) as { id: string; title: string } | undefined)
          : undefined;
        historical = {
          recordType: h.record_type as HistoricalRecordType,
          period: String(h.period),
          locationText: String(h.location_text),
          documentTitle: String(h.document_title),
          documentPublisher: String(h.document_publisher),
          documentDate: String(h.document_date),
          archiveRef: String(h.archive_ref),
          classification: String(h.classification),
          targetCategory: String(h.target_category),
          evidenceQuality: String(h.evidence_quality),
          geographicPrecision: String(h.geographic_precision),
          citations: JSON.parse(String(h.citations)) as string[],
          documentUrl: (h.document_url as string | null) ?? null,
          libraryDocument: document ? { id: document.id, title: document.title } : null,
          notes: String(h.notes),
        };
      }
      const bbox: Bbox | null =
        primary.minLon !== null && primary.minLat !== null && primary.maxLon !== null && primary.maxLat !== null
          ? [primary.minLon, primary.minLat, primary.maxLon, primary.maxLat]
          : null;
      return {
        id: primary.id,
        layer: primary.layer,
        kind: primary.kind,
        kindLabel: kindLabel(primary.kind),
        name: primary.name,
        altNames: primary.altNames ? primary.altNames.split(",").filter(Boolean) : [],
        country: primary.country,
        lat: primary.lat,
        lon: primary.lon,
        bbox,
        ...splitFrequencies(primary.provider, primary.layer, JSON.parse(primary.props) as Record<string, string>),
        ...(primary.layer === "food"
          ? { food: foodFacts(primary.provider, primary.kind, JSON.parse(primary.props) as Record<string, string>) }
          : {}),
        provenance: primary.provenance,
        source: sourceInfo(primary, packs),
        alsoFrom: others.map((other) => sourceInfo(other, packs)),
        historical,
        hasGeometry: primary.geometry !== null,
      };
    },

    search(query, filter, limit) {
      const tokens = query
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean)
        .slice(0, 8);
      if (tokens.length === 0) return [];
      // Only the last word as a beginning ("Waterf" while typing): a short word matched as one ("a*")
      // reads every name it begins in a pack of hundreds of thousands, and is asked on every search.
      const match = tokens.map((token, index) => `"${token.replaceAll('"', "")}"${index === tokens.length - 1 ? "*" : ""}`).join(" ");
      const where = filterSql(filter);
      const rows = prepared(
        `SELECT f.id AS id, f.layer AS layer, f.provenance AS provenance, f.name AS name, f.kind AS kind, f.country AS country,
             f.lat AS lat, f.lon AS lon
           FROM reference_features_fts JOIN reference_features f ON f.id = reference_features_fts.rowid
           WHERE reference_features_fts MATCH ? AND ${where.sql} ORDER BY bm25(reference_features_fts, 10.0, 1.0) LIMIT ?`,
      ).all(match, ...where.args, Math.min(100, Math.max(1, limit))) as Array<Omit<LayerSearchHit, "kindLabel"> & { kind: string }>;
      return rows.map(({ kind, ...row }) => ({ ...row, kindLabel: kindLabel(kind) }));
    },

    summary(providerNames) {
      return nameLayers(countLayers(sqlite), (id) => providerNames.get(id) ?? id, kindLabel);
    },

    countsOf(collectionId) {
      const records = (prepared(PACK_RECORDS_SQL).get(collectionId) as { n: number }).n;
      const figures = (prepared(PACK_FIGURES_SQL).get(collectionId) as { n: number }).n;
      let known = counted.get(collectionId);
      if (known?.records !== records) {
        known = {
          records,
          duplicates: (prepared(PACK_DUPLICATES_SQL).get(collectionId) as { n: number }).n,
          layers: (prepared(PACK_DISTINCT_LAYERS_SQL).all(collectionId) as Array<{ layer: ReferenceLayerId }>).map((row) => row.layer),
        };
        counted.set(collectionId, known);
      }
      return {
        records,
        duplicates: known.duplicates,
        figures,
        layers: known.layers,
        heldBytes: heldBytesOf(collectionId, records + figures),
      };
    },

    layersOf(collectionId) {
      const records = (prepared(PACK_RECORDS_SQL).get(collectionId) as { n: number }).n;
      return layersOf(collectionId, records);
    },

    async readFiguresApart(collectionId, signal) {
      const found = await packFiguresInWorker(databaseFile, collectionId, signal);
      // Kept only if nothing was written while the worker read: a write clears what is kept, and the count says which.
      const now = (prepared(PACK_RECORDS_SQL).get(collectionId) as { n: number }).n;
      if (now !== found.records) return;
      held.set(`${collectionId}:${found.records + found.figures}`, found.text + (found.records + found.figures) * ROW_ALLOWANCE);
      heldByLayer.set(
        `${collectionId}:${found.records}`,
        found.byLayer.map(({ layer, records, text }) => ({ layer, records, heldBytes: text + records * ROW_ALLOWANCE })),
      );
      counted.set(collectionId, { records: found.records, duplicates: found.duplicates, layers: found.layers });
    },

    async removeLayer(collectionId, layer) {
      forget();
      const removed = await removeInTurns((limit) => {
        deleteHistoricalOfLayer.run(collectionId, layer, limit);
        return deleteFeaturesOfLayer.run(collectionId, layer, limit).changes;
      });
      forget();
      return removed;
    },

    figures(country) {
      const rows = prepared(
        `SELECT id, country, indicator, value, value_text AS valueText, unit, year, source_title AS sourceTitle, publisher,
             published_at AS publishedAt, url, page, license, notes, collection_id AS packId
           FROM country_figures WHERE ${shownSql("collection_id")} ${country ? "AND country = ?" : ""} ORDER BY country, indicator, year`,
      ).all(...(country ? [country] : [])) as CountryFigureDto[];
      return rows;
    },

    nearest({ lat, lon, layer, kind, limit, anyKind: asked }) {
      // With no kind: the nearest of each kind; or, asked for `anyKind`, the nearest `limit` of the whole layer
      // whatever each is tagged as (Maps' Nearest hospital or shelter).
      const anyKind = !kind && asked === true;
      const ANY = "*";
      const kinds = kind ? [kind] : anyKind ? [ANY] : layer === "food" ? FOOD_KINDS.map((entry) => entry.kind as string) : [];
      const where = filterSql({ layers: [layer], ...(kind ? { kinds: [kind] } : {}) });
      const statement = prepared(
        `SELECT f.id AS id, f.name AS name, f.kind AS kind, f.provider AS provider, f.lat AS lat, f.lon AS lon, f.props AS props
           ${rtreeJoin} WHERE ${rtreeWhere} AND ${where.sql} LIMIT 20000`,
      );
      const wanted = kind || anyKind ? limit : 1;
      type Row = { id: number; name: string; kind: string; provider: string; lat: number; lon: number; props: string };
      let best = new Map<string, Array<{ row: Row; metres: number }>>();
      // Look close first, and further only while a kind wanted has fewer than it should.
      for (const radius of [2_000, 10_000, 30_000, NEAREST_WITHIN_METRES]) {
        const dLat = radius / 111_000;
        const dLon = dLat / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
        const rows = statement.all(lon - dLon, lon + dLon, lat - dLat, lat + dLat, ...where.args) as Row[];
        best = new Map();
        for (const row of rows) {
          const metres = haversineMeters(lat, lon, row.lat, row.lon);
          if (metres > radius) continue;
          // Every kind the record is: a fuel station with a shop is the nearest shop too.
          const roles = anyKind
            ? [ANY]
            : layer === "food" && row.provider !== "fsa"
              ? [row.kind, ...(classifyFood(JSON.parse(row.props) as Record<string, string>)?.kinds ?? [])]
              : [row.kind];
          for (const role of new Set(roles)) {
            if (!kinds.includes(role) && kinds.length > 0) continue;
            const list = best.get(role) ?? [];
            list.push({ row, metres });
            best.set(role, list);
          }
        }
        const enough = kinds.length > 0 && kinds.every((entry) => (best.get(entry)?.length ?? 0) >= wanted);
        if (enough) break;
      }
      const hits: NearestHit[] = [];
      const order = kinds.length > 0 ? kinds : [...best.keys()];
      for (const role of order) {
        const list = (best.get(role) ?? []).sort((a, b) => a.metres - b.metres || a.row.id - b.row.id).slice(0, wanted);
        for (const { row, metres } of list) {
          hits.push({
            id: row.id,
            name: row.name,
            kind: role === ANY ? row.kind : role,
            kindLabel: kindLabel(role === ANY ? row.kind : role),
            provider: row.provider,
            lat: row.lat,
            lon: row.lon,
            distanceMeters: Math.round(metres),
            bearingDegrees: Math.round(initialBearingDeg({ lat, lon }, { lat: row.lat, lon: row.lon })) % 360,
          });
        }
      }
      // One of each kind: nearest first, so the list reads as "what is closest".
      if (!kind) hits.sort((a, b) => a.distanceMeters - b.distanceMeters);
      return { kind, withinMeters: NEAREST_WITHIN_METRES, hits };
    },

    historical({ recordType, limit, offset }) {
      const where = `f.duplicate_of IS NULL AND ${shownSql("f.collection_id")} ${recordType ? "AND h.record_type = ?" : ""}`;
      const args = recordType ? [recordType] : [];
      const from =
        "FROM historical_records h JOIN reference_features f ON f.id = h.feature_id LEFT JOIN documents d ON d.id = h.library_document_id";
      const total = (prepared(`SELECT count(*) AS n ${from} WHERE ${where}`).get(...args) as { n: number }).n;
      const rows = prepared(
        `SELECT f.id AS id, f.name AS name, f.provenance AS provenance, h.record_type AS recordType, h.period AS period,
             f.country AS country, f.lat AS lat, f.lon AS lon, h.location_text AS locationText, h.document_title AS documentTitle,
             h.document_date AS documentDate, h.document_url AS documentUrl, d.id AS documentId, d.title AS documentName
           ${from} WHERE ${where} ORDER BY h.period, f.name, f.id LIMIT ? OFFSET ?`,
      ).all(...args, limit, offset) as Array<
        Omit<HistoricalRecordRow, "libraryDocument"> & { documentId: string | null; documentName: string | null }
      >;
      return {
        total,
        records: rows.map(({ documentId, documentName, ...row }) => ({
          ...row,
          libraryDocument: documentId ? { id: documentId, title: documentName ?? "" } : null,
        })),
      };
    },

    owners() {
      return (
        prepared(
          "SELECT DISTINCT collection_id AS id FROM reference_features UNION SELECT DISTINCT collection_id AS id FROM country_figures",
        ).all() as Array<{ id: string }>
      ).map((row) => row.id);
    },

    total() {
      return (prepared("SELECT count(*) AS n FROM reference_features").get() as { n: number }).n;
    },
  };
  const answer = store.overlay;
  store.overlay = (query) => {
    const key = JSON.stringify(query);
    const known = answers.get(key);
    if (known) return known;
    const found = answer(query);
    if (answers.size >= 64) answers.delete(answers.keys().next().value as string);
    answers.set(key, found);
    return found;
  };
  return store;
}

/** Addresses of the licences records carry, for the drawer's link. */
export const LICENSE_URLS: Record<string, string> = {
  "ODbL 1.0": "https://opendatacommons.org/licenses/odbl/1-0/",
  "CC0 1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
  "CC BY 4.0": "https://creativecommons.org/licenses/by/4.0/",
  "Open Government Licence v3.0": "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
};

/** The address of a licence's text, by the name a source or an import gave it; null for any other name. */
export const licenseUrlOf = (license: string): string | null => ownValue(LICENSE_URLS, license) ?? null;
