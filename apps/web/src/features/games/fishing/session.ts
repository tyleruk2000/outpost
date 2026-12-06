/**
 * A fishing session is one visit to one place, at a pace chosen on arrival, until "Pack up" or
 * another place. Beside the catch log (log.ts), the game keeps on this device only:
 *
 * - **Past visits** (`VISITS_KEY`): each visit's place and its number, its pace, when it began and
 *   ended, and what was caught on it (each fish's kind and size). At most `MOST_VISITS`, the
 *   oldest dropped first; one can be removed, or all reset. Two tabs never write a whole copy
 *   over each other: each change is made to the list as stored at that moment (`VisitStore`),
 *   and a reset starts a new epoch that a change made before it cannot undo, as with the log.
 * - **The visit in progress** (`SESSION_KEY`), only while it lasts: its rods, their tackle and
 *   their rounds with the drawn bite times, and when they were last brought up to date, so that a
 *   wait survives the tab hidden, the phone locked and a reload. Packing up clears it.
 * - **Preferences** (`PREFS_KEY`): calm mode, and the pace chosen last, offered first next time.
 *
 * Everything read back is checked field by field: a damaged visit or rod is left out, and anything
 * that cannot be read at all is nothing kept.
 */
import type { Bite, Pace, Phase, Round, Setup } from "./engine";
import { PACES } from "./engine";
import type { Place } from "./place";
import { HOOKS, METHOD_NAMES, type MethodId, type Rig } from "./tackle";

export const VISITS_KEY = "fishing-visits";
export const SESSION_KEY = "fishing-session";
export const PREFS_KEY = "fishing-prefs";
/** Past visits kept at most; the oldest go first. */
export const MOST_VISITS = 100;
/** Fish kept for one visit at most. */
const MOST_CATCHES = 300;

const isWord = (value: unknown, most = 200): value is string => typeof value === "string" && value.length > 0 && value.length <= most;
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0 && value < 1e14;
const isPace = (value: unknown): value is Pace => PACES.includes(value as Pace);
const isSize = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isFinite(value) && value > 0 && value < 1e7);
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

// ── Past visits ──

export interface VisitPlace {
  name: string;
  region: string;
  water: string;
  kind: string;
  seed: number;
}

export interface VisitCatch {
  /** When it was landed (milliseconds since 1970). */
  at: number;
  species: string;
  lengthCm: number | null;
  grams: number | null;
}

export interface Visit {
  id: string;
  place: VisitPlace;
  pace: Pace;
  startedAt: number;
  /** When it was packed up, or null while it lasts (or if it was never packed up). */
  endedAt: number | null;
  catches: VisitCatch[];
}

export interface Visits {
  version: 1;
  /** When the list was last reset, or 0. */
  epoch: number;
  /** Newest first. */
  visits: Visit[];
}

export const emptyVisits = (epoch = 0): Visits => ({ version: 1, epoch, visits: [] });

export const visitPlace = (place: Place): VisitPlace => ({
  name: place.name,
  region: place.region,
  water: place.water,
  kind: place.kind,
  seed: place.seed,
});

function readPlace(value: unknown): VisitPlace | null {
  if (!isObject(value)) return null;
  if (![value.name, value.region, value.water, value.kind].every((each) => isWord(each))) return null;
  if (!Number.isInteger(value.seed) || (value.seed as number) < 0 || (value.seed as number) > 0xffffffff) return null;
  return {
    name: value.name as string,
    region: value.region as string,
    water: value.water as string,
    kind: value.kind as string,
    seed: value.seed as number,
  };
}

function readCatch(value: unknown): VisitCatch | null {
  if (!isObject(value) || !isTime(value.at) || !isWord(value.species) || !ID.test(value.species)) return null;
  if (!isSize(value.lengthCm) || !isSize(value.grams)) return null;
  return { at: value.at, species: value.species, lengthCm: value.lengthCm, grams: value.grams };
}

function readVisit(value: unknown): Visit | null {
  if (!isObject(value) || !isWord(value.id, 64) || !isPace(value.pace) || !isTime(value.startedAt)) return null;
  const place = readPlace(value.place);
  if (!place) return null;
  if (value.endedAt !== null && !isTime(value.endedAt)) return null;
  const catches = (Array.isArray(value.catches) ? value.catches : []).map(readCatch).filter((each) => each !== null);
  return {
    id: value.id,
    place,
    pace: value.pace,
    startedAt: value.startedAt,
    endedAt: (value.endedAt as number | null) ?? null,
    catches: catches.slice(-MOST_CATCHES),
  };
}

/** The list as kept, visit by visit: a damaged visit is left out, and anything else is an empty list. */
export function readVisits(value: unknown): Visits {
  const visits = emptyVisits();
  if (!isObject(value) || value.version !== 1 || !Array.isArray(value.visits)) return visits;
  if (isTime(value.epoch)) visits.epoch = value.epoch;
  const seen = new Set<string>();
  for (const raw of value.visits) {
    const visit = readVisit(raw);
    if (!visit || seen.has(visit.id)) continue;
    seen.add(visit.id);
    visits.visits.push(visit);
  }
  visits.visits.sort((a, b) => b.startedAt - a.startedAt);
  visits.visits = visits.visits.slice(0, MOST_VISITS);
  return visits;
}

/** A change to the list, with when it was made: a visit begun, a fish caught on it, it packed up, or it removed. */
export type VisitChange =
  | { type: "begin"; at: number; visit: Omit<Visit, "catches" | "endedAt"> }
  | { type: "catch"; at: number; visit: Omit<Visit, "catches" | "endedAt">; catch: VisitCatch }
  | { type: "end"; at: number; id: string }
  | { type: "remove"; at: number; id: string };

const sameCatch = (a: VisitCatch, b: VisitCatch) => a.at === b.at && a.species === b.species;

/** Makes the changes to a list, leaving out any made before its last reset. */
export function applyVisitChanges(list: Visits, changes: readonly VisitChange[]): Visits {
  let visits = list.visits;
  for (const change of changes) {
    if (change.at < list.epoch) continue;
    const index = visits.findIndex(
      (visit) => visit.id === (change.type === "begin" || change.type === "catch" ? change.visit.id : change.id),
    );
    const found = index === -1 ? null : visits[index]!;
    if (change.type === "remove") {
      if (found) visits = visits.filter((_, each) => each !== index);
      continue;
    }
    if (change.type === "end") {
      if (found && found.endedAt === null)
        visits = visits.map((visit, each) => (each === index ? { ...visit, endedAt: change.at } : visit));
      continue;
    }
    const base: Visit = found ?? { ...change.visit, endedAt: null, catches: [] };
    const next =
      change.type === "catch" && !base.catches.some((each) => sameCatch(each, change.catch))
        ? { ...base, catches: [...base.catches, change.catch].slice(-MOST_CATCHES) }
        : base;
    visits = found ? visits.map((visit, each) => (each === index ? next : visit)) : [next, ...visits];
  }
  const sorted = [...visits].sort((a, b) => b.startedAt - a.startedAt).slice(0, MOST_VISITS);
  return { ...list, visits: sorted };
}

export interface VisitStorage {
  read(): unknown;
  write(visits: Visits): void;
}

/**
 * One tab's hold on the past visits, as CatchStore is on the log: each change is made to the list as
 * stored at that moment and written at once; a list another tab wrote is taken up as it is.
 */
export class VisitStore {
  private storage: VisitStorage;
  private now: () => number;
  visits: Visits;

  constructor(storage: VisitStorage, now: () => number = Date.now) {
    this.storage = storage;
    this.now = now;
    this.visits = readVisits(storage.read());
  }

  private change(change: VisitChange): Visits {
    const raw = this.storage.read();
    // Storage that cannot be read leaves this tab's own list to change.
    const stored = raw === null || raw === undefined ? this.visits : readVisits(raw);
    this.visits = applyVisitChanges(stored, [change]);
    this.storage.write(this.visits);
    return this.visits;
  }

  begin(visit: Omit<Visit, "catches" | "endedAt">): Visits {
    return this.change({ type: "begin", at: this.now(), visit });
  }

  caught(visit: Omit<Visit, "catches" | "endedAt">, bite: Pick<Bite, "species" | "lengthCm" | "grams">): Visits {
    const at = this.now();
    return this.change({ type: "catch", at, visit, catch: { at, species: bite.species, lengthCm: bite.lengthCm, grams: bite.grams } });
  }

  end(id: string): Visits {
    return this.change({ type: "end", at: this.now(), id });
  }

  remove(id: string): Visits {
    return this.change({ type: "remove", at: this.now(), id });
  }

  /** Another tab wrote the list. */
  taken(value: unknown): Visits {
    this.visits = readVisits(value);
    return this.visits;
  }

  /** Empties the list, here and in every tab. */
  reset(): Visits {
    const epoch = Math.max(this.now(), readVisits(this.storage.read()).epoch + 1);
    this.visits = emptyVisits(epoch);
    this.storage.write(this.visits);
    return this.visits;
  }
}

/** A fresh id for a visit: the time and a random part. */
export function newVisitId(now = Date.now(), random = Math.random): string {
  return `${now.toString(36)}-${Math.floor(random() * 36 ** 6)
    .toString(36)
    .padStart(6, "0")}`;
}

// ── The visit in progress ──

/** A rod as kept: its tackle and its round, without the setup (worked out again from the data). */
export interface SavedRod {
  rig: Rig;
  round: Omit<Round, "setup">;
}

export interface SavedSession {
  version: 1;
  id: string;
  /** The seed the rods' chances come from. */
  seed: number;
  place: VisitPlace;
  pace: Pace;
  startedAt: number;
  /** When the rounds were last brought up to date: on return, they are run on from then (settle). */
  savedAt: number;
  hand: number;
  /** Casts made, for the time of day at Quick. */
  casts: number;
  rods: SavedRod[];
}

const PHASES: Phase[] = ["ready", "charging", "waiting", "bite", "playing", "landed", "lost"];
const LOST = [
  "early",
  "late",
  "snapped",
  "spooled",
  "slack",
  "hook",
  "heap",
  "drifted",
  "retrieved",
  "nothing",
  "paused",
  "missed",
  "busy",
];
const PERIODS = ["dawn", "morning", "afternoon", "dusk", "night"];
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isNonNegative = (value: unknown): value is number => isNumber(value) && value >= 0 && value < 1e10;

function readBite(value: unknown): Bite | null {
  if (!isObject(value) || !isWord(value.species) || !ID.test(value.species)) return null;
  if (!isSize(value.lengthCm) || !isSize(value.grams) || !isNumber(value.mass) || value.mass <= 0) return null;
  return { species: value.species, lengthCm: value.lengthCm, grams: value.grams, mass: value.mass, smallHook: value.smallHook === true };
}

function readRig(value: unknown): Rig | null {
  if (!isObject(value) || !(typeof value.method === "string" && value.method in METHOD_NAMES)) return null;
  if (!isWord(value.rod, 64) || !isWord(value.line, 64) || typeof value.bait !== "string" || value.bait.length > 200) return null;
  if (!Number.isInteger(value.hook) || (value.hook as number) < 0 || (value.hook as number) >= HOOKS.length) return null;
  return { method: value.method as MethodId, rod: value.rod, line: value.line, hook: value.hook as number, bait: value.bait };
}

const HOOKED_NUMBERS = ["strength", "metres", "furthest", "stamina", "tension", "running", "surge", "slackFor"] as const;

/**
 * A round as kept, checked field by field. A fish being played that cannot be read back, or anything
 * else wrong, is a rod at rest rather than a broken game.
 */
function readSavedRound(value: unknown): Omit<Round, "setup"> | null {
  if (!isObject(value) || !PHASES.includes(value.phase as Phase) || !isPace(value.tempo)) return null;
  for (const key of ["spot", "cast"] as const)
    if (!Number.isInteger(value[key]) || (value[key] as number) < 0 || (value[key] as number) > 2) return null;
  for (const key of ["clock", "trembleAt", "biteAt", "since", "lureMetres"] as const) if (!isNonNegative(value[key])) return null;
  if (!isNumber(value.rng) || !isNumber(value.power) || !isNumber(value.pace) || !PERIODS.includes(value.period as string)) return null;
  const bite = value.bite === null ? null : readBite(value.bite);
  const coming = value.coming === null || value.coming === undefined ? null : readBite(value.coming);
  if ((value.bite !== null && !bite) || (value.coming && !coming)) return null;
  let fish: Round["fish"] = null;
  if (value.fish !== null) {
    const raw = value.fish;
    const base = readBite(raw);
    if (!base || !isObject(raw) || !HOOKED_NUMBERS.every((key) => isNumber(raw[key]))) return null;
    fish = {
      ...base,
      ...(Object.fromEntries(HOOKED_NUMBERS.map((key) => [key, raw[key] as number])) as Record<(typeof HOOKED_NUMBERS)[number], number>),
      warned: raw.warned === true,
      slackSaid: raw.slackSaid === true,
      tiredSaid: raw.tiredSaid === true,
    };
  }
  const phase = value.phase as Phase;
  if ((phase === "bite" && !bite) || (phase === "playing" && !fish)) return null;
  if (value.lost !== null && !LOST.includes(value.lost as string)) return null;
  return {
    phase,
    spot: value.spot as number,
    cast: value.cast as number,
    period: value.period as Round["period"],
    rng: (value.rng as number) >>> 0,
    clock: value.clock as number,
    held: false,
    power: value.power,
    tidy: value.tidy === true,
    trembleAt: value.trembleAt as number,
    biteAt: value.biteAt as number,
    since: value.since as number,
    pace: value.pace,
    lureMetres: value.lureMetres as number,
    bite,
    fish,
    lost: (value.lost as Round["lost"]) ?? null,
    tempo: value.tempo,
    calm: value.calm === true,
    coming,
  };
}

/** The visit in progress as kept, or null when there is none or it cannot be read. A damaged rod is left out. */
export function readSession(value: unknown): SavedSession | null {
  if (!isObject(value) || value.version !== 1 || !isWord(value.id, 64) || !isPace(value.pace)) return null;
  if (!isTime(value.startedAt) || !isTime(value.savedAt) || !isNumber(value.seed)) return null;
  const place = readPlace(value.place);
  if (!place || !Array.isArray(value.rods)) return null;
  const rods: SavedRod[] = [];
  for (const raw of value.rods.slice(0, 3)) {
    if (!isObject(raw)) continue;
    const rig = readRig(raw.rig);
    const round = readSavedRound(raw.round);
    if (rig && round && round.tempo === value.pace) rods.push({ rig, round });
  }
  if (rods.length === 0) return null;
  const hand =
    Number.isInteger(value.hand) && (value.hand as number) >= 0 && (value.hand as number) < rods.length ? (value.hand as number) : 0;
  const casts = Number.isInteger(value.casts) && (value.casts as number) >= 0 ? (value.casts as number) : 0;
  return {
    version: 1,
    id: value.id,
    seed: (value.seed as number) >>> 0,
    place,
    pace: value.pace,
    startedAt: value.startedAt,
    savedAt: value.savedAt,
    hand,
    casts,
    rods,
  };
}

/** A rod as it is kept: the round without its setup. */
export function saveRod(rig: Rig, round: Round): SavedRod {
  const { setup: _setup, ...rest } = round;
  return { rig, round: { ...rest, held: false } };
}

/** A kept round, with its setup worked out again. */
export const restoreRound = (saved: Omit<Round, "setup">, setup: Setup): Round => ({ ...saved, setup });

/** Whether a kept visit is at this place. */
export const sessionAt = (session: Pick<SavedSession, "place">, place: Pick<Place, "region" | "water" | "kind" | "seed">): boolean =>
  session.place.region === place.region &&
  session.place.water === place.water &&
  session.place.kind === place.kind &&
  session.place.seed === place.seed;

// ── Preferences ──

export interface Prefs {
  /** Gentler fights. */
  calm: boolean;
  /** The pace chosen last, offered first; null before the first. */
  lastPace: Pace | null;
}

export const DEFAULT_PREFS: Prefs = { calm: false, lastPace: null };

export function readPrefs(value: unknown): Prefs {
  if (!isObject(value)) return DEFAULT_PREFS;
  return { calm: value.calm === true, lastPace: isPace(value.lastPace) ? value.lastPace : null };
}

/** The paces in the order offered: the last chosen first; before any, Unhurried first in calm mode, else Quick. */
export function paceOrder(prefs: Prefs): Pace[] {
  const first: Pace = prefs.lastPace ?? (prefs.calm ? "unhurried" : "quick");
  return [first, ...PACES.filter((pace) => pace !== first)];
}
