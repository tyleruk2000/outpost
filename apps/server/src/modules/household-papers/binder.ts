/**
 * The household binder: the printables a household chose, made into one PDF in the
 * browser. It is part of the household book now, and no new binder is recorded: the screen
 * that made one is gone, and so is the route that recorded it. What stays is the record of
 * the last one a household made (which parts, how many pages, and when the newest thing in
 * it had changed), kept readable because the book shows it as its stand-in until that
 * household makes its first book (`book.ts`, `fromBinder`), out of date wherever the
 * binder on the shelf is older than what is in it.
 *
 * A part's "changed" time is the newest change among the things it is made from. A
 * thing deleted leaves no time behind, so a binder also records what each part was made
 * from (`fingerprints.ts`) and is out of date when that has changed, a deletion included.
 * A binder recorded before fingerprints were kept is compared by its time alone.
 *
 * Each household has its own record, keyed by its id; every call is for the current one.
 */
import { type BinderMade, type BinderPart, type BinderStatus, staleParts } from "@outpost/shared";
import { eq } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { householdBinder } from "../../db/schema.ts";
import type { Fingerprints } from "./fingerprints.ts";

export interface BinderService {
  status(): BinderStatus;
  count(): number;
  eraseAll(): number;
}

export function createBinderService(
  ctx: AppContext,
  times: { medical(): number | null; comms(): number | null },
  fingerprints: Fingerprints,
  changed: () => void,
): BinderService {
  const { db, sqlite } = ctx;
  const rowId = () => ctx.services.households.currentId();
  const newest = (sql: string, ...params: unknown[]): number | null => {
    try {
      return (sqlite.prepare(sql).get(...params) as { at: number | null } | undefined)?.at ?? null;
    } catch {
      return null;
    }
  };
  /** When the newest of a household's emergency plans last changed. */
  const plansChangedAt = (household: string): number | null => {
    try {
      const times = ctx.services.emergencyPlans.changes(household).map((plan) => plan.updatedAt);
      return times.length > 0 ? Math.max(...times) : null;
    } catch {
      return null;
    }
  };
  const max = (...values: Array<number | null>) => {
    const known = values.filter((value): value is number => value !== null);
    return known.length > 0 ? Math.max(...known) : null;
  };

  function changedAt(): Record<BinderPart, number | null> {
    const household = rowId();
    const plans = plansChangedAt(household);
    const contacts = newest("SELECT max(updated_at) AS at FROM contacts WHERE is_emergency = 1");
    const places = newest("SELECT max(updated_at) AS at FROM markers");
    const medical = times.medical();
    const comms = times.comms();
    return {
      plans,
      contacts,
      comms: max(comms, comms === null ? null : newest("SELECT max(updated_at) AS at FROM contacts")),
      "grab-cards": max(medical, contacts, plans, places),
      medical,
      frequencies: comms,
      places,
      supplies: max(
        newest("SELECT max(stock_changed_at) AS at FROM supply_household WHERE id = ?", household),
        newest("SELECT max(updated_at) AS at FROM supply_household WHERE id = ?", household),
        newest("SELECT max(updated_at) AS at FROM supply_items WHERE household_id = ?", household),
      ),
    };
  }

  const read = (): BinderMade | null => {
    const row = db.select().from(householdBinder).where(eq(householdBinder.id, rowId())).get();
    if (!row) return null;
    return {
      parts: row.parts as BinderPart[],
      contentAt: row.contentAt,
      madeAt: row.madeAt,
      pages: row.pages,
      fingerprints: (row.fingerprints as Record<BinderPart, string> | null) ?? null,
    };
  };

  const service: BinderService = {
    status() {
      const made = read();
      const at = changedAt();
      const now = fingerprints.binder();
      return { householdId: rowId(), made, changedAt: at, fingerprints: now, stale: staleParts(made, at, now) };
    },
    /** Records kept, in every household. */
    count: () => db.select({ id: householdBinder.id }).from(householdBinder).all().length,
    eraseAll() {
      const had = service.count();
      db.delete(householdBinder).run();
      changed();
      return had;
    },
  };
  return service;
}
