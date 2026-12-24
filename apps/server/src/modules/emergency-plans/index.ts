/**
 * Emergency plans, under Preparedness: a household's own plan for a power cut, a flood,
 * a storm or anything else, with its steps, people, places, supplies and links.
 *
 * The server keeps plans and answers each one with what its links point at now
 * (`resolved`): a linked contact's name and numbers, a saved place's position, the
 * titles of linked notes and documents. A contact or place deleted since is answered as
 * null and kept in the plan, so that the screen can say it is missing instead of
 * dropping it. Nothing is copied from Contacts or the map into the plan except the name
 * a linked thing had, which names it if it goes.
 *
 * A plan in use (`use`: when it was started, when each step was ticked) is changed by
 * routes of its own, so that ticking a step on one phone never undoes an edit made on
 * another, nor the other way round.
 *
 * Other modules use `ctx.services.emergencyPlans` (the nuclear workspace, later); see
 * docs/emergency-plans.md. A plan is a person's own data: counted and erased with the
 * rest by modules/manage, counted in the database's figures, and in every backup.
 */
import { type EmergencyPlansResponse, emergencyNumberFor, PLAN_KIND_IDS, PLAN_LIMITS, SUPPLY_CATEGORY_IDS } from "@outpost/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { forCurrentHousehold } from "../households/opened-for.ts";
import { indexPlans } from "./search.ts";
import { createEmergencyPlansService, type EmergencyPlansService } from "./service.ts";

declare module "../../core/context.ts" {
  interface Services {
    emergencyPlans: EmergencyPlansService;
  }
}

const L = PLAN_LIMITS;
const itemId = z.string().min(1).max(64);
const text = (max: number) => z.string().max(max).default("");
const origin = z.string().max(120).nullable().default(null);

const bodySchema = z
  .object({
    steps: z
      .array(
        z.object({
          id: itemId,
          phase: z.enum(["before", "during", "after"]),
          text: z.string().trim().min(1, "A step needs some words.").max(L.text),
          origin,
        }),
      )
      .max(L.steps)
      .default([]),
    people: z
      .array(
        z.object({
          id: itemId,
          name: z.string().max(L.short),
          remember: text(L.text),
          medical: text(L.text),
          contactId: z.string().max(64).nullable().default(null),
        }),
      )
      .max(L.people)
      .default([]),
    contacts: z
      .array(
        z.object({
          id: itemId,
          contactId: z.string().max(64).nullable().default(null),
          name: z.string().max(L.short),
          phone: text(L.short),
          note: text(L.text),
          outOfArea: z.boolean().default(false),
        }),
      )
      .max(L.contacts)
      .default([]),
    places: z
      .array(
        z.object({
          id: itemId,
          role: z.enum(["near", "away", "other"]),
          markerId: z.string().max(64).nullable().default(null),
          name: z.string().max(L.short),
          note: text(L.text),
        }),
      )
      .max(L.places)
      .default([]),
    comms: z
      .object({
        text: text(L.text * 4),
        commPlanId: z.string().max(64).nullable().default(null),
        frequency: text(L.short),
        schedule: text(L.short),
      })
      .default({ text: "", commPlanId: null, frequency: "", schedule: "" }),
    days: z.number().int().min(1, "Plan for at least one day.").max(3650).nullable().default(null),
    supplies: z
      .array(
        z.object({
          id: itemId,
          name: z.string().trim().min(1, "Say what the supply is.").max(L.short),
          quantity: z.number().finite().min(0).max(L.quantity).nullable().default(null),
          unit: text(40),
          perPerson: z.boolean().default(false),
          perDay: z.boolean().default(false),
          category: z.enum(SUPPLY_CATEGORY_IDS).nullable().default(null),
          origin,
        }),
      )
      .max(L.supplies)
      .default([]),
    powerPlanId: z.string().max(64).nullable().default(null),
    where: z
      .array(z.object({ id: itemId, what: z.string().max(L.short), where: text(L.text), origin }))
      .max(L.where)
      .default([]),
    notes: text(L.notes),
    links: z
      .array(z.object({ kind: z.enum(["note", "document", "place", "scenario"]), id: z.string().min(1).max(64) }))
      .max(L.links)
      .default([]),
  })
  .strict();

/** The version a change was made from (`EmergencyPlanUpdate`); the rest of the body is the plan. */
const baseSchema = z.object({ baseUpdatedAt: z.number().optional() }).passthrough();

const planSchema = z
  .object({
    name: z.string().trim().min(1, "Give the plan a name.").max(L.name),
    kind: z.enum(PLAN_KIND_IDS),
    kindText: text(L.kindText),
    templateId: z.string().max(64).nullable().default(null),
    emergencyNumber: z
      .string()
      .trim()
      .max(20)
      // Empty where it is not known: the plan asks for the household's own, never a guess.
      // Left out: Home's country's number on a new plan (`numberHere`), the plan's own on a change.
      .optional(),
    reviewEveryDays: z.number().int().min(7, "Ask for a review no more often than once a week.").max(3650).nullable().default(180),
    body: bodySchema,
  })
  .strict()
  .superRefine((plan, check) => {
    // Ids within a list identify a step for its tick: two the same would tick together.
    const lists: Array<[string, Array<{ id: string }>]> = [
      ["steps", plan.body.steps],
      ["people", plan.body.people],
      ["contacts", plan.body.contacts],
      ["places", plan.body.places],
      ["supplies", plan.body.supplies],
      ["where", plan.body.where],
    ];
    for (const [name, list] of lists) {
      if (new Set(list.map((item) => item.id)).size !== list.length)
        check.addIssue({ code: "custom", message: `Two entries in the plan's ${name} have the same id.`, path: ["body", name] });
    }
  });

const idParams = z.object({ id: z.string().min(1).max(64) });

export async function registerEmergencyPlans(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const service = createEmergencyPlansService(ctx);
  ctx.services.emergencyPlans = service;
  // The steps, people, places and supplies of each plan: all of it goes with "erase everything", a household's plans with its household.
  ctx.personal.register({
    key: "emergency-plans",
    count: () => ({ emergencyPlans: service.kept.count() }),
    eraseAll: () => ({ emergencyPlans: service.kept.eraseAll() }),
    household: { rows: [{ table: "emergency_plans", holds: "emergencyPlans" }], events: ["emergency-plans.changed"] },
  });
  // Found by search, the current household's only (search.ts).
  ctx.onClose.push(indexPlans(ctx, () => service.list()));

  const id = (request: { params: unknown }) => idParams.parse(request.params).id;
  app.get(
    "/api/emergency-plans",
    async (): Promise<EmergencyPlansResponse> => ({
      householdId: ctx.services.households.currentId(),
      plans: service.list(),
    }),
  );
  /**
   * The number for a new plan that names none: the one listed for the current
   * household's country (its override, else the country its home is in), else none. The
   * screen offers its own first choice too; this is for anything that asks without one.
   */
  const numberHere = () => emergencyNumberFor(ctx.services.households.country()) ?? "";
  // A new plan is the current household's, so it names the household it was opened for (households/opened-for.ts).
  app.post("/api/emergency-plans", async (request) => {
    const plan = planSchema.parse(forCurrentHousehold(ctx, request));
    return service.create({ ...plan, emergencyNumber: plan.emergencyNumber ?? numberHere() });
  });
  app.get("/api/emergency-plans/:id", async (request) => service.get(id(request)));
  app.put("/api/emergency-plans/:id", async (request) => {
    const { baseUpdatedAt, ...given } = baseSchema.parse(request.body);
    const plan = planSchema.parse(given);
    const emergencyNumber = plan.emergencyNumber ?? service.get(id(request)).plan.emergencyNumber;
    return service.update(id(request), { ...plan, emergencyNumber }, baseUpdatedAt);
  });
  app.delete("/api/emergency-plans/:id", async (request) => {
    service.remove(id(request));
    return { ok: true };
  });
  // The copy goes into the current household: it names the one the screen showed as current (`?household=`).
  app.post("/api/emergency-plans/:id/copy", async (request) => {
    forCurrentHousehold(ctx, request);
    return service.copy(id(request));
  });
  app.post("/api/emergency-plans/:id/ticks", async (request) => {
    const { stepId, done } = z.object({ stepId: itemId, done: z.boolean() }).strict().parse(request.body);
    return service.tick(id(request), stepId, done);
  });
  const tickTimes = z.record(itemId, z.number().int().nonnegative()).refine((value) => Object.keys(value).length <= PLAN_LIMITS.steps, {
    message: "Too many ticks.",
  });
  app.post("/api/emergency-plans/:id/ticks/merge", async (request) =>
    service.mergeTicks(
      id(request),
      z
        .object({ knownStartedAt: z.number().int().nonnegative().nullable(), ticks: tickTimes, unticks: tickTimes })
        .strict()
        .parse(request.body),
    ),
  );
  app.post("/api/emergency-plans/:id/start", async (request) => service.start(id(request)));
  app.post("/api/emergency-plans/:id/reset", async (request) => service.reset(id(request)));
  app.post("/api/emergency-plans/:id/reviewed", async (request) => service.reviewed(id(request)));
  /** Recorded by a press (opening the plan), never by a GET: a GET changes nothing. */
  app.post("/api/emergency-plans/:id/opened", async (request) => service.opened(id(request)));
}
