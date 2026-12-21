/**
 * What each module keeps of a person's own: one registration per module, read by "erase
 * everything" (modules/manage) and by removing a household (modules/households), so that
 * neither has to name the modules. See docs/development/households.md.
 *
 * A module registers while it registers itself (`ctx.personal.register({ ... })`), and
 * says three things: how much it keeps, how to erase all of it, and, when it keeps
 * things for one household, which tables those are in.
 */
import type { CleanupPlan, CleanupResult, HouseholdHolds, ServerEventType } from "@outpost/shared";

/**
 * A module's own count of what it keeps, and erasing all of it (across every household).
 * `eraseAll` answers what went. `Erased` is for a module whose erasing has to wait.
 */
export interface Kept<T, Erased = T> {
  count(): T;
  eraseAll(): Erased;
}

/** Fields of the plan's `personal` (packages/shared/src/manage.ts): what would be erased. */
export type PersonalCounted = Partial<NonNullable<CleanupPlan["personal"]>>;
/** Fields of the result's `personal`: what was erased. */
export type PersonalErased = Partial<NonNullable<CleanupResult["personal"]>>;

/** What a module keeps for one household, which goes when that household is removed. */
export interface PersonalHousehold {
  /**
   * Tables with a `household_id` column whose rows belong to one household, each with the
   * field of "what goes with it" (`HouseholdHolds`) that counts its rows.
   */
  rows?: ReadonlyArray<{ table: string; holds: keyof HouseholdHolds }>;
  /** One-row tables keyed by the household's id (the row's `id`). Counted together as `papers`. */
  singletons?: readonly string[];
  /** Published once a household has been removed, so that open screens read again. */
  events?: readonly ServerEventType[];
}

export interface PersonalEntry {
  /** The module's name. Each may register once. */
  key: string;
  /** What it keeps, as fields of the plan's `personal`. Left out by a module whose things are counted elsewhere or not at all. */
  count?(): PersonalCounted;
  /**
   * Erases all of it and answers what went, as fields of the result's `personal`.
   * `failed` is for one thing that could not be erased: the rest still goes, and the
   * person is told.
   */
  eraseAll(failed: (title: string, reason: string) => void): PersonalErased | Promise<PersonalErased>;
  household?: PersonalHousehold;
}

export interface PersonalRegistry {
  register(entry: PersonalEntry): void;
  /** Every registration, in the order the modules registered. */
  entries(): readonly PersonalEntry[];
}

export function createPersonalRegistry(): PersonalRegistry {
  const entries: PersonalEntry[] = [];
  return {
    register(entry) {
      if (entries.some((existing) => existing.key === entry.key)) throw new Error(`"${entry.key}" has registered what it keeps twice.`);
      entries.push(entry);
    },
    entries: () => entries,
  };
}

/**
 * Adds one module's figures to the whole. A number met twice is summed (saved road
 * routes are counted with the routes drawn on the map); anything else is taken as it is.
 */
export function addPersonal<T extends object>(into: T, part: Partial<T>): T {
  const whole = into as Record<string, unknown>;
  for (const [field, value] of Object.entries(part)) {
    const had = whole[field];
    whole[field] = typeof had === "number" && typeof value === "number" ? had + value : value;
  }
  return into;
}
