/**
 * Several rods out at once, without the screen: each rod's wait is its own and deterministic from the
 * session's seed; one fish is played at a time, and a bite on another rod meanwhile waits (at a long
 * pace) or lets go as "busy"; the hand goes to a rod that bites while the rod in hand is idle; and
 * nothing can be taken in hand or put away mid-cast or mid-fight.
 */
import { describe, expect, it } from "vitest";
import { type Input, type Pace, type Setup, step } from "./engine";
import {
  addRod,
  chooseRod,
  handOf,
  MOST_RODS,
  type RodEvent,
  type Rods,
  removeRod,
  rodSeed,
  settleRods,
  startRods,
  stepRods,
} from "./rods";
import type { PoolEntry } from "./tackle";

const TICK = 50;
const idle: Input = { holding: false, tapped: false, period: "morning" };
const tap: Input = { ...idle, tapped: true };
const ROACH: PoolEntry = {
  id: "roach",
  chance: 1,
  lengthCm: { common: 25, max: 50 },
  weightKg: { common: 0.25, max: 1.8 },
  usualG: 250,
  smallHook: false,
};
const setup = (method: Setup["method"] = "ledger"): Setup => ({
  method,
  pools: [[ROACH], [ROACH], [ROACH]],
  metres: [8, 15, 24],
  lineKg: 4,
  reach: 2,
  cushion: 1,
  lift: 1,
});

/** Three rods out, each cast with a tap; the hand back on the first. */
function threeOut(seed: number, pace: Pace = "quick"): Rods {
  let state = startRods(seed, 1, setup(), "morning", pace);
  state = stepRods(state, 0, tap).state;
  state = stepRods(addRod(state, seed, setup()), 0, tap).state;
  state = stepRods(addRod(state, seed, setup()), 0, tap).state;
  return chooseRod(state, 0);
}

function run(state: Rods, ms: number, input: Input = idle): { state: Rods; events: RodEvent[] } {
  const events: RodEvent[] = [];
  let current = state;
  for (let left = ms; left > 0; left -= TICK) {
    const next = stepRods(current, Math.min(TICK, left), input);
    current = next.state;
    events.push(...next.events);
  }
  return { state: current, events };
}

describe("several rods", () => {
  it("are at most three, each with its own wait, all from the session's seed", () => {
    const state = threeOut(7);
    expect(state.rods).toHaveLength(MOST_RODS);
    expect(addRod(state, 7, setup()).rods).toHaveLength(MOST_RODS);
    expect(state.rods.every((round) => round.phase === "waiting")).toBe(true);
    expect(new Set(state.rods.map((round) => round.biteAt)).size).toBe(3);
    expect(threeOut(7)).toEqual(state);
    expect(threeOut(8)).not.toEqual(state);
    expect(new Set([0, 1, 2].map((index) => rodSeed(7, index))).size).toBe(3);
  });

  it("takes the hand to a rod that bites while the rod in hand only waits", () => {
    const state = threeOut(3);
    const first = Math.min(...state.rods.map((round) => round.biteAt));
    const biting = state.rods.findIndex((round) => round.biteAt === first);
    const { state: after, events } = run(state, first + TICK);
    if (biting !== 0) {
      expect(after.hand).toBe(biting);
      expect(events).toContainEqual({ rod: biting, event: { type: "hand" } });
    }
    expect(handOf(after).phase).toBe("bite");
    expect(stepRods(after, TICK, tap).state.rods[biting]!.phase).toBe("playing");
  });

  it("plays one fish at a time: at Quick, a bite on another rod meanwhile lets go, said as busy", () => {
    // Strike the first bite, then hold the fish without landing it (let go, then reel a little) while the others bite.
    let state = run(threeOut(11), 0).state;
    while (handOf(state).phase !== "bite") state = stepRods(state, TICK, idle).state;
    state = stepRods(state, TICK, tap).state;
    expect(handOf(state).phase).toBe("playing");
    const playing = state.hand;
    const events: RodEvent[] = [];
    for (let ms = 0; ms < 60_000 && handOf(state).phase === "playing"; ms += TICK) {
      const next = stepRods(state, TICK, { ...idle, holding: handOf(state).fish!.tension < 0.5 && ms % 4000 < 300 });
      state = next.state;
      events.push(...next.events);
      // The hand never leaves a fish being played.
      expect(state.hand).toBe(playing);
    }
    const busy = events.filter((each) => each.event.type === "lost" && each.event.why === "busy");
    expect(busy.length).toBeGreaterThan(0);
    expect(busy.every((each) => each.rod !== playing)).toBe(true);
    expect(events.some((each) => each.event.type === "lost" && each.event.why === "late")).toBe(false);
  });

  it("at a long pace holds a bite on another rod while a fish is played, to be struck after", () => {
    let state = threeOut(5, "unhurried");
    // Run on past every rod's bite, within the forgiving while.
    const last = Math.max(...state.rods.map((round) => round.biteAt));
    state = settleRods(state, last + 1000).state;
    expect(state.rods.every((round) => round.phase === "bite")).toBe(true);
    const struck = stepRods(state, TICK, tap).state;
    expect(handOf(struck).phase).toBe("playing");
    // The others still wait for the strike.
    expect(struck.rods.filter((round) => round.phase === "bite")).toHaveLength(2);
  });

  it("is not taken in hand, added or put away mid-cast or mid-fight", () => {
    let state = startRods(2, 1, setup("float"), "morning", "quick");
    state = addRod(state, 2, setup("float"));
    expect(state.hand).toBe(1);
    const charging = stepRods(state, 0, { ...idle, holding: true }).state;
    expect(handOf(charging).phase).toBe("charging");
    expect(chooseRod(charging, 0)).toBe(charging);
    expect(addRod(charging, 2, setup())).toBe(charging);
    expect(removeRod(charging, 1)).toBe(charging);
    // Between casts, a rod is put away and the hand stays on a rod.
    const away = removeRod(state, 1);
    expect(away.rods).toHaveLength(1);
    expect(away.hand).toBe(0);
    expect(removeRod(away, 0)).toBe(away);
  });

  it("gives a rod brought in and put out again a chance of its own, so its first fish is not one landed before", () => {
    let state = startRods(7, 1, setup(), "morning", "quick");
    state = addRod(state, 7, setup());
    const before = stepRods(state, 0, tap).state.rods[1]!;
    state = removeRod(state, 1);
    state = addRod(state, 7, setup());
    const again = stepRods(state, 0, tap).state.rods[1]!;
    expect(again.castKey).not.toBe(before.castKey);
    expect(again.biteAt === before.biteAt && again.rng === before.rng).toBe(false);
    expect(state.added).toBe(3);
  });

  it("is not brought in with a fish biting on it: the fish is struck or let go first", () => {
    let state = threeOut(5, "unhurried");
    const last = Math.max(...state.rods.map((round) => round.biteAt));
    state = settleRods(state, last + 1000).state;
    expect(state.rods.every((round) => round.phase === "bite")).toBe(true);
    for (const index of [0, 1, 2]) expect(removeRod(state, index)).toBe(state);
  });

  it("runs every rod on together over a long absence, the same as tick by tick", () => {
    const start = threeOut(9, "unhurried");
    const at = Math.max(...start.rods.map((round) => round.biteAt)) + 20_000;
    const jumped = settleRods(start, at).state;
    const ticked = run(start, at).state;
    expect(jumped.rods).toEqual(ticked.rods);
    // A lone round steps the same as a rod among others.
    const alone = step(start.rods[0]!, 0, idle).round;
    expect(alone).toEqual(start.rods[0]);
  });
});
