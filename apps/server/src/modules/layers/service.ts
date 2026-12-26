/**
 * The reference layers' service: estimates and downloads through the adapters, installs
 * what arrives as packs (collections of kind "dataset"), imports files people bring, and
 * answers the map.
 *
 * A pack is installed in one way whatever its source: rows are written under the pack's
 * own id, held back from being shown, while the file is read; only when all of it was read
 * is the pack recorded and published, which shows its rows and stops showing those of any
 * pack it replaces in one transaction of a few rows; the replaced pack's rows are then
 * removed in batches. An interrupted or failed install leaves the installed pack as it was.
 */
import fs from "node:fs";
import path from "node:path";
import {
  formatBytes,
  REFERENCE_LAYER_INFO,
  type ReferenceCatalogueResponse,
  type ReferenceEstimate,
  type ReferenceEstimateRequest,
  type ReferenceImportFormat,
  type ReferenceImportResult,
  type ReferenceLayerId,
  type ReferenceLayersResponse,
  type ReferencePackDto,
  type ReferenceRegionsResponse,
  type ReferenceRemoveLayerResponse,
  type ReferenceStartRequest,
} from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest, conflict, notFound } from "../../core/errors.ts";
import { COUNTRIES, countryOf } from "../../core/geo/countries.ts";
import { countryAt, createRegionIndex, type RegionIndex, regionNamed } from "../../core/geo/geofabrik-regions.ts";
import type { HttpClient } from "../../core/http.ts";
import { newId } from "../../core/ids.ts";
import { PermanentJobError } from "../../core/jobs.ts";
import type { CollectionMeta } from "../../db/schema.ts";
import type { CollectionRow } from "../collections/service.ts";
import type { DownloadRow, Installer } from "../downloads/types.ts";
import type { OpenedInLocation } from "../storage/service.ts";
import { createBabsAdapter } from "./adapters/babs.ts";
import { createFloodZonesAdapter } from "./adapters/flood-zones.ts";
import { createFsaAdapter } from "./adapters/fsa.ts";
import { createGeofabrikAdapter } from "./adapters/geofabrik.ts";
import { provider as importProvider, readImport } from "./adapters/imports.ts";
import { createNaturalEarthAdapter } from "./adapters/natural-earth.ts";
import { createOurAirportsAdapter } from "./adapters/ourairports.ts";
import { createOverpassAdapter } from "./adapters/overpass.ts";
import { createWikidataAdapter } from "./adapters/wikidata.ts";
import { createWorldPopAdapter } from "./adapters/worldpop.ts";
import { kindLabel } from "./kinds.ts";
import { createPopulationService, type PopulationMeta, type PopulationService } from "./population.ts";
import { LINKED, PROVIDERS } from "./providers.ts";
import { createReferenceStore, type ReferenceStore } from "./store.ts";
import { type CountedLayer, countInWorker, nameLayers, readKept, writeKept } from "./summary.ts";
import type { EstimatedItem, ReadResult, ReferenceAdapter, ReferenceMeta } from "./types.ts";

const ESTIMATE_TTL_MS = 30 * 60_000;
/** A rough allowance for one record in the database, with its indexes. */
const DATABASE_BYTES_PER_RECORD = 700;

const area = (box: [number, number, number, number]) => (box[2] - box[0]) * (box[3] - box[1]);

/** What is kept in a pack's collection meta. */
export interface PackMeta extends ReferenceMeta {
  version: string | null;
  publishedAt: string | null;
  retrievedAt: number;
  records: number;
  skipped: number;
  problems: string[];
  extra?: Record<string, unknown>;
  notes?: string[];
  sidecar?: string;
  /** The countries and box asked for, as a key: a later pack of the same source and key replaces this one. */
  scope?: string;
}

const scopeOf = (meta: ReferenceMeta) => JSON.stringify({ countries: [...meta.countries].sort(), bbox: meta.bbox });

const packMetaOf = (row: CollectionRow): PackMeta | null => {
  const reference = (row.meta as CollectionMeta & { reference?: PackMeta }).reference;
  return reference && typeof reference.provider === "string" ? reference : null;
};

export const isReferenceDownload = (download: DownloadRow) => typeof (download.meta as { reference?: unknown }).reference === "object";

export interface ImportInput {
  format: ReferenceImportFormat;
  /** Where the file is: a storage location and a path in it. */
  locationId: string;
  relPath: string;
  title: string;
  options: Record<string, string>;
  /** A pack this import replaces once it is in. */
  replaces?: string;
}

export interface LayersService {
  store: ReferenceStore;
  population: PopulationService;
  catalogue(): ReferenceCatalogueResponse;
  estimate(request: ReferenceEstimateRequest, signal?: AbortSignal): Promise<ReferenceEstimate>;
  /** Downloads started, and tasks queued (a kept country file read again). */
  start(request: ReferenceStartRequest): Promise<{ downloads: DownloadRow[]; tasks: string[] }>;
  packs(): ReferencePackDto[];
  pack(id: string): ReferencePackDto;
  remove(id: string, deleteFiles: boolean): Promise<void>;
  /**
   * Takes one kind out of a set: its records go, and the set no longer names it among the kinds it was read for, so
   * reading it again (an update) does not bring it back. Its last kind removes the set itself, its file deleted only
   * where Outpost downloaded it (an imported file is the person's and stays).
   */
  removeLayer(id: string, layer: ReferenceLayerId): Promise<ReferenceRemoveLayerResponse>;
  importFile(
    input: ImportInput,
    signal: AbortSignal,
    progress: (current: number, total: number | null, message: string, unit?: string) => void,
  ): Promise<ReferenceImportResult>;
  layers(): Promise<ReferenceLayersResponse>;
  /**
   * Counts what each layer holds again in the background, and keeps the answer. Run once the server is listening, so
   * that the copy kept from before a restart, which the map is answered from meanwhile, is brought up to date.
   */
  countLayers(): Promise<void>;
  /**
   * Shows again rows of imported files that an earlier Outpost hid as duplicates of another file's rows by their line
   * number (outpost-loks). Run once, in the background, when the server is ready; asked again, the same run is given.
   */
  repairImportDuplicates(): Promise<number>;
  installer: Installer;
  packTitles(): Map<string, { title: string }>;
  /** Geofabrik's regions as kept, with those to offer first for a point (the home place); asks nothing. */
  regions(point: { lat: number; lon: number } | null): ReferenceRegionsResponse;
  /** Reads Geofabrik's list of regions again, on a person's press. */
  refreshRegions(signal?: AbortSignal): Promise<ReferenceRegionsResponse>;
  regionIndex: RegionIndex;
  /**
   * Reads places from a country file (modules/maps/country-files.ts) into a pack, as a Geofabrik download would have
   * been read. The pack keeps only a short record of the file: whether the file stays is the country file's business.
   */
  readCountryFile(input: {
    reference: ReferenceMeta;
    filePath: string;
    locationId: string;
    fileRelPath: string;
    sizeBytes: number;
    /** Whether the file stays once read, for what the pack says about updating. */
    kept: boolean;
    signal: AbortSignal;
    progress: (current: number, total: number | null, message: string, unit?: string) => void;
  }): Promise<{ packId: string; dataDate: string | null; records: number }>;
  close(): Promise<void>;
}

/** An import's publisher and licence when the file gives them row by row rather than once for all. */
const AS_IN_FILE = "As stated in the file";

/** The map's credit for an imported pack: its publisher and licence, or its name where those are only in the file. */
/** An import's credit: its publisher and licence, or where the file states neither for itself, its title and so. */
function importCredit(row: Pick<CollectionRow, "title" | "publisher" | "license">): { text: string; fileTitle?: string } {
  const parts = [...new Set([row.publisher, row.license].filter((part): part is string => Boolean(part) && part !== AS_IN_FILE))];
  return parts.length > 0
    ? { text: parts.join(", ") }
    : { text: `${row.title}: publisher and licence as stated in the file`, fileTitle: row.title };
}

/** Where a file sent to `POST /api/reference/imports` is written: Outpost's own copy, not the person's original. */
export const UPLOADED_IMPORTS = "collections/reference/imports";

/**
 * Whether a set's file is Outpost's to delete: one it downloaded, or its copy of a file sent to it. A file the person
 * imported from a storage location is theirs and stays where it is.
 */
export function fileIsOutposts(row: { relPath: string }, meta: { origin: "download" | "import" }): boolean {
  return meta.origin === "download" || row.relPath.startsWith(`${UPLOADED_IMPORTS}/`);
}

export function createLayersService(ctx: AppContext, client: HttpClient): LayersService {
  const { collections, storage } = ctx.services;
  const providerNames = new Map(PROVIDERS.map((provider) => [provider.id, provider.name]));
  const store = createReferenceStore(ctx, (id) => providerNames.get(id) ?? id);

  const installedPacks = () =>
    collections
      .list({ kind: "dataset" })
      .map((row) => ({ row, meta: packMetaOf(row) }))
      .filter((entry): entry is { row: CollectionRow; meta: PackMeta } => entry.meta !== null);

  const population = createPopulationService(ctx, () =>
    installedPacks()
      .filter(({ meta }) => meta.provider === "worldpop" && meta.sidecar && meta.extra?.population)
      .map(({ row, meta }) => {
        const available = storage.isAvailable(row.locationId) && row.status === "installed";
        let filePath: string | null = null;
        if (available) {
          try {
            filePath = storage.resolve(row.locationId, row.relPath);
          } catch {
            filePath = null;
          }
        }
        return { collectionId: row.id, filePath, available, sidecarKey: meta.sidecar!, meta: meta.extra!.population as PopulationMeta };
      }),
  );

  const deps = { ctx, client };
  const regionIndex = createRegionIndex(ctx, client);
  const adapters = new Map<string, ReferenceAdapter>(
    [
      createNaturalEarthAdapter(deps),
      createOurAirportsAdapter(deps),
      createOverpassAdapter(deps),
      createGeofabrikAdapter(deps, regionIndex),
      createWikidataAdapter(deps),
      createWorldPopAdapter(deps, population),
      createBabsAdapter(deps),
      createFloodZonesAdapter(deps),
      createFsaAdapter(deps),
    ].map((adapter) => [adapter.provider.id, adapter]),
  );

  const estimates = new Map<string, { request: ReferenceEstimateRequest; items: EstimatedItem[]; at: number }>();

  const changed = () => ctx.events.publish({ type: "layers.changed" });
  /**
   * What each layer holds, as `layers()` gives it (see `summary.ts`): counted in a worker and kept in the database, so
   * neither the first map after a restart nor the server's other requests wait for it. It changes only when places are
   * added or taken away, which is always followed by "layers.changed": the count is then made again in the background.
   */
  const databaseFile = path.join(ctx.config.dataDir, "outpost.db");
  let counted: CountedLayer[] | null = readKept(ctx.sqlite);
  let counting: Promise<void> | null = null;
  let generation = 0;
  let recountTimer: NodeJS.Timeout | undefined;
  let repairing: Promise<number> | null = null;
  const stopCounting = new AbortController();
  const countHere = (): CountedLayer[] =>
    store.summary(new Map()).map(({ providers, kinds, ...layer }) => ({
      ...layer,
      providers: providers.map(({ id, count }) => ({ id, count })),
      kinds: kinds.map(({ kind, count }) => ({ kind, count })),
    }));
  function recount(): Promise<void> {
    if (counting) return counting;
    const started = generation;
    counting = countInWorker(databaseFile, stopCounting.signal)
      .then((layers) => {
        if (stopCounting.signal.aborted || started !== generation) return;
        counted = layers;
        writeKept(ctx.sqlite, layers);
      })
      .catch((error) => {
        if (stopCounting.signal.aborted) return;
        ctx.log.warn({ err: error }, "the map layers could not be counted in the background; counting them on the server's thread");
        if (started === generation) counted = countHere();
      })
      .finally(() => {
        counting = null;
      });
    return counting;
  }
  const unsubscribe = ctx.events.subscribe((event) => {
    if (event.type !== "layers.changed") return;
    generation += 1;
    counted = null;
    writeKept(ctx.sqlite, null);
    // A burst of changes (a pack replacing another) is counted once, a moment after the last.
    clearTimeout(recountTimer);
    recountTimer = setTimeout(() => void recount(), 1_000);
    recountTimer.unref();
  });
  ctx.onClose.push(() => {
    unsubscribe();
    clearTimeout(recountTimer);
    stopCounting.abort();
  });

  /** The kinds a set was read for: those asked of its source, and any its records are in. */
  const keptLayers = (meta: PackMeta, found: ReferenceLayerId[]): ReferenceLayerId[] => [
    ...new Set([...(meta.request?.layers ?? meta.layers), ...found]),
  ];

  function toPack(row: CollectionRow, meta: PackMeta): ReferencePackDto {
    const counts = store.countsOf(row.id);
    const byLayer = store.layersOf(row.id);
    const location = (() => {
      try {
        return storage.get(row.locationId);
      } catch {
        return null;
      }
    })();
    return {
      id: row.id,
      title: row.title,
      provider: meta.provider,
      providerName: providerNames.get(meta.provider) ?? meta.provider,
      layers: counts.layers.length > 0 ? counts.layers : meta.layers,
      countries: meta.countries,
      bbox: meta.bbox,
      version: meta.version,
      publishedAt: meta.publishedAt,
      retrievedAt: meta.retrievedAt,
      records: counts.records,
      figures: counts.figures,
      duplicates: counts.duplicates,
      // What it holds: its file and, about, its records in the database (an extract read and deleted leaves a few bytes of file).
      sizeBytes: row.sizeBytes + counts.heldBytes,
      publisher: row.publisher ?? "",
      license: row.license ?? "",
      licenseUrl: PROVIDERS.find((provider) => provider.id === meta.provider)?.licenseUrl ?? null,
      sourceUrl: meta.sourceUrl,
      locationId: row.locationId,
      locationName: location?.name ?? "",
      available: storage.isAvailable(row.locationId),
      status: row.status,
      origin: meta.origin,
      request: meta.request,
      ...(meta.notes ? { notes: meta.notes } : {}),
      byLayer: keptLayers(
        meta,
        byLayer.map((entry) => entry.layer),
      ).map((layer) => {
        const found = byLayer.find((entry) => entry.layer === layer);
        return { layer, records: found?.records ?? 0, sizeBytes: found?.heldBytes ?? 0 };
      }),
    };
  }

  /** Packs that a new one of the same source and scope takes the place of. */
  function replacedBy(meta: ReferenceMeta): string[] {
    if (meta.origin === "import") return meta.options?.replaces ? [meta.options.replaces] : [];
    return installedPacks()
      .filter(
        ({ meta: other }) =>
          other.origin === "download" && other.provider === meta.provider && other.key === meta.key && other.scope === scopeOf(meta),
      )
      .map(({ row }) => row.id);
  }

  /**
   * A WorldPop grid a person downloaded from WorldPop's site and brings as a file: read as
   * the download would be. Only the product Outpost credits (2020, 1 km, unconstrained,
   * UN-adjusted) is read, told by WorldPop's own file name, so that it is never credited
   * as something it is not.
   */
  async function importWorldPop(
    input: ImportInput,
    filePath: string,
    sizeBytes: number,
    signal: AbortSignal,
    progress: (current: number, total: number | null, message: string, unit?: string) => void,
  ) {
    const country = countryOf((input.options.country ?? "").toUpperCase());
    if (!country) throw badRequest("Say which country the grid is for, as two letters (GB, LU).");
    const expectedName = `${country.iso3.toLowerCase()}_ppp_2020_1km_aggregated_unadj`;
    if (!path.basename(input.relPath).toLowerCase().includes(expectedName))
      throw badRequest(
        `Outpost reads WorldPop's 2020 population counts at 1 km, unconstrained and UN-adjusted, whose file for ${country.name} is named ${country.iso3.toLowerCase()}_ppp_2020_1km_Aggregated_UNadj.tif. Another product would be credited wrongly, so it is not read.`,
      );
    const adapter = adapters.get("worldpop");
    if (!adapter) throw badRequest("WorldPop's grids cannot be read here.");
    const meta: ReferenceMeta = {
      provider: "worldpop",
      key: `worldpop:${country.code}`,
      title: input.title,
      layers: [],
      request: null,
      countries: [country.code],
      bbox: country.bbox,
      sourceUrl: "https://hub.worldpop.org/geodata/summary?id=37315",
      format: input.format,
      options: { iso3: country.iso3, country: country.name, ...(input.replaces ? { replaces: input.replaces } : {}) },
      origin: "import",
    };
    const { collection, meta: packMeta } = await ingest({
      adapter,
      meta,
      title: input.title,
      filePath,
      locationId: input.locationId,
      relPath: input.relPath,
      sizeBytes,
      sha256: null,
      sourceDate: null,
      signal,
      progress,
    });
    return { pack: toPack(collection, packMeta), imported: 0, skipped: 0, duplicates: 0, problems: [] };
  }

  /** An import from a person's file, opened by `importFile`: everything is read through `opened.readPath`. */
  async function importOpened(
    input: ImportInput,
    opened: OpenedInLocation | undefined,
    signal: AbortSignal,
    progress: (current: number, total: number | null, message: string, unit?: string) => void,
  ) {
    const stat = opened?.stat;
    if (!opened || !stat?.isFile()) throw badRequest("There is no file at that place in the storage location.");
    const extension = path.extname(input.relPath).toLowerCase();
    const expected: Record<ReferenceImportFormat, string[]> = {
      "features-csv": [".csv", ".txt"],
      "historical-csv": [".csv", ".txt"],
      "country-figures-csv": [".csv", ".txt"],
      geojson: [".geojson", ".json"],
      "osm-pbf": [".pbf"],
      "worldpop-tif": [".tif", ".tiff"],
    };
    if (!expected[input.format].includes(extension))
      throw badRequest(`A ${input.format} import is a ${expected[input.format].join(" or ")} file.`);
    if (input.format === "worldpop-tif") return importWorldPop(input, opened.readPath, stat.size, signal, progress);
    const layers: ReferenceLayerId[] =
      input.format === "historical-csv"
        ? ["historical"]
        : input.format === "osm-pbf"
          ? [
              "military",
              "nuclear",
              "hospitals",
              "emergency",
              "shelters",
              // Routes and rights of way are read too when asked: `options.lines` of "routes", "rights-of-way" or both, by commas.
              ...(["routes", "rights-of-way"] as const).filter((layer) => (input.options.lines ?? "").split(",").includes(layer)),
            ]
          : input.options.layer
            ? [input.options.layer as ReferenceLayerId]
            : [];
    const meta: ReferenceMeta = {
      provider: input.format === "osm-pbf" ? "osm-extract" : "import",
      key: `import:${input.locationId}:${input.relPath}`,
      title: input.title,
      layers,
      request: null,
      countries: input.options.country ? [input.options.country.toUpperCase()] : [],
      bbox: null,
      sourceUrl: input.options.sourceUrl || null,
      format: input.format,
      options: { ...input.options, ...(input.replaces ? { replaces: input.replaces } : {}) },
      origin: "import",
    };
    const {
      collection,
      meta: packMeta,
      duplicates,
      skipped,
      problems,
    } = await ingest({
      adapter: "import",
      meta,
      title: input.title,
      filePath: opened.readPath,
      locationId: input.locationId,
      relPath: input.relPath,
      sizeBytes: stat.size,
      sha256: null,
      sourceDate: null,
      signal,
      progress,
    });
    return { pack: toPack(collection, packMeta), imported: packMeta.records, skipped, duplicates, problems };
  }

  /** Reads a file into a pack: the one way every pack is installed. */
  async function ingest(input: {
    adapter: ReferenceAdapter | "import";
    meta: ReferenceMeta;
    title: string;
    filePath: string;
    locationId: string;
    relPath: string;
    sizeBytes: number;
    sha256: string | null;
    sourceDate: string | null;
    signal: AbortSignal;
    progress: (current: number, total: number | null, message: string, unit?: string) => void;
    /** Read from a country file, which is not the pack's to delete: the pack keeps only its record. */
    countryFile?: boolean;
    /** The country file stays once read. */
    countryFileKept?: boolean;
  }): Promise<{ collection: CollectionRow; meta: PackMeta; duplicates: number; skipped: number; problems: string[] }> {
    const retrievedAt = Date.now();
    const providerId =
      input.adapter === "import" ? (input.meta.format === "osm-pbf" ? "osm-extract" : "import") : input.adapter.provider.id;
    // Written under the pack's own id from the start, and not shown until it is published (store.publish).
    const owner = newId();
    store.hold(owner);
    const sink = store.sink(owner, providerId, retrievedAt);
    const meta: ReferenceMeta = { ...input.meta };
    if (providerId === "worldpop") {
      meta.options = { ...meta.options, sidecar: population.sidecarKey(input.locationId, input.relPath) };
    }
    const context = {
      filePath: input.filePath,
      meta,
      sink,
      signal: input.signal,
      progress: input.progress,
      retrievedAt,
      sourceDate: input.sourceDate,
    };
    let result: ReadResult;
    try {
      // The server's connection makes no checkpoint: the log is copied into the database by a worker once it holds
      // enough (store.sink, core/wal-checkpoint.ts), not by this thread as a batch commits, which on a Raspberry Pi's
      // card waits for the card.
      result =
        input.adapter === "import"
          ? input.meta.format === "osm-pbf"
            ? await adapters.get("osm-extract")!.read(context)
            : await readImport(context, ctx, sink)
          : await input.adapter.read(context);
      await sink.flush();
      if (sink.count === 0 && providerId !== "worldpop") {
        throw new PermanentJobError(
          `Nothing in the file could be used.${sink.problems.length > 0 ? ` The first reasons: ${sink.problems.slice(0, 3).join(" ")}` : ""}`,
        );
      }
    } catch (error) {
      await store.removeRows(owner);
      if (error instanceof PermanentJobError && sink.problems.length > 0 && !error.message.includes("first reasons")) {
        throw new PermanentJobError(`${error.message} ${sink.problems.slice(0, 3).join(" ")}`);
      }
      throw error;
    }
    try {
      return await publish(input, { owner, meta, sink, result, retrievedAt, providerId });
    } catch (error) {
      // Not published: its records go, and the installed pack is as it was.
      if (store.isHeld(owner)) await store.removeRows(owner);
      throw error;
    }
  }

  /** Records a read pack, shows it in place of any it replaces, and checks it for duplicates. */
  async function publish(
    input: Parameters<typeof ingest>[0],
    read: {
      owner: string;
      meta: ReferenceMeta;
      sink: ReturnType<ReferenceStore["sink"]>;
      result: ReadResult;
      retrievedAt: number;
      providerId: string;
    },
  ): Promise<{ collection: CollectionRow; meta: PackMeta; duplicates: number; skipped: number; problems: string[] }> {
    const { owner, meta, sink, result, retrievedAt, providerId } = read;
    const replaced = replacedBy(meta);
    const provider = PROVIDERS.find((entry) => entry.id === providerId) ?? importProvider;
    // Only the places read out are kept: the extract gives way to a short record of what it was, deleted once the pack is in.
    const placesOnly =
      input.countryFile === true || (input.adapter !== "import" && meta.origin === "download" && meta.options?.keep === "places");
    let kept = { relPath: input.relPath, sizeBytes: input.sizeBytes, sha256: input.sha256 };
    const notes = [...(result.notes ?? [])];
    if (placesOnly) {
      const base = path.posix.basename(input.relPath).replace(/(\.osm)?\.pbf$/, "");
      // A kept country file is read again and again: each record has a name of its own, beside the packs.
      let relPath = input.countryFile
        ? `collections/reference/osm-extract/${base}-read-${newId().toLowerCase()}.read.json`
        : `${input.relPath.replace(/(\.osm)?\.pbf$/, "")}.read.json`;
      await fs.promises.mkdir(path.dirname(await storage.resolveChecked(input.locationId, relPath)), { recursive: true });
      const record = JSON.stringify(
        {
          what: "The record of an OpenStreetMap extract Outpost read and then deleted, keeping only the places read from it (in its database).",
          source: meta.sourceUrl,
          md5: meta.md5 ?? null,
          file: path.basename(input.relPath),
          bytes: input.sizeBytes,
          layers: meta.layers,
          places: sink.count,
          dataOf: result.publishedAt,
          readAt: new Date(retrievedAt).toISOString(),
          licence: "ODbL 1.0, © OpenStreetMap contributors; extract by Geofabrik GmbH",
        },
        null,
        2,
      );
      // Written as a new file (wx), never over one already there: a record of an earlier read, or a file of a person's.
      for (let n = 2; ; n += 1) {
        try {
          await fs.promises.writeFile(await storage.resolveChecked(input.locationId, relPath), record, { flag: "wx" });
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST" || n > 100) throw error;
          relPath = relPath.replace(/(-\d+)?\.read\.json$/, `-${n}.read.json`);
        }
      }
      kept = { relPath, sizeBytes: Buffer.byteLength(record), sha256: null };
      notes.push(
        input.countryFileKept
          ? "Read from the country file, which is kept: updating this pack reads it again with no download."
          : `Only the places were kept: the ${formatBytes(input.sizeBytes)} extract was deleted once read. Updating this pack downloads it again.`,
      );
    }
    const packMeta: PackMeta = {
      ...meta,
      scope: scopeOf(meta),
      countries: result.countries ?? meta.countries,
      bbox: result.bbox ?? meta.bbox,
      version: result.version,
      publishedAt: result.publishedAt,
      retrievedAt,
      records: sink.count,
      skipped: sink.skipped,
      problems: sink.problems,
      ...(result.extra ? { extra: result.extra } : {}),
      ...(notes.length > 0 ? { notes } : {}),
      ...(providerId === "worldpop" ? { sidecar: meta.options?.sidecar } : {}),
    };
    const firstPublisher = input.adapter === "import" ? (meta.options?.publisher ?? AS_IN_FILE) : provider.publisher;
    const collection = await collections.create({
      id: owner,
      kind: "dataset",
      title: input.title,
      description:
        providerId === "worldpop"
          ? "Population grid for the map"
          : `${sink.count.toLocaleString("en-GB")} records for the map's reference layers`,
      category: "Maps",
      publisher: firstPublisher,
      license: input.adapter === "import" ? (meta.options?.license ?? AS_IN_FILE) : provider.license,
      attribution: provider.name,
      version: result.version ?? new Date(retrievedAt).toISOString().slice(0, 10),
      locationId: input.locationId,
      relPath: kept.relPath,
      sizeBytes: kept.sizeBytes,
      ...(kept.sha256 ? { sha256: kept.sha256 } : {}),
      meta: { dataset: "reference", reference: packMeta } as CollectionMeta,
    });
    // Shown all at once, in place of the packs it replaces, by a transaction of a few rows whatever its size: rewriting
    // each record's owner held the server's thread 1.2 s on a Mac for England's set, and removing the pack it replaced
    // in the same transaction about 30 s (outpost-g1h3). The replaced packs' records go below, in batches, as the packs
    // are removed. Any log the reading left is copied into the database by a worker (core/wal-checkpoint.ts).
    store.publish(owner, replaced);
    if (placesOnly && !input.countryFile) await fs.promises.rm(input.filePath, { force: true });
    const duplicates = await store.findDuplicates(collection.id);
    for (const old of replaced) {
      const row = collections.get(old);
      if (!row) continue;
      const oldMeta = packMetaOf(row);
      // A downloaded file is Outpost's to tidy; a file the person brought is theirs.
      await collections.remove(old, {
        deleteFiles: oldMeta?.origin === "download" && storage.isAvailable(row.locationId) && row.relPath !== kept.relPath,
      });
    }
    // The set's figures for the list of sets, read in a worker: on this thread they took about 0.9 s for England's set.
    // Should the worker fail, the list reads them here when it is next asked for, as before.
    await store.readFiguresApart(collection.id, input.signal).catch(() => {});
    changed();
    return { collection, meta: packMeta, duplicates, skipped: sink.skipped, problems: sink.problems };
  }

  const installer: Installer = async ({ download, filePath, sizeBytes, sha256, signal, progress }) => {
    const meta = (download.meta as { reference?: ReferenceMeta }).reference;
    const adapter = meta ? adapters.get(meta.provider) : undefined;
    if (!meta || !adapter) throw new PermanentJobError("Outpost does not know what kind of reference data this download is.");
    const sourceDate =
      download.lastModified && !Number.isNaN(Date.parse(download.lastModified))
        ? new Date(download.lastModified).toISOString().slice(0, 10)
        : null;
    const { collection } = await ingest({
      adapter,
      meta,
      title: meta.title,
      filePath,
      locationId: download.locationId,
      relPath: download.relPath,
      sizeBytes,
      sha256,
      sourceDate,
      signal,
      progress: (current, total, message, unit) => progress(current, total, message, unit),
    });
    return { collectionId: collection.id };
  };

  // A pack removed (from here, from Library, or by "Manage and clean up") takes its records with it.
  collections.onRemoved(async (row) => {
    const meta = packMetaOf(row);
    if (!meta) return;
    await store.removeRows(row.id);
    await store.releaseDuplicates();
    if (meta.sidecar && !installedPacks().some((other) => other.row.id !== row.id && other.meta.sidecar === meta.sidecar))
      population.forget(meta.sidecar);
    changed();
  });

  // Rows whose pack is gone (removed while the server was down), or that were never shown (an install cut off before it
  // was published, a replaced pack's not yet all taken away), are cleared at start.
  const known = new Set(installedPacks().map(({ row }) => row.id));
  const held = new Set(store.held());
  let cleared = false;
  for (const owner of store.owners())
    if (!known.has(owner) || held.has(owner)) {
      store.removeRowsNow(owner);
      cleared = true;
    }
  for (const owner of held) store.removeRowsNow(owner);
  // "Erase everything" removes every pack, and their records with them; what is left of this table is only the note of
  // sets that have no records (one being read in keeps its note until it is published or given up).
  ctx.personal.register({
    key: "layers.unpublished",
    eraseAll() {
      for (const owner of store.held()) if (!store.owners().includes(owner)) store.removeRowsNow(owner);
      return {};
    },
  });
  if (cleared) {
    counted = null;
    writeKept(ctx.sqlite, null);
  }

  return {
    store,
    population,
    installer,

    catalogue() {
      return { providers: PROVIDERS, linked: LINKED, countries: COUNTRIES.map(({ code, name, bbox }) => ({ code, name, bbox })) };
    },

    async estimate(request, signal) {
      const adapter = adapters.get(request.provider);
      if (!adapter?.estimate) throw badRequest("That source is not one Outpost downloads from.");
      // The first contact with the source. Where it is told how to reach the project, the person has to have agreed to that.
      if (adapter.provider.clientName && request.clientNameAgreed !== true)
        throw badRequest(
          `Asking ${adapter.provider.name} sends the name “${adapter.provider.clientName}”, which gives the project's web address. Tick the box to say it may be sent, or leave this source alone: nothing has been asked.`,
        );
      const { items, notes } = await adapter.estimate(request, signal);
      const packs = installedPacks();
      for (const item of items) {
        const match = packs.find(({ meta }) => meta.provider === request.provider && meta.key === item.key && meta.origin === "download");
        item.replaces = match?.row.id ?? null;
      }
      for (const [id, entry] of estimates) if (Date.now() - entry.at > ESTIMATE_TTL_MS) estimates.delete(id);
      const estimateId = newId();
      estimates.set(estimateId, { request, items, at: Date.now() });
      const totalBytes = items.reduce((sum, item) => sum + item.bytes, 0);
      const databaseBytes = items.reduce(
        (sum, item) => sum + (item.databaseBytes ?? (item.records ?? Math.round(item.bytes / 400)) * DATABASE_BYTES_PER_RECORD),
        0,
      );
      const caution = adapter.provider.caution;
      return {
        estimateId,
        provider: request.provider,
        items: items.map(({ extra: _extra, ...item }) => item),
        totalBytes,
        databaseBytes,
        notes: caution ? [caution, ...notes] : notes,
      };
    },

    async start({ estimateId, keys, locationId, keepFile }) {
      const estimate = estimates.get(estimateId);
      if (!estimate || Date.now() - estimate.at > ESTIMATE_TTL_MS)
        throw new AppError("conflict", "That estimate is more than half an hour old or was not made here. Estimate again.");
      const adapter = adapters.get(estimate.request.provider)!;
      const started: DownloadRow[] = [];
      const tasks: string[] = [];
      for (const key of keys) {
        const item = estimate.items.find((entry) => entry.key === key);
        if (!item) throw badRequest("That item is not part of the estimate.");
        const spec = adapter.download!(estimate.request, item);
        const { query, ...partial } = (spec.meta ?? {}) as Partial<ReferenceMeta> & { query?: unknown };
        // A file that need not be kept once read: kept or not as the person chose, or as the source says by default.
        const keep = item.fileKeptByDefault === undefined ? undefined : (keepFile ?? item.fileKeptByDefault) ? "file" : "places";
        const options = partial.options || keep ? { ...partial.options, ...(keep ? { keep } : {}) } : undefined;
        const reference: ReferenceMeta = {
          provider: adapter.provider.id,
          key,
          title: item.title,
          layers: partial.layers ?? item.layers,
          request: partial.request ?? estimate.request,
          countries: partial.countries ?? estimate.request.scope.countries ?? [],
          bbox: partial.bbox !== undefined ? partial.bbox : (estimate.request.scope.bbox ?? null),
          sourceUrl: partial.sourceUrl ?? null,
          origin: "download",
          ...(partial.md5 ? { md5: partial.md5 } : {}),
          ...(options ? { options } : {}),
        };
        if (adapter.provider.id === "osm-extract") {
          // One country file, downloaded once (or read again where it is kept), serves the places and the roads.
          const [, regionId, code] = key.split(":");
          const extra = item.extra ?? {};
          const added = await ctx.services.countryFiles.add({
            regionId: regionId!,
            region: { id: regionId!, name: typeof extra.name === "string" ? extra.name : item.title, country: code || null, pbf: spec.url },
            ...(typeof extra.md5 === "string" && extra.md5 && !extra.kept
              ? {
                  file: {
                    url: spec.url,
                    md5: extra.md5,
                    bytes: item.bytes || null,
                    fileName: typeof extra.fileName === "string" ? extra.fileName : (spec.url.split("/").at(-1) ?? ""),
                    fallback: typeof extra.fallback === "string" ? extra.fallback : null,
                  },
                }
              : {}),
            roads: false,
            layers: reference.layers,
            reference,
            keep: keep === "file",
            ...(locationId ? { locationId } : {}),
          });
          if (added.downloadId) started.push(ctx.services.downloads.get(added.downloadId)!);
          if (added.taskId) tasks.push(added.taskId);
          continue;
        }
        try {
          started.push(
            await ctx.services.downloads.start({
              kind: "dataset",
              title: item.title,
              url: spec.url,
              relPath: spec.relPath,
              ...(locationId ? { locationId } : {}),
              ...(spec.sizeBytes ? { sizeBytes: spec.sizeBytes } : {}),
              ...(spec.sha256 ? { sha256: spec.sha256 } : {}),
              // The downloader holds the file to the publisher's MD5, shows it, and deletes a file that fails it.
              ...(reference.md5 ? { md5: reference.md5 } : {}),
              ...(spec.fetcher ? { fetcher: spec.fetcher } : {}),
              allowedHosts: spec.allowedHosts,
              meta: { reference, ...(query ? { query } : {}) },
            }),
          );
        } catch (error) {
          if (error instanceof AppError && error.code === "conflict") throw conflict(`${item.title}: ${error.message}`);
          throw error;
        }
      }
      changed();
      return { downloads: started, tasks };
    },

    packs() {
      return installedPacks()
        .map(({ row, meta }) => toPack(row, meta))
        .sort((a, b) => a.title.localeCompare(b.title));
    },

    pack(id) {
      const row = collections.get(id);
      const meta = row ? packMetaOf(row) : null;
      if (!row || !meta) throw notFound("That reference pack is not installed.");
      return toPack(row, meta);
    },

    async remove(id, deleteFiles) {
      const row = collections.get(id);
      const meta = row ? packMetaOf(row) : null;
      if (!row || !meta) throw notFound("That reference pack is not installed.");
      if (collections.isBusy(id)) throw conflict("That pack is being moved or checked. Try again when that has finished.");
      // A file the person imported is theirs and stays where it is, whatever the request asks.
      await collections.remove(id, { deleteFiles: deleteFiles && fileIsOutposts(row, meta) && storage.isAvailable(row.locationId) });
    },

    async removeLayer(id, layer) {
      const row = collections.get(id);
      const meta = row ? packMetaOf(row) : null;
      if (!row || !meta) throw notFound("That set of nearby places is not held: it may have been removed already.");
      const name = REFERENCE_LAYER_INFO[layer]?.label.toLowerCase() ?? layer;
      const found = store.layersOf(id);
      const kinds = keptLayers(
        meta,
        found.map((entry) => entry.layer),
      );
      if (!kinds.includes(layer)) throw notFound(`“${row.title}” does not hold ${name}.`);
      if (collections.isBusy(id)) throw conflict("That set is being moved or checked. Try again when that has finished.");
      // A read of the same source file under way would put the kind back when it finishes, from what it was asked to read.
      const regionId = meta.request?.scope.regions?.[0];
      if (regionId && ctx.services.countryFiles.pending().some((entry) => entry.regionId === regionId && entry.state !== "failed"))
        throw conflict(`${row.title.replace(/:.*$/, "")}'s source file is being read or downloaded. Try again once that has finished.`);
      const of = found.find((entry) => entry.layer === layer);
      const rest = kinds.filter((each) => each !== layer);
      if (rest.length === 0) {
        const before = toPack(row, meta);
        // A file Outpost downloaded (or its copy of one sent to it) is its own to delete; a file the person imported is
        // theirs and stays where it is.
        await collections.remove(id, { deleteFiles: fileIsOutposts(row, meta) && storage.isAvailable(row.locationId) });
        return { removed: "set", records: of?.records ?? 0, freedBytes: before.sizeBytes, pack: null };
      }
      const records = await store.removeLayer(id, layer);
      const without = (layers: ReferenceLayerId[]) => layers.filter((each) => each !== layer);
      const reference: PackMeta = {
        ...meta,
        layers: without(meta.layers),
        ...(meta.request ? { request: { ...meta.request, layers: without(meta.request.layers ?? meta.layers) } } : {}),
        records: Math.max(0, meta.records - records),
        // An imported source file says which lines it was read for: those left.
        ...(meta.options?.lines !== undefined
          ? {
              options: {
                ...meta.options,
                lines: meta.options.lines
                  .split(",")
                  .filter((each) => each !== layer)
                  .join(","),
              },
            }
          : {}),
      };
      const updated = collections.update(id, {
        meta: { ...row.meta, reference } as CollectionMeta,
        description: `${(meta.records - records).toLocaleString("en-GB")} records for the map's reference layers`,
      });
      await store.releaseDuplicates();
      changed();
      return { removed: "kind", records, freedBytes: of?.heldBytes ?? 0, pack: toPack(updated, reference) };
    },

    async importFile(input, signal, progress) {
      // Opened once and read through what was opened, so a link swapped in at its name is not followed.
      const opened = await storage.openFollowingLinks(input.locationId, input.relPath).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      });
      try {
        return await importOpened(input, opened, signal, progress);
      } finally {
        await opened?.close();
      }
    },

    countLayers() {
      return recount();
    },

    repairImportDuplicates() {
      repairing ??= store
        .repairImportDuplicates(stopCounting.signal)
        .then((released) => {
          if (released > 0) {
            ctx.log.info({ released }, "rows of imported files hidden as another file's duplicates are shown again");
            changed();
          }
          return released;
        })
        .catch((error) => {
          if (!stopCounting.signal.aborted) ctx.log.warn({ err: error }, "imported rows hidden as duplicates could not be looked at again");
          return 0;
        });
      return repairing;
    },

    async layers() {
      const credits = new Map<string, ReferenceLayersResponse["credits"][number]>();
      for (const { meta, row } of installedPacks()) {
        const provider = PROVIDERS.find((entry) => entry.id === meta.provider);
        if (meta.provider === "osm" || meta.provider === "osm-extract") {
          credits.set("osm", {
            provider: "osm",
            text: "© OpenStreetMap contributors, ODbL",
            url: "https://www.openstreetmap.org/copyright",
          });
        } else if (meta.provider === "worldpop") {
          credits.set("worldpop", { provider: "worldpop", text: "Population: WorldPop, CC BY 4.0", url: "https://www.worldpop.org" });
        } else if (meta.provider === "import") {
          credits.set(`import:${row.id}`, {
            provider: "import",
            ...importCredit(row),
            url: meta.sourceUrl,
            layers: store.countsOf(row.id).layers,
          });
        } else if (meta.provider === "ea-flood-zones") {
          credits.set("ea-flood-zones", {
            provider: "ea-flood-zones",
            text: "Flood zones: © Environment Agency copyright and/or database right 2025, OGL v3.0",
            url: "https://www.data.gov.uk/dataset/flood-map-for-planning-flood-zones1",
          });
        } else if (meta.provider === "fsa") {
          credits.set("fsa", {
            provider: "fsa",
            text: "Food businesses: Food Standards Agency, Open Government Licence v3.0",
            url: "https://ratings.food.gov.uk/open-data",
          });
        } else if (meta.provider === "babs") {
          credits.set("babs", {
            provider: "babs",
            text: "Emergency meeting points: BABS (Switzerland)",
            url: "https://www.babs.admin.ch/de/ntp",
          });
        } else if (provider) {
          credits.set(provider.id, {
            provider: provider.id,
            text: `${provider.name}${provider.license.startsWith("Public domain") ? "" : `, ${provider.license}`}`,
            url: provider.url,
          });
        }
      }
      // A change made while it was being counted makes that count out of date: count again until one is current.
      while (counted === null) await recount();
      return {
        layers: nameLayers(counted, (id) => providerNames.get(id) ?? id, kindLabel),
        population: await population.sets(),
        credits: [...credits.values()],
      };
    },

    regions(point) {
      const listed = regionIndex.response([]);
      const suggested: ReferenceRegionsResponse["suggested"] = [];
      if (point && listed.held) {
        const offer = (id: string, why: string) => {
          if (!suggested.some((entry) => entry.id === id) && listed.regions.some((region) => region.id === id)) suggested.push({ id, why });
        };
        // Regions already held whose file's box holds the point, smallest first.
        const held = installedPacks()
          .filter(({ meta }) => meta.provider === "osm-extract" && meta.options?.region && meta.bbox)
          .filter(({ meta }) => {
            const [west, south, east, north] = meta.bbox!;
            return point.lon >= west && point.lon <= east && point.lat >= south && point.lat <= north;
          })
          .sort((a, b) => area(a.meta.bbox!) - area(b.meta.bbox!));
        for (const { meta } of held) offer(meta.options!.region!, "Held already, and holds the home place");
        const country = countryAt(point.lat, point.lon);
        if (country) {
          // The regions layer, where it is held, names the home place's state or Land.
          const names = store.at({ layers: ["regions"], lat: point.lat, lon: point.lon }).map((hit) => hit.name);
          const region = regionNamed(listed.regions, country, names);
          if (region) offer(region.id, "Holds the home place");
          const whole = listed.regions.find((entry) => entry.depth === 0 && entry.country === country);
          if (whole) offer(whole.id, "The home place's country");
        }
      }
      return { ...listed, suggested };
    },

    async refreshRegions(signal) {
      await regionIndex.refresh(signal);
      return regionIndex.response([]);
    },

    regionIndex,

    async readCountryFile(input) {
      const adapter = adapters.get("osm-extract")!;
      // The file was held to Geofabrik's MD5 when it arrived (and a kept one can be checked from Storage): it is not hashed again.
      const { md5: _md5, ...meta } = input.reference;
      const { collection, meta: packMeta } = await ingest({
        adapter,
        meta,
        title: input.reference.title,
        filePath: input.filePath,
        locationId: input.locationId,
        relPath: input.fileRelPath,
        sizeBytes: input.sizeBytes,
        sha256: null,
        sourceDate: null,
        signal: input.signal,
        progress: input.progress,
        countryFile: true,
        countryFileKept: input.kept,
      });
      return { packId: collection.id, dataDate: packMeta.publishedAt, records: packMeta.records };
    },

    packTitles() {
      return new Map(installedPacks().map(({ row }) => [row.id, { title: row.title }]));
    },

    async close() {
      await population.close();
    },
  };
}
