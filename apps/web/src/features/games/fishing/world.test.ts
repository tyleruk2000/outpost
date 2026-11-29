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
import { METHOD_RULES } from "./engine";
import { emptyLog, readLog, recordCatch } from "./log";
import { homeRegion, kindsFor, LAND, livesAt, makePlace, OCEANS, placeRegions, watersFor } from "./place";
import {
  baitKind,
  baitsFor,
  defaultRig,
  HOOKS,
  hookFor,
  LINES,
  METHOD_NAMES,
  METHODS_FOR_KIND,
  type MethodId,
  poolFor,
  presentAt,
  RODS,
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
    for (const id of [...RODS.map((rod) => rod.id), ...LINES.map((line) => line.id), ...HOOKS])
      expect(data.tackle.get(id)?.what, id).toBeTruthy();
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
