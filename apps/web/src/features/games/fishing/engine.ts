/**
 * Fishing, as pure functions with no React, so that the rules can be tested on their own.
 *
 * One round is one fish: choose a spot, hold to charge the cast and let go, wait for the
 * float, strike when it goes under, then play the fish in by holding to reel and easing off
 * when the line is near breaking. `step(round, ms, input)` moves a round on by `ms`
 * milliseconds with the button held or not, and says what happened, for the screen to show
 * and say. Chance comes from a seed carried in the round, so a round replays the same.
 *
 * What is kept on the device (`Kept`): the catch log, the best fish of all, how many casts
 * have been made (the time of day moves on with them), the spot last chosen, and whether the
 * one line of instruction has been read.
 */

export type Spot = "reeds" | "open" | "deep";
export type Period = "dawn" | "morning" | "afternoon" | "dusk" | "night";
export type Phase = "ready" | "charging" | "waiting" | "bite" | "playing" | "landed" | "lost";
export type LostWhy = "early" | "late" | "snapped" | "slack";

export const SPOTS: Spot[] = ["reeds", "open", "deep"];
export const PERIODS: Period[] = ["dawn", "morning", "afternoon", "dusk", "night"];

export const SPOT_NAMES: Record<Spot, string> = { reeds: "By the reeds", open: "Open water", deep: "Deep water" };
/** Where the float is, in words that follow "the float is …". */
export const SPOT_WHERE: Record<Spot, string> = { reeds: "by the reeds", open: "in open water", deep: "out over the deep water" };
export const PERIOD_NAMES: Record<Period, string> = {
  dawn: "Dawn",
  morning: "Morning",
  afternoon: "Afternoon",
  dusk: "Dusk",
  night: "Night",
};

/** Metres from the bank to the float at each spot: the further out, the longer a fish takes to bring in. */
export const SPOT_METRES: Record<Spot, number> = { reeds: 8, open: 15, deep: 24 };
/** The power (0 to 1) that makes a tidy cast to each spot. */
export const SPOT_POWER: Record<Spot, [number, number]> = { reeds: [0.15, 0.45], open: [0.4, 0.7], deep: [0.65, 1] };
/** How many casts each time of day lasts. */
export const CASTS_A_PERIOD = 4;

export interface Species {
  id: string;
  name: string;
  /** Least, typical and most weight in grams: most fish are near the typical one. */
  least: number;
  typical: number;
  most: number;
  /** How hard it fights, 0 to 1, for a fish of its typical weight. */
  fight: number;
  /** How often it bites, against the others. */
  often: number;
  spots: Record<Spot, number>;
  periods: Record<Period, number>;
  /** Where and when it bites, in a few words, for the catch log. */
  hint: string;
}

const allDay = (night: number, twilight = 1): Record<Period, number> => ({
  dawn: twilight,
  morning: 1,
  afternoon: 1,
  dusk: twilight,
  night,
});

/**
 * The fish of a lowland lake in Britain. Weights are typical of a stillwater, rounded; the most in
 * the game is a good fish, well short of the records. Where and when each bites follows common
 * angling knowledge, simplified.
 */
export const SPECIES: Species[] = [
  {
    id: "ruffe",
    name: "Ruffe",
    least: 15,
    typical: 45,
    most: 150,
    fight: 0.12,
    often: 9,
    spots: { reeds: 1, open: 0.6, deep: 0.4 },
    periods: allDay(0.6),
    hint: "A small spiny fish that bites anywhere, at any hour.",
  },
  {
    id: "gudgeon",
    name: "Gudgeon",
    least: 20,
    typical: 60,
    most: 140,
    fight: 0.12,
    often: 8,
    spots: { reeds: 0.8, open: 1, deep: 0 },
    periods: { dawn: 0.7, morning: 1, afternoon: 1, dusk: 0.5, night: 0.2 },
    hint: "Grubs about on the shallow bottom by day.",
  },
  {
    id: "roach",
    name: "Roach",
    least: 60,
    typical: 250,
    most: 1000,
    fight: 0.22,
    often: 14,
    spots: { reeds: 0.8, open: 1, deep: 0.6 },
    periods: allDay(0.5),
    hint: "The commonest fish here: anywhere, and least at night.",
  },
  {
    id: "rudd",
    name: "Rudd",
    least: 60,
    typical: 250,
    most: 900,
    fight: 0.22,
    often: 10,
    spots: { reeds: 1.2, open: 0.6, deep: 0 },
    periods: { dawn: 0.6, morning: 1, afternoon: 1.2, dusk: 0.8, night: 0.1 },
    hint: "Red-finned, near the surface by the reeds on a bright day.",
  },
  {
    id: "perch",
    name: "Perch",
    least: 60,
    typical: 300,
    most: 1800,
    fight: 0.32,
    often: 9,
    spots: { reeds: 1, open: 0.7, deep: 0.6 },
    periods: { dawn: 1.4, morning: 0.8, afternoon: 0.8, dusk: 1.4, night: 0.3 },
    hint: "Striped, and hungriest at dawn and dusk.",
  },
  {
    id: "crucian-carp",
    name: "Crucian carp",
    least: 150,
    typical: 500,
    most: 1500,
    fight: 0.35,
    often: 6,
    spots: { reeds: 1, open: 0.4, deep: 0.1 },
    periods: allDay(0.4),
    hint: "A small round carp that stays in the weedy margins.",
  },
  {
    id: "tench",
    name: "Tench",
    least: 700,
    typical: 1800,
    most: 4500,
    fight: 0.55,
    often: 4,
    spots: { reeds: 1, open: 0.4, deep: 0.2 },
    periods: { dawn: 2, morning: 0.5, afternoon: 0.3, dusk: 1, night: 0.6 },
    hint: "Olive green with red eyes; by the reeds, best at first light.",
  },
  {
    id: "bream",
    name: "Bream",
    least: 600,
    typical: 2000,
    most: 5500,
    fight: 0.4,
    often: 5,
    spots: { reeds: 0.2, open: 1, deep: 1.2 },
    periods: { dawn: 1, morning: 0.5, afternoon: 0.5, dusk: 1.5, night: 1.5 },
    hint: "Deep-bodied, in shoals over open and deep water, from dusk.",
  },
  {
    id: "eel",
    name: "Eel",
    least: 250,
    typical: 700,
    most: 2500,
    fight: 0.5,
    often: 3,
    spots: { reeds: 0.6, open: 0.5, deep: 1 },
    periods: { dawn: 0.3, morning: 0.1, afternoon: 0.1, dusk: 1, night: 3 },
    hint: "Feeds in the dark: deep water at night.",
  },
  {
    id: "zander",
    name: "Zander",
    least: 800,
    typical: 2500,
    most: 7000,
    fight: 0.6,
    often: 2,
    spots: { reeds: 0.1, open: 0.5, deep: 1 },
    periods: { dawn: 0.5, morning: 0.2, afternoon: 0.2, dusk: 1.5, night: 2 },
    hint: "A glassy-eyed hunter of the deep water at dusk and night.",
  },
  {
    id: "pike",
    name: "Pike",
    least: 1500,
    typical: 4000,
    most: 11000,
    fight: 0.85,
    often: 2,
    spots: { reeds: 1, open: 0.6, deep: 0.6 },
    periods: { dawn: 1.2, morning: 1, afternoon: 1, dusk: 1, night: 0.2 },
    hint: "Lies in wait by the reeds by day. A long, hard fight.",
  },
  {
    id: "common-carp",
    name: "Common carp",
    least: 2000,
    typical: 5500,
    most: 14000,
    fight: 0.9,
    often: 2,
    spots: { reeds: 0.5, open: 0.6, deep: 1 },
    periods: { dawn: 1, morning: 0.6, afternoon: 0.6, dusk: 1.2, night: 1.5 },
    hint: "Big, strong and wary; deep water, from dusk to dawn.",
  },
  {
    id: "mirror-carp",
    name: "Mirror carp",
    least: 2500,
    typical: 6500,
    most: 16000,
    fight: 0.95,
    often: 0.7,
    spots: { reeds: 0.4, open: 0.5, deep: 1 },
    periods: { dawn: 1, morning: 0.6, afternoon: 0.6, dusk: 1.2, night: 1.5 },
    hint: "The rarest here, with a few big scales like mirrors.",
  },
];

const BY_ID = new Map(SPECIES.map((species) => [species.id, species]));
export const speciesById = (id: string): Species | undefined => BY_ID.get(id);

/** The wait for a bite and the time to strike. */
export const BITE = {
  /** The wait after the float lands, before the multiplier for a tidy cast. */
  leastWaitMs: 4000,
  mostWaitMs: 11_000,
  /** A tidy cast brings the fish sooner. */
  tidyWait: 0.7,
  /** How long the float trembles before it goes under. */
  trembleMs: [900, 2000] as [number, number],
  /** How long the float stays under: strike in this time. */
  windowMs: 1800,
} as const;

/** A full charge, from nothing, in this long. */
export const CHARGE_MS = 1400;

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
   * unit of pull, up to a most that leaves half a second from "near breaking" to broken.
   */
  runRise: [0.1, 0.4] as [number, number],
  mostRise: 0.55,
  /** The least and most of a run's surge. */
  surge: [0.5, 1.15] as [number, number],
  /** How fast the line pays out (tension falls) a second once reeling stops. */
  fall: 0.6,
  /** Metres a second the line comes in while reeling a fish that is not running. */
  reelMetres: 1.2,
  /** Metres a second a running fish takes, against the reel's drag when held, and freely when not. */
  runTakesHeld: 0.35,
  runTakesFree: 1.6,
} as const;

export interface Bite {
  species: string;
  grams: number;
}

export interface Hooked extends Bite {
  /** How hard it pulls, from its kind and its size. */
  strength: number;
  /** Metres to the bank. */
  metres: number;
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
  spot: Spot;
  period: Period;
  /** The generator's state. */
  rng: number;
  /** Milliseconds since this phase began. */
  clock: number;
  /** Whether the button was held at the last step. */
  held: boolean;
  /** The cast's power while charging, 0 to 1. */
  power: number;
  tidy: boolean;
  /** While waiting: when the float trembles and when it goes under, from the cast. */
  trembleAt: number;
  biteAt: number;
  bite: Bite | null;
  fish: Hooked | null;
  lost: LostWhy | null;
}

export interface Input {
  /** Whether the button is held now. */
  holding: boolean;
  /** Whether it was pressed since the last step, even if let go again already. */
  tapped: boolean;
  /** The time of day now, taken up by the next cast. */
  period: Period;
}

export type FishEvent =
  | { type: "charging" }
  | { type: "cast"; spot: Spot; tidy: boolean }
  | { type: "tremble" }
  | { type: "bite" }
  | { type: "hooked"; feel: "small" | "good" | "big" }
  | { type: "run" }
  | { type: "warn" }
  | { type: "slack" }
  | { type: "tiring" }
  | { type: "landed"; species: string; grams: number }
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

/** A weight between least and most, most often near the typical one (a triangular spread). */
function weigh(state: { rng: number }, species: Species): number {
  const { least, typical, most } = species;
  const u = draw(state);
  const split = (typical - least) / (most - least);
  const grams =
    u < split ? least + Math.sqrt(u * (most - least) * (typical - least)) : most - Math.sqrt((1 - u) * (most - least) * (most - typical));
  return Math.round(Math.min(most, Math.max(least, grams)));
}

function pickSpecies(state: { rng: number }, spot: Spot, period: Period): Species {
  const weights = SPECIES.map((species) => species.often * species.spots[spot] * species.periods[period]);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let left = draw(state) * total;
  for (let index = 0; index < SPECIES.length; index += 1) {
    left -= weights[index]!;
    if (left < 0 && weights[index]! > 0) return SPECIES[index]!;
  }
  return SPECIES.find((_, index) => weights[index]! > 0)!;
}

/** The fish that bites at a spot and time of day, from a seed. */
export function chooseFish(seed: number, spot: Spot, period: Period): Bite {
  const state = { rng: seed >>> 0 };
  const species = pickSpecies(state, spot, period);
  return { species: species.id, grams: weigh(state, species) };
}

/** The time of day after so many casts: each lasts a few casts, from dawn round to night and dawn again. */
export function periodOf(casts: number): Period {
  return PERIODS[Math.floor(Math.max(0, casts) / CASTS_A_PERIOD) % PERIODS.length]!;
}

// ── A round ──

export function newRound(seed: number, spot: Spot, period: Period = "morning"): Round {
  return {
    phase: "ready",
    spot,
    period,
    rng: seed >>> 0,
    clock: 0,
    held: false,
    power: 0,
    tidy: false,
    trembleAt: 0,
    biteAt: 0,
    bite: null,
    fish: null,
    lost: null,
  };
}

/** Chooses another spot; only before a cast, or once a fish is landed or lost. */
export function chooseSpot(round: Round, spot: Spot): Round {
  if (round.phase === "charging" || round.phase === "waiting" || round.phase === "bite" || round.phase === "playing") return round;
  return { ...round, spot };
}

/** How hard a fish pulls: its kind's fight, more for a big one of its kind. */
export function strengthOf(bite: Bite): number {
  const species = speciesById(bite.species)!;
  const size = (bite.grams - species.least) / (species.most - species.least);
  return species.fight * (0.75 + 0.6 * size);
}

function feelOf(bite: Bite): "small" | "good" | "big" {
  const strength = strengthOf(bite);
  return strength < 0.3 ? "small" : strength < 0.65 ? "good" : "big";
}

function hook(round: Round): Round {
  const bite = round.bite!;
  return {
    ...round,
    phase: "playing",
    clock: 0,
    fish: {
      ...bite,
      strength: strengthOf(bite),
      metres: SPOT_METRES[round.spot],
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

function cast(round: Round, period: Period, events: FishEvent[]): Round {
  const [low, high] = SPOT_POWER[round.spot];
  const tidy = round.power >= low && round.power <= high;
  const state = { rng: round.rng };
  const wait = between(state, BITE.leastWaitMs, BITE.mostWaitMs) * (tidy ? BITE.tidyWait : 1);
  const tremble = between(state, BITE.trembleMs[0], BITE.trembleMs[1]);
  events.push({ type: "cast", spot: round.spot, tidy });
  return {
    ...round,
    phase: "waiting",
    period,
    rng: state.rng,
    clock: 0,
    tidy,
    biteAt: Math.round(wait),
    trembleAt: Math.round(Math.max(0, wait - tremble)),
    bite: null,
    fish: null,
    lost: null,
  };
}

const lose = (round: Round, why: LostWhy, events: FishEvent[]): Round => {
  events.push({ type: "lost", why });
  return { ...round, phase: "lost", clock: 0, lost: why };
};

/** The fish's half of a moment of the fight, `ms` long: it runs, pulls, tires, and the line answers the reel. */
function fight(round: Round, ms: number, holding: boolean, events: FishEvent[]): Round {
  const state = { rng: round.rng };
  const fish = { ...round.fish! };
  const seconds = ms / 1000;
  const { strength } = fish;

  // A run starts by chance, more often for a strong, fresh fish; a worn-out fish no longer runs.
  if (fish.running <= 0 && fish.stamina > 0.12) {
    const perSecond = 0.06 + 0.32 * strength * fish.stamina;
    if (draw(state) < perSecond * seconds) {
      fish.running = Math.round(between(state, 900, 1500 + 2200 * strength * fish.stamina));
      fish.surge = between(state, TENSION.surge[0], TENSION.surge[1]);
      events.push({ type: "run" });
    }
  }
  const running = fish.running > 0;
  const pull = strength * (0.55 + 0.75 * fish.stamina);

  if (holding) {
    if (running) {
      fish.tension += Math.min(TENSION.mostRise, (TENSION.runRise[0] + TENSION.runRise[1] * pull) * fish.surge) * seconds;
      fish.metres += TENSION.runTakesHeld * pull * seconds;
    } else {
      // Reeling a fish that is not running: the line comes in, held at a tension the fish's weight sets.
      const steady = 0.3 + 0.35 * strength * fish.stamina;
      fish.tension += (steady - fish.tension) * Math.min(1, 1.8 * seconds);
      fish.metres -= TENSION.reelMetres * (1 - 0.7 * strength * fish.stamina) * seconds;
    }
  } else if (running) {
    // Let go while it runs: the line pays out against the drag, and goes neither slack nor tight.
    const steady = 0.3 + 0.15 * pull;
    fish.tension += (steady - fish.tension) * Math.min(1, 1.4 * seconds);
    fish.metres += TENSION.runTakesFree * pull * seconds;
  } else {
    fish.tension -= TENSION.fall * seconds;
  }
  fish.tension = Math.max(0, fish.tension);
  fish.running = Math.max(0, fish.running - ms);
  fish.metres = Math.min(SPOT_METRES.deep + 12, fish.metres);

  // A fish tires by working against the line, and more when it runs.
  const effort = (running ? 0.07 : 0.025) + 0.06 * fish.tension;
  fish.stamina = Math.max(0, fish.stamina - (effort / (0.6 + strength)) * seconds);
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
  if (fish.slackFor >= TENSION.slackMs) return lose(next, "slack", events);
  if (fish.metres <= 0.5) {
    events.push({ type: "landed", species: fish.species, grams: fish.grams });
    return { ...next, phase: "landed", clock: 0, fish: { ...fish, metres: 0 } };
  }
  return next;
}

/**
 * Moves the round on by `ms`. A press (the button going down, or a tap since the last step) casts,
 * strikes or starts the next cast; holding charges the cast and reels; letting go casts and eases off.
 */
export function step(round: Round, ms: number, input: Input): { round: Round; events: FishEvent[] } {
  const events: FishEvent[] = [];
  const pressed = (input.holding && !round.held) || input.tapped;
  const released = !input.holding && (round.held || input.tapped);
  let next: Round = { ...round, held: input.holding };

  switch (next.phase) {
    case "ready":
    case "landed":
    case "lost":
      if (pressed) {
        next = { ...next, phase: "charging", clock: 0, power: 0, bite: null, fish: null, lost: null };
        events.push({ type: "charging" });
        if (released) next = cast(next, input.period, events);
      }
      break;
    case "charging":
      if (released) next = cast(next, input.period, events);
      else next = { ...next, clock: next.clock + ms, power: Math.min(1, next.power + ms / CHARGE_MS) };
      break;
    case "waiting": {
      if (pressed) {
        next = lose(next, "early", events);
        break;
      }
      const clock = next.clock + ms;
      if (next.clock < next.trembleAt && clock >= next.trembleAt) events.push({ type: "tremble" });
      if (clock >= next.biteAt) {
        const state = { rng: next.rng };
        const species = pickSpecies(state, next.spot, next.period);
        const bite = { species: species.id, grams: weigh(state, species) };
        events.push({ type: "bite" });
        next = { ...next, phase: "bite", clock: 0, rng: state.rng, bite };
      } else next = { ...next, clock };
      break;
    }
    case "bite":
      if (pressed) {
        next = hook(next);
        events.push({ type: "hooked", feel: feelOf(next.bite!) });
        // Held on from the strike, the reel turns at once.
        if (input.holding) next = fight(next, ms, true, events);
      } else if (next.clock + ms > BITE.windowMs) next = lose(next, "late", events);
      else next = { ...next, clock: next.clock + ms };
      break;
    case "playing":
      next = fight(next, ms, input.holding, events);
      break;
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

// ── Weights ──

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
  return grams < 1000 ? `${grams} g` : `${(grams / 1000).toFixed(2)} kg`;
}

// ── Kept on this device ──

export interface LogEntry {
  caught: number;
  /** The heaviest of the kind, in grams. */
  best: number;
}

export interface Kept {
  version: 1;
  casts: number;
  spot: Spot;
  introSeen: boolean;
  vibrate: boolean;
  log: Record<string, LogEntry>;
  best: Bite | null;
}

export const SAVE_KEY = "fishing";

export function freshKept(): Kept {
  return { version: 1, casts: 0, spot: "open", introSeen: false, vibrate: true, log: {}, best: null };
}

const count = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) < 1e9;

/**
 * What was kept, read field by field: anything damaged is set back to its start, and a damaged
 * line of the log is left out rather than losing the rest. Another version starts afresh.
 */
export function readKept(value: unknown): Kept {
  const fresh = freshKept();
  if (!value || typeof value !== "object") return fresh;
  const kept = value as Record<string, unknown>;
  if (kept.version !== 1) return fresh;
  const log: Record<string, LogEntry> = {};
  if (kept.log && typeof kept.log === "object") {
    for (const [id, entry] of Object.entries(kept.log as Record<string, unknown>)) {
      if (!BY_ID.has(id) || !entry || typeof entry !== "object") continue;
      const { caught, best } = entry as Record<string, unknown>;
      if (count(caught) && caught > 0 && count(best)) log[id] = { caught, best };
    }
  }
  const best = kept.best as Record<string, unknown> | null | undefined;
  const bestOk = !!best && typeof best === "object" && typeof best.species === "string" && !!log[best.species] && count(best.grams);
  return {
    version: 1,
    casts: count(kept.casts) ? kept.casts : 0,
    spot: SPOTS.includes(kept.spot as Spot) ? (kept.spot as Spot) : fresh.spot,
    introSeen: typeof kept.introSeen === "boolean" ? kept.introSeen : false,
    vibrate: typeof kept.vibrate === "boolean" ? kept.vibrate : true,
    log,
    best: bestOk ? { species: best.species as string, grams: best.grams as number } : bestOf(log),
  };
}

function bestOf(log: Record<string, LogEntry>): Bite | null {
  let best: Bite | null = null;
  for (const [species, entry] of Object.entries(log)) if (!best || entry.best > best.grams) best = { species, grams: entry.best };
  return best;
}

/** A fish landed: its line of the log, and the best of all. */
export function recordCatch(
  kept: Kept,
  species: string,
  grams: number,
): { kept: Kept; first: boolean; speciesBest: boolean; personalBest: boolean } {
  const before = kept.log[species];
  const speciesBest = !before || grams > before.best;
  const personalBest = !kept.best || grams > kept.best.grams;
  return {
    kept: {
      ...kept,
      log: { ...kept.log, [species]: { caught: (before?.caught ?? 0) + 1, best: Math.max(before?.best ?? 0, grams) } },
      best: personalBest ? { species, grams } : kept.best,
    },
    first: !before,
    speciesBest,
    personalBest,
  };
}
