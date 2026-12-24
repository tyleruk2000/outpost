/**
 * Streets for routes: the optional streets service (Valhalla) for door-to-door drives,
 * walking and cycling routes and reachable areas, beside Outpost's own main-roads router.
 * See docs/development/street-routes.md for the API and shapes.
 *
 * Without the service (most installations) every route here says so plainly, except a
 * drive's reachable areas, which come from Outpost's own main roads instead.
 */
import type { StreetsReachMode } from "@outpost/shared";
import { STREETS_REACH_MAX_AREAS, STREETS_REACH_MINUTES, type StreetsBuildRequest, type StreetsBuildResponse } from "@outpost/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import type { Parsed } from "../../core/contract.ts";
import { goneSignal } from "../../core/request-gone.ts";
import { createStreetsService, type StreetsService } from "./service.ts";
import { STREETS_BUILD_JOB, type StreetsBuildPayload } from "./tiles.ts";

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
