/**
 * The emergency plans' service: the plans of each household, with what their links point at now
 * (`resolved`), the use of a plan (its start and ticks), and what other modules ask of them. The
 * routes are in index.ts; see there for what a plan is.
 */
import {
  type EmergencyPlan,
  type EmergencyPlanInput,
  type EmergencyPlanResponse,
  type EmergencyPlanSummary,
  isArmoredMessage,
  PLAN_LIMITS,
  type PlanBody,
  type PlanHousehold,
  type PlanResolved,
  type PlanTickMerge,
  type PlanTickMergeResponse,
  type PlanUse,
} from "@outpost/shared";
import { asc, eq, inArray } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { AppError, conflict, notFound } from "../../core/errors.ts";
import { newId } from "../../core/ids.ts";
import type { Kept } from "../../core/personal.ts";
import { communicationPlans, documents, emergencyPlans, markers, notes, nuclearScenarios, powerPlans } from "../../db/schema.ts";

/** Every encrypted message anywhere in a plan's body (a step, a note, a person's details). */
function armoredIn(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value === "string") {
    if (isArmoredMessage(value)) found.add(value.trim());
  } else if (Array.isArray(value)) {
    for (const item of value) armoredIn(item, found);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) armoredIn(item, found);
  }
  return found;
}

export interface EmergencyPlansService {
  /** The current household's plans. A plan of another household is still answered by `get`, by its id. */
  list(): EmergencyPlanSummary[];
  get(id: string): EmergencyPlanResponse;
  /** A new plan, in the current household. At most `PLAN_LIMITS.plans` a household. */
  create(input: EmergencyPlanInput): EmergencyPlanResponse;
  /** Replaces the plan. Throws 409 `conflict` when `baseUpdatedAt` is older than the stored plan. */
  update(id: string, input: EmergencyPlanInput, baseUpdatedAt?: number): EmergencyPlanResponse;
  copy(id: string): EmergencyPlanResponse;
  remove(id: string): void;
  /** Marks a step done now, or not done. Starts the plan if it was not started. */
  tick(id: string, stepId: string, done: boolean): EmergencyPlanResponse;
  start(id: string): EmergencyPlanResponse;
  /** Ticks made on a phone out of reach, by the rule set out at `PlanTickMerge`. */
  mergeTicks(id: string, merge: PlanTickMerge, now?: number): PlanTickMergeResponse;
  /** Clears the ticks and the start, for next time. */
  reset(id: string): EmergencyPlanResponse;
  reviewed(id: string): EmergencyPlanResponse;
  opened(id: string): EmergencyPlanResponse;
  /** The person's own: counted for "what is stored", and erased with everything else. */
  kept: Kept<number>;
  /**
   * The name written for each person in every household's plans, plan by plan in the
   * order the plans were made. As stored: not every one need be a string. A plan whose
   * body cannot be read offers none, and the other plans still do. For the board and
   * the learners' list, which offer the household's names to choose from.
   */
  peopleNames(): unknown[];
  /** Each of a household's plans by id, with when it last changed: for telling whether something made from them is out of date. */
  changes(householdId: string): Array<{ id: string; updatedAt: number }>;
  /** Whether any plan, of any household, holds something encrypted. */
  anyEncrypted(): boolean;
  /** Every household's plans as they are stored, by name (`body` and `use` as their JSON text): for "Take everything out". */
  stored(): StoredPlan[];
}

/** A plan's row as "Take everything out" writes it. */
export interface StoredPlan {
  name: string;
  kind: string;
  kindText: string;
  emergencyNumber: string;
  reviewEveryDays: number | null;
  reviewedAt: number;
  body: string;
  use: string;
  createdAt: number;
  updatedAt: number;
  householdId: string;
}

const L = PLAN_LIMITS;
type Row = typeof emergencyPlans.$inferSelect;

export function createEmergencyPlansService(ctx: AppContext): EmergencyPlansService {
  const { db, sqlite } = ctx;
  const changed = (id?: string) => ctx.events.publish({ type: "emergency-plans.changed", id });

  const toPlan = (row: Row): EmergencyPlan => ({
    id: row.id,
    name: row.name,
    kind: row.kind as EmergencyPlan["kind"],
    kindText: row.kindText,
    templateId: row.templateId,
    emergencyNumber: row.emergencyNumber,
    reviewEveryDays: row.reviewEveryDays,
    body: row.body as unknown as PlanBody,
    use: row.use as unknown as PlanUse,
    reviewedAt: row.reviewedAt,
    openedAt: row.openedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });

  const rowOf = (id: string): Row => {
    const row = db.select().from(emergencyPlans).where(eq(emergencyPlans.id, id)).get();
    if (!row) throw notFound("The emergency plan");
    return row;
  };

  const existing = (table: string, ids: string[], extra = ""): Set<string> => {
    if (ids.length === 0) return new Set();
    const rows = sqlite.prepare(`SELECT id FROM ${table} WHERE id IN (${ids.map(() => "?").join(",")})${extra}`).all(...ids) as Array<{
      id: string;
    }>;
    return new Set(rows.map((row) => row.id));
  };

  const contactIdsOf = (body: PlanBody) => [
    ...new Set([...body.contacts, ...body.people].map((item) => item.contactId).filter((id): id is string => !!id)),
  ];
  const markerIdsOf = (body: PlanBody) => [
    ...new Set([
      ...body.places.map((place) => place.markerId).filter((id): id is string => !!id),
      ...body.links.filter((link) => link.kind === "place").map((link) => link.id),
    ]),
  ];

  function resolve(body: PlanBody): PlanResolved {
    const contacts: PlanResolved["contacts"] = {};
    for (const id of contactIdsOf(body)) {
      try {
        const contact = ctx.services.contacts.get(id);
        contacts[id] = { displayName: contact.displayName, phones: contact.phones, callsign: contact.callsign };
      } catch (error) {
        if (!(error instanceof AppError) || error.code !== "not_found") throw error;
        contacts[id] = null;
      }
    }
    const places: PlanResolved["places"] = {};
    const markerIds = markerIdsOf(body);
    for (const id of markerIds) places[id] = null;
    if (markerIds.length > 0) {
      for (const row of db
        .select({ id: markers.id, name: markers.name, lat: markers.lat, lon: markers.lon })
        .from(markers)
        .where(inArray(markers.id, markerIds))
        .all())
        places[row.id] = { name: row.name, lat: row.lat, lon: row.lon };
    }
    const one = (table: typeof communicationPlans | typeof powerPlans, id: string | null) => {
      if (!id) return undefined;
      const row = db.select({ id: table.id, name: table.name }).from(table).where(eq(table.id, id)).get();
      return row ?? null;
    };
    const titles = new Map<string, string>();
    const noteIds = body.links.filter((link) => link.kind === "note").map((link) => link.id);
    if (noteIds.length > 0)
      for (const row of db
        .select({ id: notes.id, title: notes.title, trashedAt: notes.trashedAt })
        .from(notes)
        .where(inArray(notes.id, noteIds))
        .all())
        if (row.trashedAt === null) titles.set(`note:${row.id}`, row.title || "Untitled");
    const documentIds = body.links.filter((link) => link.kind === "document").map((link) => link.id);
    if (documentIds.length > 0)
      for (const row of db
        .select({ id: documents.id, title: documents.title })
        .from(documents)
        .where(inArray(documents.id, documentIds))
        .all())
        titles.set(`document:${row.id}`, row.title);
    const scenarioIds = body.links.filter((link) => link.kind === "scenario").map((link) => link.id);
    if (scenarioIds.length > 0)
      for (const row of db
        .select({ id: nuclearScenarios.id, name: nuclearScenarios.name })
        .from(nuclearScenarios)
        .where(inArray(nuclearScenarios.id, scenarioIds))
        .all())
        titles.set(`scenario:${row.id}`, row.name);
    const links = body.links.map((link) => {
      if (link.kind === "place") {
        const place = places[link.id];
        return place ? { ...link, title: place.name, lat: place.lat, lon: place.lon } : { ...link, title: null };
      }
      return { ...link, title: titles.get(`${link.kind}:${link.id}`) ?? null };
    });
    return {
      contacts,
      places,
      commPlan: one(communicationPlans, body.comms.commPlanId),
      powerPlan: one(powerPlans, body.powerPlanId),
      links,
    };
  }

  /** The household a plan is for, by name, so that a copy on a phone says so. */
  const householdOf = (row: Row): PlanHousehold | undefined => {
    try {
      const { households } = ctx.services;
      return { id: row.householdId, name: households.get(row.householdId).name, several: households.list().length > 1 };
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== "not_found") throw error;
      return undefined;
    }
  };

  const answer = (row: Row): EmergencyPlanResponse => {
    const plan = toPlan(row);
    const household = householdOf(row);
    return { plan, resolved: resolve(plan.body), ...(household ? { household } : {}) };
  };

  /** A tick for a step no longer in the plan is let go. */
  const keptTicks = (use: PlanUse, body: PlanBody): PlanUse => {
    const ids = new Set(body.steps.map((step) => step.id));
    return { startedAt: use.startedAt, ticks: Object.fromEntries(Object.entries(use.ticks).filter(([id]) => ids.has(id))) };
  };

  const setUse = (id: string, use: PlanUse) => {
    // Ticking is not an edit of the plan: `updatedAt` stays as it was.
    db.update(emergencyPlans)
      .set({ use: use as unknown as Record<string, unknown> })
      .where(eq(emergencyPlans.id, id))
      .run();
    changed(id);
    return answer(rowOf(id));
  };

  const columns = (input: EmergencyPlanInput) => ({
    name: input.name,
    kind: input.kind,
    kindText: input.kindText,
    templateId: input.templateId,
    emergencyNumber: input.emergencyNumber,
    reviewEveryDays: input.reviewEveryDays,
    body: input.body as unknown as Record<string, unknown>,
  });

  const service: EmergencyPlansService = {
    list() {
      const rows = db
        .select()
        .from(emergencyPlans)
        .where(eq(emergencyPlans.householdId, ctx.services.households.currentId()))
        .orderBy(asc(emergencyPlans.name))
        .all()
        .map(toPlan);
      const contactIds = existing("contacts", [...new Set(rows.flatMap((plan) => contactIdsOf(plan.body)))]);
      const markerIds = existing("markers", [...new Set(rows.flatMap((plan) => markerIdsOf(plan.body)))]);
      return rows.map((plan) => ({
        id: plan.id,
        name: plan.name,
        kind: plan.kind,
        kindText: plan.kindText,
        templateId: plan.templateId,
        scenarios: plan.body.links.filter((link) => link.kind === "scenario").map((link) => link.id),
        steps: plan.body.steps.length,
        ticked: Object.keys(plan.use.ticks).length,
        startedAt: plan.use.startedAt,
        reviewedAt: plan.reviewedAt,
        reviewEveryDays: plan.reviewEveryDays,
        openedAt: plan.openedAt,
        missing:
          contactIdsOf(plan.body).filter((id) => !contactIds.has(id)).length +
          markerIdsOf(plan.body).filter((id) => !markerIds.has(id)).length,
        updatedAt: plan.updatedAt,
      }));
    },
    get: (id) => answer(rowOf(id)),
    create(input) {
      const householdId = ctx.services.households.currentId();
      // The limit is each household's (docs/development/households.md).
      const count = sqlite.prepare("SELECT count(*) FROM emergency_plans WHERE household_id = ?").pluck().get(householdId) as number;
      if (count >= L.plans) throw conflict(`A household keeps up to ${L.plans} emergency plans. Delete one to make another.`);
      const now = Date.now();
      const id = newId();
      ctx.services.households.ensure();
      db.insert(emergencyPlans)
        .values({
          id,
          householdId,
          ...columns(input),
          use: { startedAt: null, ticks: {} },
          reviewedAt: now,
          openedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      changed(id);
      return service.get(id);
    },
    update(id, input, baseUpdatedAt) {
      const row = rowOf(id);
      if (baseUpdatedAt !== undefined && row.updatedAt > baseUpdatedAt) {
        throw conflict(
          "This plan was changed somewhere else after you opened it, in another tab or on another device. Your changes were not saved over it; reload to see the newer version.",
          { current: { updatedAt: row.updatedAt, name: row.name } },
        );
      }
      const save = () => {
        db.update(emergencyPlans)
          .set({
            ...columns(input),
            use: keptTicks(toPlan(row).use, input.body) as unknown as Record<string, unknown>,
            // Always later than the version it replaces, so a base taken from it is never mistaken for it.
            updatedAt: Math.max(Date.now(), row.updatedAt + 1),
          })
          .where(eq(emergencyPlans.id, id))
          .run();
        // The index follows at once (search.ts), inside the erasing below when there is one.
        changed(id);
      };
      // A save that puts an encrypted message where there was none erases what was there before
      // from the database file and the search index, as encrypting a page or a medical sheet does.
      const before = armoredIn(toPlan(row).body);
      const encrypting = [...armoredIn(input.body)].some((text) => !before.has(text));
      if (encrypting) ctx.services.search.scrubbing(save);
      else save();
      return service.get(id);
    },
    copy(id) {
      const { plan } = service.get(id);
      // Into the current household, whichever household the plan copied is.
      return service.create({
        name: `${plan.name} (copy)`.slice(0, L.name),
        kind: plan.kind,
        kindText: plan.kindText,
        templateId: plan.templateId,
        emergencyNumber: plan.emergencyNumber,
        reviewEveryDays: plan.reviewEveryDays,
        body: plan.body,
      });
    },
    remove(id) {
      rowOf(id);
      db.delete(emergencyPlans).where(eq(emergencyPlans.id, id)).run();
      changed(id);
    },
    tick(id, stepId, done) {
      const plan = toPlan(rowOf(id));
      if (!plan.body.steps.some((step) => step.id === stepId)) throw notFound("That step");
      const ticks = { ...plan.use.ticks };
      if (done) ticks[stepId] = ticks[stepId] ?? Date.now();
      else delete ticks[stepId];
      return setUse(id, { startedAt: plan.use.startedAt ?? Date.now(), ticks });
    },
    mergeTicks(id, merge, now = Date.now()) {
      const plan = toPlan(rowOf(id));
      const steps = new Set(plan.body.steps.map((step) => step.id));
      // A phone's clock may run ahead; nothing is taken to have happened later than now.
      const at = (time: number) => Math.min(time, now);
      const reset = merge.knownStartedAt !== plan.use.startedAt && merge.knownStartedAt !== null;
      // After a reset, only what the phone did after the plan was started again counts (nothing, if it was not).
      const counts = (time: number) => !reset || (plan.use.startedAt !== null && at(time) >= plan.use.startedAt);
      const ticks = { ...plan.use.ticks };
      let applied = 0;
      let dropped = 0;
      for (const [stepId, time] of Object.entries(merge.unticks)) {
        if (steps.has(stepId) && counts(time) && ticks[stepId] === time) {
          delete ticks[stepId];
          applied += 1;
        } else dropped += 1;
      }
      let earliest: number | null = null;
      for (const [stepId, time] of Object.entries(merge.ticks)) {
        if (!steps.has(stepId) || !counts(time)) {
          dropped += 1;
          continue;
        }
        const when = at(time);
        ticks[stepId] = Math.min(ticks[stepId] ?? when, when);
        earliest = Math.min(earliest ?? when, when);
        applied += 1;
      }
      const startedAt =
        earliest === null ? plan.use.startedAt : plan.use.startedAt === null ? earliest : Math.min(plan.use.startedAt, earliest);
      return { ...setUse(id, { startedAt, ticks }), applied, dropped };
    },
    start(id) {
      const plan = toPlan(rowOf(id));
      if (plan.use.startedAt !== null) return answer(rowOf(id));
      return setUse(id, { startedAt: Date.now(), ticks: plan.use.ticks });
    },
    reset(id) {
      rowOf(id);
      return setUse(id, { startedAt: null, ticks: {} });
    },
    reviewed(id) {
      rowOf(id);
      db.update(emergencyPlans).set({ reviewedAt: Date.now() }).where(eq(emergencyPlans.id, id)).run();
      changed(id);
      return service.get(id);
    },
    opened(id) {
      rowOf(id);
      db.update(emergencyPlans).set({ openedAt: Date.now() }).where(eq(emergencyPlans.id, id)).run();
      return service.get(id);
    },
    kept: {
      count: () => (sqlite.prepare("SELECT count(*) AS n FROM emergency_plans").get() as { n: number }).n,
      eraseAll() {
        const had = service.kept.count();
        sqlite.prepare("DELETE FROM emergency_plans").run();
        changed();
        return had;
      },
    },
    peopleNames() {
      const names: unknown[] = [];
      for (const body of sqlite.prepare("SELECT body FROM emergency_plans ORDER BY created_at").pluck().all() as string[]) {
        try {
          const parsed = JSON.parse(body) as { people?: Array<{ name?: unknown }> };
          for (const person of parsed.people ?? []) names.push(person?.name);
        } catch {
          // A plan whose body cannot be read offers no names.
        }
      }
      return names;
    },
    changes: (householdId) =>
      sqlite
        .prepare("SELECT id, updated_at AS updatedAt FROM emergency_plans WHERE household_id = ? ORDER BY id")
        .all(householdId) as Array<{
        id: string;
        updatedAt: number;
      }>,
    anyEncrypted: () => Boolean(sqlite.prepare("SELECT 1 FROM emergency_plans WHERE instr(body, 'BEGIN PGP MESSAGE') > 0 LIMIT 1").get()),
    stored: () =>
      sqlite
        .prepare(
          `SELECT name, kind, kind_text AS kindText, emergency_number AS emergencyNumber, review_every_days AS reviewEveryDays,
            reviewed_at AS reviewedAt, body, use, created_at AS createdAt, updated_at AS updatedAt, household_id AS householdId
           FROM emergency_plans ORDER BY name`,
        )
        .all() as StoredPlan[],
  };
  return service;
}
