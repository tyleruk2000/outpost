/**
 * Fishing's rules, without the screen: the cast, the wait and the bite, the strike window,
 * the line's tension while a fish is played, which fish bites where and when, and the
 * catch log kept on this device.
 */
import { describe, expect, it } from "vitest";
import {
  BITE,
  chooseFish,
  type FishEvent,
  freshKept,
  type Input,
  newRound,
  type Period,
  periodOf,
  type Round,
  readKept,
  recordCatch,
  SPECIES,
  type Spot,
  speciesById,
  step,
  TENSION,
  tensionWord,
  weightWords,
} from "./engine";

const TICK = 50;
const idle: Input = { holding: false, tapped: false, period: "morning" };
const hold: Input = { holding: true, tapped: false, period: "morning" };
const tap: Input = { holding: false, tapped: true, period: "morning" };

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
function toBite(seed: number, spot: Spot = "open", period: Period = "morning"): Round {
  let round = step(newRound(seed, spot), 0, { ...tap, period }).round;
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

function hooked(seed: number, species: string, grams: number, spot: Spot = "open"): Round {
  const bite = toBite(seed, spot);
  const fixed: Round = { ...bite, bite: { species, grams } };
  const struck = step(fixed, 0, tap).round;
  expect(struck.phase).toBe("playing");
  return struck;
}

describe("the cast", () => {
  it("charges while held and casts on release, a tidy cast when the power suits the spot", () => {
    let round = newRound(1, "deep");
    round = step(round, 0, hold).round;
    expect(round.phase).toBe("charging");
    round = run(round, 1000, hold).round;
    expect(round.power).toBeGreaterThan(0.6);
    const { round: cast, events } = run(round, TICK, idle);
    expect(cast.phase).toBe("waiting");
    expect(events).toContainEqual({ type: "cast", spot: "deep", tidy: true });
  });

  it("still lands a tap on the chosen spot, only not tidily", () => {
    const { round, events } = run(newRound(1, "reeds"), TICK, tap);
    expect(round.phase).toBe("waiting");
    expect(round.spot).toBe("reeds");
    expect(events).toContainEqual({ type: "cast", spot: "reeds", tidy: false });
  });
});

describe("the bite", () => {
  it("comes after a random wait inside the stated bounds, with a tremble first, and the same seed waits the same", () => {
    const waits: number[] = [];
    for (let seed = 1; seed <= 60; seed += 1) {
      let round = step(newRound(seed, "open"), 0, tap).round;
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
    const bite = toBite(3);
    const { round, events } = run(run(bite, BITE.windowMs - 200).round, TICK, tap);
    expect(round.phase).toBe("playing");
    expect(events.map((event) => event.type)).toContain("hooked");
  });

  it("is lost by a strike before it, and by waiting too long after it", () => {
    const early = step(run(step(newRound(4, "open"), 0, tap).round, 500).round, TICK, tap);
    expect(early.round.phase).toBe("lost");
    expect(early.round.lost).toBe("early");
    const late = run(toBite(4), BITE.windowMs + TICK);
    expect(late.round.phase).toBe("lost");
    expect(late.round.lost).toBe("late");
  });
});

describe("playing a fish", () => {
  it("lands a roach for a careful player well inside a minute, nearly every time", () => {
    let landed = 0;
    const times: number[] = [];
    for (let seed = 1; seed <= 100; seed += 1) {
      const { round, ms } = playCarefully(hooked(seed, "roach", 250));
      if (round.phase === "landed") {
        landed += 1;
        times.push(ms);
      }
    }
    expect(landed).toBeGreaterThanOrEqual(98);
    expect(Math.max(...times)).toBeLessThan(45_000);
  });

  it("breaks the line when a big carp is held hard all the way", () => {
    let snapped = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      let round = hooked(seed, "common-carp", 9000, "deep");
      for (let ms = 0; ms < 180_000 && round.phase === "playing"; ms += TICK) round = step(round, TICK, hold).round;
      if (round.lost === "snapped") snapped += 1;
    }
    expect(snapped).toBeGreaterThanOrEqual(36);
  });

  it("lands most carp for a first-timer who eases off at the warning, a little slowly, and loses some", () => {
    let landed = 0;
    let careful = 0;
    for (let seed = 1; seed <= 100; seed += 1) {
      if (playCarefully(hooked(seed, "common-carp", 5500, "deep"), 450, TENSION.warn).round.phase === "landed") landed += 1;
      if (playCarefully(hooked(seed, "common-carp", 5500, "deep")).round.phase === "landed") careful += 1;
    }
    expect(landed).toBeGreaterThanOrEqual(50);
    expect(landed).toBeLessThanOrEqual(90);
    // Easing off sooner and quicker is rewarded.
    expect(careful).toBeGreaterThan(landed);
  });

  it("lets the fish shake free when the line stays slack too long", () => {
    // Left alone, the line goes slack between the fish's runs, and in the end it is long enough.
    let round = hooked(5, "roach", 250);
    const events: FishEvent[] = [];
    for (let ms = 0; ms < 60_000 && round.phase === "playing"; ms += TICK) {
      const next = step(round, TICK, idle);
      round = next.round;
      events.push(...next.events);
    }
    expect(round.phase).toBe("lost");
    expect(round.lost).toBe("slack");
    expect(events.map((event) => event.type)).toContain("slack");
  });

  it("warns before the line breaks", () => {
    let round = hooked(6, "pike", 7000, "reeds");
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

describe("which fish bites", () => {
  it("follows the spot and the time of day, and never picks a fish that is not there", () => {
    const count = (spot: Spot, period: Period) => {
      const seen: Record<string, number> = {};
      for (let seed = 1; seed <= 2000; seed += 1) {
        const fish = chooseFish(seed, spot, period);
        seen[fish.species] = (seen[fish.species] ?? 0) + 1;
        const species = speciesById(fish.species)!;
        expect(fish.grams).toBeGreaterThanOrEqual(species.least);
        expect(fish.grams).toBeLessThanOrEqual(species.most);
      }
      return seen;
    };
    const deepNight = count("deep", "night");
    const reedsMorning = count("reeds", "morning");
    expect(deepNight.rudd ?? 0).toBe(0);
    expect(deepNight.gudgeon ?? 0).toBe(0);
    expect((deepNight.eel ?? 0) + (deepNight.bream ?? 0)).toBeGreaterThan(reedsMorning.eel ?? 0);
    expect(reedsMorning.rudd ?? 0).toBeGreaterThan(deepNight.rudd ?? 0);
    // The rarest fish are rare everywhere.
    for (const seen of [deepNight, reedsMorning]) expect(seen["mirror-carp"] ?? 0).toBeLessThan(150);
    expect(deepNight["mirror-carp"] ?? 0).toBeGreaterThan(0);
  });

  it("weighs most fish near the typical weight and few near the most", () => {
    const grams = Array.from({ length: 1000 }, (_, index) => chooseFish(index + 1, "open", "morning")).filter(
      (fish) => fish.species === "roach",
    );
    const big = grams.filter((fish) => fish.grams > 700).length;
    expect(big / grams.length).toBeLessThan(0.15);
  });

  it("has a dozen or so species, each with a name, a hint and weights in order", () => {
    expect(SPECIES.length).toBeGreaterThanOrEqual(12);
    for (const species of SPECIES) {
      expect(species.least).toBeLessThan(species.typical);
      expect(species.typical).toBeLessThan(species.most);
      expect(species.hint.length).toBeGreaterThan(10);
    }
  });

  it("moves the time of day on every few casts, through the day and round again", () => {
    expect(periodOf(0)).toBe("dawn");
    const seen = Array.from({ length: 25 }, (_, casts) => periodOf(casts));
    expect(new Set(seen)).toEqual(new Set(["dawn", "morning", "afternoon", "dusk", "night"]));
    expect(periodOf(20)).toBe(periodOf(0));
  });
});

describe("the catch log", () => {
  it("counts each species, keeps its best weight and the best of all", () => {
    let kept = freshKept();
    let result = recordCatch(kept, "roach", 200);
    expect(result).toMatchObject({ first: true, speciesBest: true, personalBest: true });
    kept = result.kept;
    result = recordCatch(kept, "roach", 150);
    expect(result).toMatchObject({ first: false, speciesBest: false, personalBest: false });
    kept = result.kept;
    result = recordCatch(kept, "tench", 1800);
    kept = result.kept;
    expect(result.personalBest).toBe(true);
    expect(kept.log.roach).toEqual({ caught: 2, best: 200 });
    expect(kept.best).toEqual({ species: "tench", grams: 1800 });
  });

  it("reads back what it wrote, and keeps what it can of a damaged copy", () => {
    const kept = recordCatch(freshKept(), "perch", 400).kept;
    expect(readKept(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    expect(readKept(null)).toEqual(freshKept());
    expect(readKept("rubbish")).toEqual(freshKept());
    expect(readKept({ version: 9, log: { roach: { caught: 3, best: 100 } } })).toEqual(freshKept());
    const damaged = readKept({
      version: 1,
      casts: -4,
      spot: "the moon",
      introSeen: "yes",
      vibrate: false,
      log: { roach: { caught: 3, best: 120 }, shark: { caught: 1, best: 9 }, perch: { caught: "lots", best: 1 }, __proto__: {} },
      best: { species: "roach", grams: "heavy" },
    });
    expect(damaged.casts).toBe(0);
    expect(damaged.spot).toBe("open");
    expect(damaged.introSeen).toBe(false);
    expect(damaged.vibrate).toBe(false);
    expect(damaged.log).toEqual({ roach: { caught: 3, best: 120 } });
    // A best of all that cannot be read is worked out again from the log.
    expect(damaged.best).toEqual({ species: "roach", grams: 120 });
  });
});

describe("weights in words", () => {
  it("says pounds and ounces, as British anglers do", () => {
    expect(weightWords(10)).toBe("under 1 oz");
    expect(weightWords(170)).toBe("6 oz");
    expect(weightWords(454)).toBe("1 lb");
    expect(weightWords(1080)).toBe("2 lb 6 oz");
    expect(weightWords(9000)).toBe("19 lb 13 oz");
  });
});
