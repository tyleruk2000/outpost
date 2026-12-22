/**
 * Road networks and road routes: installing a country's or region's main roads from a
 * Geofabrik extract (through the download manager, on a press) or from a file already in
 * storage; keeping them as files in the data directory; joining them into one graph
 * when a route is asked for; and saved routes.
 *
 * Nothing here reaches out except the install of a Geofabrik region, which a person
 * presses for: planning a route reads only what is installed.
 */
import fs from "node:fs";
import { Worker } from "node:worker_threads";
import type {
  RoadBuildingPhase,
  RoadCoverageResponse,
  RoadCrossingDto,
  RoadNetworkBuilding,
  RoadNetworkDto,
  RoadNetworksResponse,
  RoadRouteRequest,
  RoadRouteResult,
  SavedRoadRouteDto,
  SavedRoadRouteSummaryDto,
  SavedRouteResult,
} from "@outpost/shared";
import { desc, eq } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { badRequest, notFound } from "../../core/errors.ts";
import { resolveInside } from "../../core/fs-safe.ts";
import { createRegionIndex } from "../../core/geo/geofabrik-regions.ts";
import { createHttpClient } from "../../core/http.ts";
import { newId } from "../../core/ids.ts";
import { PermanentJobError } from "../../core/jobs.ts";
import { memorySource } from "../../core/memory.ts";
import { workerUrl } from "../../core/paths.ts";
import { markers, roadNetworks, roadRoutes } from "../../db/schema.ts";
import type { OpenedInLocation } from "../storage/service.ts";
import { buildNetwork } from "./build.ts";
import { reachesNorthernIreland } from "./countries.ts";
import { countryAmong, coverageOf } from "./coverage.ts";
import { buildGraph, type Graph } from "./graph.ts";
import { readNetworkFile, writeNetworkFile } from "./network-file.ts";
import { ownName, type PlanPoint, planRoute, roadCredit } from "./plan.ts";
import { isReachCells, type ReachCells, reachCellsOf } from "./reach-cells.ts";

export const BUILD_JOB = "roads.build";
/** Once after an update: where older networks' roads are, read from their files (`recordNorthernIreland`). */
export const REACH_JOB = "roads.reach";
/** The graph is let go after this long unused, so a Pi at rest holds no road network in memory. */
const IDLE_RELEASE_MS = 30 * 60_000;
const CAPPED_IDLE_RELEASE_MS = 5 * 60_000;

type NetworkRow = typeof roadNetworks.$inferSelect;
type RouteRow = typeof roadRoutes.$inferSelect;

export interface BuildFromFileInput {
  locationId: string;
  relPath: string;
  name: string;
  country: string | null;
  /** Set when this file replaces the network with this id (an update). */
  replaces?: string | null;
}

/** A country file to build a region's network from (modules/maps/country-files.ts). */
export interface CountryFileBuild {
  filePath: string;
  regionId: string;
  name: string;
  country: string | null;
  sourceUrl: string;
  bytes: number;
  /** Where the file is kept afterwards, or null when it is deleted once read. */
  kept: { locationId: string; relPath: string; collectionId: string | null } | null;
  signal: AbortSignal;
  progress: (current: number, total: number | null, message: string, unit?: string | null) => void;
}

export interface RoadsService {
  list(): RoadNetworksResponse;
  /**
   * Which country's roads a point needs: that of the kept network whose roads hold it, else the country the outlines
   * put it in (reach-cells.ts). Local and quick.
   */
  countryAt(lat: number, lon: number): string | null;
  /** Which countries a route needs, and where their roads stand: local, quick, no graph read. */
  coverage(points: Array<{ lat: number; lon: number }>): RoadCoverageResponse;
  /** Reads the region's country file: a kept one if there is one, otherwise downloads it (on a press). */
  installRegion(input: {
    regionId: string;
    keepExtract?: boolean;
    locationId?: string;
  }): Promise<{ downloadId: string | null; jobId: string | null }>;
  /** Builds (or rebuilds) a region's network from its country file, replacing the region's network once built. */
  buildFromCountryFile(input: CountryFileBuild): Promise<{ id: string; dataDate: string | null }>;
  installFile(input: BuildFromFileInput): Promise<{ jobId: string }>;
  update(id: string): Promise<{ downloadId: string | null; jobId: string | null }>;
  remove(id: string): Promise<void>;
  crossings(): Promise<RoadCrossingDto[]>;
  plan(request: RoadRouteRequest): Promise<RoadRouteResult>;
  savedRoutes(): SavedRoadRouteSummaryDto[];
  savedRoute(id: string): SavedRoadRouteDto;
  saveRoute(input: { name: string; route: SavedRouteResult }): SavedRoadRouteDto;
  renameRoute(id: string, name: string): SavedRoadRouteDto;
  deleteRoute(id: string): void;
  /** Every saved route and network, for "erase everything". Returns how many saved routes there were. */
  eraseAll(): Promise<number>;
  runBuildJob(
    input: BuildFromFileInput,
    signal: AbortSignal,
    progress: (current: number, total: number | null, message: string, unit?: string | null) => void,
  ): Promise<Record<string, unknown>>;
  /** For tests and measurements: the graph as loaded now. */
  loadGraph(): Promise<Graph>;
  /** Works out, from each network's own file, whether its roads reach Northern Ireland, for those built before that was recorded. Returns how many. */
  recordNorthernIreland(signal?: AbortSignal): Promise<number>;
  /** Queues the once-only task that records where older networks' roads are (REACH_JOB), when one needs it. */
  recordReachIfNeeded(): void;
  close(): void;
}

export { ownName };

/**
 * Whether a network's roads reach Northern Ireland, by its own junctions, never by its
 * region's name (Geofabrik's United Kingdom holds Northern Ireland, its Great Britain does
 * not): as recorded at its build, or worked out once from its file for one built before
 * (`recordNorthernIreland`). Until then, whether its box reaches there.
 */
export function networkReachesNorthernIreland(row: Pick<NetworkRow, "bbox" | "stats">): boolean {
  const found = row.stats?.northernIreland;
  if (typeof found === "boolean") return found;
  const box = row.bbox;
  return Boolean(box && box[0] < -5.43 && box[2] > -8.18 && box[1] < 55.25 && box[3] > 54.03);
}

/** "Great Britain" for a United Kingdom network whose roads stop short of Northern Ireland; else its own name. */
export function networkName(row: Pick<NetworkRow, "name" | "country" | "bbox" | "stats">): string {
  return row.country === "GB" && row.name === "United Kingdom" && !networkReachesNorthernIreland(row) ? "Great Britain" : row.name;
}

export function toNetworkDto(row: NetworkRow, available: boolean): RoadNetworkDto {
  return {
    id: row.id,
    regionId: row.regionId,
    name: networkName(row),
    country: row.country,
    dataDate: row.dataDate,
    builtAt: row.builtAt,
    sizeBytes: row.sizeBytes,
    nodes: row.nodes,
    edges: row.edges,
    crossings: row.crossings,
    extract: row.extract,
    source: row.source,
    bbox: row.bbox ?? null,
    northernIreland: networkReachesNorthernIreland(row),
    available,
  };
}

/**
 * What makes two saved routes the same trip: the way of travelling, the points asked for (to about 10 cm), the crossing
 * chosen, the length found and the line itself. Planned again on the same roads, a route has the same key; on newer
 * roads (another line, even of the same length) or another crossing it is another route. Not the name, the units the
 * directions are written in, or when it was planned. Throws on a route it cannot read.
 */
export function sameRouteKey(route: SavedRouteResult): string {
  const mode = "mode" in route ? route.mode : "drive";
  // A saved place asked for by its id is that id; were it moved since, the length found tells the two trips apart.
  const points = route.request.points
    .map((point) => ("placeId" in point ? `place ${point.placeId}` : `${point.lat.toFixed(6)},${point.lon.toFixed(6)}`))
    .join(";");
  const crossing = route.request.crossing ?? "any";
  return `${mode}|${points}|${crossing}|${Math.round(route.summary.distanceM)}|${lineHash(route.geometry.coordinates)}`;
}

/** FNV-1a over the line's coordinates, to six places: the same line gives the same few characters. */
function lineHash(lines: ReadonlyArray<ReadonlyArray<readonly [number, number]>>): string {
  let hash = 0x811c9dc5;
  for (const line of lines) {
    for (const [x, y] of line) {
      const text = `${x.toFixed(6)},${y.toFixed(6)};`;
      for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
    }
    hash = Math.imul(hash ^ 0x7c, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function summaryOf(row: RouteRow): SavedRoadRouteSummaryDto {
  const route = row.route as { mode?: unknown; plannedAt?: unknown };
  const mode = route.mode === "drive-door" || route.mode === "walk" || route.mode === "cycle" ? route.mode : "drive";
  return {
    id: row.id,
    name: row.name,
    mode,
    plannedAt: typeof route.plannedAt === "number" ? route.plannedAt : row.createdAt,
    fromTo: row.fromTo,
    distanceM: row.distanceM,
    durationS: row.durationS,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function createRoadsService(ctx: AppContext): RoadsService {
  /** Saved routes that could not be read to compare, each said in the log once. */
  const unreadableRoutes = new Set<string>();
  const roadsDir = () => resolveInside(ctx.config.dataDir, "roads");
  const rows = () => ctx.db.select().from(roadNetworks).orderBy(roadNetworks.name).all();
  const changed = () => ctx.events.publish({ type: "roads.changed" });

  // ── The graph ──────────────────────────────────────────────────────────────
  let graph: Promise<Graph> | null = null;
  /** The networks the graph was built from: rows changed behind the service (erasing, a restore) build it again. */
  let graphOf = "";
  /** Each network's cells, kept while they stay the same, so they are decoded once (reach-cells.ts caches by object). */
  const reachCache = new Map<string, ReachCells>();
  let idle: NodeJS.Timeout | null = null;
  const forget = () => {
    if (idle) clearTimeout(idle);
    idle = null;
    graph = null;
    reachCache.clear();
  };
  const touch = () => {
    if (idle) {
      idle.refresh();
      return;
    }
    idle = setTimeout(forget, memorySource.read().limit === null ? IDLE_RELEASE_MS : CAPPED_IDLE_RELEASE_MS);
    idle.unref();
  };
  async function loadGraph(): Promise<Graph> {
    const signature = rows()
      .map((row) => `${row.id}:${row.builtAt}`)
      .join(",");
    if (signature !== graphOf) forget();
    graphOf = signature;
    touch();
    if (!graph) {
      graph = (async () => {
        const sources = [];
        for (const row of rows()) {
          const file = resolveInside(ctx.config.dataDir, row.relPath);
          try {
            sources.push({
              network: { id: row.id, name: networkName(row), country: row.country, dataDate: row.dataDate },
              data: await readNetworkFile(file),
            });
          } catch (error) {
            ctx.log.warn({ err: error, network: row.id }, "A road network could not be read");
          }
        }
        return buildGraph(sources);
      })();
      graph.catch(() => {
        graph = null;
      });
    }
    return graph;
  }

  // ── Building ───────────────────────────────────────────────────────────────
  /** One build at a time: each holds a country's roads in memory while it reads. */
  let building: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(work: () => Promise<T>): Promise<T> => {
    const next = building.then(work, work);
    building = next.catch(() => undefined);
    return next;
  };

  async function build(input: {
    filePath: string;
    regionId: string | null;
    name: string;
    country: string | null;
    source: string;
    extract: NetworkRow["extract"];
    replaces: string[];
    signal: AbortSignal;
    progress: (current: number, total: number | null, message: string, unit?: string | null) => void;
  }): Promise<NetworkRow> {
    return oneAtATime(async () => {
      const data = await buildNetwork(input.filePath, {
        signal: input.signal,
        progress: (message, done, total, unit) => input.progress(done, total, message, unit),
      });
      if (data.nodeId.length === 0) throw new PermanentJobError("The file holds no main roads Outpost could read: no network was made.");
      input.progress(1, 1, "Saving the roads for routes", null);
      const id = newId();
      const relPath = `roads/${id}.roads`;
      await fs.promises.mkdir(roadsDir(), { recursive: true });
      const file = resolveInside(ctx.config.dataDir, relPath);
      const sizeBytes = await writeNetworkFile(file, data, { country: input.country, name: input.name });
      let west = 180;
      let south = 90;
      let east = -180;
      let north = -90;
      for (let i = 0; i < data.nodeLat.length; i += 1) {
        const lat = data.nodeLat[i]! * 1e-7;
        const lon = data.nodeLon[i]! * 1e-7;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
        if (lon < west) west = lon;
        if (lon > east) east = lon;
      }
      const now = Date.now();
      const row: NetworkRow = {
        id,
        regionId: input.regionId,
        name: input.name,
        country: input.country,
        dataDate: data.header.timestamp?.slice(0, 10) ?? null,
        relPath,
        sizeBytes,
        nodes: data.nodeId.length,
        edges: data.edgeFrom.length,
        crossings: data.crossings.length,
        source: input.source,
        bbox: [west, south, east, north].map((v) => Math.round(v * 1e5) / 1e5) as [number, number, number, number],
        extract: input.extract,
        stats: { ...data.stats, northernIreland: reachesNorthernIreland(data.nodeLat, data.nodeLon), reach: reachCellsOf(data) },
        builtAt: now,
        createdAt: now,
        updatedAt: now,
      };
      const old = rows().filter((r) => input.replaces.includes(r.id));
      ctx.sqlite.transaction(() => {
        ctx.db.insert(roadNetworks).values(row).run();
        for (const r of old) ctx.db.delete(roadNetworks).where(eq(roadNetworks.id, r.id)).run();
      })();
      forget();
      for (const r of old) await fs.promises.rm(resolveInside(ctx.config.dataDir, r.relPath), { force: true });
      changed();
      return row;
    });
  }

  async function installRegion(input: { regionId: string; keepExtract?: boolean; locationId?: string }) {
    // One country file serves the roads and the places: a kept one is read again, otherwise it is downloaded once.
    const added = await ctx.services.countryFiles.add({
      regionId: input.regionId,
      roads: true,
      layers: [],
      keep: input.keepExtract === true,
      ...(input.locationId ? { locationId: input.locationId } : {}),
    });
    return { downloadId: added.downloadId, jobId: added.taskId };
  }

  async function buildFromCountryFile(input: CountryFileBuild) {
    const replaces = rows()
      .filter((r) => r.regionId === input.regionId)
      .map((r) => r.id);
    const row = await build({
      filePath: input.filePath,
      regionId: input.regionId,
      name: input.name,
      country: input.country,
      source: input.sourceUrl,
      extract: input.kept
        ? {
            kept: true,
            locationId: input.kept.locationId,
            relPath: input.kept.relPath,
            bytes: input.bytes,
            collectionId: input.kept.collectionId,
          }
        : { kept: false, locationId: null, relPath: null, bytes: input.bytes },
      replaces,
      signal: input.signal,
      progress: input.progress,
    });
    return { id: row.id, dataDate: row.dataDate };
  }

  /** A person's own file in a storage location: inside it, and through a link only to another location or the storage roots. */
  // Opened once and read through what was opened (`readPath`), so a link swapped in at its name is not followed.
  async function ownFile(input: Pick<BuildFromFileInput, "locationId" | "relPath">): Promise<OpenedInLocation> {
    const opened = await ctx.services.storage.openFollowingLinks(input.locationId, input.relPath).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw notFound("That file");
      throw error;
    });
    if (!opened.stat.isFile()) {
      await opened.close();
      throw badRequest("That is a folder: give the path of the .osm.pbf file in it.");
    }
    return opened;
  }

  async function installFile(input: BuildFromFileInput) {
    // Opening now says at once if the path is wrong; the job opens it again.
    await (await ownFile(input)).close();
    const job = ctx.jobs.enqueue(BUILD_JOB, input as unknown as Record<string, unknown>, {
      title: `${input.name}: routes`,
      maxAttempts: 1,
    });
    return { jobId: job.id };
  }

  async function runBuildJob(
    input: BuildFromFileInput,
    signal: AbortSignal,
    progress: (current: number, total: number | null, message: string, unit?: string | null) => void,
  ) {
    const opened = await ownFile(input);
    const bytes = opened.stat.size;
    const row = await build({
      filePath: opened.readPath,
      regionId: null,
      name: input.name,
      country: input.country,
      source: "Your file",
      // A file the person brought is theirs: it is never deleted.
      extract: { kept: true, locationId: input.locationId, relPath: input.relPath, bytes },
      replaces: input.replaces ? [input.replaces] : [],
      signal,
      progress,
    }).finally(() => opened.close());
    return { roadNetworkId: row.id, nodes: row.nodes, edges: row.edges };
  }

  // ── What is on its way ─────────────────────────────────────────────────────
  /** Geofabrik's id for a whole country, from its list as kept on this device (read on a person's press); null before. */
  const regions = createRegionIndex(ctx, createHttpClient({ allowPrivate: ctx.config.allowPrivateDownloads }));
  const regionOf = (code: string) => regions.kept()?.regions.find((r) => r.country === code && r.depth === 0)?.id ?? null;

  const phaseOf = (state: string, downloading: boolean): RoadBuildingPhase =>
    state === "failed" ? "failed" : state === "queued" || state === "paused" ? "waiting" : downloading ? "downloading" : "building";

  /** One network's file read in a worker (reach.worker.ts): whether it reaches Northern Ireland, and where its roads are. */
  function readInWorker(file: string, signal: AbortSignal): Promise<{ northernIreland: boolean; reach: ReachCells | null }> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error("Stopped"));
        return;
      }
      const worker = new Worker(workerUrl(new URL("./reach.worker.ts", import.meta.url), "reach"), { workerData: { file } });
      let settled = false;
      const settle = (finish: () => void) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", stop);
        void worker.terminate();
        finish();
      };
      const stop = () => settle(() => reject(new Error("Stopped")));
      signal.addEventListener("abort", stop, { once: true });
      worker.on("message", (message: { ok: true; northernIreland: boolean; reach: ReachCells | null } | { ok: false; message: string }) =>
        settle(() =>
          message.ok ? resolve({ northernIreland: message.northernIreland, reach: message.reach }) : reject(new Error(message.message)),
        ),
      );
      worker.once("error", (error) => settle(() => reject(error)));
      worker.once("exit", (code) => settle(() => reject(new Error(`Reading a road network stopped unexpectedly (${code}).`))));
    });
  }

  /** The file as it is now, to tell whether one that could not be read has changed since. */
  const fileStamp = (row: NetworkRow) => {
    try {
      const stat = fs.statSync(resolveInside(ctx.config.dataDir, row.relPath));
      return `${stat.size}:${stat.mtimeMs}`;
    } catch {
      return "missing";
    }
  };
  /** Not yet recorded, and not a file that could not be read and is unchanged since (that is tried again only once it changes). */
  const unrecorded = (row: NetworkRow) => {
    if (typeof row.stats?.northernIreland === "boolean" && row.stats.reach !== undefined) return false;
    const failed = row.stats?.reachFailed;
    return !(typeof failed === "string" && failed === fileStamp(row));
  };

  /**
   * Once, for networks built before their build recorded it: read each one's file, in a worker, and keep in its stats
   * whether it reaches Northern Ireland and where its roads are (reach-cells.ts). Until then a point's country is the
   * outlines' answer. Runs as a task (REACH_JOB) after an update; returns how many networks it recorded.
   */
  async function recordNorthernIreland(signal: AbortSignal = new AbortController().signal): Promise<number> {
    let done = 0;
    for (const row of rows()) {
      if (!unrecorded(row)) continue;
      signal.throwIfAborted();
      let found: { northernIreland: boolean; reach: ReachCells | null };
      try {
        found = await readInWorker(resolveInside(ctx.config.dataDir, row.relPath), signal);
      } catch (error) {
        if (signal.aborted) throw error;
        ctx.log.warn({ err: error, network: row.id }, "A road network could not be read to see where its roads are");
        // Noted, so that it is not read again at every start: only once its file changes.
        ctx.db
          .update(roadNetworks)
          .set({ stats: { ...(row.stats ?? {}), reachFailed: fileStamp(row) } })
          .where(eq(roadNetworks.id, row.id))
          .run();
        continue;
      }
      ctx.db
        .update(roadNetworks)
        .set({ stats: { ...(row.stats ?? {}), northernIreland: found.northernIreland, reach: found.reach } })
        .where(eq(roadNetworks.id, row.id))
        .run();
      done += 1;
    }
    if (done > 0) changed();
    return done;
  }

  /** Queues the once-only task that records older networks' roads, when one needs it and none is waiting. */
  function recordReachIfNeeded(): void {
    if (!rows().some(unrecorded)) return;
    if (ctx.jobs.findBySubject(REACH_JOB).some((job) => ["queued", "running", "paused"].includes(job.state))) return;
    ctx.jobs.enqueue(REACH_JOB, {}, { title: "Finding where each road network's roads are", subject: REACH_JOB });
  }

  /** Whether a network was made from Geofabrik's region for its whole country, by the list as kept here (coverage.ts `holds`). */
  const wholeCountry = (network: Pick<RoadNetworkDto, "regionId" | "country">) => {
    const region = network.regionId ? regions.find(network.regionId) : undefined;
    return region !== undefined && region.depth === 0 && region.country === network.country;
  };

  /** Each network with where its roads are, from its stats (kept on the server: the browser is not sent the cells), and whether it is its country's whole. */
  function withReach(networks: RoadNetworkDto[]) {
    const reachOf = new Map<string, ReachCells | null>();
    for (const row of rows()) {
      const found = isReachCells(row.stats?.reach) ? row.stats.reach : null;
      const cached = reachCache.get(row.id);
      if (!found) reachCache.delete(row.id);
      else if (!cached || cached.bits !== found.bits) reachCache.set(row.id, found);
      reachOf.set(row.id, found ? reachCache.get(row.id)! : null);
    }
    return networks.map((network) => ({ ...network, cells: reachOf.get(network.id) ?? null, whole: wholeCountry(network) }));
  }

  function list(): RoadNetworksResponse {
    const jobs = ctx.jobs.list({ states: ["queued", "running", "paused"], types: [BUILD_JOB] });
    const fromCountryFiles = ctx.services.countryFiles.pending().filter((entry) => entry.roads);
    const credit = roadCredit(rows().map((r) => ({ id: r.id, name: networkName(r), country: r.country, dataDate: r.dataDate })));
    const progressOf = (id: string) => {
      const row = ctx.services.downloads.get(id);
      if (!row) return { receivedBytes: null, totalBytes: null, etaSeconds: null };
      const dto = ctx.services.downloads.toDto(row);
      return { receivedBytes: dto.receivedBytes, totalBytes: dto.totalBytes, etaSeconds: dto.etaSeconds };
    };
    const all: RoadNetworkBuilding[] = [
      ...jobs.map((job) => {
        const payload = job.payload as { name?: string; country?: string | null };
        return {
          jobId: job.id,
          name: payload.name ?? job.title,
          state: job.state,
          message: job.progressMessage ?? null,
          country: payload.country ?? null,
          regionId: null,
          phase: phaseOf(job.state, false),
          error: null,
        };
      }),
      ...fromCountryFiles.map((entry) => ({
        jobId: entry.downloadId ?? entry.taskId ?? "",
        name: entry.name,
        state: entry.state,
        message: entry.message,
        country: entry.country,
        regionId: entry.regionId,
        phase: phaseOf(entry.state, entry.downloadId !== null && entry.state !== "queued"),
        ...(entry.downloadId ? progressOf(entry.downloadId) : {}),
        error: entry.error,
      })),
    ];
    // One entry a region: a download and the read after it, or a failed try beside a new one, are one thing on its way.
    const building: RoadNetworkBuilding[] = [];
    for (const entry of all) {
      const key = entry.regionId ?? entry.jobId;
      const at = building.findIndex((other) => (other.regionId ?? other.jobId) === key);
      if (at < 0) building.push(entry);
      else if (building[at]!.phase === "failed" && entry.phase !== "failed") building[at] = entry;
    }
    return {
      networks: rows().map((row) => toNetworkDto(row, fs.existsSync(resolveInside(ctx.config.dataDir, row.relPath)))),
      building,
      credit,
    };
  }

  // ── Planning ───────────────────────────────────────────────────────────────
  async function resolvePoints(request: RoadRouteRequest): Promise<PlanPoint[]> {
    return request.points.map((point, index) => {
      if ("placeId" in point) {
        const marker = ctx.db.select().from(markers).where(eq(markers.id, point.placeId)).get();
        if (!marker) throw badRequest(`Point ${index + 1} is a saved place that is no longer there.`);
        return { lat: marker.lat, lon: marker.lon, name: ownName(point.name) ?? marker.name };
      }
      return { lat: point.lat, lon: point.lon, name: ownName(point.name) };
    });
  }

  function savedRow(id: string): RouteRow {
    const row = ctx.db.select().from(roadRoutes).where(eq(roadRoutes.id, id)).get();
    if (!row) throw notFound("That road route");
    return row;
  }
  const savedDto = (row: RouteRow): SavedRoadRouteDto => ({ ...summaryOf(row), route: row.route as unknown as SavedRouteResult });

  return {
    runBuildJob,
    loadGraph,
    list,
    coverage(points) {
      const { networks, building } = list();
      return coverageOf(points, withReach(networks), building, regionOf);
    },
    countryAt(lat, lon) {
      return countryAmong(withReach(list().networks))(lat, lon);
    },
    installRegion,
    buildFromCountryFile,
    installFile,
    async update(id) {
      const row = rows().find((r) => r.id === id);
      if (!row) throw notFound("That road network");
      if (row.regionId)
        return installRegion({
          regionId: row.regionId,
          keepExtract: row.extract.kept,
          ...(row.extract.locationId ? { locationId: row.extract.locationId } : {}),
        });
      if (!row.extract.locationId || !row.extract.relPath)
        throw badRequest("Outpost no longer knows which file this network was built from: install it again.");
      return {
        downloadId: null,
        ...(await installFile({
          locationId: row.extract.locationId,
          relPath: row.extract.relPath,
          name: row.name,
          country: row.country,
          replaces: row.id,
        })),
      };
    },
    async remove(id) {
      const row = rows().find((r) => r.id === id);
      if (!row) throw notFound("That road network");
      ctx.db.delete(roadNetworks).where(eq(roadNetworks.id, id)).run();
      forget();
      await fs.promises.rm(resolveInside(ctx.config.dataDir, row.relPath), { force: true });
      changed();
    },
    async crossings() {
      const g = await loadGraph();
      const out: RoadCrossingDto[] = [];
      const seen = new Set<string>();
      for (const c of g.crossings) {
        if (!c.sea || seen.has(c.key)) continue;
        seen.add(c.key);
        const ends = c.ends.slice(0, 2).map((node) => [g.lon[node]!, g.lat[node]!] as [number, number]);
        out.push({
          id: c.key,
          kind: c.kind,
          name: c.kind === "shuttle" ? "Eurotunnel Le Shuttle (Folkestone – Calais)" : c.name,
          operator: c.operator,
          durationS: c.durationS ?? Math.round(c.lengthM / (28 / 3.6)),
          durationSource: c.durationS !== null ? "tagged" : "assumed",
          lengthM: c.lengthM,
          ends: (ends.length === 2 ? ends : [ends[0] ?? [0, 0], ends[0] ?? [0, 0]]) as [[number, number], [number, number]],
          joined: g.crossings.filter((other) => other.key === c.key).some((other) => other.joined),
        });
      }
      return out.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, "en") : a.kind === "shuttle" ? -1 : 1));
    },
    async plan(request) {
      const points = await resolvePoints(request);
      const g = await loadGraph();
      const result = planRoute(g, points, {
        crossing: request.crossing ?? "any",
        units: request.units ?? "km",
        request,
        regionOf,
        countryAt: countryAmong(withReach(list().networks)),
        wholeCountry: (code) => withReach(list().networks).some((n) => n.available && n.whole && n.country === code),
      });
      touch();
      return result;
    },
    savedRoutes() {
      return ctx.db.select().from(roadRoutes).orderBy(desc(roadRoutes.updatedAt)).all().map(summaryOf);
    },
    savedRoute(id) {
      return savedDto(savedRow(id));
    },
    saveRoute({ name, route }) {
      // The same route saved twice (Save pressed again, or the same trip planned again and saved) is the one kept.
      const key = sameRouteKey(route);
      const kept = ctx.db
        .select()
        .from(roadRoutes)
        .all()
        .find((row) => {
          try {
            return sameRouteKey(row.route as unknown as SavedRouteResult) === key;
          } catch (error) {
            // A row this cannot read (kept before routes were checked, or changed by hand) is passed over, said once.
            if (!unreadableRoutes.has(row.id)) {
              unreadableRoutes.add(row.id);
              ctx.log.warn({ err: error, route: row.id }, "a saved route could not be read to compare with one being saved");
            }
            return false;
          }
        });
      if (kept) {
        // The same trip with its directions in other units (km, miles): kept once, in the units asked for now.
        const units = (value: SavedRouteResult) => value.request.units ?? "km";
        if (units(kept.route as unknown as SavedRouteResult) !== units(route)) {
          const now = Date.now();
          ctx.db
            .update(roadRoutes)
            .set({ route: route as unknown as Record<string, unknown>, updatedAt: now })
            .where(eq(roadRoutes.id, kept.id))
            .run();
          changed();
          return { ...savedDto(savedRow(kept.id)), alreadySaved: true };
        }
        return { ...savedDto(kept), alreadySaved: true };
      }
      const now = Date.now();
      const names = "mode" in route ? route.request.points.map((p) => p.name) : route.snapped.map((p) => p.input.name);
      const first = names[0]?.trim();
      const last = names.at(-1)?.trim();
      const row: RouteRow = {
        id: newId(),
        name,
        fromTo: first && last ? `${first} to ${last}` : "",
        distanceM: route.summary.distanceM,
        durationS: route.summary.durationS,
        route: route as unknown as Record<string, unknown>,
        createdAt: now,
        updatedAt: now,
      };
      ctx.db.insert(roadRoutes).values(row).run();
      changed();
      return savedDto(row);
    },
    renameRoute(id, name) {
      savedRow(id);
      ctx.db.update(roadRoutes).set({ name, updatedAt: Date.now() }).where(eq(roadRoutes.id, id)).run();
      changed();
      return savedDto(savedRow(id));
    },
    deleteRoute(id) {
      savedRow(id);
      ctx.db.delete(roadRoutes).where(eq(roadRoutes.id, id)).run();
      changed();
    },
    async eraseAll() {
      const saved = ctx.db.select().from(roadRoutes).all().length;
      const networks = rows();
      ctx.db.delete(roadRoutes).run();
      ctx.db.delete(roadNetworks).run();
      forget();
      for (const row of networks) await fs.promises.rm(resolveInside(ctx.config.dataDir, row.relPath), { force: true });
      changed();
      return saved;
    },
    recordNorthernIreland,
    recordReachIfNeeded,
    close: forget,
  };
}
