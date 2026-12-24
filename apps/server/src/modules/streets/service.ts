/**
 * The streets service: door-to-door drives, walks, rides and reachable areas over the streets service (Valhalla),
 * a drive's reachable areas over Outpost's own main roads without it, and the "Streets for routes" rows of Map data.
 * The routes are in index.ts.
 */
import type {
  MapDataItem,
  RoadDistanceUnit,
  RoadRoutePoint,
  StreetDirections,
  StreetsReachRequest,
  StreetsReachResult,
  StreetsRouteRequest,
  StreetsRouteResult,
  StreetsStatusResponse,
  StreetsTileset,
} from "@outpost/shared";
import { STREETS_REACH_MINUTES } from "@outpost/shared";
import { eq } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest } from "../../core/errors.ts";
import { countryOf } from "../../core/geo/countries.ts";
import { OSM_CREDIT } from "../../core/geo/route-sources.ts";
import { markers } from "../../db/schema.ts";
import { countryLookup, roadCredit } from "../roads/plan.ts";
import {
  createStreetsClient,
  decodePolyline6,
  NO_STREETS_NEAR,
  type RouteReply,
  type StreetsClient,
  VALHALLA_TIMES_HILLS,
  ValhallaRefusal,
} from "./client.ts";
import { createStreetsConnection, type StreetsConnection } from "./connection.ts";
import { doorToDoor, type Point } from "./door-to-door.ts";
import { type HillsMode, retime } from "./hills.ts";
import { hillsBuildNote, hillsWarnings } from "./hills-words.ts";
import { mainRoadsReach } from "./main-roads-reach.ts";
import { ferryWarnings, streetDirections } from "./narrative.ts";
import { featuresFromMainRoads, MAIN_ROADS_NOTE, reachNote, reachSettings, streetsReach } from "./reach.ts";
import { createStreetsTiles, type StreetsBuildPayload, type StreetsTiles } from "./tiles.ts";

export interface StreetsService {
  connection: StreetsConnection;
  tiles: StreetsTiles;
  status(): Promise<StreetsStatusResponse>;
  route(request: StreetsRouteRequest, signal?: AbortSignal): Promise<StreetsRouteResult>;
  reach(request: StreetsReachRequest, signal?: AbortSignal): Promise<StreetsReachResult>;
  /** The "Streets for routes" rows of Map data, per country; none when the add-on is not installed. */
  mapDataItems(): Array<{ country: string | null; item: MapDataItem }>;
}

const countryName = (code: string) => countryOf(code)?.name ?? code;
const VALHALLA_CREDIT = "routed by Valhalla (MIT licence)";

function streetsCredit(tileset: StreetsTileset | null): string {
  const when = tileset?.dataDate ? ` as of ${tileset.dataDate}` : "";
  return `Streets ${OSM_CREDIT.attribution}, ${OSM_CREDIT.license}${when}, from Geofabrik's extracts; ${VALHALLA_CREDIT}.`;
}

export function createStreetsService(ctx: AppContext): StreetsService {
  const connection = createStreetsConnection({ url: ctx.config.valhalla.url, dir: ctx.config.valhalla.dir });
  const client: StreetsClient = createStreetsClient(() => connection.baseUrl);
  const tiles = createStreetsTiles(ctx, connection);

  function resolvePoints(points: RoadRoutePoint[]): Point[] {
    return points.map((point, index) => {
      if ("placeId" in point) {
        const marker = ctx.db.select().from(markers).where(eq(markers.id, point.placeId)).get();
        if (!marker) throw badRequest(`Point ${index + 1} is a saved place that is no longer there.`);
        return { lat: marker.lat, lon: marker.lon, name: point.name ?? marker.name };
      }
      return { lat: point.lat, lon: point.lon, name: point.name?.trim() || null };
    });
  }

  /** Streets must be ready to answer; otherwise what to do, in plain words. */
  async function assertReady(what: string): Promise<StreetsTileset> {
    const { state, message } = await connection.describe();
    if (state === "ready") return tiles.tileset()!;
    if (state === "not-installed")
      throw new AppError(
        "unsupported",
        `${what} needs streets for routes, an optional add-on this installation does not have. ${message ?? ""}`.trim(),
      );
    throw new AppError(state === "not-answering" ? "offline" : "bad_request", message ?? "Streets for routes are not ready.");
  }

  /** "Streets are not installed for France": a point in a country the streets do not cover. */
  function assertCovered(points: Point[], tileset: StreetsTileset) {
    if (tileset.countries.length === 0) return;
    for (const point of points) {
      const code = countryLookup(point.lat, point.lon, null);
      if (code && !tileset.countries.includes(code))
        throw badRequest(`Walking and cycling is not added for ${countryName(code)}. Add it under Offline maps.`);
    }
  }

  function outsideWords(point: Point, tileset: StreetsTileset): string {
    const code = countryLookup(point.lat, point.lon, null);
    if (code && tileset.countries.length > 0 && !tileset.countries.includes(code))
      return `Streets are not installed for ${countryName(code)}.`;
    return `There are no streets near ${point.name ? `“${point.name}”` : "that point"} in the streets built (${tileset.name}).`;
  }

  /** Valhalla's refusals in words. */
  function refusal(error: unknown, points: Point[], tileset: StreetsTileset): never {
    if (error instanceof ValhallaRefusal) {
      if (error.code !== null && NO_STREETS_NEAR.has(error.code)) {
        const outside = points.find(
          (p) => countryLookup(p.lat, p.lon, null) && !tileset.countries.includes(countryLookup(p.lat, p.lon, null)!),
        );
        throw badRequest(
          outside || tileset.countries.length === 0
            ? outsideWords(outside ?? points[0]!, tileset)
            : `One of the points is away from every street in the streets built (${tileset.name}). Move it onto a street or path.`,
        );
      }
      if (error.code === 442 || error.code === 443)
        throw badRequest("No way joins these points on the streets built (a river, a motorway on foot, or a one-way street between them).");
      if (error.code === 154 || error.code === 155)
        throw badRequest("That is too far for this way of travelling. Choose points nearer together, or drive.");
      // 151, "Exceeded max time": a streets service started from an image older than this Outpost, which stops at 2 hours.
      if (error.code === 151)
        throw badRequest(
          "The streets service on this device is older than Outpost and stops at 2 hours. Choose 2 hours or less, or rebuild and restart the streets service (see Help).",
        );
      throw new AppError("upstream", `The streets service could not plan this: ${error.message}`);
    }
    throw error;
  }

  async function status(): Promise<StreetsStatusResponse> {
    const { state, message } = await connection.describe();
    const installed = state !== "not-installed";
    const ready = state === "ready";
    const roadsInstalled = ctx.services.roads.list().networks.length > 0;
    const tileset = installed ? tiles.tileset() : null;
    return {
      state,
      installed,
      message,
      tileset: tileset ? { ...tileset, hillsNote: hillsBuildNote(tileset, tiles.terrainForCurrent(), !tiles.canHeights()) } : null,
      build: installed ? tiles.buildState() : null,
      modes: {
        driveDoor: ready,
        walk: ready,
        cycle: ready,
        reach: { drive: ready ? "streets" : roadsInstalled ? "main-roads" : null, walk: ready, cycle: ready },
      },
      countryFiles: installed ? tiles.countryFiles() : [],
      reachMinutes: STREETS_REACH_MINUTES,
    };
  }

  /** A walk or a ride re-timed over the installed terrain (hills.ts); as it came, with null hills, where none covers it. */
  async function hillsFor(mode: HillsMode, flat: StreetDirections, reply: RouteReply, timed: boolean) {
    const maps = ctx.services.maps;
    const line: Array<[number, number]> = [];
    for (const leg of reply.trip.legs) {
      const shape = decodePolyline6(leg.shape);
      line.push(...(line.length > 0 ? shape.slice(1) : shape));
    }
    const start = line[0];
    const terrains = maps.tiles.regions().filter((region) => region.tileType === "terrain" && region.status === "installed");
    const terrain =
      terrains.find(
        (region) =>
          start &&
          start[0] >= region.bounds[0] &&
          start[0] <= region.bounds[2] &&
          start[1] >= region.bounds[1] &&
          start[1] <= region.bounds[3],
      ) ?? terrains[0];
    if (!terrain || !maps.tiles.sources().sources.terrain) return { directions: flat, hills: null, terrainInstalled: false };
    const retimed = await retime(flat, line, (positions, step) => maps.elevation.sample(positions, step), mode, terrain.name, timed);
    return { ...retimed, terrainInstalled: true };
  }

  async function route(request: StreetsRouteRequest, signal?: AbortSignal): Promise<StreetsRouteResult> {
    const words = request.mode === "walk" ? "A walking route" : request.mode === "cycle" ? "A cycling route" : "A door-to-door route";
    const tileset = await assertReady(words);
    const points = resolvePoints(request.points);
    const units: RoadDistanceUnit = request.units ?? "km";
    const plannedAt = Date.now();
    const lines = (coordinates: Array<[number, number]>) => (coordinates.length >= 2 ? [coordinates] : []);

    if (request.mode === "walk" || request.mode === "cycle") {
      assertCovered(points, tileset);
      const costing = request.mode === "walk" ? "pedestrian" : "bicycle";
      // Streets built with heights: the way is chosen with the hills in mind.
      const builtWithHills = Boolean(tileset.hills);
      let reply: Awaited<ReturnType<StreetsClient["route"]>>;
      try {
        reply = await client.route({ points, costing, ...(builtWithHills ? { hills: true } : {}), ...(signal ? { signal } : {}) });
      } catch (error) {
        refusal(error, points, tileset);
      }
      const flat = streetDirections(reply, { units, costing, viaNames: points.slice(1, -1).map((p) => p.name) });
      // The line is kept and its times are put right over the installed terrain, unless the streets were built with
      // heights and the service's own time counts them already (a ride): then only the hills along it are read.
      const timed = !(builtWithHills && VALHALLA_TIMES_HILLS[request.mode]);
      const found = await hillsFor(request.mode, flat, reply, timed);
      const { directions: streets, terrainInstalled } = found;
      const hills = found.hills ? { ...found.hills, chosenWithHills: builtWithHills } : null;
      return {
        mode: request.mode,
        spine: null,
        road: null,
        start: null,
        end: null,
        streets,
        summary: { distanceM: streets.distanceM, durationS: streets.durationS },
        geometry: { type: "MultiLineString", coordinates: lines(streets.geometry.coordinates) },
        warnings: [
          ...ferryWarnings([streets], request.mode === "walk" ? "This walk" : "This ride", units),
          ...hillsWarnings(request.mode, hills, terrainInstalled, builtWithHills),
        ],
        hills,
        credit: streetsCredit(tileset),
        request,
        plannedAt,
      };
    }

    // Door to door: the start and the end must be in the streets; via points are the road route's.
    assertCovered([points[0]!], tileset);
    const parts = await doorToDoor({
      points,
      units,
      crossing: request.crossing ?? "any",
      client,
      plan: () => ctx.services.roads.plan({ points: request.points, crossing: request.crossing ?? "any", units }),
      endProblem: (error, point) => {
        if (error instanceof ValhallaRefusal && error.code !== null && NO_STREETS_NEAR.has(error.code)) return outsideWords(point, tileset);
        if (error instanceof ValhallaRefusal) return `The streets service could not plan this end: ${error.message}.`;
        throw error;
      },
      ...(signal ? { signal } : {}),
    }).catch((error) => refusal(error, points, tileset));
    const geometry: Array<Array<[number, number]>> = [
      ...lines(parts.start?.geometry.coordinates ?? []),
      ...(parts.road?.geometry.coordinates ?? []),
      ...lines(parts.end?.geometry.coordinates ?? []),
      ...lines(parts.streets?.geometry.coordinates ?? []),
    ];
    const distanceM =
      (parts.road?.summary.distanceM ?? 0) + (parts.start?.distanceM ?? 0) + (parts.end?.distanceM ?? 0) + (parts.streets?.distanceM ?? 0);
    const durationS =
      (parts.road?.summary.durationS ?? 0) + (parts.start?.durationS ?? 0) + (parts.end?.durationS ?? 0) + (parts.streets?.durationS ?? 0);
    return {
      mode: "drive-door",
      spine: parts.spine,
      road: parts.road,
      start: parts.start,
      end: parts.end,
      streets: parts.streets,
      summary: { distanceM, durationS },
      geometry: { type: "MultiLineString", coordinates: geometry },
      warnings: [...ferryWarnings([parts.start, parts.end, parts.streets], "This drive", units), ...parts.warnings],
      credit: parts.road ? `${parts.road.credit.line} ${streetsCredit(tileset)}` : streetsCredit(tileset),
      request,
      plannedAt,
    };
  }

  async function reach(request: StreetsReachRequest, signal?: AbortSignal): Promise<StreetsReachResult> {
    const [point] = resolvePoints([request.point]);
    const minutes = [...new Set(request.minutes)].sort((a, b) => a - b);
    const described = await connection.describe();
    const ready = described.state === "ready";
    const where = { lat: point!.lat, lon: point!.lon, name: point!.name };
    if (request.source !== "main-roads" && ready) {
      const tileset = tiles.tileset()!;
      assertCovered([point!], tileset);
      let features: Awaited<ReturnType<typeof streetsReach>>;
      try {
        features = await streetsReach(client, {
          point: point!,
          mode: request.mode,
          minutes,
          ...(tileset.hills ? { hills: true } : {}),
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        refusal(error, [point!], tileset);
      }
      const settings = reachSettings(request.mode, minutes);
      return {
        mode: request.mode,
        source: "streets",
        label: "Streets",
        note: reachNote(request.mode, minutes.at(-1)!, Boolean(tileset.hills)),
        point: where,
        areas: { type: "FeatureCollection", features },
        settings: { denoise: settings.denoise, generalizeM: settings.generalizeM, gridM: null },
        credit: streetsCredit(tileset),
        madeAt: Date.now(),
      };
    }
    // Walking and cycling built, but the service down or its status unreadable: say that, not "add it".
    if (request.mode !== "drive" && (described.state === "not-answering" || described.state === "problem"))
      throw new AppError(
        described.state === "not-answering" ? "offline" : "bad_request",
        described.message ?? "Streets for routes are not ready.",
      );
    if (request.mode !== "drive")
      throw new AppError(
        ready ? "bad_request" : "unsupported",
        `Areas reachable ${request.mode === "walk" ? "on foot" : "by bicycle"} need walking and cycling${connection.installed() ? ": add it for the place under Offline maps." : ", an optional add-on this installation does not have."} The walking reach on the map works over open ground without them.`,
      );
    const graph = await ctx.services.roads.loadGraph();
    const code = countryLookup(point!.lat, point!.lon, null);
    const missing = code ? [{ code, name: countryName(code), regionId: null }] : [];
    if (graph.networks.length === 0)
      throw badRequest(
        code
          ? `${countryName(code)} has no roads yet. Add roads for ${countryName(code)} to see how far a drive reaches.`
          : "No roads for routes are kept on this device yet. Add roads for the country to see how far a drive reaches.",
        { missing, far: [], reason: "empty" },
      );
    const found = mainRoadsReach(graph, point!, minutes);
    if (!found) {
      const installed = new Set(graph.networks.map((n) => n.country));
      throw code && !installed.has(code)
        ? badRequest(`${countryName(code)} has no roads yet. Add roads for ${countryName(code)} to see how far a drive reaches.`, {
            missing,
            far: [],
            reason: "point",
          })
        : badRequest(`There is no main road within 40 km of that point in the roads kept${code ? ` for ${countryName(code)}` : ""}.`);
    }
    const note =
      found.join.distanceM > 5_000
        ? `${MAIN_ROADS_NOTE} The nearest main road is ${Math.round(found.join.distanceM / 1000)} km away.`
        : MAIN_ROADS_NOTE;
    return {
      mode: "drive",
      source: "main-roads",
      label: "Main roads only",
      note,
      point: where,
      areas: { type: "FeatureCollection", features: featuresFromMainRoads(found) },
      settings: { denoise: null, generalizeM: null, gridM: found.gridM },
      credit: roadCredit(graph.networks).line,
      madeAt: Date.now(),
    };
  }

  function mapDataItems(): Array<{ country: string | null; item: MapDataItem }> {
    if (!connection.installed()) return [];
    const base = (key: string, title: string): MapDataItem => ({
      key,
      kind: "streets",
      title,
      state: "ready",
      sizeBytes: null,
      locationId: null,
      locationName: null,
      dataDate: null,
      progress: null,
      reason: null,
      ahead: null,
      count: null,
      layers: [],
      regionId: null,
      collectionId: null,
      networkId: null,
      packId: null,
      downloadId: null,
      taskId: null,
    });
    const out: Array<{ country: string | null; item: MapDataItem }> = [];
    const tileset = tiles.tileset();
    if (tileset) {
      const said = connection.status();
      const countries = tileset.countries.length > 0 ? tileset.countries : [null];
      for (const country of countries) {
        const regions = tileset.regions.filter((r) => (r.country ?? null) === country);
        out.push({
          country,
          item: {
            ...base("streets:current", `Streets for routes: ${tileset.name}`),
            state: said?.state === "building" ? "processing" : "ready",
            sizeBytes: tileset.sizeBytes,
            note: hillsBuildNote(tileset, tiles.terrainForCurrent(), !tiles.canHeights()),
            locationName: "Streets for routes",
            dataDate:
              regions
                .map((r) => r.dataDate)
                .filter(Boolean)
                .sort()
                .at(-1) ?? tileset.dataDate,
            regionId: regions[0]?.regionId ?? null,
          },
        });
      }
    }
    // The builds under way and waiting, each its own task: the first is the one the service is on.
    const build = tiles.buildState();
    const queue = tiles.queue();
    const front = queue[0];
    const regionsOf = (payload: StreetsBuildPayload) =>
      payload.regions?.length
        ? payload.regions.map((r) => ({ regionId: r.regionId, country: r.country }))
        : (payload.requested ?? []).map((r) => ({
            regionId: r.regionId,
            country: r.country ?? tiles.countryFiles().find((f) => f.regionId === r.regionId)?.country ?? null,
          }));
    for (const job of queue) {
      const payload = (job.payload ?? {}) as StreetsBuildPayload;
      const places = regionsOf(payload);
      const countries = [...new Set(places.map((r) => r.country))];
      const inFront = job.id === front?.id;
      for (const country of countries.length > 0 ? countries : [null]) {
        out.push({
          country,
          item: {
            ...base(`task:${job.id}:streets`, `Streets for routes: ${payload.name ?? "building"}`),
            state: inFront && build?.state === "building" ? "processing" : "waiting",
            progress: {
              current: inFront ? job.progressCurrent : 0,
              total: inFront ? job.progressTotal : null,
              unit: null,
              message: inFront
                ? (build?.message ?? build?.stageLabel ?? job.progressMessage)
                : `Starts once the walking and cycling build under way (${(front!.payload as StreetsBuildPayload).name ?? front!.title}) has finished.`,
              step: inFront ? (build?.step ?? null) : null,
            },
            regionId: places.find((r) => r.country === country)?.regionId ?? null,
            taskId: job.id,
          },
        });
      }
    }
    const failed = queue.length === 0 ? tiles.lastFailure() : null;
    if (failed) {
      const payload = (failed.payload ?? {}) as StreetsBuildPayload;
      const places = regionsOf(payload);
      const countries = [...new Set(places.map((r) => r.country))];
      for (const country of countries.length > 0 ? countries : [null]) {
        out.push({
          country,
          item: {
            ...base(`task:${failed.id}:streets`, `Streets for routes: ${payload.name ?? "the last build"}`),
            state: "failed",
            reason: failed.error ?? "The streets could not be built. The streets in use are as they were.",
            regionId: places.find((r) => r.country === country)?.regionId ?? null,
            taskId: failed.id,
          },
        });
      }
    }
    return out;
  }

  return { connection, tiles, status, route, reach, mapDataItems };
}
