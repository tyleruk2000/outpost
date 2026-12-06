/**
 * Fishing, as pure functions with no React, so that the rules can be tested on their own.
 *
 * One round is one fish: choose a spot, cast, wait for a bite, strike, then play the fish in by
 * holding to reel and easing off when the line is near breaking. `step(round, ms, input)` moves
 * a round on by `ms` milliseconds with the button held or not, and says what happened, for the
 * screen to show and say. Chance comes from a seed carried in the round, so a round replays the
 * same.
 *
 * Each kind of fishing is the same loop with its own twist (METHOD_RULES): a float is watched,
 * a ledgered bait gives knocks on the rod tip after a longer wait, a fly must be cast tidily and
 * drifts for a while, a lure is wound in at a steady pace and the fish hooks itself, a boat drops
 * the bait straight down, trolling tows it. Which fish can bite, and how often, is worked out
 * from the data beforehand (tackle.ts) and handed to the round as its `setup`.
 */
import type { MethodId, PoolEntry } from "./tackle";

export type Period = "dawn" | "morning" | "afternoon" | "dusk" | "night";
export type Phase = "ready" | "charging" | "waiting" | "bite" | "playing" | "landed" | "lost";
/**
 * How a round ended without a fish: the first four lose one, the rest only end the cast. "missed" is a
 * bite at a long pace that waited its forgiving while and went with the bait; "busy" a bite on another
 * rod that let go while a fish was being played.
 */
export type LostWhy =
  | "early"
  | "late"
  | "snapped"
  | "spooled"
  | "slack"
  | "hook"
  | "heap"
  | "drifted"
  | "retrieved"
  | "nothing"
  | "paused"
  | "missed"
  | "busy";

/**
 * How long a session's waits are, chosen when it starts. Quick is the game as it always was. At the
 * other two, a bait that sits still (float, ledger, boat, ice …) waits on the wall clock for minutes or
 * hours, and a bite then waits a forgiving while for the strike; a lure or a fly, fished actively, has
 * only somewhat longer waits, so more casts come back with nothing. The figures are an impression of
 * real fishing, not sourced data.
 */
export type Pace = "quick" | "unhurried" | "patient";
export const PACES: Pace[] = ["quick", "unhurried", "patient"];
export const PACE_NAMES: Record<Pace, string> = { quick: "Quick", unhurried: "Unhurried", patient: "Patient" };

export const PACE = {
  unhurried: {
    /** The wait for a still bait, before the method's, the fish's rarity and the time of day. */
    waitMs: [60_000, 4 * 60_000] as [number, number],
    /** How long a fish that has taken a still bait waits for the strike. */
    holdMs: 3 * 60_000,
    /** A lure's or a fly's wait, against Quick's. */
    active: 1.6,
  },
  patient: {
    waitMs: [10 * 60_000, 50 * 60_000] as [number, number],
    holdMs: 20 * 60_000,
    active: 2.4,
  },
  /** No wait is longer than this. */
  mostWaitMs: 4 * 60 * 60_000,
  /** The rarest fish in a pool keep you waiting up to this many times the usual, the commonest a little less. */
  rarity: [0.7, 2.5] as [number, number],
  /** At a long pace, the time of day changes the wait: fish feed at dawn and dusk, less at night. */
  period: { dawn: 0.6, morning: 1, afternoon: 1.15, dusk: 0.6, night: 1.3 } as Record<Period, number>,
} as const;

/**
 * Calm mode: gentler fights, for those who only want the calm. A strike window this many times longer,
 * tension that climbs this share as fast, longer to shake free on a slack line, and a small hook that
 * seldom pulls free.
 */
export const CALM = { window: 2.5, rise: 0.55, slack: 2, smallHook: 0.3 } as const;

export const PERIODS: Period[] = ["dawn", "morning", "afternoon", "dusk", "night"];
export const PERIOD_NAMES: Record<Period, string> = {
  dawn: "Dawn",
  morning: "Morning",
  afternoon: "Afternoon",
  dusk: "Dusk",
  night: "Night",
};
/** How many casts each time of day lasts. */
export const CASTS_A_PERIOD = 4;

/** The power (0 to 1) that makes a tidy cast to each spot, nearest first. */
export const SPOT_POWER: Array<[number, number]> = [
  [0.15, 0.45],
  [0.4, 0.7],
  [0.65, 1],
];

export interface MethodRules {
  /** "power": hold and let go; "fly": the same, but an untidy cast lands in a heap; "drop": one press, no cast. */
  cast: "power" | "fly" | "drop";
  /** What a bite looks like: the float, the rod tip, a fish rising, a fish hitting a lure, the rod bending over. */
  signal: "float" | "tip" | "rise" | "take" | "bend";
  /** The wait for a bite, against float fishing's. */
  wait: number;
  windowMs: number;
  /** Holding while waiting winds the lure in, and a bite comes only at a steady pace. */
  retrieve?: boolean;
  /** The fly drifts this long, then the cast is over. */
  driftMs?: number;
}

export const METHOD_RULES: Record<MethodId, MethodRules> = {
  float: { cast: "power", signal: "float", wait: 1, windowMs: 1800 },
  ledger: { cast: "power", signal: "tip", wait: 1.5, windowMs: 2500 },
  shore: { cast: "power", signal: "tip", wait: 1.4, windowMs: 2500 },
  fly: { cast: "fly", signal: "rise", wait: 0.6, windowMs: 1200, driftMs: 9000 },
  spinning: { cast: "power", signal: "take", wait: 0.7, windowMs: 1500, retrieve: true },
  lure: { cast: "power", signal: "take", wait: 0.7, windowMs: 1500, retrieve: true },
  boat: { cast: "drop", signal: "tip", wait: 1.1, windowMs: 2200 },
  trolling: { cast: "drop", signal: "bend", wait: 1.3, windowMs: 3000 },
  ice: { cast: "drop", signal: "tip", wait: 0.9, windowMs: 1500 },
  handline: { cast: "drop", signal: "tip", wait: 1.1, windowMs: 1800 },
};

/** The wait for a bite and the time to strike. */
export const BITE = {
  /** The wait after the cast, before a method's own multiplier and a tidy cast's. */
  leastWaitMs: 4000,
  mostWaitMs: 11_000,
  /** A tidy cast brings the fish sooner. */
  tidyWait: 0.7,
  /** Fish feed more at dawn and dusk. */
  twilightWait: 0.85,
  /** How long the first sign comes before the bite itself. */
  trembleMs: [900, 2000] as [number, number],
  /** A winding pace in this band (the share of the time the button is held) brings a take. */
  pace: [0.3, 0.8] as [number, number],
  /** Metres a second a lure comes in while winding. */
  windMetres: 1.4,
} as const;

/** Whether a kind of fishing leaves the bait still, to wait on its own: not a lure being wound, nor a drifting fly. */
export const sitsStill = (method: MethodId): boolean => !METHOD_RULES[method].retrieve && !METHOD_RULES[method].driftMs;

/** Whether a round waits on the wall clock: a still bait at a long pace. Then it goes on while the page is hidden. */
export const onWallClock = (round: Pick<Round, "tempo" | "setup">): boolean => round.tempo !== "quick" && sitsStill(round.setup.method);

/** How long a bite waits for the strike: at a long pace with a still bait, a forgiving while; in calm mode, longer. */
export function strikeWindow(round: Pick<Round, "tempo" | "setup" | "calm">): number {
  if (round.tempo !== "quick" && sitsStill(round.setup.method)) return PACE[round.tempo].holdMs;
  return METHOD_RULES[round.setup.method].windowMs * (round.calm ? CALM.window : 1);
}

/** The time of day by the clock, for a long pace: dawn from 5, morning from 8, afternoon from 12, dusk from 17, night from 20. */
export function periodAt(hour: number): Period {
  if (hour >= 5 && hour < 8) return "dawn";
  if (hour >= 8 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 20) return "dusk";
  return "night";
}

/** The power meter climbs from nothing to full in this long, then falls back, and climbs again. */
export const CHARGE_MS = 1600;

/** The power after charging so long: up and down, so a moment missed comes round again. */
export function powerAt(chargedMs: number): number {
  const phase = (chargedMs / CHARGE_MS) % 2;
  return phase <= 1 ? phase : 2 - phase;
}

/** The longest step taken at once: a longer moment is taken in steps this long, so play is the same at any frame rate. */
export const SUB_STEP_MS = 50;

/** The line while a fish is played. */
export const TENSION = {
  /** Over this the line is near breaking: said, and marked on the gauge. */
  warn: 0.8,
  /** Under this the line is slack. */
  slack: 0.1,
  /** Slack this long, and the fish shakes the hook. */
  slackMs: 3500,
  /** Said once the line has been slack this long. */
  slackWarnMs: 1500,
  /**
   * How fast tension climbs a second while reeling against a running fish: a little, and more for each
   * unit of pull, up to a most (after the rod's give) that leaves at least 0.4 seconds from "near
   * breaking" to broken.
   */
  runRise: [0.1, 0.4] as [number, number],
  mostRise: 0.5,
  /** The least and most of a run's surge. */
  surge: [0.5, 1.15] as [number, number],
  /** How fast the line pays out (tension falls) a second once reeling stops. */
  fall: 0.6,
  /** Metres a second the line comes in while reeling a fish that is not running. */
  reelMetres: 1.2,
  /** Metres a second a running fish takes, against the reel's drag when held, and freely when not. */
  runTakesHeld: 0.35,
  runTakesFree: 1.6,
  /** Metres of line on the reel beyond the spot, and more for each kilogram of breaking strain (heavier gear holds more). */
  spool: [30, 2] as [number, number],
  /** The chance, at each run, that a hook much too small pulls free. */
  smallHookPulls: 0.25,
} as const;

/** What the round needs to know of the place and the tackle. */
export interface Setup {
  method: MethodId;
  /** The fish that can bite at each spot, nearest first. */
  pools: [PoolEntry[], PoolEntry[], PoolEntry[]];
  /** Metres out to each spot, where a hooked fish starts from. */
  metres: [number, number, number];
  lineKg: number;
  /** The furthest spot the rod reaches. */
  reach: 0 | 1 | 2;
  cushion: number;
  lift: number;
}

export interface Bite {
  species: string;
  /** Its length in centimetres, or null where the data gives none. */
  lengthCm: number | null;
  /** Its weight in grams, or null where the data gives none: then nothing is said of its weight. */
  grams: number | null;
  /** A mass for the game's sums only, never shown. */
  mass: number;
  smallHook: boolean;
}

export interface Hooked extends Bite {
  /** How hard it pulls, from its size against the line. */
  strength: number;
  /** Metres to the bank. */
  metres: number;
  /** As far out as it can take the line. */
  furthest: number;
  /** 1 fresh, 0 worn out. */
  stamina: number;
  /** 0 slack, 1 broken. */
  tension: number;
  /** Milliseconds of the current run still to go, 0 when not running. */
  running: number;
  /** How hard the current run is, against the fish's usual: some runs are a surge, some half-hearted. */
  surge: number;
  /** Milliseconds the line has been slack. */
  slackFor: number;
  warned: boolean;
  slackSaid: boolean;
  tiredSaid: boolean;
}

export interface Round {
  phase: Phase;
  setup: Setup;
  /** The spot chosen, 0 nearest; and the one the cast reached. */
  spot: number;
  cast: number;
  period: Period;
  /** The generator's state. */
  rng: number;
  /** Milliseconds since this phase began; while winding a lure, only the time at a steady pace. */
  clock: number;
  /** Whether the button was held at the last step. */
  held: boolean;
  /** The cast's power while charging, 0 to 1. */
  power: number;
  tidy: boolean;
  /** While waiting: when the first sign comes and when the bite. */
  trembleAt: number;
  biteAt: number;
  /** Milliseconds since the cast, all of them. */
  since: number;
  /** While winding a lure: the share of the time held, lately, and metres of line still out. */
  pace: number;
  lureMetres: number;
  bite: Bite | null;
  fish: Hooked | null;
  lost: LostWhy | null;
  /** The session's pace, fixed for the round's life. */
  tempo: Pace;
  /** Whether the fight is gentle (calm mode), taken up at each cast. */
  calm: boolean;
  /** At a long pace, the fish that will bite, drawn at the cast so its rarity can set the wait. */
  coming: Bite | null;
  /**
   * Which cast this is: the chance drawn at the cast, the same in every copy of the round (a reload, another tab),
   * and different for each cast. A fish landed is known by its visit and this, so it is never counted twice.
   */
  castKey: number;
}

export interface Input {
  /** Whether the button is held now. */
  holding: boolean;
  /** Whether it was pressed since the last step, even if let go again already. */
  tapped: boolean;
  /** The time of day now, taken up by the next cast. */
  period: Period;
  /**
   * Winding a lure at a steady pace (0 to 1, the share of full speed) instead of by holding and letting
   * go: for a player who toggles rather than holds. Null, or absent, winds by holding.
   */
  wind?: number | null;
  /** Calm mode, taken up by the next cast. */
  calm?: boolean;
}

export type FishEvent =
  | { type: "charging" }
  | { type: "cast"; spot: number; tidy: boolean; short: boolean }
  | { type: "tremble" }
  /** A press while a still bait waits at a long pace: nothing yet, and nothing lost. */
  | { type: "check" }
  | { type: "bite" }
  | { type: "hooked"; feel: "small" | "good" | "big" }
  | { type: "run" }
  | { type: "warn" }
  | { type: "slack" }
  | { type: "tiring" }
  | { type: "landed"; bite: Bite }
  | { type: "lost"; why: LostWhy };

// ── Chance ──

/** mulberry32, as kit/rng.ts, with its state in the round so that `step` stays pure. */
function draw(state: { rng: number }): number {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const between = (state: { rng: number }, least: number, most: number) => least + draw(state) * (most - least);

/** A number between least and most, most often near the usual one (a triangular spread). */
function triangle(state: { rng: number }, least: number, usual: number, most: number): number {
  if (most <= least) return least;
  const u = draw(state);
  const split = (usual - least) / (most - least);
  const value =
    u < split ? least + Math.sqrt(u * (most - least) * (usual - least)) : most - Math.sqrt((1 - u) * (most - least) * (most - usual));
  return Math.min(most, Math.max(least, value));
}

/** One fish from a pool, by its chance. */
export function pickFrom(state: { rng: number }, pool: readonly PoolEntry[]): PoolEntry | null {
  const total = pool.reduce((sum, entry) => sum + entry.chance, 0);
  if (pool.length === 0 || total <= 0) return null;
  let left = draw(state) * total;
  for (const entry of pool) {
    left -= entry.chance;
    if (left < 0) return entry;
  }
  return pool[pool.length - 1]!;
}

/** Where only the most weight is known, a fish's usual weight is this share of it (the middle of the skewed draw below). */
export const MAX_ONLY_WEIGHT = 0.15;
/** Where only the most length is known, a fish's usual length is this share of it (the middle of the skewed draw below). */
export const MAX_ONLY_LENGTH = 0.45;

/** A mass for a length, for the game's sums only (never shown): a slim fish's, as the long fish with no weight are mostly slim. */
export function gramsForLength(lengthCm: number): number {
  return 0.008 * lengthCm ** 3;
}

/**
 * The size of a fish that bites, near its usual size most often and rarely near the most. A length is
 * drawn only where the data gives one, and a weight only where it gives one: a fish with no sourced
 * size is caught with none, and its fight comes from its usual mass, a value for the sums only.
 */
export function sizeFish(state: { rng: number }, entry: PoolEntry): Bite {
  const lengthMax = entry.lengthCm?.max ?? null;
  const lengthUsual = entry.lengthCm?.common ?? null;
  const weightMax = entry.weightKg?.max ?? null;
  const weightUsual = entry.weightKg?.common ?? null;
  let length: number | null = null;
  let grams: number | null = null;
  let share = triangle(state, 0.45, 1, 2.2);
  if (lengthMax !== null || lengthUsual !== null) {
    const usual = lengthUsual ?? lengthMax! * MAX_ONLY_LENGTH;
    const most = lengthMax ?? usual * 1.3;
    // Near the usual length most often; where only the most is known, skewed well below it.
    length = Math.max(
      1,
      Math.round(lengthUsual !== null ? triangle(state, Math.max(1, usual * 0.45), usual, most) : most * (0.25 + 0.75 * draw(state) ** 2)),
    );
    share = (length / usual) ** 3;
  }
  if (weightMax !== null || weightUsual !== null) {
    const usualG = (weightUsual ?? weightMax! * MAX_ONLY_WEIGHT) * 1000;
    const mostG = weightMax !== null ? weightMax * 1000 : usualG * 2.5;
    // Heavier in step with a longer fish; otherwise drawn on its own, and where only the most is known,
    // skewed well below it: most fish are a fraction of the biggest ever weighed.
    const drawn =
      length !== null
        ? usualG * share
        : weightUsual !== null
          ? triangle(state, usualG * 0.3, usualG, mostG)
          : mostG * (0.05 + 0.95 * draw(state) ** 3.5);
    grams = Math.max(1, Math.round(Math.min(mostG, drawn)));
  }
  const mass = grams ?? Math.max(1, length !== null ? gramsForLength(length) : entry.usualG * share);
  return { species: entry.id, lengthCm: length, grams, mass, smallHook: entry.smallHook };
}

/** How hard a fish pulls: more for a heavier fish, and more again on a line weak for its weight. */
export function strengthOf(mass: number, lineKg: number): number {
  const size = 0.15 + 0.75 * Math.min(1.4, Math.max(0, (Math.log10(Math.max(1, mass)) - 1.3) / 3.2));
  const line = Math.min(1.8, Math.max(0.55, (mass / 1000 / lineKg / 0.4) ** 0.35));
  return size * line;
}

/** The time of day after so many casts: each lasts a few casts, from dawn round to night and dawn again. */
export function periodOf(casts: number): Period {
  return PERIODS[Math.floor(Math.max(0, casts) / CASTS_A_PERIOD) % PERIODS.length]!;
}

// ── A round ──

export function newRound(seed: number, spot: number, setup: Setup, period: Period = "morning", pace: Pace = "quick"): Round {
  return {
    phase: "ready",
    setup,
    spot,
    cast: spot,
    period,
    rng: seed >>> 0,
    clock: 0,
    held: false,
    power: 0,
    tidy: false,
    trembleAt: 0,
    biteAt: 0,
    since: 0,
    pace: 0,
    lureMetres: 0,
    bite: null,
    fish: null,
    lost: null,
    tempo: pace,
    calm: false,
    coming: null,
    castKey: 0,
  };
}

const betweenCasts = (round: Round) => round.phase === "ready" || round.phase === "landed" || round.phase === "lost";

/** Chooses another spot; only between casts. */
export function chooseSpot(round: Round, spot: number): Round {
  if (!betweenCasts(round) || spot < 0 || spot > 2) return round;
  return { ...round, spot };
}

/** Takes up another place or other tackle; only between casts. */
export function withSetup(round: Round, setup: Setup): Round {
  if (!betweenCasts(round)) return round;
  return { ...round, setup };
}

export const rulesOf = (round: Pick<Round, "setup">): MethodRules => METHOD_RULES[round.setup.method];

function feelOf(strength: number): "small" | "good" | "big" {
  return strength < 0.35 ? "small" : strength < 0.7 ? "good" : "big";
}

function hook(round: Round, events: FishEvent[]): Round {
  const bite = round.bite!;
  const strength = strengthOf(bite.mass, round.setup.lineKg);
  const metres = round.setup.metres[round.cast] ?? 10;
  events.push({ type: "hooked", feel: feelOf(strength) });
  return {
    ...round,
    phase: "playing",
    clock: 0,
    fish: {
      ...bite,
      strength,
      metres,
      furthest: metres + TENSION.spool[0] + TENSION.spool[1] * round.setup.lineKg,
      stamina: 1,
      tension: 0.35,
      running: 0,
      surge: 1,
      slackFor: 0,
      warned: false,
      slackSaid: false,
      tiredSaid: false,
    },
  };
}

/** How much longer than usual a fish keeps you waiting at a long pace: the rarer in its pool, the longer. */
export function rarityWait(pool: readonly PoolEntry[], entry: PoolEntry): number {
  const total = pool.reduce((sum, each) => sum + each.chance, 0);
  if (total <= 0 || pool.length === 0 || entry.chance <= 0) return 1;
  const share = entry.chance / total;
  return Math.min(PACE.rarity[1], Math.max(PACE.rarity[0], Math.sqrt(1 / pool.length / share)));
}

function cast(round: Round, period: Period, events: FishEvent[], calm = round.calm): Round {
  const rules = rulesOf(round);
  const reached = Math.min(round.spot, round.setup.reach);
  const [low, high] = SPOT_POWER[reached]!;
  const tidy = rules.cast !== "drop" && round.power >= low && round.power <= high;
  const state = { rng: round.rng };
  const twilight = period === "dawn" || period === "dusk" ? BITE.twilightWait : 1;
  let wait = between(state, BITE.leastWaitMs, BITE.mostWaitMs) * rules.wait * twilight * (tidy ? BITE.tidyWait : 1);
  const tremble = between(state, BITE.trembleMs[0], BITE.trembleMs[1]);
  let coming: Bite | null = null;
  if (round.tempo !== "quick") {
    const pace = PACE[round.tempo];
    if (!sitsStill(round.setup.method)) wait *= pace.active;
    else {
      // A still bait at a long pace: the fish is drawn now, and its rarity, the kind of fishing and the time of
      // day set the wait, on the wall clock. With nothing there to bite, the cast ends as soon as at Quick.
      const pool = round.setup.pools[reached]!;
      const entry = pickFrom(state, pool);
      if (entry) {
        coming = sizeFish(state, entry);
        const base = between(state, pace.waitMs[0], pace.waitMs[1]);
        wait = Math.min(PACE.mostWaitMs, base * rules.wait * PACE.period[period] * rarityWait(pool, entry) * (tidy ? BITE.tidyWait : 1));
      }
    }
  }
  events.push({ type: "cast", spot: reached, tidy, short: reached < round.spot });
  const next: Round = {
    ...round,
    phase: "waiting",
    period,
    cast: reached,
    rng: state.rng,
    clock: 0,
    since: 0,
    tidy,
    biteAt: Math.round(wait),
    trembleAt: Math.round(Math.max(0, wait - tremble)),
    pace: 0.5,
    lureMetres: round.setup.metres[reached] ?? 10,
    bite: null,
    fish: null,
    lost: null,
    calm,
    coming,
    castKey: state.rng,
  };
  // A fly cast let go out of time lands in a heap, and must be made again.
  if (rules.cast === "fly" && !tidy) return lose(next, "heap", events);
  return next;
}

const lose = (round: Round, why: LostWhy, events: FishEvent[]): Round => {
  events.push({ type: "lost", why });
  return { ...round, phase: "lost", clock: 0, lost: why };
};

function wait(round: Round, ms: number, holding: boolean, pressed: boolean, events: FishEvent[], wind: number | null = null): Round {
  const rules = rulesOf(round);
  if (pressed && !rules.retrieve) {
    // At a long pace a press while the bait waits loses nothing: there is nothing on yet.
    if (!onWallClock(round)) return lose(round, "early", events);
    events.push({ type: "check" });
  }
  let next: Round = { ...round, since: round.since + ms };
  let counting = true;
  if (rules.retrieve) {
    // The share of the time held, over the last second or two; or the steady pace chosen.
    const blend = Math.min(1, ms / 1500);
    const winding = wind ?? (holding ? 1 : 0);
    const pace = next.pace + (winding - next.pace) * blend;
    const lureMetres = next.lureMetres - BITE.windMetres * winding * (ms / 1000);
    next = { ...next, pace, lureMetres };
    if (lureMetres <= 0) return lose(next, "retrieved", events);
    counting = pace >= BITE.pace[0] && pace <= BITE.pace[1];
  }
  if (rules.driftMs && next.since >= rules.driftMs) return lose(next, "drifted", events);
  if (!counting) return next;
  const clock = next.clock + ms;
  if (next.clock < next.trembleAt && clock >= next.trembleAt && next.setup.pools[next.cast]!.length > 0) events.push({ type: "tremble" });
  if (clock < next.biteAt) return { ...next, clock };
  if (next.coming) {
    // Drawn at the cast, the bite comes at its time to the millisecond, and the strike window counts from then:
    // so a wait run on in one jump (settle) ends the same as one run tick by tick.
    const over = clock - next.biteAt;
    events.push({ type: "bite" });
    return { ...next, phase: "bite", clock: over, since: next.since - over, bite: next.coming, coming: null };
  }
  const state = { rng: next.rng };
  const entry = pickFrom(state, next.setup.pools[next.cast]!);
  // Nothing to bite: a fly drifts on until it is past; anything else lies there in vain.
  if (!entry) return rules.driftMs ? { ...next, clock } : lose({ ...next, rng: state.rng }, "nothing", events);
  const bite = sizeFish(state, entry);
  events.push({ type: "bite" });
  next = { ...next, phase: "bite", clock: 0, rng: state.rng, bite };
  // A fish that hits a lure being wound in hooks itself on the tight line.
  if (rules.retrieve && (holding || (wind ?? 0) > 0)) next = hook(next, events);
  return next;
}

/** The fish's half of a moment of the fight, `ms` long: it runs, pulls, tires, and the line answers the reel. */
function fight(round: Round, ms: number, holding: boolean, events: FishEvent[]): Round {
  const state = { rng: round.rng };
  const fish = { ...round.fish! };
  const seconds = ms / 1000;
  const { strength } = fish;
  const { cushion, lift } = round.setup;

  // A run starts by chance, more often for a strong, fresh fish; a worn-out fish no longer runs.
  if (fish.running <= 0 && fish.stamina > 0.12) {
    const perSecond = 0.06 + 0.32 * strength * fish.stamina;
    if (draw(state) < perSecond * seconds) {
      fish.running = Math.round(between(state, 900, 1500 + 2200 * strength * fish.stamina));
      fish.surge = between(state, TENSION.surge[0], TENSION.surge[1]);
      events.push({ type: "run" });
      if (fish.smallHook && draw(state) < TENSION.smallHookPulls * (round.calm ? CALM.smallHook : 1))
        return lose({ ...round, rng: state.rng, fish }, "hook", events);
    }
  }
  const running = fish.running > 0;
  const pull = strength * (0.55 + 0.75 * fish.stamina);
  // A fish heavier than the line is strong is a load on it even worn out: reeling it holds the line tighter, and slower.
  const over = Math.max(0, fish.mass / 1000 / round.setup.lineKg - 1);
  const dead = 0.3 * Math.sqrt(over);

  if (holding) {
    if (running) {
      const rise = Math.min(TENSION.mostRise, ((TENSION.runRise[0] + TENSION.runRise[1] * pull) * fish.surge) / cushion);
      fish.tension += rise * (round.calm ? CALM.rise : 1) * seconds;
      fish.metres += TENSION.runTakesHeld * pull * seconds;
    } else {
      // Reeling a fish that is not running: the line comes in, held at a tension the fish's weight sets.
      const steady = 0.3 + 0.4 * strength * fish.stamina + dead;
      fish.tension += (steady - fish.tension) * Math.min(1, 1.8 * seconds);
      fish.metres -= ((TENSION.reelMetres * lift * Math.max(0.15, 1 - 0.7 * strength * fish.stamina)) / (1 + 0.5 * over)) * seconds;
    }
  } else if (running) {
    // Let go while it runs: the line pays out against the drag, and goes neither slack nor tight. That is
    // always safe, but the fish takes line, and a reel has only so much.
    const steady = 0.3 + 0.15 * Math.min(1, pull);
    fish.tension += (steady - fish.tension) * Math.min(1, 1.4 * seconds);
    fish.metres += TENSION.runTakesFree * pull * seconds;
  } else {
    fish.tension -= TENSION.fall * seconds;
  }
  fish.tension = Math.max(0, fish.tension);
  fish.running = Math.max(0, fish.running - ms);
  fish.metres = Math.min(fish.furthest, fish.metres);

  // A fish tires by working against the line, and more when it runs.
  const effort = (running ? 0.07 : 0.025) + 0.06 * fish.tension;
  // A big fish has more in it: it tires more slowly.
  const endurance = 0.6 + strength + Math.log10(1 + fish.mass / 1000);
  fish.stamina = Math.max(0, fish.stamina - (effort / endurance) * seconds);
  if (!fish.tiredSaid && fish.stamina < 0.3) {
    fish.tiredSaid = true;
    events.push({ type: "tiring" });
  }

  if (fish.tension >= TENSION.warn && !fish.warned) {
    fish.warned = true;
    events.push({ type: "warn" });
  } else if (fish.tension < TENSION.warn - 0.15) fish.warned = false;

  if (fish.tension < TENSION.slack) fish.slackFor += ms;
  else {
    fish.slackFor = 0;
    fish.slackSaid = false;
  }
  if (fish.slackFor >= TENSION.slackWarnMs && !fish.slackSaid) {
    fish.slackSaid = true;
    events.push({ type: "slack" });
  }

  const next: Round = { ...round, rng: state.rng, clock: round.clock + ms, fish };
  if (fish.tension >= 1) return lose({ ...next, fish: { ...fish, tension: 1 } }, "snapped", events);
  if (fish.metres >= fish.furthest && running) return lose(next, "spooled", events);
  if (fish.slackFor >= TENSION.slackMs * (round.calm ? CALM.slack : 1)) return lose(next, "slack", events);
  if (fish.metres <= 0.5) {
    const { species, lengthCm, grams, mass, smallHook } = fish;
    events.push({ type: "landed", bite: { species, lengthCm, grams, mass, smallHook } });
    return { ...next, phase: "landed", clock: 0, fish: { ...fish, metres: 0 } };
  }
  return next;
}

/**
 * Moves the round on by `ms`. A press (the button going down, or a tap since the last step) casts,
 * strikes or starts the next cast; holding charges the cast, winds a lure and reels; letting go
 * casts and eases off. A long moment is taken in steps of SUB_STEP_MS, so that a slow device plays
 * the same as a quick one; a press or a release counts at its start.
 */
export function step(round: Round, ms: number, input: Input): { round: Round; events: FishEvent[] } {
  const events: FishEvent[] = [];
  let next = round;
  let left = Math.max(0, ms);
  let first = true;
  do {
    const part = Math.min(SUB_STEP_MS, left);
    next = stepOnce(next, part, first ? input : { ...input, tapped: false }, events);
    left -= part;
    first = false;
  } while (left > 0);
  return { round: next, events };
}

function stepOnce(round: Round, ms: number, input: Input, events: FishEvent[]): Round {
  const pressed = (input.holding && !round.held) || input.tapped;
  const released = !input.holding && (round.held || input.tapped);
  const rules = rulesOf(round);
  const wind = input.wind ?? null;
  let next: Round = { ...round, held: input.holding };

  switch (next.phase) {
    case "ready":
    case "landed":
    case "lost":
      if (pressed) {
        next = { ...next, phase: "charging", clock: 0, power: 0, bite: null, fish: null, lost: null };
        events.push({ type: "charging" });
        // With no cast to make, a press lets the bait down at once.
        if (released || rules.cast === "drop") next = cast(next, input.period, events, input.calm ?? next.calm);
      }
      break;
    case "charging":
      if (released) next = cast(next, input.period, events, input.calm ?? next.calm);
      else next = { ...next, clock: next.clock + ms, power: powerAt(next.clock + ms) };
      break;
    case "waiting":
      next = wait(next, ms, input.holding, pressed, events, wind);
      break;
    case "bite":
      if (pressed || (rules.retrieve && (input.holding || (wind ?? 0) > 0))) {
        next = hook(next, events);
        // Held on from the strike, the reel turns at once.
        if (input.holding) next = fight(next, ms, true, events);
      } else if (next.clock + ms > strikeWindow(next)) next = lose(next, onWallClock(next) ? "missed" : "late", events);
      else next = { ...next, clock: next.clock + ms };
      break;
    case "playing":
      next = fight(next, ms, input.holding, events);
      break;
  }
  return next;
}

/**
 * The round paused: a bite paused is a bite missed (the fish does not wait); a fish paused mid-fight
 * takes line for a second as if let go, so a pause is no free rest for the line. Anything else stops as it is.
 */
export function pauseRound(round: Round, period: Period): { round: Round; events: FishEvent[] } {
  // A still bait at a long pace is on the wall clock: a pause changes nothing (settle runs it on).
  if ((round.phase === "waiting" || round.phase === "bite") && onWallClock(round)) return { round: { ...round, held: false }, events: [] };
  if (round.phase === "bite") {
    const events: FishEvent[] = [];
    return { round: lose({ ...round, held: false }, "paused", events), events };
  }
  if (round.phase === "playing") return step({ ...round, held: false }, 1000, { holding: false, tapped: false, period });
  if (round.phase === "charging") return { round: { ...round, phase: "ready", power: 0, held: false }, events: [] };
  return { round: { ...round, held: false }, events: [] };
}

/**
 * Runs a round on by `ms` of the wall clock in one jump, with nothing pressed: what happened while the page
 * was hidden, the phone locked or the tab reloaded. Only a still bait at a long pace runs on: the bite comes
 * at its time, waits its forgiving while, and then goes with the bait. Anything else stays as it is,
 * paused. It ends the same as stepping the round on tick by tick with the button let go.
 */
export function settle(round: Round, ms: number): { round: Round; events: FishEvent[] } {
  const events: FishEvent[] = [];
  if (!onWallClock(round) || ms <= 0) return { round, events };
  let next: Round = { ...round, held: false };
  let left = ms;
  if (next.phase === "waiting") {
    const toBite = next.biteAt - next.clock;
    if (!next.coming) {
      // Nothing there to bite: the cast ends after a short wait, so it is simply stepped.
      return step(next, Math.min(ms, toBite + 2 * SUB_STEP_MS), { holding: false, tapped: false, period: next.period });
    }
    if (left < toBite) {
      if (next.clock < next.trembleAt && next.clock + left >= next.trembleAt) events.push({ type: "tremble" });
      return { round: { ...next, clock: next.clock + left, since: next.since + left }, events };
    }
    left -= toBite;
    next = { ...next, phase: "bite", since: next.since + toBite, clock: 0, bite: next.coming, coming: null };
    // A bite that came and went in the same jump is told only as gone: never "still on" and "gone" at once.
    if (left > strikeWindow(next)) return { round: lose(next, "missed", events), events };
    events.push({ type: "bite" });
  }
  if (next.phase === "bite") {
    if (next.clock + left > strikeWindow(next)) return { round: lose(next, "missed", events), events };
    next = { ...next, clock: next.clock + left };
  }
  return { round: next, events };
}

/** The tension in a word, for the gauge and for a screen reader. */
export function tensionWord(tension: number): string {
  if (tension < TENSION.slack) return "Slack";
  if (tension < 0.55) return "Steady";
  if (tension < TENSION.warn) return "Tight";
  return "Near breaking";
}

/** The winding pace in a word. */
export function paceWord(pace: number): string {
  if (pace < BITE.pace[0]) return "Too slow";
  if (pace > BITE.pace[1]) return "Too fast";
  return "Steady";
}

// ── Sizes in words ──

const GRAMS_AN_OUNCE = 28.349523125;

/** A weight in pounds and ounces, as British anglers give it. */
export function weightWords(grams: number): string {
  let pounds = Math.floor(grams / GRAMS_AN_OUNCE / 16);
  let ounces = Math.round(grams / GRAMS_AN_OUNCE - pounds * 16);
  if (ounces === 16) {
    pounds += 1;
    ounces = 0;
  }
  if (pounds === 0) return ounces === 0 ? "under 1 oz" : `${ounces} oz`;
  return ounces === 0 ? `${pounds} lb` : `${pounds} lb ${ounces} oz`;
}

/** The same weight in metric: grams under a kilogram, else kilograms to two places. */
export function metricWords(grams: number): string {
  return grams < 1000 ? `${grams} g` : `${Number((grams / 1000).toFixed(2))} kg`;
}

/** A fish's size in words, with only what is known: "61 cm, 2 lb 6 oz (1.08 kg)". */
export function sizeWords(size: { lengthCm: number | null; grams: number | null }): string {
  const parts: string[] = [];
  if (size.lengthCm !== null) parts.push(`${size.lengthCm} cm`);
  if (size.grams !== null) parts.push(`${weightWords(size.grams)} (${metricWords(size.grams)})`);
  return parts.join(", ");
}
