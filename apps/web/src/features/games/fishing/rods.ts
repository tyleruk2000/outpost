/**
 * Up to three rods out at once, as pure functions over the one-rod rules (engine.ts). Each rod is
 * a round of its own, with its own spot, tackle and chance (a seed made from the session's seed
 * and how many rods had been put out before it), so its wait is its own. One rod is in hand: the button, the spot and the
 * tackle act on it, and only it is pressed. The others sit: a still bait waits, and bites; a lure
 * not wound and a fly not watched come to nothing.
 *
 * One fish is played at a time. A bite on another rod while a fish is played waits if it can (at a
 * long pace a fish on a still bait waits minutes) and otherwise lets go, said plainly as "busy".
 * When a rod bites while the rod in hand is idle, the hand goes to it.
 */
import {
  type FishEvent,
  type Input,
  newRound,
  type Pace,
  type Period,
  pauseRound,
  type Round,
  type Setup,
  settle,
  step,
  withSetup,
} from "./engine";

export const MOST_RODS = 3;

export interface Rods {
  rods: Round[];
  /** The rod in hand, an index into `rods`. */
  hand: number;
  /**
   * How many rods have been put out on the visit, ever: the number of the next rod's seed. Not the count of rods
   * out, so a rod brought in and put out again draws a chance of its own and its first fish is not one landed before.
   */
  added: number;
}

/** Something that happened on a rod: a round's own event, or the hand going to it. */
export type RodEvent = { rod: number; event: FishEvent | { type: "hand" } };

/** The seed of each rod, from the session's: rods out at the same place and time still bite on their own. */
export function rodSeed(seed: number, index: number): number {
  let t = ((seed >>> 0) + Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  t = Math.imul(t ^ (t >>> 16), 0x85ebca6b) >>> 0;
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35) >>> 0;
  return (t ^ (t >>> 16)) >>> 0;
}

export function startRods(seed: number, spot: number, setup: Setup, period: Period, pace: Pace): Rods {
  return { rods: [newRound(rodSeed(seed, 0), spot, setup, period, pace)], hand: 0, added: 1 };
}

const between = (round: Round) => round.phase === "ready" || round.phase === "landed" || round.phase === "lost";
/** The rod in hand is busy: a cast being made, a fish being played, or a lure held on the wind. */
const busy = (round: Round) => round.phase === "charging" || round.phase === "playing" || round.held;

/** Another rod, set up as the one in hand and aimed at the same spot, taken in hand. */
export function addRod(state: Rods, seed: number, setup: Setup): Rods {
  const hand = state.rods[state.hand]!;
  if (state.rods.length >= MOST_RODS || busy(hand)) return state;
  const added = Math.max(state.added, state.rods.length);
  const round = newRound(rodSeed(seed, added), hand.spot, setup, hand.period, hand.tempo);
  return { rods: [...state.rods, round], hand: state.rods.length, added: added + 1 };
}

/** Whether a rod can be brought in: not with a fish biting or on, nor with a cast being made. */
export const canBringIn = (round: Round): boolean => round.phase !== "playing" && round.phase !== "charging" && round.phase !== "bite";

/** Brings a rod in and puts it away: never the last, nor one with a fish biting or on, or a cast being made. */
export function removeRod(state: Rods, index: number): Rods {
  const round = state.rods[index];
  if (!round || state.rods.length <= 1 || !canBringIn(round)) return state;
  const rods = state.rods.filter((_, each) => each !== index);
  const hand = state.hand === index ? Math.min(index, rods.length - 1) : state.hand > index ? state.hand - 1 : state.hand;
  return { ...state, rods, hand };
}

/** Takes another rod in hand: not while the one in hand is casting, playing a fish or winding. */
export function chooseRod(state: Rods, index: number): Rods {
  if (index < 0 || index >= state.rods.length || index === state.hand || busy(state.rods[state.hand]!)) return state;
  return { ...state, hand: index };
}

/** The rod in hand takes up another spot, place or tackle (only between casts, as one rod). */
export function withHand(state: Rods, change: (round: Round) => Round): Rods {
  const round = state.rods[state.hand]!;
  const next = change(round);
  if (next === round) return state;
  return { ...state, rods: state.rods.map((each, index) => (index === state.hand ? next : each)) };
}

/** Each rod takes up its own setup (only between casts). */
export function withSetups(state: Rods, setups: readonly Setup[]): Rods {
  let changed = false;
  const rods = state.rods.map((round, index) => {
    const setup = setups[index];
    if (!setup || setup === round.setup) return round;
    const next = withSetup(round, setup);
    if (next !== round) changed = true;
    return next;
  });
  return changed ? { ...state, rods } : state;
}

/** The hand goes to a rod with a fish on when the rod in hand is idle. */
function follow(state: Rods, events: RodEvent[], wound: boolean): Rods {
  const hand = state.rods[state.hand]!;
  if (busy(hand) || hand.phase === "bite" || (hand.phase === "waiting" && wound)) return state;
  const biting = state.rods.findIndex((round, index) => index !== state.hand && round.phase === "bite");
  if (biting === -1) return state;
  events.push({ rod: biting, event: { type: "hand" } });
  return { ...state, hand: biting };
}

/**
 * Moves every rod on by `ms`: the rod in hand with the input, the others with nothing pressed. A bite that
 * lets go on another rod while a fish is played is "busy", not a late strike.
 */
export function stepRods(state: Rods, ms: number, input: Input): { state: Rods; events: RodEvent[] } {
  const events: RodEvent[] = [];
  const playing = state.rods[state.hand]!.phase === "playing";
  const idle: Input = { holding: false, tapped: false, period: input.period, wind: null, calm: input.calm };
  const rods = state.rods.map((round, index) => {
    const result = step(round, ms, index === state.hand ? input : idle);
    let next = result.round;
    for (const event of result.events) {
      if (
        index !== state.hand &&
        event.type === "lost" &&
        event.why === "late" &&
        (playing || state.rods[state.hand]!.phase === "playing")
      ) {
        next = { ...next, lost: "busy" };
        events.push({ rod: index, event: { type: "lost", why: "busy" } });
      } else events.push({ rod: index, event });
    }
    return next;
  });
  return { state: follow({ ...state, rods }, events, (input.wind ?? null) !== null), events };
}

/** Runs every rod on by `ms` of the wall clock at once (settle): what happened while the page was away. */
export function settleRods(state: Rods, ms: number): { state: Rods; events: RodEvent[] } {
  const events: RodEvent[] = [];
  const rods = state.rods.map((round, index) => {
    const result = settle(round, ms);
    for (const event of result.events) events.push({ rod: index, event });
    return result.round;
  });
  return { state: follow({ ...state, rods }, events, false), events };
}

/** Pauses every rod (pauseRound): a still bait at a long pace runs on regardless. */
export function pauseRods(state: Rods, period: Period): { state: Rods; events: RodEvent[] } {
  const events: RodEvent[] = [];
  const rods = state.rods.map((round, index) => {
    const result = pauseRound(round, period);
    for (const event of result.events) events.push({ rod: index, event });
    return result.round;
  });
  return { state: { ...state, rods }, events };
}

export const handOf = (state: Rods): Round => state.rods[state.hand]!;
export const allBetween = (state: Rods): boolean => state.rods.every(between);
