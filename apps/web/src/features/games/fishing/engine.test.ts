/**
 * Fishing's rules, without the screen: the cast, the wait and the bite, the strike window, the
 * line's tension while a fish is played, how line strength and hook size change the fight, and
 * each kind of fishing's twist on the loop.
 */
import { describe, expect, it } from "vitest";
import {
  BITE,
  type Bite,
  type FishEvent,
  type Input,
  METHOD_RULES,
  newRound,
  onWallClock,
  PACE,
  type Pace,
  type Period,
  pauseRound,
  periodAt,
  periodOf,
  powerAt,
  type Round,
  rarityWait,
  type Setup,
  SPOT_POWER,
  settle,
  sizeFish,
  sizeWords,
  step,
  strengthOf,
  strikeWindow,
  TENSION,
  tensionWord,
  weightWords,
} from "./engine";
import type { MethodId, PoolEntry } from "./tackle";

const TICK = 50;
const idle: Input = { holding: false, tapped: false, period: "morning" };
const hold: Input = { holding: true, tapped: false, period: "morning" };
const tap: Input = { holding: false, tapped: true, period: "morning" };

const ROACH: PoolEntry = {
  id: "roach",
  chance: 1,
  lengthCm: { common: 25, max: 50 },
  weightKg: { common: 0.25, max: 1.8 },
  usualG: 250,
  smallHook: false,
};
const CARP: PoolEntry = {
  id: "carp",
  chance: 1,
  lengthCm: { common: 50, max: 120 },
  weightKg: { common: 4, max: 40 },
  usualG: 4000,
  smallHook: false,
};

function setup(method: MethodId = "float", pool: PoolEntry[] = [ROACH], more: Partial<Setup> = {}): Setup {
  return { method, pools: [pool, pool, pool], metres: [8, 15, 24], lineKg: 4, reach: 2, cushion: 1, lift: 1, ...more };
}

/** Runs the round for `ms` with the same input every tick, gathering what happened. */
function run(round: Round, ms: number, input: Input = idle): { round: Round; events: FishEvent[] } {
  const events: FishEvent[] = [];
  let current = round;
  for (let left = ms; left > 0; left -= TICK) {
    const next = step(current, Math.min(TICK, left), input);
    current = next.round;
    events.push(...next.events);
  }
  return { round: current, events };
}

/** Casts with a tap and waits for the bite. */
function toBite(seed: number, rig: Setup = setup(), spot = 1, period: Period = "morning"): Round {
  let round = step(newRound(seed, spot, rig), 0, { ...tap, period }).round;
  expect(round.phase).toBe("waiting");
  for (let ms = 0; ms < 60_000 && round.phase === "waiting"; ms += TICK) round = step(round, TICK, { ...idle, period }).round;
  expect(round.phase).toBe("bite");
  return round;
}

/**
 * Plays a hooked fish as a careful first-time player does: holds while the line is not tight, lets
 * go once it is near breaking, and is a few tenths of a second slow to notice either.
 */
function playCarefully(round: Round, reactionMs = 300, easeAt = 0.82, most = 180_000): { round: Round; ms: number } {
  let current = round;
  let holding = true;
  let noticed = 0;
  let ms = 0;
  while (current.phase === "playing" && ms < most) {
    const tension = current.fish!.tension;
    const want: boolean = holding ? tension < easeAt : tension < 0.55;
    if (want !== holding) {
      noticed += TICK;
      if (noticed >= reactionMs) {
        holding = want;
        noticed = 0;
      }
    } else noticed = 0;
    current = step(current, TICK, { ...idle, holding }).round;
    ms += TICK;
  }
  return { round: current, ms };
}

function bite(species: string, grams: number, lengthCm = 50, smallHook = false): Bite {
  return { species, grams, lengthCm, mass: grams, smallHook };
}

function hooked(seed: number, fish: Bite, rig: Setup = setup(), spot = 1): Round {
  const struck = step({ ...toBite(seed, rig, spot), bite: fish }, 0, tap).round;
  expect(struck.phase).toBe("playing");
  return struck;
}

const landedOf = (count: number, play: (seed: number) => Round) =>
  Array.from({ length: count }, (_, index) => play(index + 1)).filter((round) => round.phase === "landed").length;

describe("the cast", () => {
  it("charges while held and casts on release, a tidy cast when the power suits the spot", () => {
    let round = step(newRound(1, 2, setup()), 0, hold).round;
    expect(round.phase).toBe("charging");
    round = run(round, 1300, hold).round;
    expect(round.power).toBeGreaterThan(0.6);
    const { round: cast, events } = run(round, TICK, idle);
    expect(cast.phase).toBe("waiting");
    expect(events).toContainEqual({ type: "cast", spot: 2, tidy: true, short: false });
  });

  it("still lands a tap on the chosen spot, only not tidily", () => {
    const { round, events } = run(newRound(1, 0, setup()), TICK, tap);
    expect(round.phase).toBe("waiting");
    expect(events).toContainEqual({ type: "cast", spot: 0, tidy: false, short: false });
  });

  it("falls short of a spot beyond the rod's reach", () => {
    const { round, events } = run(newRound(1, 2, setup("float", [ROACH], { reach: 1 })), TICK, tap);
    expect(round.cast).toBe(1);
    expect(events).toContainEqual({ type: "cast", spot: 1, tidy: false, short: true });
  });
});

describe("the bite", () => {
  it("comes after a random wait inside the stated bounds, with a first sign, and the same seed waits the same", () => {
    const waits: number[] = [];
    for (let seed = 1; seed <= 60; seed += 1) {
      let round = step(newRound(seed, 1, setup()), 0, tap).round;
      const said: string[] = [];
      let ms = 0;
      while (round.phase === "waiting") {
        const next = step(round, TICK, idle);
        round = next.round;
        said.push(...next.events.map((event) => event.type));
        ms += TICK;
      }
      expect(said.indexOf("tremble")).toBeGreaterThanOrEqual(0);
      expect(said.indexOf("tremble")).toBeLessThan(said.indexOf("bite"));
      waits.push(ms);
    }
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(BITE.leastWaitMs * BITE.tidyWait);
    expect(Math.max(...waits)).toBeLessThanOrEqual(BITE.mostWaitMs + TICK);
    expect(new Set(waits).size).toBeGreaterThan(10);
    expect(toBite(7).clock).toBe(toBite(7).clock);
  });

  it("is hooked by a strike inside the window", () => {
    const { round, events } = run(run(toBite(3), METHOD_RULES.float.windowMs - 200).round, TICK, tap);
    expect(round.phase).toBe("playing");
    expect(events.map((event) => event.type)).toContain("hooked");
  });

  it("is lost by a strike before it, and by waiting too long after it", () => {
    const early = step(run(step(newRound(4, 1, setup()), 0, tap).round, 500).round, TICK, tap);
    expect(early.round.lost).toBe("early");
    const late = run(toBite(4), METHOD_RULES.float.windowMs + TICK);
    expect(late.round.lost).toBe("late");
  });

  it("never comes when nothing there takes the bait: the cast ends with nothing", () => {
    let round = step(newRound(4, 1, setup("float", [])), 0, tap).round;
    const events: FishEvent[] = [];
    for (let ms = 0; ms < 60_000 && round.phase === "waiting"; ms += TICK) {
      const next = step(round, TICK, idle);
      round = next.round;
      events.push(...next.events);
    }
    expect(round.lost).toBe("nothing");
    expect(events.map((event) => event.type)).not.toContain("tremble");
  });
});

describe("playing a fish", () => {
  it("lands a roach for a careful player well inside a minute, nearly every time", () => {
    const times: number[] = [];
    const landed = landedOf(100, (seed) => {
      const result = playCarefully(hooked(seed, bite("roach", 250, 25)));
      if (result.round.phase === "landed") times.push(result.ms);
      return result.round;
    });
    expect(landed).toBeGreaterThanOrEqual(98);
    expect(Math.max(...times)).toBeLessThan(45_000);
  });

  it("breaks a light line when a big carp is held hard all the way", () => {
    const snapped = Array.from({ length: 40 }, (_, index) => {
      let round = hooked(index + 1, bite("carp", 9000, 80), setup("float", [CARP], { lineKg: 4 }), 2);
      for (let ms = 0; ms < 180_000 && round.phase === "playing"; ms += TICK) round = step(round, TICK, hold).round;
      return round.lost;
    }).filter((why) => why === "snapped").length;
    expect(snapped).toBeGreaterThanOrEqual(36);
  });

  it("lands most carp on a fair line for a first-timer who eases off at the warning, and loses some", () => {
    const fair = setup("float", [CARP], { lineKg: 10 });
    const firstTimer = landedOf(100, (seed) => playCarefully(hooked(seed, bite("carp", 5500, 60), fair, 2), 450, TENSION.warn).round);
    const careful = landedOf(100, (seed) => playCarefully(hooked(seed, bite("carp", 5500, 60), fair, 2)).round);
    expect(firstTimer).toBeGreaterThanOrEqual(50);
    expect(firstTimer).toBeLessThanOrEqual(92);
    expect(careful).toBeGreaterThan(firstTimer);
  });

  it("makes a heavier line an easier fight, and a soft rod forgiving", () => {
    const play = (more: Partial<Setup>) =>
      landedOf(
        100,
        (seed) => playCarefully(hooked(seed, bite("carp", 6000, 60), setup("float", [CARP], more), 2), 450, TENSION.warn).round,
      );
    expect(play({ lineKg: 15 })).toBeGreaterThan(play({ lineKg: 6 }));
    expect(play({ lineKg: 6, cushion: 1.2 })).toBeGreaterThan(play({ lineKg: 6, cushion: 0.85 }));
    expect(strengthOf(6000, 6)).toBeGreaterThan(strengthOf(6000, 20));
    expect(strengthOf(9000, 10)).toBeGreaterThan(strengthOf(300, 10));
  });

  it("breaks a line far too weak for the fish, however carefully it is played", () => {
    const weak = setup("float", [CARP], { lineKg: 2 });
    expect(landedOf(30, (seed) => playCarefully(hooked(seed, bite("carp", 20_000, 100), weak, 1)).round)).toBe(0);
  });

  it("sometimes loses a fish whose hook is much too small for it", () => {
    const pulled = Array.from(
      { length: 60 },
      (_, index) => playCarefully(hooked(index + 1, bite("carp", 5000, 60, true), setup("float", [CARP], { lineKg: 15 }), 2)).round.lost,
    ).filter((why) => why === "hook").length;
    expect(pulled).toBeGreaterThan(10);
    expect(pulled).toBeLessThan(60);
  });

  it("lets the fish shake free when the line stays slack too long", () => {
    let round = hooked(5, bite("roach", 250, 25));
    const events: FishEvent[] = [];
    for (let ms = 0; ms < 60_000 && round.phase === "playing"; ms += TICK) {
      const next = step(round, TICK, idle);
      round = next.round;
      events.push(...next.events);
    }
    expect(round.lost).toBe("slack");
    expect(events.map((event) => event.type)).toContain("slack");
  });

  it("warns before the line breaks", () => {
    let round = hooked(6, bite("pike", 7000, 80), setup("float", [CARP], { lineKg: 3 }), 0);
    const events: string[] = [];
    for (let ms = 0; ms < 120_000 && round.phase === "playing"; ms += TICK) {
      const next = step(round, TICK, hold);
      round = next.round;
      events.push(...next.events.map((event) => event.type));
    }
    expect(round.lost).toBe("snapped");
    expect(events.indexOf("warn")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("warn")).toBeLessThan(events.indexOf("lost"));
  });

  it("names the tension in words", () => {
    expect(tensionWord(0.02)).toBe("Slack");
    expect(tensionWord(0.3)).toBe("Steady");
    expect(tensionWord(0.65)).toBe("Tight");
    expect(tensionWord(0.9)).toBe("Near breaking");
  });
});

describe("each kind of fishing", () => {
  const meanWait = (method: MethodId) => {
    let total = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      let round = step(newRound(seed, 1, setup(method)), 0, tap).round;
      while (round.phase === "waiting") {
        round = step(round, TICK, idle).round;
        total += TICK;
      }
    }
    return total / 40;
  };

  it("waits longer for a ledgered bait than a float", () => {
    expect(meanWait("ledger")).toBeGreaterThan(meanWait("float") * 1.2);
  });

  it("lands a fly cast out of time in a heap, and lets a fly drift past if nothing rises", () => {
    const heap = run(newRound(1, 1, setup("fly")), TICK, tap);
    expect(heap.round.lost).toBe("heap");
    let round = step(newRound(1, 1, setup("fly", [])), 0, hold).round;
    round = run(round, 800, hold).round;
    round = step(round, TICK, idle).round;
    expect(round.phase).toBe("waiting");
    round = run(round, (METHOD_RULES.fly.driftMs ?? 0) + 200).round;
    expect(round.lost).toBe("drifted");
  });

  it("brings a take on a lure only while it is wound at a steady pace, and then the fish hooks itself", () => {
    const cast = () => step(newRound(2, 1, setup("lure", [ROACH], { metres: [60, 60, 60] })), 0, tap).round;
    // Left still, no take comes however long it waits.
    expect(run(cast(), 30_000).round.phase).toBe("waiting");
    // Wound all the time, too fast: the lure comes back with nothing.
    expect(run(cast(), 60_000, hold).round.lost).toBe("retrieved");
    // Wound half the time: a take, and the fish is on.
    let round = cast();
    for (let ms = 0; ms < 60_000 && round.phase === "waiting"; ms += TICK) {
      round = step(round, TICK, { ...idle, holding: Math.floor(ms / 500) % 2 === 0 }).round;
    }
    if (round.phase === "bite") round = step(round, TICK, hold).round;
    expect(round.phase).toBe("playing");
  });

  it("lets a boat's bait down with one press, and that press is not a strike", () => {
    const { round, events } = run(newRound(3, 1, setup("boat")), 500, hold);
    expect(events.map((event) => event.type)).toEqual(["charging", "cast"]);
    expect(round.phase).toBe("waiting");
    expect(step(round, TICK, idle).round.phase).toBe("waiting");
  });
});

describe("sizes", () => {
  it("are near the usual length most often, never past the most, and say no weight where none is known", () => {
    const state = { rng: 9 };
    const fish = Array.from({ length: 500 }, () => sizeFish(state, ROACH));
    for (const each of fish) {
      expect(each.lengthCm!).toBeLessThanOrEqual(50);
      expect(each.grams!).toBeLessThanOrEqual(1800);
    }
    expect(fish.filter((each) => each.lengthCm! > 40).length / 500).toBeLessThan(0.15);
    const noWeight = sizeFish(state, { ...ROACH, weightKg: null });
    expect(noWeight.grams).toBeNull();
    expect(noWeight.mass).toBeGreaterThan(0);
    expect(sizeWords(noWeight)).toMatch(/^\d+ cm$/);
    // With no sourced size at all, nothing is said of its size, and it still has a mass to fight with.
    const unknown = sizeFish(state, { ...ROACH, lengthCm: null, weightKg: null, usualG: 3000 });
    expect(unknown).toMatchObject({ lengthCm: null, grams: null });
    expect(unknown.mass).toBeGreaterThan(1000);
    // Only the most known: never longer than it.
    for (let index = 0; index < 200; index += 1) {
      expect(sizeFish(state, { ...ROACH, lengthCm: { common: null, max: 40 }, weightKg: null }).lengthCm!).toBeLessThanOrEqual(40);
    }
    expect(sizeWords({ lengthCm: null, grams: null })).toBe("");
  });

  it("says weights in pounds and ounces, as British anglers do", () => {
    expect(weightWords(10)).toBe("under 1 oz");
    expect(weightWords(170)).toBe("6 oz");
    expect(weightWords(454)).toBe("1 lb");
    expect(weightWords(1080)).toBe("2 lb 6 oz");
    expect(sizeWords({ lengthCm: 41, grams: 1080 })).toBe("41 cm, 2 lb 6 oz (1.08 kg)");
  });

  it("moves the time of day on every few casts, through the day and round again", () => {
    expect(periodOf(0)).toBe("dawn");
    const seen = Array.from({ length: 20 }, (_, casts) => periodOf(casts));
    expect(new Set(seen)).toEqual(new Set(["dawn", "morning", "afternoon", "dusk", "night"]));
    expect(periodOf(20)).toBe(periodOf(0));
  });
});

describe("fairness", () => {
  it("plays the same whatever the frame rate: one long step is the same as five short ones", () => {
    for (const [seed, input] of [
      [11, hold],
      [12, idle],
      [13, { ...hold, holding: false }],
    ] as const) {
      const start = hooked(seed, bite("carp", 6000, 60), setup("float", [CARP], { lineKg: 6 }), 2);
      let fine = start;
      const fineEvents: FishEvent[] = [];
      for (let index = 0; index < 5; index += 1) {
        const next = step(fine, 50, input);
        fine = next.round;
        fineEvents.push(...next.events);
      }
      const coarse = step(start, 250, input);
      expect(coarse.round).toEqual(fine);
      expect(coarse.events).toEqual(fineEvents);
    }
  });

  it("never breaks the line while it is let go: a run then only takes line", () => {
    const giant: PoolEntry = { ...CARP, id: "giant", weightKg: { common: null, max: 300 }, lengthCm: null, usualG: 45_000 };
    for (let seed = 1; seed <= 40; seed += 1) {
      let round = hooked(seed, bite("giant", 150_000, 250), setup("trolling", [giant], { lineKg: 60 }), 1);
      // Reel only while the fish is not running, and never past "tight": let go at every run.
      for (let ms = 0; ms < 300_000 && round.phase === "playing"; ms += TICK) {
        const fish = round.fish!;
        round = step(round, TICK, { ...idle, holding: fish.running <= 0 && fish.tension < 0.6 }).round;
      }
      expect(round.lost, `seed ${seed}`).not.toBe("snapped");
    }
  });

  it("lets a fish too big for the gear run off all the line, if it is only ever let go", () => {
    let round = hooked(3, bite("carp", 40_000, 120), setup("float", [CARP], { lineKg: 2 }), 1);
    for (let ms = 0; ms < 300_000 && round.phase === "playing"; ms += TICK) {
      const fish = round.fish!;
      round = step(round, TICK, { ...idle, holding: fish.running <= 0 && fish.tension < 0.3 }).round;
    }
    expect(["spooled", "slack"]).toContain(round.lost);
  });

  it("gives no free time for a pause: a bite paused is missed, a fish paused takes line", () => {
    expect(pauseRound(toBite(5), "morning").round.lost).toBe("paused");
    const fish = hooked(5, bite("carp", 6000, 60), setup("float", [CARP], { lineKg: 10 }), 1);
    const paused = pauseRound({ ...fish, fish: { ...fish.fish!, running: 2000, tension: 0.6 } }, "morning").round;
    expect(paused.fish!.metres).toBeGreaterThan(fish.fish!.metres);
    expect(paused.held).toBe(false);
    // A cast half charged is put down.
    expect(pauseRound(run(step(newRound(1, 1, setup()), 0, hold).round, 300, hold).round, "morning").round.phase).toBe("ready");
  });
});

describe("by presses alone", () => {
  it("swings the power meter up and back, so a moment missed comes round again", () => {
    expect(powerAt(0)).toBe(0);
    expect(powerAt(800)).toBeCloseTo(0.5);
    expect(powerAt(1600)).toBeCloseTo(1);
    expect(powerAt(2400)).toBeCloseTo(0.5);
    expect(powerAt(3200)).toBeCloseTo(0);
  });

  /**
   * A player who never holds: each press turns the button on or off, as a screen reader or a switch does. It
   * starts the power meter and lets it go in the band, strikes at a bite, winds a lure steadily, and reels on
   * and off by the gauge.
   */
  function byPresses(method: MethodId, seed: number): Round {
    let round = newRound(seed, 1, setup(method, [ROACH], { metres: [12, 20, 30] }));
    let on = false;
    let wind: number | null = null;
    let tapped = false;
    for (let ms = 0; ms < 180_000; ms += TICK) {
      const rules = METHOD_RULES[method];
      if (round.phase === "ready" || round.phase === "lost") {
        if (rules.cast === "drop") tapped = true;
        else on = true;
      } else if (round.phase === "charging") {
        const [low, high] = SPOT_POWER[1]!;
        if (round.power > low + 0.05 && round.power < high - 0.05) on = false;
      } else if (round.phase === "waiting" && rules.retrieve) wind = 0.55;
      else if (round.phase === "bite" && round.clock >= 300) tapped = true;
      else if (round.phase === "playing") {
        wind = null;
        const tension = round.fish!.tension;
        if (on && tension >= 0.8) on = false;
        else if (!on && tension < 0.5) on = true;
      } else if (round.phase === "landed") return round;
      round = step(round, TICK, { holding: on, tapped, period: "morning", wind }).round;
      tapped = false;
    }
    return round;
  }

  for (const method of Object.keys(METHOD_RULES) as MethodId[]) {
    it(`lands a fish by ${method} without ever holding the button`, () => {
      const landed = [1, 2, 3, 4, 5].filter((seed) => byPresses(method, seed).phase === "landed").length;
      expect(landed).toBeGreaterThanOrEqual(4);
    });
  }
});

describe("sizes of the biggest fish", () => {
  it("draws a weight known only by its most well below it, most of the time", () => {
    const state = { rng: 21 };
    const giant: PoolEntry = { ...CARP, weightKg: { common: null, max: 900 }, lengthCm: null, usualG: 135_000 };
    const grams = Array.from({ length: 2000 }, () => sizeFish(state, giant).grams!).sort((a, b) => a - b);
    expect(grams[1000]!).toBeLessThan(900_000 * 0.25);
    expect(grams[1999]!).toBeLessThanOrEqual(900_000);
    expect(grams.filter((each) => each > 900_000 * 0.8).length / 2000).toBeLessThan(0.08);
  });
});

describe("the pace of a session", () => {
  const MIN = 60_000;
  const castAt = (seed: number, pace: Pace, method: MethodId = "float", pool: PoolEntry[] = [ROACH], period: Period = "morning") =>
    step(newRound(seed, 1, setup(method, pool), period, pace), 0, { ...tap, period }).round;
  const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;
  const waits = (pace: Pace, method: MethodId = "float", pool: PoolEntry[] = [ROACH], period: Period = "morning") =>
    Array.from({ length: 80 }, (_, index) => castAt(index + 1, pace, method, pool, period).biteAt);

  it("waits seconds at Quick, a few minutes Unhurried, and tens of minutes to hours when Patient", () => {
    expect(Math.max(...waits("quick"))).toBeLessThan(12_000);
    const unhurried = waits("unhurried");
    expect(Math.min(...unhurried)).toBeGreaterThanOrEqual(0.4 * MIN);
    expect(median(unhurried)).toBeGreaterThan(1 * MIN);
    expect(median(unhurried)).toBeLessThan(6 * MIN);
    const patient = waits("patient");
    expect(Math.min(...patient)).toBeGreaterThanOrEqual(4 * MIN);
    expect(median(patient)).toBeGreaterThan(15 * MIN);
    expect(Math.max(...patient)).toBeLessThanOrEqual(PACE.mostWaitMs);
  });

  it("varies the long wait by the kind of fishing, the time of day and how rare the fish is", () => {
    expect(median(waits("patient", "ledger"))).toBeGreaterThan(median(waits("patient", "float")));
    expect(median(waits("patient", "float", [ROACH], "dusk"))).toBeLessThan(median(waits("patient", "float", [ROACH], "afternoon")));
    // Two fish, one ten times rarer: waiting for the rare one is longer.
    const pool = [ROACH, { ...CARP, chance: 0.1 }];
    const rounds = Array.from({ length: 200 }, (_, index) => castAt(index + 1, "patient", "float", pool));
    const forRoach = rounds.filter((round) => round.coming?.species === "roach").map((round) => round.biteAt);
    const forCarp = rounds.filter((round) => round.coming?.species === "carp").map((round) => round.biteAt);
    expect(forCarp.length).toBeGreaterThan(3);
    expect(median(forCarp)).toBeGreaterThan(median(forRoach) * 1.5);
    expect(rarityWait(pool, pool[1]!)).toBeGreaterThan(rarityWait(pool, pool[0]!));
  });

  it("waits only somewhat longer for a lure or a fly, which are fished, not left", () => {
    const quick = median(waits("quick", "lure"));
    const patient = median(waits("patient", "lure"));
    expect(patient).toBeGreaterThan(quick * 2);
    expect(patient).toBeLessThan(60_000);
    expect(onWallClock(castAt(1, "patient", "lure"))).toBe(false);
    expect(onWallClock(castAt(1, "patient", "ledger"))).toBe(true);
    expect(onWallClock(castAt(1, "quick", "ledger"))).toBe(false);
  });

  it("runs a two-hour wait on in one jump, with no real time passing: a fish on that waits, or a bait gone", () => {
    const TWO_HOURS = 2 * 60 * MIN;
    // At night, a ledgered bait with a rare carp about: some waits run to hours.
    const pool = [ROACH, { ...CARP, chance: 0.05 }];
    const rounds = Array.from({ length: 300 }, (_, index) => castAt(index + 1, "patient", "ledger", pool, "night"));
    const outcome = (round: Round) => settle(round, TWO_HOURS).round;
    // Still waiting: the bite comes after two hours.
    const later = rounds.find((round) => round.biteAt > TWO_HOURS)!;
    expect(outcome(later)).toMatchObject({ phase: "waiting", clock: TWO_HOURS });
    // The bite came within the forgiving while: the fish is on, and waits for the strike.
    const on = rounds.find((round) => round.biteAt <= TWO_HOURS && round.biteAt + PACE.patient.holdMs > TWO_HOURS)!;
    const waiting = outcome(on);
    expect(waiting).toMatchObject({ phase: "bite", clock: TWO_HOURS - on.biteAt, bite: on.coming });
    expect(settle(on, TWO_HOURS).events).toEqual([{ type: "bite" }]);
    // Struck now, it is played as any other.
    expect(step(waiting, TICK, tap).round.phase).toBe("playing");
    // The bite came long before: the fish went with the bait.
    const gone = rounds.find((round) => round.biteAt + PACE.patient.holdMs < TWO_HOURS)!;
    expect(outcome(gone)).toMatchObject({ phase: "lost", lost: "missed" });
    // Told only that it went: never that a fish is still on, in the same breath as that it is gone.
    expect(settle(gone, TWO_HOURS).events).toEqual([{ type: "lost", why: "missed" }]);
  });

  it("ends a long wait the same however the time is cut up: in one jump, in pieces, or tick by tick", () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const start = castAt(seed, "unhurried");
      const at = start.biteAt + (seed % 3 === 0 ? PACE.unhurried.holdMs + 5_000 : 30_000);
      const whole = settle(start, at).round;
      let pieces = start;
      for (let left = at, piece = 1; left > 0; piece += 1) {
        const ms = Math.min(left, 7_777 * piece);
        pieces = settle(pieces, ms).round;
        left -= ms;
      }
      const ticks = run(start, at).round;
      expect(pieces, `seed ${seed}`).toEqual(whole);
      expect(ticks, `seed ${seed}`).toEqual(whole);
    }
  });

  it("gives a bite at a long pace a forgiving while, and loses nothing to a press while the bait waits", () => {
    let round = castAt(4, "unhurried");
    const checked = step(round, TICK, tap);
    expect(checked.round.phase).toBe("waiting");
    expect(checked.events).toEqual([{ type: "check" }]);
    round = settle(round, round.biteAt + 2 * MIN).round;
    expect(round.phase).toBe("bite");
    expect(step(round, TICK, tap).round.phase).toBe("playing");
    expect(strikeWindow(round)).toBe(PACE.unhurried.holdMs);
    // A pause, or the page hidden, does not stop the wall clock or miss the bite.
    expect(pauseRound(round, "morning").round).toEqual({ ...round, held: false });
  });

  it("leaves a quick round paused when the page was hidden", () => {
    const round = castAt(4, "quick");
    expect(settle(round, 60 * MIN).round).toBe(round);
  });

  it("tells the time of day from the clock", () => {
    expect([4, 5, 9, 13, 18, 22].map(periodAt)).toEqual(["night", "dawn", "morning", "afternoon", "dusk", "night"]);
  });
});

describe("calm mode", () => {
  const calmly = { ...idle, calm: true };

  it("is taken up at the cast, and gives a longer strike window", () => {
    const round = step(newRound(3, 1, setup()), 0, { ...tap, calm: true }).round;
    expect(round.calm).toBe(true);
    let bitten = round;
    while (bitten.phase === "waiting") bitten = step(bitten, TICK, calmly).round;
    const slow = run(bitten, METHOD_RULES.float.windowMs + 1000, calmly).round;
    expect(slow.phase).toBe("bite");
    expect(step(slow, TICK, { ...tap, calm: true }).round.phase).toBe("playing");
  });

  it("lands more fish for a first-timer than the usual fight, and seldom loses one", () => {
    const fair = setup("float", [CARP], { lineKg: 10 });
    const calmHooked = (seed: number) => ({ ...hooked(seed, bite("carp", 5500, 60), fair, 2), calm: true });
    const usual = landedOf(100, (seed) => playCarefully(hooked(seed, bite("carp", 5500, 60), fair, 2), 450, TENSION.warn).round);
    const calm = landedOf(100, (seed) => playCarefully(calmHooked(seed), 450, TENSION.warn).round);
    expect(calm).toBeGreaterThan(usual);
    expect(calm).toBeGreaterThanOrEqual(95);
  });

  it("still lets a fish go that is far too big for the line", () => {
    const weak = setup("float", [CARP], { lineKg: 2 });
    const landed = landedOf(20, (seed) => playCarefully({ ...hooked(seed, bite("carp", 20_000, 100), weak, 1), calm: true }).round);
    expect(landed).toBeLessThan(20);
  });
});
