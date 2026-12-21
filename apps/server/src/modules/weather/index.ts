/**
 * Weather and hazards, under Preparedness: forecasts, severe-weather warnings, flood
 * warnings and river levels, and climate and sunshine averages, fetched when a person
 * presses a button and kept on this server so that every device on the network sees the
 * same copy, with its age; and the person's own barometer readings.
 *
 * Two routes make outbound requests, and both are `POST`, so only Outpost's own pages
 * can cause them (`core/guard.ts`): `POST /api/weather/update` (the "Update now" button,
 * and the page itself when a person has ticked "also update when I open this screen"),
 * and `POST /api/weather/river-readings` (a station's own view, on a press). The hosts are in `sources.ts`; what is sent is in docs/security.md.
 *
 * `GET /api/weather/home-warnings` is for other screens (the scenario planner): the
 * warnings in force for the home place when they were last fetched. It fetches nothing.
 */
import {
  DEFAULT_RIVER_KM,
  HEIGHT_RANGE,
  type HomeWarningsResponse,
  inReadingsRange,
  isJpPrefectureCode,
  MET_OFFICE_REGION_IDS,
  nationalServiceOf,
  PRESSURE_UNITS,
  type ReadingsClearResult,
  type ReadingsRange,
  type ReadingsResponse,
  RIVER_DISTANCES_KM,
  type StationReadings,
  UPDATE_KINDS,
  type UpdateResponse,
  WEATHER_LIMITS,
  type WeatherPlacesImportResult,
  type WeatherResponse,
  WIND_POINTS,
} from "@outpost/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { contentDisposition } from "../../core/content-disposition.ts";
import type { AppContext } from "../../core/context.ts";
import { badRequest } from "../../core/errors.ts";
import { createHttpClient } from "../../core/http.ts";
import { isTimeZone, writeReadingsCsv } from "./csv.ts";
import { PLACES_FILE_MAX_BYTES, readPlacesFile } from "./places-file.ts";
import { createWeatherService, type WeatherService } from "./service.ts";
import { createSourceFetcher, WEATHER_SOURCES } from "./sources.ts";

declare module "../../core/context.ts" {
  interface Services {
    weather: WeatherService;
  }
}

/** Fires when the browser that asked has gone away, so the requests to the publishers are dropped too. */
function goneSignal(reply: FastifyReply): AbortSignal {
  const controller = new AbortController();
  reply.raw.once("close", () => {
    if (!reply.raw.writableFinished) controller.abort();
  });
  return controller.signal;
}

const idParams = z.object({ id: z.string().min(1).max(64) });
const region = z.enum(MET_OFFICE_REGION_IDS).nullable();
const placeSchema = z
  .object({
    markerId: z.string().min(1).max(64).optional(),
    name: z.string().max(WEATHER_LIMITS.name).optional(),
    lat: z.number().finite().min(-90).max(90).optional(),
    lon: z.number().finite().min(-180).max(180).optional(),
    region: region.optional(),
  })
  .strict()
  .refine((input) => input.markerId !== undefined || (input.lat !== undefined && input.lon !== undefined), {
    message: "Choose a saved place, or give a latitude and longitude.",
  });
const placePatch = z.object({ name: z.string().max(WEATHER_LIMITS.name).optional(), region: region.optional() }).strict();
const updateSchema = z
  .object({
    kinds: z.array(z.enum(UPDATE_KINDS)).min(1).max(UPDATE_KINDS.length),
    placeIds: z.array(z.string().min(1).max(64)).max(WEATHER_LIMITS.places).optional(),
  })
  .strict();
const height = z
  .number()
  .finite()
  .min(HEIGHT_RANGE.min, `The height must be at least ${HEIGHT_RANGE.min} m.`)
  .max(HEIGHT_RANGE.max, `The height must be at most ${HEIGHT_RANGE.max} m.`);
const readingSchema = z
  .object({
    takenAt: z
      .number()
      .int()
      .min(Date.UTC(1900, 0, 1))
      .refine((value) => value <= Date.now() + 10 * 60_000, "The time is in the future."),
    value: z.number().finite().gt(0, "Give the pressure the barometer shows.").max(2000),
    unit: z.enum(PRESSURE_UNITS),
    heightM: height,
    note: z.string().max(WEATHER_LIMITS.note).default(""),
    windFrom: z.enum(WIND_POINTS).nullable().default(null),
  })
  .strict();
const importSchema = z
  .object({
    text: z.string().max(WEATHER_LIMITS.csvBytes),
    unit: z.enum(PRESSURE_UNITS),
    heightM: height,
    zone: z.string().max(80).refine(isTimeZone, "That is not a time zone."),
    apply: z.boolean().default(false),
  })
  .strict();

const moment = z
  .number()
  .int()
  .min(0)
  .max(Date.UTC(3000, 0, 1));
const rangeSchema = z.discriminatedUnion("range", [
  z.object({ range: z.literal("all") }).strict(),
  z.object({ range: z.literal("before"), before: moment }).strict(),
  z
    .object({ range: z.literal("between"), from: moment, to: moment })
    .strict()
    .refine((input) => input.from < input.to, "The first day must be before the last."),
]);
const clearSchema = z
  .object({
    range: rangeSchema,
    /** How many the person was told would go; nothing is removed if the range holds another number now. */
    expected: z.number().int().min(0).optional(),
  })
  .strict();
const queryMoment = z.coerce.number().pipe(moment);
const rangeOfQuery = z
  .object({ before: queryMoment.optional(), from: queryMoment.optional(), to: queryMoment.optional() })
  .strict()
  .transform((query, check): ReadingsRange => {
    if (query.before !== undefined && query.from === undefined && query.to === undefined) return { range: "before", before: query.before };
    if (query.before === undefined && query.from !== undefined && query.to !== undefined) {
      if (query.from >= query.to) check.addIssue({ code: "custom", message: "The first day must be before the last." });
      return { range: "between", from: query.from, to: query.to };
    }
    if (query.before === undefined && query.from === undefined && query.to === undefined) return { range: "all" };
    check.addIssue({ code: "custom", message: "Give before, or from and to, or neither." });
    return z.NEVER;
  });

export async function registerWeather(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const http = createHttpClient({ allowPrivate: ctx.config.allowPrivateDownloads });
  ctx.onClose.push(() => http.close());
  const riversKm = (): number => {
    const chosen = ctx.services.settings.get("weather.riversKm");
    return (RIVER_DISTANCES_KM as readonly number[]).includes(chosen) ? chosen : DEFAULT_RIVER_KM;
  };
  const alertCountry = (): string | null => ctx.services.settings.get("weather.alertCountry") || null;
  /** The current household's id, or null when the households service is not there (some tests). */
  const householdId = (): string | null => {
    try {
      return ctx.services.households.current().id;
    } catch {
      return null;
    }
  };
  const jmaPrefecture = (): string | null => {
    const id = householdId();
    return id ? (ctx.services.settings.get("weather.jmaPrefectures")[id] ?? null) : null;
  };
  const service = createWeatherService(ctx, createSourceFetcher(http, { standIn: ctx.config.weatherStandIn }), {
    riversKm,
    alertCountry,
    jmaPrefecture,
  });
  ctx.services.weather = service;

  app.get(
    "/api/weather",
    async (): Promise<WeatherResponse> => ({
      places: service.places(),
      kept: service.kept(),
      sources: Object.values(WEATHER_SOURCES),
      updateOnOpen: ctx.services.settings.get("weather.updateOnOpen"),
      riversKm: riversKm(),
      alerts: service.alertsPlan(),
      now: Date.now(),
    }),
  );

  app.post("/api/weather/places", async (request) => ({ place: service.addPlace(placeSchema.parse(request.body)) }));
  /**
   * A file of places (weather-places.geojson from an export, or any GeoJSON file of named
   * points) added to the list. A place already in it, the same name at the same position,
   * is passed over; so is any for which the list has no room. Nothing in the list changes.
   */
  app.post("/api/weather/places/import", async (request): Promise<WeatherPlacesImportResult> => {
    const { text } = z
      .object({ text: z.string().min(1, "That file is empty.").max(PLACES_FILE_MAX_BYTES, "That file is larger than 1 MB.") })
      .strict()
      .parse(request.body);
    const { places, notPoints } = readPlacesFile(text);
    if (places.length === 0) throw badRequest("That file has no points in it to keep forecasts for.");
    const same = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
      Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;
    const markers = ctx.services.maps.annotations.listMarkers();
    const result: WeatherPlacesImportResult = { added: [], already: 0, noRoom: 0, notPoints };
    for (const candidate of places) {
      const now = service.places();
      if (now.some((place) => place.name === candidate.name && same(place, candidate))) {
        result.already += 1;
        continue;
      }
      if (now.length >= WEATHER_LIMITS.places) {
        result.noRoom += 1;
        continue;
      }
      // A saved place at the very same position, named the same and not in the list yet, is taken as the one it came from.
      const marker = markers.find(
        (each) =>
          (each.name || "Saved place") === candidate.name && same(each, candidate) && !now.some((place) => place.markerId === each.id),
      );
      result.added.push(
        service.addPlace(
          marker
            ? { markerId: marker.id, region: candidate.region }
            : { name: candidate.name, lat: candidate.lat, lon: candidate.lon, region: candidate.region },
        ),
      );
    }
    return result;
  });
  app.patch("/api/weather/places/:id", async (request) => ({
    place: service.updatePlace(idParams.parse(request.params).id, placePatch.parse(request.body)),
  }));
  app.delete("/api/weather/places/:id", async (request) => {
    service.removePlace(idParams.parse(request.params).id);
    return { ok: true };
  });

  /** The one route that contacts the publishers. */
  app.post("/api/weather/update", async (request, reply): Promise<UpdateResponse> => {
    return { outcomes: await service.update(updateSchema.parse(request.body), goneSignal(reply)) };
  });

  /** A station's last few days of readings, from its own view: the other route that contacts a publisher. */
  app.post("/api/weather/river-readings", async (request, reply): Promise<{ readings: StationReadings }> => {
    const input = z
      .object({ placeId: z.string().min(1).max(64), stationId: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/) })
      .strict()
      .parse(request.body);
    return { readings: await service.stationReadings(input, goneSignal(reply)) };
  });

  app.delete("/api/weather/kept/:id", async (request) => {
    service.removeCopy(idParams.parse(request.params).id);
    return { ok: true };
  });

  app.put("/api/weather/options", async (request) => {
    const input = z
      .object({
        updateOnOpen: z.boolean().optional(),
        riversKm: z
          .number()
          .refine((km) => (RIVER_DISTANCES_KM as readonly number[]).includes(km), `Choose ${RIVER_DISTANCES_KM.join(", ")} km.`)
          .optional(),
        /** The country national warnings are fetched for instead of Home's; "" goes back to Home's. */
        alertCountry: z
          .string()
          .refine((code) => code === "" || nationalServiceOf(code) !== null, "Outpost fetches no national warnings for that country.")
          .optional(),
        /** The prefecture the current household is in, for JMA's offices; "" forgets it. */
        jmaPrefecture: z
          .string()
          .refine((code) => code === "" || isJpPrefectureCode(code), "That is not one of Japan's prefectures.")
          .optional(),
      })
      .strict()
      .parse(request.body);
    if (input.alertCountry !== undefined) ctx.services.settings.update({ "weather.alertCountry": input.alertCountry });
    const id = householdId();
    if (input.jmaPrefecture !== undefined && id) {
      const { [id]: _was, ...others } = ctx.services.settings.get("weather.jmaPrefectures");
      ctx.services.settings.update({ "weather.jmaPrefectures": input.jmaPrefecture ? { ...others, [id]: input.jmaPrefecture } : others });
    }
    if (input.updateOnOpen !== undefined) ctx.services.settings.update({ "weather.updateOnOpen": input.updateOnOpen });
    if (input.riversKm !== undefined) ctx.services.settings.update({ "weather.riversKm": input.riversKm });
    ctx.events.publish({ type: "weather.changed" });
    return { updateOnOpen: ctx.services.settings.get("weather.updateOnOpen"), riversKm: riversKm(), alertCountry: alertCountry() };
  });

  /** For the scenario planner: what was in force for the home place when last fetched. Fetches nothing. */
  app.get("/api/weather/home-warnings", async (): Promise<HomeWarningsResponse> => service.homeWarnings());

  // ── The barometer ──

  app.get("/api/weather/readings", async (): Promise<ReadingsResponse> => ({ readings: service.readings() }));
  app.post("/api/weather/readings", async (request) => ({ reading: service.addReading(readingSchema.parse(request.body)) }));
  app.delete("/api/weather/readings/:id", async (request) => {
    service.removeReading(idParams.parse(request.params).id);
    return { ok: true };
  });
  /** Removes many readings at once: all, those before a moment, or those between two. Nothing else is touched. */
  app.post("/api/weather/readings/clear", async (request): Promise<ReadingsClearResult> => {
    const input = clearSchema.parse(request.body);
    return service.clearReadings(input.range, input.expected);
  });
  /** The readings in a range as a CSV file that "Bring in a CSV file" reads back. Changes nothing. */
  app.get("/api/weather/readings/export", async (request, reply) => {
    const range = rangeOfQuery.parse(request.query);
    const chosen = service.readings().filter((reading) => inReadingsRange(reading.takenAt, range));
    const day = (at: number) => new Date(at).toISOString().slice(0, 10);
    const name =
      chosen.length === 0
        ? "barometer-readings.csv"
        : `barometer-readings-${day(chosen[0]!.takenAt)}-to-${day(chosen.at(-1)!.takenAt)}.csv`;
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", contentDisposition("attachment", name))
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "sandbox; default-src 'none'")
      .send(writeReadingsCsv(chosen));
  });
  /** Reads a file of readings; with `apply`, keeps the ones not already kept. */
  app.post("/api/weather/readings/import", async (request) => {
    const input = importSchema.parse(request.body);
    return service.importReadings(input.text, input);
  });
}
