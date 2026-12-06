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
        return true;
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
      catches: [{ species: "rutilus-rutilus", lengthCm: 24, grams: 220, at: expect.any(Number), key: null }],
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
    // A change made by a tab that had not seen the reset is left out, whatever its time.
    expect(applyVisitChanges(readVisits(shared.raw()), [{ type: "begin", at: 1e13, generation: 0, visit: visit("c", 1) }]).visits).toEqual(
      [],
    );
    // The other tab, still on the old list, carries on: nothing comes back, and once it has the new list a visit
    // that was reset away stays away.
    two.caught(visit("b", 150), roach);
    expect(readVisits(shared.raw()).visits).toEqual([]);
    two.taken(shared.raw());
    two.caught(visit("b", 150), roach);
    expect(readVisits(shared.raw()).visits).toEqual([]);
    // A new visit after the reset is kept.
    two.caught(visit("d", 400), roach);
    expect(readVisits(shared.raw()).visits.map((each) => each.id)).toEqual(["d"]);
  });

  it("keep the same fish once when two tabs land the same cast", () => {
    const shared = browser();
    const one = new VisitStore(shared.storage, shared.tick);
    const two = new VisitStore(shared.storage, shared.tick);
    one.begin(visit("x1", 100));
    one.caught(visit("x1", 100), roach, "x1:12345");
    two.caught(visit("x1", 100), roach, "x1:12345");
    expect(readVisits(shared.raw()).visits[0]!.catches).toHaveLength(1);
  });

  it("make a packed-up or removed visit final for every tab", () => {
    const shared = browser();
    const one = new VisitStore(shared.storage, shared.tick);
    const two = new VisitStore(shared.storage, shared.tick);
    one.begin(visit("x1", 100));
    one.end("x1");
    two.caught(visit("x1", 100), roach, "x1:1");
    expect(readVisits(shared.raw()).visits[0]).toMatchObject({ id: "x1", catches: [], endedAt: expect.any(Number) });
    one.remove("x1");
    two.caught(visit("x1", 100), roach, "x1:2");
    two.begin(visit("x1", 100));
    expect(readVisits(shared.raw()).visits).toEqual([]);
  });

  it("keep a change that could not be written, and write it with the next, never losing it", () => {
    let stored: string | null = null;
    let full = true;
    const storage = {
      read: () => (stored === null ? null : JSON.parse(stored)),
      write: (visits: Visits) => {
        if (full) return false;
        stored = JSON.stringify(visits);
        return true;
      },
    };
    stored = JSON.stringify(emptyVisits());
    let now = 100;
    const store = new VisitStore(storage, () => (now += 10));
    store.begin(visit("x1", 100));
    store.caught(visit("x1", 100), roach, "x1:1");
    expect(store.unsaved).toBe(true);
    expect(store.visits.visits[0]!.catches).toHaveLength(1);
    full = false;
    store.caught(visit("x1", 100), roach, "x1:2");
    expect(store.unsaved).toBe(false);
    expect(readVisits(JSON.parse(stored!)).visits[0]!.catches.map((each) => each.key)).toEqual(["x1:1", "x1:2"]);
  });

  it("keep a reset that could not be written, write it on a retry or with the next change, and never undo it", () => {
    let stored: string | null = null;
    let full = false;
    const storage = {
      read: () => (stored === null ? null : JSON.parse(stored)),
      write: (visits: Visits) => {
        if (full) return false;
        stored = JSON.stringify(visits);
        return true;
      },
    };
    let now = 100;
    const store = new VisitStore(storage, () => (now += 10));
    store.begin(visit("x1", 100));
    full = true;
    store.reset();
    expect(store.unsaved).toBe(true);
    expect(store.visits.visits).toEqual([]);
    // A retry with nothing else pending writes the reset.
    full = false;
    store.retry();
    expect(store.unsaved).toBe(false);
    expect(readVisits(JSON.parse(stored!)).visits).toEqual([]);
    // Unwritten again, then a change: written with the reset, which it does not undo, and is itself kept.
    store.begin(visit("x2", 200));
    full = true;
    store.reset();
    store.begin(visit("x3", 300));
    full = false;
    store.caught(visit("x3", 300), roach, "x3:1");
    expect(store.unsaved).toBe(false);
    expect(readVisits(JSON.parse(stored!)).visits.map((each) => [each.id, each.catches.length])).toEqual([["x3", 1]]);
  });

  it("keep what comes after a reset even when the clock is then set back", () => {
    const shared = browser();
    let now = 1_700_000_000_000;
    const one = new VisitStore(shared.storage, () => now);
    one.begin(visit("x1", now));
    one.reset();
    now -= 3_600_000;
    one.begin(visit("x2", now));
    one.caught(visit("x2", now), roach, "x2:1");
    expect(readVisits(shared.raw()).visits.map((each) => [each.id, each.catches.length])).toEqual([["x2", 1]]);
  });

  it("keep at most a hundred, those with nothing caught dropped first, then the oldest, and let one be removed", () => {
    let list = emptyVisits();
    const fish = (id: string, at: number) => ({
      type: "catch" as const,
      at,
      generation: 0,
      visit: visit(id, at),
      catch: { at, ...roach, key: `${id}:1` },
    });
    // The oldest five caught a fish; the rest are empty.
    for (let index = 1; index <= MOST_VISITS + 5; index += 1)
      list = applyVisitChanges(list, [
        index <= 5 ? fish(`v${index}`, index) : { type: "begin", at: index, generation: 0, visit: visit(`v${index}`, index) },
      ]);
    expect(list.visits).toHaveLength(MOST_VISITS);
    expect(list.visits[0]!.id).toBe(`v${MOST_VISITS + 5}`);
    expect(list.visits.some((each) => each.id === "v1")).toBe(true);
    expect(list.visits.some((each) => each.id === "v6")).toBe(false);
    list = applyVisitChanges(list, [{ type: "remove", at: 999, generation: 0, id: "v50" }]);
    expect(list.visits.some((each) => each.id === "v50")).toBe(false);
  });

  it("never drop the newest visit, or the one being fished, to keep a hundred, even with nothing caught yet", () => {
    let list = emptyVisits();
    const fish = (id: string, at: number) => ({
      type: "catch" as const,
      at,
      generation: 0,
      visit: visit(id, at),
      catch: { at, ...roach, key: `${id}:1` },
    });
    for (let index = 1; index <= MOST_VISITS; index += 1) list = applyVisitChanges(list, [fish(`v${index}`, index)]);
    // A hundred with fish; a new visit begins, nothing caught yet: it is kept, and the oldest goes.
    list = applyVisitChanges(list, [{ type: "begin", at: 1000, generation: 0, visit: visit("now", 1000) }]);
    expect(list.visits).toHaveLength(MOST_VISITS);
    expect(list.visits[0]!.id).toBe("now");
    expect(list.visits.some((each) => each.id === "v1")).toBe(false);
    // A visit begun in one tab that is older than one begun since in another is kept too while it is fished.
    list = applyVisitChanges(list, [{ type: "begin", at: 1001, generation: 0, visit: visit("older", 500) }]);
    expect(list.visits.some((each) => each.id === "older")).toBe(true);
    expect(list.visits).toHaveLength(MOST_VISITS);
  });

  it("leave out a damaged visit or catch, and read anything else as no visits", () => {
    const good = applyVisitChanges(emptyVisits(), [
      { type: "begin", at: 5, generation: 0, visit: visit("good", 5) },
      { type: "catch", at: 6, generation: 0, visit: visit("good", 5), catch: { at: 6, ...roach, key: null } },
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
      added: 2,
      rods: [saveRod(rig, round)],
      owner: "tab-a",
      beat: 2_000,
      rev: 4,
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

  it("keeps how many rods were ever put out on the visit, and reads an older save as past every number used", () => {
    const session = kept();
    expect(readSession(JSON.parse(JSON.stringify(session)))!.added).toBe(2);
    const { added: _added, ...older } = session;
    // Before the count was kept, a rod's number was at most two: an older save goes on from three, so no seed comes again.
    expect(readSession(JSON.parse(JSON.stringify(older)))!.added).toBe(3);
    expect(readSession({ ...session, added: 0 })!.added).toBe(3);
    expect(readSession({ ...session, added: "many" })!.added).toBe(3);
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
