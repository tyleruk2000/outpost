/**
 * Streets for routes: the optional streets service (Valhalla) for door-to-door drives,
 * walking and cycling routes and reachable areas, beside Outpost's own main-roads router.
 * See docs/development/street-routes.md for the API and shapes.
 *
 * Without the service (most installations) every route here says so plainly, except a
 * drive's reachable areas, which come from Outpost's own main roads instead.
 */
import type {
  MapDataItem,
  RoadDistanceUnit,
  RoadRoutePoint,
  StreetDirections,
  StreetsReachMode,
  StreetsReachRequest,
  StreetsReachResult,
  StreetsRouteHills,
  StreetsRouteRequest,
  StreetsRouteResult,
  StreetsStatusResponse,
  StreetsTileset,
} from "@outpost/shared";
import { STREETS_REACH_MAX_AREAS, STREETS_REACH_MINUTES, type StreetsBuildRequest, type StreetsBuildResponse } from "@outpost/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import type { Parsed } from "../../core/contract.ts";
import { AppError, badRequest } from "../../core/errors.ts";
import { markers } from "../../db/schema.ts";
import { countryOf } from "../layers/countries.ts";
import { OSM_CREDIT } from "../maps/route-finder/sources.ts";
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
import { mainRoadsReach } from "./main-roads-reach.ts";
import { ferryWarnings, streetDirections } from "./narrative.ts";
import { featuresFromMainRoads, MAIN_ROADS_NOTE, reachNote, reachSettings, streetsReach } from "./reach.ts";
import { createStreetsTiles, OLD_FOR_HILLS, STREETS_BUILD_JOB, type StreetsBuildPayload, type StreetsTiles } from "./tiles.ts";

export interface StreetsService {
  connection: StreetsConnection;
  tiles: StreetsTiles;
  status(): Promise<StreetsStatusResponse>;
  route(request: StreetsRouteRequest, signal?: AbortSignal): Promise<StreetsRouteResult>;
  reach(request: StreetsReachRequest, signal?: AbortSignal): Promise<StreetsReachResult>;
  /** The "Streets for routes" rows of Map data, per country; none when the add-on is not installed. */
  mapDataItems(): Array<{ country: string | null; item: MapDataItem }>;
}

declare module "../../core/context.ts" {
  interface Services {
    streets: StreetsService;
  }
}

const lat = z.number().finite().min(-90).max(90);
const lon = z.number().finite().min(-180).max(180);
const pointName = z.string().trim().max(120).optional();
const pointSchema = z.union([z.object({ lat, lon, name: pointName }), z.object({ placeId: z.string().min(1).max(40), name: pointName })]);
const regionId = z.string().regex(/^[a-z0-9/-]{1,80}$/);

export const streetsRouteSchema = z.object({
  points: z.array(pointSchema).min(2, "Give a start and an end.").max(12, "Twelve points at most: a start, ten via points and an end."),
  mode: z.enum(["drive-door", "walk", "cycle"]),
  units: z.enum(["km", "miles"]).default("km"),
  crossing: z
    .union([z.literal("any"), z.literal("eurotunnel"), z.string().regex(/^way\/\d{1,15}$/, "Choose a crossing from the list.")])
    .default("any"),
});
/** "15, 30, 60, 90 or 120 minutes", "30 minutes, or 1, 2, 4, 6 or 8 hours": the times a way can be asked for. */
export function reachChoices(mode: StreetsReachMode): string {
  const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} or ${items.at(-1)}` : (items[0] ?? ""));
  const times: readonly number[] = STREETS_REACH_MINUTES[mode];
  const minutes = times.filter((m) => m < 60 || m % 60 !== 0);
  const hours = times.filter((m) => m >= 60 && m % 60 === 0);
  if (minutes.some((m) => m > 60) || hours.length === 0) return `${list(times.map(String))} minutes`;
  return `${minutes.length > 0 ? `${list(minutes.map(String))} minutes, or ` : ""}${list(hours.map((m) => String(m / 60)))} hours`;
}

export const streetsReachSchema = z
  .object({
    point: pointSchema,
    mode: z.enum(["drive", "walk", "cycle"]),
    minutes: z
      .array(z.number().int().positive().max(1440))
      .min(1, "Choose a time.")
      .max(STREETS_REACH_MAX_AREAS, `Choose up to ${STREETS_REACH_MAX_AREAS} times.`)
      .transform((m) => [...new Set(m)].sort((a, b) => a - b)),
    source: z.enum(["auto", "main-roads"]).default("auto"),
  })
  .superRefine((value, check) => {
    const allowed: readonly number[] = STREETS_REACH_MINUTES[value.mode];
    if (value.minutes.some((m) => !allowed.includes(m)))
      check.addIssue({
        // Said as a sentence of its own, without the field's name before it.
        code: "custom",
        message: `${value.mode === "walk" ? "On foot" : value.mode === "cycle" ? "By bicycle" : "By car"}, choose ${reachChoices(value.mode)}.`,
      });
  });
const CONTROL = /\p{Cc}/u;
const buildSchema = z.union([
  z
    .object({
      regions: z.array(regionId).min(1, "Choose at least one place.").max(12),
      workLocationId: z.string().min(1).max(100).optional(),
    })
    .strict(),
  z
    .object({
      import: z.object({
        locationId: z.string().min(1).max(100),
        // A line break or other control character goes no further: the request the streets service reads names them.
        relPath: z
          .string()
          .min(1)
          .max(1000)
          .refine(
            (value) => !CONTROL.test(value),
            "That file's name has a line break or another control character in it. Rename it first.",
          ),
        name: z
          .string()
          .trim()
          .max(120)
          .refine((value) => !CONTROL.test(value), "A name cannot have a line break or another control character in it.")
          .optional(),
      }),
    })
    .strict(),
]);
const estimateSchema = z
  .object({
    regions: z.array(regionId).max(12),
    coming: z
      .array(
        z.object({
          regionId,
          name: z.string().trim().min(1).max(120),
          country: z.string().length(2).nullable(),
          bytes: z.number().int().min(0),
        }),
      )
      .max(12)
      .optional(),
  })
  .refine((value) => value.regions.length + (value.coming?.length ?? 0) > 0, "Choose at least one place.");

const countryName = (code: string) => countryOf(code)?.name ?? code;
const VALHALLA_CREDIT = "routed by Valhalla (MIT licence)";

/**
 * What the time of a walk or a ride allows for. With terrain, hills are counted (hills.ts); without, it says so plainly.
 */
export function hillsWarning(mode: "walk" | "cycle", hills: StreetsRouteHills | null, terrainInstalled: boolean): string {
  const pace = mode === "walk" ? "a steady walking pace" : "a steady cycling pace";
  if (!hills)
    return terrainInstalled
      ? `No terrain is installed along this route, so hills aren't counted: the time is at ${pace} on the flat, with no stops.`
      : `No terrain on this Outpost, so hills aren't counted: the time is at ${pace} on the flat, with no stops.`;
  const how =
    mode === "walk"
      ? "The time counts the hills over the installed terrain (Tobler's hiking function), but no stops or rests."
      : "The time counts the hills over the installed terrain, but no stops.";
  return hills.coverage === "partial" ? `${how} Terrain runs out along part of the way; there it is timed as on the flat.` : how;
}

/**
 * The same, as a ride's time is said where the streets were built with heights and the streets service's own time
 * counts the hills; then how the way itself was chosen: with the hills in mind (streets built with heights), or as
 * on the flat although terrain is installed along it (built before the terrain was added: building again adds them).
 */
export function hillsWarnings(
  mode: "walk" | "cycle",
  hills: StreetsRouteHills | null,
  terrainInstalled: boolean,
  builtWithHills: boolean,
): string[] {
  const servicesTime = builtWithHills && VALHALLA_TIMES_HILLS[mode];
  const time = servicesTime
    ? `The time counts the hills, from the heights walking and cycling were built with, but no stops${mode === "walk" ? " or rests" : ""}.`
    : hillsWarning(mode, hills, terrainInstalled);
  if (builtWithHills) return [time, "The way was chosen with the hills in mind: a gentler way is taken where it costs little."];
  if (hills)
    return [
      time,
      "The way itself was chosen as if the ground were flat: hills are not in the walking and cycling built here. Build it again on Offline maps to have them.",
    ];
  return [time];
}

/** Whether hills are in the streets in use, and what to do where they are not: one sentence for Offline maps. */
export function hillsBuildNote(tileset: StreetsTileset, terrainNow: boolean, oldService = false): string {
  if (tileset.hills) {
    const from = tileset.hills.terrain.length === 1 ? `“${tileset.hills.terrain[0]}”` : "the installed hills and heights";
    return `Hills are in this build: walks and rides prefer gentler ways, from the heights of ${from} when it was built.`;
  }
  const flat = "Hills are not in this build: walks and rides are chosen as if the ground were flat.";
  if (terrainNow && oldService)
    return `${flat} Hills and heights are installed now, but ${OLD_FOR_HILLS}, then build walking and cycling again, to have them.`;
  return terrainNow
    ? `${flat} Hills and heights are installed now: build walking and cycling again to have them.`
    : `${flat} Add hills and heights for the place, then build walking and cycling again, to have them.`;
}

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
    const roadsInstalled = (ctx.services.roads?.list().networks.length ?? 0) > 0;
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

/** Fires when the browser that asked has gone away, so the question to the streets service is dropped too. */
function goneSignal(reply: FastifyReply): AbortSignal {
  const controller = new AbortController();
  reply.raw.once("close", () => {
    if (!reply.raw.writableFinished) controller.abort();
  });
  return controller.signal;
}

export async function registerStreets(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const service = createStreetsService(ctx);
  ctx.services.streets = service;
  ctx.jobs.register<StreetsBuildPayload>(STREETS_BUILD_JOB, {
    // A queue of its own: a build holds it for up to an hour, and nothing else waits behind it.
    queue: "streets",
    access: "anyone",
    run: ({ job, payload, signal, progress }) => service.tiles.runJob({ jobId: job.id, payload, signal, progress }),
    onSettled: (job) => service.tiles.settled(job),
    beforeResume: (job) => service.tiles.beforeResume(job),
  });

  app.get("/api/streets/status", async () => service.status());
  app.post("/api/streets/route", async (request, reply) => service.route(streetsRouteSchema.parse(request.body), goneSignal(reply)));
  app.post("/api/streets/reach", async (request, reply) => service.reach(streetsReachSchema.parse(request.body), goneSignal(reply)));
  app.post("/api/streets/tiles/estimate", async (request) => {
    const body = estimateSchema.parse(request.body);
    return service.tiles.estimateWithHills(body.regions, body.coming);
  });
  /** Build streets from kept country files, or bring in a set built elsewhere: a task either way. */
  app.post("/api/streets/tiles", async (request): Promise<StreetsBuildResponse> => {
    const body: Parsed<typeof buildSchema, StreetsBuildRequest> = buildSchema.parse(request.body);
    if ("import" in body) return { ...service.tiles.importFile(body.import), estimate: null };
    return service.tiles.build({ regions: body.regions, ...(body.workLocationId ? { workLocationId: body.workLocationId } : {}) });
  });
  /** Takes a build that failed off Offline maps; it stays under Downloads and tasks. */
  app.post("/api/streets/builds/:id/dismiss", async (request) => {
    const { id } = z.object({ id: z.string().min(1).max(40) }).parse(request.params);
    service.tiles.dismiss(id);
    return { ok: true };
  });
  app.delete("/api/streets/tiles", async () => {
    await service.tiles.remove();
    return { ok: true };
  });
}
