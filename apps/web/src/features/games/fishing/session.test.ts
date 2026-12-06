/**
 * What a session keeps on the device: past visits (two tabs merge their changes, a reset wins, a cap,
 * a visit removed, damaged visits left out), the visit in progress (read back field by field, a wait
 * run on from when it was kept), and the preferences (the last pace offered first; calm mode suggests
 * Unhurried).
 */
import { describe, expect, it } from "vitest";
import { newRound, type Setup, settle, step } from "./engine";
import { makePlace } from "./place";
import {
  applyVisitChanges,
  emptyVisits,
  MOST_VISITS,
  paceOrder,
  readPrefs,
  readSession,
  readVisits,
  restoreRound,
  type SavedSession,
  saveRod,
  sessionAt,
  VisitStore,
  type Visits,
  visitPlace,
} from "./session";
import type { PoolEntry, Rig } from "./tackle";

const place = makePlace(42, "europe", "fresh", "lake");
const visit = (id: string, startedAt: number) => ({ id, place: visitPlace(place), pace: "patient" as const, startedAt });
const roach = { species: "rutilus-rutilus", lengthCm: 24, grams: 220 };

function browser() {
  let stored: string | null = null;
  let now = 1_000;
  return {
    storage: {
      read: () => (stored === null ? null : JSON.parse(stored)),
      write: (visits: Visits) => {
        stored = JSON.stringify(visits);
      },
    },
    tick: () => (now += 10),
    raw: () => (stored === null ? null : JSON.parse(stored)),
  };
}

describe("past visits", () => {
  it("keep each visit's place and number, pace, times and catches, newest first", () => {
    const shared = browser();
    const store = new VisitStore(shared.storage, shared.tick);
    store.begin(visit("a", 100));
    store.caught(visit("a", 100), roach);
    store.end("a");
    store.begin(visit("b", 200));
    const kept = readVisits(shared.raw());
    expect(kept.visits.map((each) => each.id)).toEqual(["b", "a"]);
    expect(kept.visits[1]).toMatchObject({
      place: { name: place.name, region: "europe", kind: "lake", seed: 42 },
      pace: "patient",
      endedAt: expect.any(Number),
      catches: [{ species: "rutilus-rutilus", lengthCm: 24, grams: 220, at: expect.any(Number) }],
    });
    expect(kept.visits[0]!.endedAt).toBeNull();
    expect(readVisits(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
  });

  it("keep every catch when two tabs fish at once, and let a reset win everywhere", () => {
    const shared = browser();
    const one = new VisitStore(shared.storage, shared.tick);
    const two = new VisitStore(shared.storage, shared.tick);
    one.begin(visit("a", 100));
    two.begin(visit("b", 150));
    one.caught(visit("a", 100), roach);
    two.caught(visit("b", 150), roach);
    two.caught(visit("a", 100), { ...roach, species: "perca-fluviatilis" });
    expect(readVisits(shared.raw()).visits.map((each) => [each.id, each.catches.length])).toEqual([
      ["b", 1],
      ["a", 2],
    ]);
    one.reset();
    expect(readVisits(shared.raw()).visits).toEqual([]);
    // A change made before the reset, still on its way, is left out.
    const epoch = readVisits(shared.raw()).epoch;
    expect(applyVisitChanges(readVisits(shared.raw()), [{ type: "begin", at: epoch - 1, visit: visit("c", 1) }]).visits).toEqual([]);
    // The other tab carries on fishing: only what comes after the reset is kept.
    two.caught(visit("b", 150), roach);
    expect(readVisits(shared.raw()).visits.map((each) => [each.id, each.catches.length])).toEqual([["b", 1]]);
  });

  it("keep at most a hundred, the oldest dropped, and let one be removed", () => {
    let list = emptyVisits();
    for (let index = 1; index <= MOST_VISITS + 5; index += 1)
      list = applyVisitChanges(list, [{ type: "begin", at: index, visit: visit(`v${index}`, index) }]);
    expect(list.visits).toHaveLength(MOST_VISITS);
    expect(list.visits[0]!.id).toBe(`v${MOST_VISITS + 5}`);
    expect(list.visits.some((each) => each.id === "v1")).toBe(false);
    list = applyVisitChanges(list, [{ type: "remove", at: 999, id: "v50" }]);
    expect(list.visits.some((each) => each.id === "v50")).toBe(false);
  });

  it("leave out a damaged visit or catch, and read anything else as no visits", () => {
    const good = applyVisitChanges(emptyVisits(), [
      { type: "begin", at: 5, visit: visit("good", 5) },
      { type: "catch", at: 6, visit: visit("good", 5), catch: { at: 6, ...roach } },
    ]).visits[0]!;
    const read = readVisits({
      version: 1,
      visits: [
        good,
        { ...good, id: "no-place", place: null },
        { ...good, id: "bad-pace", pace: "fast" },
        "rubbish",
        { ...good, id: "bad-catch", catches: [{ at: 1, species: "Bad Id" }, good.catches[0]] },
      ],
    });
    expect(read.visits.map((each) => each.id).sort()).toEqual(["bad-catch", "good"]);
    expect(read.visits.find((each) => each.id === "bad-catch")!.catches).toHaveLength(1);
    expect(readVisits(null)).toEqual(emptyVisits());
    expect(readVisits({ version: 2, visits: [] })).toEqual(emptyVisits());
  });
});

describe("the visit in progress", () => {
  const ROACH: PoolEntry = {
    id: "rutilus-rutilus",
    chance: 1,
    lengthCm: { common: 25, max: 50 },
    weightKg: null,
    usualG: 250,
    smallHook: false,
  };
  const setup: Setup = {
    method: "ledger",
    pools: [[ROACH], [ROACH], [ROACH]],
    metres: [8, 15, 24],
    lineKg: 4,
    reach: 2,
    cushion: 1,
    lift: 1,
  };
  const rig: Rig = { method: "ledger", rod: "ledger-rod", line: "line-light", hook: 1, bait: "worm" };

  function kept(): SavedSession {
    const round = step(newRound(9, 1, setup, "morning", "patient"), 0, { holding: false, tapped: true, period: "morning" }).round;
    return {
      version: 1,
      id: "x",
      seed: 9,
      place: visitPlace(place),
      pace: "patient",
      startedAt: 1_000,
      savedAt: 2_000,
      hand: 0,
      casts: 1,
      rods: [saveRod(rig, round)],
    };
  }

  it("reads back what it wrote, and runs the wait on from when it was kept, to the same end", () => {
    const session = kept();
    const back = readSession(JSON.parse(JSON.stringify(session)))!;
    expect(back).toEqual(session);
    const round = restoreRound(back.rods[0]!.round, setup);
    expect(sessionAt(back, place)).toBe(true);
    // Reloaded an hour later: the same as if it had never been away.
    const away = 60 * 60_000;
    const original = restoreRound(session.rods[0]!.round, setup);
    expect(settle(round, away).round).toEqual(settle(original, away).round);
  });

  it("leaves out a damaged rod, and reads a damaged session as none", () => {
    const session = kept();
    const twoRods = { ...session, rods: [...session.rods, { rig, round: { ...session.rods[0]!.round, phase: "flying" } }] };
    expect(readSession(JSON.parse(JSON.stringify(twoRods)))!.rods).toHaveLength(1);
    expect(readSession({ ...session, rods: [{ rig: { ...rig, method: "dynamite" }, round: session.rods[0]!.round }] })).toBeNull();
    expect(readSession({ ...session, pace: "slow" })).toBeNull();
    expect(
      readSession({ ...session, rods: [{ rig, round: { ...session.rods[0]!.round, phase: "playing", fish: { species: "x" } } }] }),
    ).toBeNull();
    expect(readSession("rubbish")).toBeNull();
    expect(readSession(null)).toBeNull();
  });
});

describe("preferences", () => {
  it("offer the pace chosen last first, and before any, Quick, or Unhurried in calm mode", () => {
    expect(paceOrder(readPrefs(null))).toEqual(["quick", "unhurried", "patient"]);
    expect(paceOrder(readPrefs({ calm: true }))).toEqual(["unhurried", "quick", "patient"]);
    expect(paceOrder(readPrefs({ calm: true, lastPace: "patient" }))).toEqual(["patient", "quick", "unhurried"]);
    expect(readPrefs({ calm: "yes", lastPace: "fast" })).toEqual({ calm: false, lastPace: null });
  });
});
