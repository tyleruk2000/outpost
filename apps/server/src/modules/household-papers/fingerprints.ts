/**
 * What the binder and the book are made from, each as one short fingerprint: a hash of
 * every row of what a part reads, as it stands. Recorded when a binder or book is made
 * and compared with the fingerprint now, it changes with any change at all, a deletion
 * included, which a "newest change" time cannot show.
 *
 * The binder and the book are dated by content, so what is hashed is each row's id and
 * the time it last changed, not things that are not content. Each is for the current
 * household: its plans, sheets, plan for keeping in touch, people and supplies.
 */
import crypto from "node:crypto";
import type { BinderPart } from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { MEDICAL_SHEETS_OF_HOUSEHOLD, medicalSheetsParams } from "./medical.ts";

export type SourceId =
  | "plans"
  | "emergencyContacts"
  | "contacts"
  | "places"
  | "medical"
  | "comms"
  | "people"
  | "supplies"
  | "radioPlans"
  | "repeaters"
  | "maps"
  | "savedRoutes";

/** Which household a fingerprint is for: its id, and the first household's (which keeps the sheets of nobody's household). */
interface Scope {
  household: string;
  first: string;
}

/**
 * A query and its parameters for one household; or, for a table that another module
 * keeps to itself, the rows from that module, each as the query would have given it
 * (the same names in the same order, so that the fingerprint is the same).
 */
type Query = (scope: Scope, ctx: AppContext) => [string, ...unknown[]] | { rows: Iterable<unknown> };

// Each row's id and when it was last changed: a change, an addition or a deletion each changes the hash. What is
// not content (a plan's ticks, when the shopping list was last worked out) is left out, so it does not call a binder old.
// What is kept for each household is read for the one asked about; contacts and places are everyone's. With one
// household the rows (and so the fingerprints) are what they were before there were several.
const SOURCES: Record<SourceId, Query[]> = {
  plans: [
    ({ household }, ctx) => ({
      rows: ctx.services.emergencyPlans.changes(household).map((plan) => ({ id: plan.id, updated_at: plan.updatedAt })),
    }),
  ],
  emergencyContacts: [() => ["SELECT id, updated_at FROM contacts WHERE is_emergency = 1 ORDER BY id"]],
  contacts: [() => ["SELECT id, updated_at FROM contacts ORDER BY id"]],
  places: [() => ["SELECT id, updated_at FROM markers ORDER BY id"]],
  medical: [
    ({ household, first }) => [
      `SELECT id, updated_at FROM medical_sheets WHERE ${MEDICAL_SHEETS_OF_HOUSEHOLD} ORDER BY id`,
      ...medicalSheetsParams(household, first),
    ],
  ],
  comms: [({ household }) => ["SELECT id, updated_at FROM comms_plans WHERE id = ? ORDER BY id", household]],
  // Radio plans are everyone's; a matrix worked out again changes the plan's result key.
  radioPlans: [() => ["SELECT id, updated_at, result_key FROM communication_plans ORDER BY id"]],
  // Repeaters are everyone's, and a list can hold tens of thousands: their count and the sum and latest of the times
  // they changed stand in for the rows (a change, an addition or a deletion each moves one), with each list's own row.
  repeaters: [
    () => ["SELECT count(*) AS n, max(updated_at) AS latest, sum(updated_at) AS total FROM repeaters"],
    () => ["SELECT id, updated_at, data_date FROM repeater_lists ORDER BY id"],
  ],
  // The offline maps and terrain installed (everyone's): each region's collection, its kind and when it was installed
  // and built. Whether its drive is connected now is not content: a drive taken out and put back does not call a book old.
  maps: [
    (_scope, ctx) => ({
      rows: ctx.services.maps.tiles
        .regions()
        .map((region) => ({ id: region.id, type: region.tileType, installed_at: region.installedAt, build: region.sourceBuild }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.type < b.type ? -1 : a.type > b.type ? 1 : 0)),
    }),
  ],
  // Routes saved under Maps › Routes are everyone's; a journey's page draws one that runs from home to the place.
  savedRoutes: [() => ["SELECT id, updated_at FROM road_routes ORDER BY id"]],
  people: [
    ({ household }) => [
      "SELECT id, updated_at FROM supply_members WHERE id IN (SELECT person_id FROM household_people WHERE household_id = ?) ORDER BY id",
      household,
    ],
  ],
  supplies: [
    ({ household }) => ["SELECT id, updated_at, stock_changed_at FROM supply_household WHERE id = ? ORDER BY id", household],
    ({ household }) => ["SELECT id, updated_at FROM supply_items WHERE household_id = ? ORDER BY id", household],
  ],
};

/** Which sources each part of the binder is made from. */
export const BINDER_SOURCES: Record<BinderPart, SourceId[]> = {
  plans: ["plans"],
  contacts: ["emergencyContacts"],
  comms: ["comms", "contacts", "people"],
  "grab-cards": ["medical", "emergencyContacts", "contacts", "plans", "places", "comms", "people"],
  medical: ["medical", "people", "contacts"],
  frequencies: ["comms"],
  places: ["places", "plans"],
  supplies: ["supplies", "people"],
};

export interface Fingerprints {
  /** One fingerprint for each source named, in the order given, for the current household. */
  of(sources: readonly SourceId[]): string;
  binder(): Record<BinderPart, string>;
}

export function createFingerprints(ctx: AppContext): Fingerprints {
  const scope = (): Scope => ({ household: ctx.services.households.currentId(), first: ctx.services.households.first().id });
  const hashOf = (source: SourceId, hash: crypto.Hash, at: Scope) => {
    hash.update(`${source}\n`);
    for (const query of SOURCES[source]) {
      try {
        const asked = query(at, ctx);
        const rows = Array.isArray(asked) ? ctx.sqlite.prepare(asked[0]).iterate(...asked.slice(1)) : asked.rows;
        for (const row of rows) hash.update(`${JSON.stringify(row)}\n`);
      } catch {
        // A table this build does not have reads as empty.
      }
    }
  };
  const of = (sources: readonly SourceId[]) => {
    const hash = crypto.createHash("sha256");
    const at = scope();
    for (const source of sources) hashOf(source, hash, at);
    return hash.digest("base64url").slice(0, 22);
  };
  return {
    of,
    binder: () =>
      Object.fromEntries(Object.entries(BINDER_SOURCES).map(([part, sources]) => [part, of(sources)])) as Record<BinderPart, string>,
  };
}
