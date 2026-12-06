/**
 * The game against the real fish data: the light reader takes every entry, every kind of fishing
 * and piece of tackle the game offers is explained in it, and every bait a fish takes is one the
 * player can choose. Then places made from seeds, the fish that live in them, the tackle that takes
 * them, and the catch log.
 */
import { describe, expect, it } from "vitest";
import { parseFishData } from "./data";
import methods from "./data/methods.json";
import species from "./data/species.json";
import tackle from "./data/tackle.json";
import { METHOD_RULES, newRound, PACE, PACES, type Round, type Setup, settle, sizeFish, step } from "./engine";
import { shareOf, spotLikely, spotReason, whenWords } from "./learn";
import { addCatches, CatchStore, emptyLog, type Log, readLog, recordCatch } from "./log";
import { homeRegion, kindsFor, LAND, livesAt, makePlace, OCEANS, placeRegions, watersFor } from "./place";
import {
  baitKind,
  baitsFor,
  defaultRig,
  HOOKS,
  hookFor,
  LINES,
  linesFor,
  METHOD_NAMES,
  METHODS_FOR_KIND,
  type MethodId,
  poolFor,
  presentAt,
  RODS,
  rodsFor,
  startingMethod,
  usualGrams,
} from "./tackle";

const data = parseFishData({ species, methods, tackle });
const fish = (id: string) => data.byId.get(id)!;

describe("the fish data, as the game reads it", () => {
  it("takes every entry, and leaves out what it cannot use", () => {
    expect(data.dropped).toBe(0);
    expect(data.species.length).toBe(species.length);
    const good = species[0]!;
    const bad = parseFishData({
      species: [good, { ...good }, { ...good, id: "Bad Id" }, { ...good, id: "no-water", water: [] }, "rubbish"],
      methods: { methods: [{ id: "float" }] },
      tackle: "not tackle",
    });
    expect(bad.species.map((each) => each.id)).toEqual([good.id]);
    expect(bad.dropped).toBe(5);
    expect(bad.tackle.size).toBe(0);
  });

  it("explains every kind of fishing and every rod, line and hook the game offers", () => {
    for (const method of Object.keys(METHOD_NAMES) as MethodId[]) {
      expect(data.methods.get(method)?.what, method).toBeTruthy();
      expect(METHOD_RULES[method], method).toBeDefined();
    }
    for (const id of [...RODS.map((rod) => rod.id), ...LINES.map((line) => line.about ?? line.id), ...HOOKS])
      expect(data.tackle.get(id)?.what, id).toBeTruthy();
  });

  it("says when and why every kind of fishing and every piece of tackle is really used, in a line or two", () => {
    for (const item of [...data.methods.values(), ...data.tackle.values()]) {
      expect(item.why.length, item.id).toBeGreaterThan(20);
      // Read in under ten seconds: about thirty words at most.
      expect(item.why.split(/\s+/).length, item.id).toBeLessThanOrEqual(32);
    }
  });

  it("offers every bait a fish takes, with the kinds of fishing that take it", () => {
    for (const each of data.species) {
      for (const bait of each.baits) expect(data.tackleByName.has(bait.toLowerCase()), `${each.id}: ${bait}`).toBe(true);
      for (const method of each.methods) expect(method in METHOD_NAMES, `${each.id}: ${method}`).toBe(true);
    }
  });

  it("gives every fish a mass to fight with, from its sizes or its group, never nothing", () => {
    for (const each of data.species) expect(usualGrams(each), each.id).toBeGreaterThan(0);
  });

  it("has fish to catch in every region's every kind of place, near enough", () => {
    const empty: string[] = [];
    for (const region of [...LAND, ...OCEANS])
      for (const water of watersFor(region))
        for (const kind of kindsFor(region, water))
          if (presentAt(data, makePlace(1, region, water, kind)).length === 0) empty.push(`${region} ${water} ${kind}`);
    // A few combinations may have nothing in the list; the game says so. Most must have fish.
    expect(empty.length).toBeLessThan(10);
  });
});

describe("places", () => {
  it("are the same from the same seed, differ between seeds, and have three spots, nearest first", () => {
    const one = makePlace(1234, "europe", "fresh");
    expect(makePlace(1234, "europe", "fresh")).toEqual(one);
    const names = new Set(Array.from({ length: 40 }, (_, seed) => makePlace(seed + 1, "europe", "fresh").name));
    expect(names.size).toBeGreaterThan(20);
    expect(one.spots).toHaveLength(3);
    expect(one.spots[0].depthM).toBeLessThan(one.spots[2].depthM);
    expect(kindsFor("europe", "fresh")).toContain(one.kind);
  });

  it("keep fresh water to the land, and give an ocean only the sea", () => {
    expect(watersFor("atlantic")).toEqual(["sea"]);
    expect(makePlace(5, "pacific", "fresh").water).toBe("sea");
    expect(kindsFor("africa", "fresh")).not.toContain("ice");
    expect(kindsFor("arctic", "fresh")).toContain("ice");
    expect(placeRegions({ region: "europe", water: "sea" })).toContain("atlantic");
    expect(placeRegions({ region: "europe", water: "fresh" })).toEqual(["europe"]);
  });

  it("hold the fish of their water, kind and region only", () => {
    const lake = makePlace(1, "europe", "fresh", "lake");
    const here = presentAt(data, lake).map((each) => each.id);
    expect(here).toContain("rutilus-rutilus");
    expect(here).toContain("cyprinus-carpio");
    expect(here).not.toContain("gadus-morhua");
    expect(livesAt(fish("gadus-morhua"), { region: "europe", water: "sea", kind: "shore" })).toBe(true);
    expect(livesAt(fish("gadus-morhua"), { region: "europe", water: "fresh", kind: "lake" })).toBe(false);
    expect(livesAt(fish("dicentrarchus-labrax"), { region: "europe", water: "sea", kind: "estuary" })).toBe(true);
    expect(livesAt(fish("tinca-tinca"), { region: "europe", water: "sea", kind: "estuary" })).toBe(false);
  });

  it("start in the region the device's time zone suggests", () => {
    expect(homeRegion("Europe/London")).toBe("europe");
    expect(homeRegion("America/Chicago")).toBe("north-america");
    expect(homeRegion("America/Sao_Paulo")).toBe("south-america");
    expect(homeRegion("Australia/Hobart")).toBe("oceania");
    expect(homeRegion("")).toBe("europe");
  });
});

describe("tackle", () => {
  it("tells flies and lures from natural baits by their place in the tackle", () => {
    expect(baitKind(data, "dry fly")).toBe("fly");
    expect(baitKind(data, "streamer")).toBe("fly");
    expect(baitKind(data, "soft plastic")).toBe("lure");
    expect(baitKind(data, "feathers")).toBe("lure");
    expect(baitKind(data, "worm")).toBe("natural");
    expect(baitKind(data, "fish strip")).toBe("natural");
  });

  it("offers only the baits of a kind of fishing, those most fish here take first", () => {
    const lake = makePlace(1, "europe", "fresh", "lake");
    const float = baitsFor(data, lake, "float");
    expect(float[0]!.here).toBeGreaterThan(0);
    expect(float.every((each) => baitKind(data, each.bait) === "natural")).toBe(true);
    expect(baitsFor(data, lake, "fly").every((each) => baitKind(data, each.bait) === "fly")).toBe(true);
  });

  it("chooses a rig to start with on which something bites, wherever there are fish", () => {
    const missing: string[] = [];
    for (const region of [...LAND, ...OCEANS])
      for (const water of watersFor(region))
        for (const kind of kindsFor(region, water)) {
          const place = makePlace(7, region, water, kind);
          if (presentAt(data, place).length === 0) continue;
          const bites = (method: MethodId) => poolFor(data, place, 1, defaultRig(data, place, method)).pool.length > 0;
          // Where some kind of fishing the place offers takes a fish, the game starts with one that does.
          if (METHODS_FOR_KIND[kind].some(bites) && !bites(startingMethod(data, place))) missing.push(`${region} ${water} ${kind}`);
        }
    expect(missing).toEqual([]);
  });

  it("lets a fish bite only on a method and bait that take it, on a hook it can take", () => {
    const lake = makePlace(1, "europe", "fresh", "lake");
    const rig = { method: "float" as const, rod: "float-rod", line: "line-light", hook: hookFor(25), bait: "maggot" };
    const ids = poolFor(data, lake, 1, rig).pool.map((entry) => entry.id);
    expect(ids).toContain("rutilus-rutilus");
    expect(ids).not.toContain("esox-lucius");
    expect(poolFor(data, lake, 1, { ...rig, bait: "dry fly" }).nothing).toBe("bait");
    // The biggest hook does not go in a roach's mouth.
    expect(poolFor(data, lake, 1, { ...rig, hook: HOOKS.length - 1 }).pool.map((entry) => entry.id)).not.toContain("rutilus-rutilus");
    // A tiny hook in a big carp's mouth may pull free.
    const carp = poolFor(data, lake, 1, { ...rig, bait: "boilie", method: "ledger", hook: 0 }).pool.find(
      (entry) => entry.id === "cyprinus-carpio",
    );
    expect(carp?.smallHook).toBe(true);
  });

  it("makes a fish out of its depth rare at a spot", () => {
    const shore = makePlace(3, "europe", "sea", "shore");
    const rig = { method: "shore" as const, rod: "beach-rod", line: "line-heavy", hook: 3, bait: "lugworm" };
    const codAt = (depthM: number) =>
      poolFor(data, { ...shore, spots: shore.spots.map((each) => ({ ...each, depthM })) as typeof shore.spots }, 1, rig).pool.find(
        (entry) => entry.id === "gadus-morhua",
      )!.chance;
    // The data has cod from 9 m down.
    expect(codAt(3)).toBeLessThan(codAt(30) / 3);
  });
});

describe("the catch log", () => {
  const place = makePlace(42, "europe", "fresh", "lake");
  const where = { place, method: "float", bait: "worm", on: "2026-11-29" };

  it("counts each kind, keeps its longest and heaviest, and where and how the first was caught", () => {
    let result = recordCatch(emptyLog(), { species: "rutilus-rutilus", lengthCm: 24, grams: 220, mass: 220, smallHook: false }, where);
    expect(result).toMatchObject({ first: true, best: false });
    result = recordCatch(
      result.log,
      { species: "rutilus-rutilus", lengthCm: 30, grams: null, mass: 300, smallHook: false },
      { ...where, bait: "maggot" },
    );
    expect(result).toMatchObject({ first: false, best: true });
    expect(result.log.entries["rutilus-rutilus"]).toEqual({
      caught: 2,
      longestCm: 30,
      heaviestG: 220,
      first: { on: "2026-11-29", place: place.name, region: "europe", kind: "lake", seed: 42, method: "float", bait: "worm" },
    });
  });

  it("keeps a catch with no size as only a catch", () => {
    const log = recordCatch(emptyLog(), { species: "esox-lucius", lengthCm: null, grams: null, mass: 4000, smallHook: false }, where).log;
    expect(log.entries["esox-lucius"]).toMatchObject({ caught: 1, longestCm: null, heaviestG: null });
  });

  it("reads back what it wrote, keeps the lines of kinds no longer in the data, and leaves out only damaged lines", () => {
    const log = recordCatch(emptyLog(), { species: "gone-fish", lengthCm: 10, grams: 50, mass: 50, smallHook: false }, where).log;
    expect(readLog(JSON.parse(JSON.stringify(log)))).toEqual(log);
    expect(readLog(null)).toEqual(emptyLog());
    expect(readLog({ version: 1, log: {} })).toEqual(emptyLog());
    const good = log.entries["gone-fish"]!;
    const damaged = readLog({
      version: 2,
      entries: {
        "gone-fish": good,
        "Bad Id": good,
        roach: { ...good, caught: "lots" },
        perch: { ...good, first: { on: "today" } },
        ok: { ...good, heaviestG: null },
      },
    });
    expect(Object.keys(damaged.entries).sort()).toEqual(["gone-fish", "ok"]);
  });
});

describe("every fish in the list", () => {
  it("can bite somewhere: a place, a kind of fishing, a bait, a hook and a spot where it is in the pool", () => {
    const reached = new Set<string>();
    for (const region of [...LAND, ...OCEANS])
      for (const water of watersFor(region))
        for (const kind of kindsFor(region, water)) {
          const place = makePlace(12345, region, water, kind);
          if (!data.species.some((each) => livesAt(each, place))) continue;
          for (const method of METHODS_FOR_KIND[kind])
            for (const { bait } of baitsFor(data, place, method))
              for (let hook = 0; hook < HOOKS.length; hook += 1)
                for (let spot = 0; spot < 3; spot += 1)
                  for (const entry of poolFor(data, place, spot, { method, rod: "", line: "line-medium", hook, bait }).pool)
                    reached.add(entry.id);
        }
    expect(data.species.filter((each) => !reached.has(each.id)).map((each) => each.id)).toEqual([]);
  });

  /** Every fish played by a careful player with the right tackle: how often each is landed, and how long it takes. */
  function landing(calm: boolean, reactionMs = 300, easeAt = 0.82) {
    const TICK = 50;
    const careful = (round: Round) => {
      let current = round;
      let holding = true;
      let noticed = 0;
      let ms = 0;
      while (current.phase === "playing" && ms < 600_000) {
        const tension = current.fish!.tension;
        const want: boolean = holding ? tension < easeAt : tension < 0.55;
        if (want !== holding) {
          noticed += TICK;
          if (noticed >= reactionMs) {
            holding = want;
            noticed = 0;
          }
        } else noticed = 0;
        current = step(current, TICK, { holding, tapped: false, period: "morning" }).round;
        ms += TICK;
      }
      return { landed: current.phase === "landed", ms };
    };
    const rows: Array<{ id: string; rate: number; ms: number; grams: number }> = [];
    for (const each of data.species) {
      const entry = {
        id: each.id,
        chance: 1,
        lengthCm: each.lengthCm,
        weightKg: each.weightKg,
        usualG: usualGrams(each),
        smallHook: false,
      };
      let best = { rate: 0, ms: 0 };
      for (const method of each.methods.filter((one): one is MethodId => one in METHOD_RULES)) {
        // The right tackle: the heaviest line the kind of fishing takes, on its strongest rod.
        const line = linesFor(method).reduce((a, b) => (b.kg > a.kg ? b : a));
        const rod = rodsFor(method).reduce((a, b) => (b.lift > a.lift ? b : a));
        const setup: Setup = {
          method,
          pools: [[entry], [entry], [entry]],
          metres: [10, 20, 30],
          lineKg: line.kg,
          reach: 2,
          cushion: rod.cushion,
          lift: rod.lift,
        };
        const times: number[] = [];
        const N = 16;
        for (let seed = 1; seed <= N; seed += 1) {
          const bite = sizeFish({ rng: seed * 7 + 1 }, entry);
          const struck = step({ ...newRound(seed * 9973, 1, setup), phase: "bite", bite, clock: 0, calm }, 0, {
            holding: false,
            tapped: true,
            period: "morning",
          }).round;
          const result = careful(struck);
          if (result.landed) times.push(result.ms);
        }
        const rate = times.length / N;
        if (rate > best.rate) best = { rate, ms: times.sort((a, b) => a - b)[Math.floor(times.length / 2)]! };
      }
      rows.push({ id: each.id, rate: best.rate, ms: best.ms, grams: usualGrams(each) });
    }
    return rows;
  }
  const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;

  it("can be landed by a careful player with the right tackle, the giants after a long fight", () => {
    const rows = landing(false);
    expect(rows.filter((row) => row.rate < 0.25).map((row) => `${row.id} ${row.rate}`)).toEqual([]);
    const heaviest = [...rows].sort((a, b) => b.grams - a.grams).slice(0, 10);
    expect(median(heaviest.map((row) => row.ms))).toBeGreaterThan(1.3 * median(rows.map((row) => row.ms)));
  }, 600_000);

  it("is landed more surely by a slow first-timer with calm fights, and the giants are still a long fight", () => {
    const usual = new Map(landing(false, 600, 0.8).map((row) => [row.id, row.rate]));
    const rows = landing(true, 600, 0.8);
    expect(rows.filter((row) => row.rate < 0.5).map((row) => `${row.id} ${row.rate}`)).toEqual([]);
    const mean = (list: number[]) => list.reduce((sum, each) => sum + each, 0) / list.length;
    expect(mean(rows.map((row) => row.rate))).toBeGreaterThan(mean([...usual.values()]));
    const heaviest = [...rows].sort((a, b) => b.grams - a.grams).slice(0, 10);
    expect(median(heaviest.map((row) => row.ms))).toBeGreaterThan(1.3 * median(rows.map((row) => row.ms)));
  }, 600_000);

  it("can bite at every pace: drawn at the cast for a long wait, never longer than the most", () => {
    for (const each of data.species) {
      const entry = {
        id: each.id,
        chance: 1,
        lengthCm: each.lengthCm,
        weightKg: each.weightKg,
        usualG: usualGrams(each),
        smallHook: false,
      };
      const setup: Setup = {
        method: "ledger",
        pools: [[entry], [entry], [entry]],
        metres: [10, 20, 30],
        lineKg: 5,
        reach: 2,
        cushion: 1,
        lift: 1,
      };
      for (const pace of PACES) {
        const cast = step(newRound(7, 1, setup, "night", pace), 0, { holding: false, tapped: true, period: "night" }).round;
        const bitten = settle(cast, cast.biteAt).round;
        if (pace === "quick") expect(cast.coming).toBeNull();
        else expect(bitten.bite?.species, `${each.id} ${pace}`).toBe(each.id);
        expect(cast.biteAt).toBeLessThanOrEqual(PACE.mostWaitMs);
      }
    }
  });
});

describe("reading the water and when a fish bites", () => {
  it("gives every spot of every kind of place a reason that fits its weed, current and depth", () => {
    for (const region of [...LAND, ...OCEANS])
      for (const water of watersFor(region))
        for (const kind of kindsFor(region, water))
          for (const seed of [1, 2, 3]) {
            const place = makePlace(seed, region, water, kind);
            for (const spot of place.spots) {
              const reason = spotReason(spot, place.kind);
              if (spot.weed === "thick") expect(reason).toMatch(/weed/i);
              else if (spot.current === "strong") expect(reason).toMatch(/current/i);
              else if (spot.depthM >= 8) expect(reason).toMatch(/deep/i);
              else if (spot.depthM < 2 && spot.weed === "none" && spot.current === "still") expect(reason).toMatch(/shallow/i);
            }
          }
  });

  it("names the fish the rules make likeliest at a spot, and says when some are out of their depth", () => {
    const lake = makePlace(1, "europe", "fresh", "lake");
    const rig = defaultRig(data, lake, "float");
    for (let spot = 0; spot < 3; spot += 1) {
      const { pool } = poolFor(data, lake, spot, rig);
      const top = [...pool].sort((a, b) => b.chance - a.chance)[0]!;
      const line = spotLikely(data, lake.spots[spot]!, pool);
      expect(line).toContain(fish(top.id).name);
      const deep = pool.filter((entry) => {
        const depth = fish(entry.id).depthM;
        return depth && (lake.spots[spot]!.depthM > depth.max || (depth.min !== null && lake.spots[spot]!.depthM < depth.min));
      });
      if (deep.length > 0) expect(line).toMatch(/at other depths, so bites? rarely here/);
      expect(shareOf(pool, top.id)).toBeGreaterThan(0);
    }
    expect(spotLikely(data, lake.spots[0], [])).toBe("");
  });

  it("says when a fish bites only what the rules do", () => {
    const cod = whenWords(fish("gadus-morhua"));
    expect(cod[0]).toMatch(/dawn and dusk/);
    expect(cod.join(" ")).toContain(`between ${fish("gadus-morhua").depthM!.min} and ${fish("gadus-morhua").depthM!.max} m`);
    // A fish brought by people elsewhere bites less there; a fish with no sourced depth has no depth line.
    const carp = whenWords(fish("cyprinus-carpio"));
    expect(carp.join(" ")).toMatch(/Where people brought it/);
    for (const each of data.species) {
      const words = whenWords(each).join(" ");
      if (!each.depthM) expect(words).not.toMatch(/deep, the depth its sources give/);
      expect(words).not.toMatch(/spring|summer|autumn|winter|season/i);
    }
  });
});

describe("two tabs fishing at once", () => {
  /** One browser's storage, shared by the tabs, and a clock. */
  function browser() {
    let stored: string | null = null;
    let now = 1_000;
    const storage = {
      read: () => (stored === null ? null : JSON.parse(stored)),
      write: (log: Log) => {
        stored = JSON.stringify(log);
        return true;
      },
    };
    return { storage, tick: () => (now += 10), now: () => now, raw: () => stored };
  }
  const place = makePlace(42, "europe", "fresh", "lake");
  const where = { place, method: "float", bait: "worm", on: "2026-11-29" };
  const roach = (lengthCm: number) => ({ species: "rutilus-rutilus", lengthCm, grams: null, mass: 300, smallHook: false });
  const perch = { species: "perca-fluviatilis", lengthCm: 20, grams: null, mass: 150, smallHook: false };

  it("keeps every catch from both, adding counts and keeping the bests and the earliest first catch", () => {
    const shared = browser();
    const one = new CatchStore(shared.storage, () => shared.tick());
    const two = new CatchStore(shared.storage, () => shared.tick());
    one.record(roach(20), where);
    // The second tab has not seen the first tab's catch; its own is added to it, not written over it.
    two.record(roach(30), { ...where, on: "2026-11-30" });
    two.record(perch, where);
    one.record(roach(25), where);
    const log = readLog(JSON.parse(shared.raw()!));
    expect(log.entries["rutilus-rutilus"]).toMatchObject({ caught: 3, longestCm: 30, first: { on: "2026-11-29" } });
    expect(log.entries["perca-fluviatilis"]).toMatchObject({ caught: 1 });
    // A tab told of the other's write shows the whole log.
    expect(one.taken(JSON.parse(shared.raw()!)).entries["perca-fluviatilis"]).toBeDefined();
  });

  it("lets a reset win everywhere: a catch made before it is not brought back by the other tab", () => {
    const shared = browser();
    const one = new CatchStore(shared.storage, () => shared.tick());
    const two = new CatchStore(shared.storage, () => shared.tick());
    one.record(roach(20), where);
    two.record(perch, where);
    one.reset();
    expect(readLog(JSON.parse(shared.raw()!)).entries).toEqual({});
    // The other tab, which has not yet seen the reset, catches: that catch does not undo the reset.
    two.record(perch, where);
    expect(readLog(JSON.parse(shared.raw()!)).entries).toEqual({});
    // Once it has the new log, its catches count.
    two.taken(JSON.parse(shared.raw()!));
    two.record(roach(22), where);
    const log = readLog(JSON.parse(shared.raw()!));
    expect(Object.keys(log.entries)).toEqual(["rutilus-rutilus"]);
    expect(log.entries["rutilus-rutilus"]!.caught).toBe(1);
    // A catch of a generation before the reset is left out, whatever its time.
    expect(
      addCatches(log, [{ bite: perch, where, at: 1e13, generation: log.generation - 1, key: null }]).entries["perca-fluviatilis"],
    ).toBeUndefined();
  });

  it("counts the same cast once when two tabs land it", () => {
    const shared = browser();
    const one = new CatchStore(shared.storage, () => shared.tick());
    const two = new CatchStore(shared.storage, () => shared.tick());
    expect(one.record(roach(20), where, "visit-1:777")).toMatchObject({ first: true, repeat: false });
    expect(two.record(roach(20), where, "visit-1:777")).toMatchObject({ first: false, repeat: true });
    expect(readLog(JSON.parse(shared.raw()!)).entries["rutilus-rutilus"]!.caught).toBe(1);
    // Another cast of the same visit is another fish.
    two.record(roach(21), where, "visit-1:778");
    expect(readLog(JSON.parse(shared.raw()!)).entries["rutilus-rutilus"]!.caught).toBe(2);
  });

  it("keeps catches after a reset even if the clock is then set back", () => {
    const shared = browser();
    let now = 1_700_000_000_000;
    const store = new CatchStore(shared.storage, () => now);
    store.record(roach(20), where);
    store.reset();
    now -= 3_600_000;
    store.record(roach(21), where, "v:1");
    expect(readLog(JSON.parse(shared.raw()!)).entries["rutilus-rutilus"]!.caught).toBe(1);
  });

  it("says no first or best for a catch left out because another tab reset the log, and says it was left out", () => {
    const shared = browser();
    const one = new CatchStore(shared.storage, () => shared.tick());
    const two = new CatchStore(shared.storage, () => shared.tick());
    two.record(perch, where);
    one.reset();
    // The other tab has not yet seen the reset: its new kind is not kept, so it is not announced as one.
    expect(two.record(roach(30), where, "v:9")).toMatchObject({ first: false, best: false, repeat: false, dropped: true });
    expect(readLog(JSON.parse(shared.raw()!)).entries).toEqual({});
    // It now has the reset log: the next catch counts, and is the first of its kind.
    expect(two.record(roach(31), where, "v:10")).toMatchObject({ first: true, dropped: false });
  });

  it("keeps a catch it could not write, and writes it with the next once it can, never losing the earlier", () => {
    let stored: string | null = null;
    let full = true;
    const storage = {
      read: () => (stored === null ? null : JSON.parse(stored)),
      write: (log: Log) => {
        if (full) return false;
        stored = JSON.stringify(log);
        return true;
      },
    };
    stored = JSON.stringify(emptyLog());
    const store = new CatchStore(storage, () => 5);
    store.record(roach(20), where, "v:1");
    expect(store.unsaved).toBe(true);
    expect(store.log.entries["rutilus-rutilus"]!.caught).toBe(1);
    store.record(perch, where, "v:2");
    expect(store.log.entries["rutilus-rutilus"]!.caught).toBe(1);
    full = false;
    store.record(roach(22), where, "v:3");
    expect(store.unsaved).toBe(false);
    const log = readLog(JSON.parse(stored!));
    expect(log.entries["rutilus-rutilus"]!.caught).toBe(2);
    expect(log.entries["perca-fluviatilis"]!.caught).toBe(1);
  });

  it("keeps a reset it could not write, and writes it on, never counting its own later catches as dropped", () => {
    let stored: string | null = null;
    let full = false;
    const storage = {
      read: () => (stored === null ? null : JSON.parse(stored)),
      write: (log: Log) => {
        if (full) return false;
        stored = JSON.stringify(log);
        return true;
      },
    };
    const store = new CatchStore(storage, () => 5);
    store.record(perch, where, "v:1");
    full = true;
    store.reset();
    expect(store.unsaved).toBe(true);
    expect(store.log.entries).toEqual({});
    // Still unwritten: a catch here is this tab's, on its own reset log, not one from before a reset elsewhere.
    expect(store.record(roach(20), where, "v:2")).toMatchObject({ first: true, dropped: false });
    expect(store.unsaved).toBe(true);
    expect(readLog(JSON.parse(stored!)).entries["perca-fluviatilis"]).toBeDefined();
    // Once storage takes writes again, a retry writes the reset with the catch made since.
    full = false;
    expect(store.retry()).toBe(false);
    const log = readLog(JSON.parse(stored!));
    expect(log.entries["perca-fluviatilis"]).toBeUndefined();
    expect(log.entries["rutilus-rutilus"]!.caught).toBe(1);
    expect(store.record(roach(21), where, "v:3")).toMatchObject({ dropped: false });
    expect(readLog(JSON.parse(stored!)).entries["rutilus-rutilus"]!.caught).toBe(2);
  });

  it("writes a reset it could not write on a retry, even with no catch since", () => {
    let stored: string | null = null;
    let full = false;
    const storage = {
      read: () => (stored === null ? null : JSON.parse(stored)),
      write: (log: Log) => {
        if (full) return false;
        stored = JSON.stringify(log);
        return true;
      },
    };
    const store = new CatchStore(storage, () => 5);
    store.record(perch, where, "v:1");
    full = true;
    store.reset();
    full = false;
    expect(store.retry()).toBe(false);
    expect(readLog(JSON.parse(stored!)).entries).toEqual({});
  });

  it("keeps its own log when storage cannot be read", () => {
    const store = new CatchStore({ read: () => null, write: () => true });
    store.record(roach(20), where);
    store.record(roach(21), where);
    expect(store.log.entries["rutilus-rutilus"]!.caught).toBe(2);
    expect(emptyLog().epoch).toBe(0);
  });
});
