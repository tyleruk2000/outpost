/**
 * Places made from seeds, the fish that live in them, the tackle that takes them, and the catch
 * log: all against the fixture, so that the rules are tested apart from the real data.
 */
import { describe, expect, it } from "vitest";
import { parseFishData } from "./data";
import methods from "./fixture/methods.json";
import species from "./fixture/species.json";
import tackle from "./fixture/tackle.json";
import { emptyLog, readLog, recordCatch } from "./log";
import { homeRegion, kindsFor, livesAt, makePlace, placeRegions, watersFor } from "./place";
import { baitKind, baitsFor, defaultRig, HOOKS, hookFor, METHODS_FOR_KIND, poolFor, presentAt } from "./tackle";

const data = parseFishData({ species, methods, tackle });
const fish = (id: string) => data.byId.get(id)!;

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
    expect(here).not.toContain("lepomis-macrochirus");
    expect(here).not.toContain("gadus-morhua");
    // Cod live on the Atlantic shore, which Europe's coast has.
    expect(livesAt(fish("gadus-morhua"), { region: "europe", water: "sea", kind: "shore" })).toBe(true);
    expect(livesAt(fish("gadus-morhua"), { region: "europe", water: "fresh", kind: "lake" })).toBe(false);
    // An estuary is for fish of brackish water.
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
  it("tells flies and lures from natural baits", () => {
    expect(baitKind("dry fly")).toBe("fly");
    expect(baitKind("nymph")).toBe("fly");
    expect(baitKind("soft plastic")).toBe("lure");
    expect(baitKind("spinner")).toBe("lure");
    expect(baitKind("worm")).toBe("natural");
    expect(baitKind("mackerel strip")).toBe("natural");
  });

  it("offers only the baits of a kind of fishing, those most fish here take first", () => {
    const lake = makePlace(1, "europe", "fresh", "lake");
    const float = baitsFor(data, lake, "float").map((each) => each.bait);
    expect(float[0]).toBe("worm");
    expect(float.every((bait) => baitKind(bait) === "natural")).toBe(true);
    expect(baitsFor(data, lake, "fly").every((each) => baitKind(each.bait) === "fly")).toBe(true);
  });

  it("chooses a sensible rig to start with: something here bites on it", () => {
    for (const [region, water] of [
      ["europe", "fresh"],
      ["north-america", "fresh"],
      ["europe", "sea"],
    ] as const) {
      const place = makePlace(7, region, water, water === "fresh" ? "lake" : "shore");
      const method = METHODS_FOR_KIND[place.kind][0]!;
      const rig = defaultRig(data, place, method);
      expect(poolFor(data, place, 1, rig).pool.length, `${region} ${water}`).toBeGreaterThan(0);
    }
  });

  it("lets a fish bite only on a method and bait that take it, on a hook it can take", () => {
    const lake = makePlace(1, "europe", "fresh", "lake");
    const rig = { method: "float" as const, rod: "medium-rod", lineKg: 4, hook: hookFor(25), bait: "maggot" };
    const ids = poolFor(data, lake, 1, rig).pool.map((entry) => entry.id);
    expect(ids).toContain("rutilus-rutilus");
    expect(ids).not.toContain("esox-lucius");
    expect(poolFor(data, lake, 1, { ...rig, bait: "dry fly" }).nothing).toBe("bait");
    expect(poolFor(data, lake, 1, { ...rig, method: "trolling", bait: "maggot" }).nothing).toBe("bait");
    // The biggest hook does not go in a roach's mouth.
    const big = poolFor(data, lake, 1, { ...rig, hook: HOOKS.length - 1 });
    expect(big.pool.map((entry) => entry.id)).not.toContain("rutilus-rutilus");
    // A tiny hook in a carp's mouth is marked as one that may pull free.
    const carp = poolFor(data, lake, 1, { ...rig, bait: "sweetcorn", hook: 0 }).pool.find((entry) => entry.id === "cyprinus-carpio");
    expect(carp?.smallHook).toBe(true);
    expect(poolFor(data, makePlace(1, "southern", "sea", "deep"), 0, rig).nothing).toBe("none-here");
  });

  it("makes a fish out of its depth rare at a spot", () => {
    const lake = makePlace(3, "europe", "fresh", "lake");
    const rig = { method: "float" as const, rod: "medium-rod", lineKg: 6, hook: hookFor(25), bait: "worm" };
    const perchAt = (spot: number) =>
      poolFor(
        data,
        {
          ...lake,
          spots: lake.spots.map((each, index) => (index === spot ? { ...each, depthM: spot === 0 ? 2 : 80 } : each)) as typeof lake.spots,
        },
        spot,
        rig,
      ).pool.find((entry) => entry.id === "perca-fluviatilis")!.chance;
    expect(perchAt(2)).toBeLessThan(perchAt(0) / 3);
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
