/**
 * Search in two parts: what Outpost holds at once, and what reference collections hold
 * as each of them answers. kiwix-serve is stood in for by one whose archives are slow.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Asked, createPlaces, createSearchQueue, queueClock } from "../src/modules/kiwix/search-queue.ts";
import { referenceTimings, resultsFromEach } from "../src/modules/kiwix/tuning.ts";
import { inTurn, missingMessage, referenceBudgets, referenceClock } from "../src/modules/search/reference-parts.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { type SlowBook, type SlowKiwix, startSlowKiwix, uuidFor, writeArchives } from "./slow-kiwix.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanups: Array<() => Promise<void> | void> = [];
const timings = { ...referenceTimings };
const budgets = { ...referenceBudgets };
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  Object.assign(referenceTimings, timings);
  Object.assign(referenceBudgets, budgets);
});

const ARTICLES = ["Water", "Watermill", "Water wheel", "Wave", "Walnut"];
/** Books named and sized in the order given, so the first is the smallest and is asked first. */
const book = (index: number, delayMs: number, extra: Partial<SlowBook> = {}): SlowBook => ({
  uuid: uuidFor(index),
  name: `book-${String(index).padStart(2, "0")}`,
  title: `Book ${String(index).padStart(2, "0")}`,
  delayMs,
  articles: ARTICLES,
  ...extra,
});

interface World {
  app: TestApp;
  kiwix: SlowKiwix;
  /** The server's address on a real socket, for requests that are dropped part of the way. */
  base: string;
  ids: string[];
}

async function world(books: SlowBook[], env: Record<string, string> = {}): Promise<World> {
  const kiwix = await startSlowKiwix({ books });
  cleanups.push(() => kiwix.close());
  const app = await createTestApp({ OUTPOST_KIWIX_URL: kiwix.url, ...env });
  cleanups.push(() => app.close());
  const location = app.ctx.services.storage.getDefault();
  const ids: string[] = [];
  for (const [index, relPath] of writeArchives(location.path, books).entries()) {
    const imported = await app.api("POST", "/api/kiwix/import", { locationId: location.id, relPath, title: books[index]!.title });
    expect(imported.status).toBe(200);
    ids.push(imported.body.collection.id);
  }
  const { search } = app.ctx.services;
  search.upsert({ kind: "note", entityId: "n1", title: "Water kit", url: "/notes/n1", sections: [{ text: "Carry water and a filter." }] });
  search.upsert({
    kind: "document",
    entityId: "d1",
    title: "Water purification",
    url: "/library/documents/d1",
    sections: [{ page: 1, text: "Boil water for one minute." }],
  });
  const base = await app.app.listen({ port: 0, host: "127.0.0.1" });
  return { app, kiwix, base, ids };
}

// biome-ignore lint/suspicious/noExplicitAny: tests read lines loosely and assert on them
type Line = Record<string, any>;
/** Reads the reference part to its end, noting when each line came. */
async function readReference(
  base: string,
  q: string,
  signal?: AbortSignal,
  scope?: "all",
  /** Told of the lines so far as each one comes. */
  onLine?: (lines: Array<Line & { at: number }>) => void,
): Promise<Array<Line & { at: number }>> {
  const started = performance.now();
  const response = await fetch(`${base}/api/search/reference?q=${encodeURIComponent(q)}${scope ? `&scope=${scope}` : ""}`, { signal });
  expect(response.headers.get("content-type")).toContain("application/x-ndjson");
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  const lines: Array<Line & { at: number }> = [];
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    for (let at = buffer.indexOf("\n"); at !== -1; at = buffer.indexOf("\n")) {
      lines.push({ ...JSON.parse(buffer.slice(0, at)), at: performance.now() - started });
      buffer = buffer.slice(at + 1);
      onLine?.(lines);
    }
  }
  return lines;
}

/** A collection's last word, without the first looks (its titles) sent while its full text was searched. */
const finals = (lines: Line[]) => lines.filter((line) => line.type === "collection" && line.done !== false);

/** Waits for something the server does in its own time, however busy the machine. */
const soon = (check: () => void) => vi.waitFor(check, { timeout: 15_000, interval: 5 });

/** Something a test lets go of when it chooses: `held` settles when `letGo` is called. */
function gate(): { held: Promise<void>; letGo: () => void } {
  let letGo!: () => void;
  const held = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  return { held, letGo };
}

/**
 * Stands in for the clock the wait for one archive runs on (`queueClock.limit`), until the test ends: no wait runs
 * out until the test says. It says what was asked of it, and which waits are still running.
 */
function heldLimits() {
  const real = queueClock.limit;
  const running = new Set<{ ms: number; expired: () => void }>();
  const asked: number[] = [];
  queueClock.limit = (ms, expired) => {
    const wait = { ms, expired };
    asked.push(ms);
    running.add(wait);
    return () => void running.delete(wait);
  };
  cleanups.push(() => {
    queueClock.limit = real;
  });
  return {
    /** Every wait begun, by its length, in the order they began. */
    asked,
    /** How many waits of `ms` have begun and neither run out nor been called off. */
    running: (ms: number) => [...running].filter((wait) => wait.ms === ms).length,
    /** Runs out every wait of `ms` still running. */
    runOut(ms: number) {
      for (const wait of [...running].filter((each) => each.ms === ms)) {
        running.delete(wait);
        wait.expired();
      }
    },
  };
}

describe("the queue in front of kiwix-serve", () => {
  // Only the ceiling's own test runs on the machine's clock. Elsewhere a search ends when the test says, or on a
  // clock the test moves, and the limits are out of the way except where they are what is tested: by the machine's
  // clock a 60 ms search was "slow" against an 80 ms limit on a loaded machine (once both are overdue, Node may let
  // the limit's timer, which does not keep the process alive, go off before a shorter one made at the same moment).
  const options = { concurrency: 2, limitMs: 60_000, ceilingMs: 60_000, remember: 10, rememberMs: 60_000 };

  /** Searches that end when the test says, or fail when the queue gives them up, each noting when it began and ended. */
  function heldSearches(log: string[]) {
    const ends = new Map<string, () => void>();
    return {
      search: (name: string) => async (signal: AbortSignal) => {
        log.push(`begin ${name}`);
        await new Promise<void>((resolve, reject) => {
          const givenUp = () => reject(new Error("given up"));
          ends.set(name, resolve);
          if (signal.aborted) givenUp();
          else signal.addEventListener("abort", givenUp);
        });
        log.push(`end ${name}`);
        return name;
      },
      end: (name: string) => ends.get(name)!(),
    };
  }

  /** A search that takes a while and says when it began and ended. For use with `ownClock`. */
  function slow(log: string[], name: string, ms: number, value = name) {
    return async (signal: AbortSignal) => {
      log.push(`begin ${name}`);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new Error("given up"));
        });
      });
      log.push(`end ${name}`);
      return value;
    };
  }

  /** Puts the queue's limits, its searches' timers and the date on a clock that moves only when the test moves it. */
  function ownClock(): { pass(ms: number): Promise<void> } {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    cleanups.push(() => void vi.useRealTimers());
    return {
      async pass(ms) {
        await vi.advanceTimersByTimeAsync(ms);
      },
    };
  }

  it("lets only so many through at once, and answers each in turn", async () => {
    // Each search ends when the test says, not after a time: under load a 30 ms search ran past the 80 ms limit.
    const queue = createSearchQueue<string>(options);
    const log: string[] = [];
    const { search, end } = heldSearches(log);
    const asked = ["a", "b", "c", "d"].map((name) => queue.ask(name, search(name)));
    expect(queue.load()).toEqual({ running: 2, waiting: 2 });
    await vi.waitFor(() => expect(log).toEqual(["begin a", "begin b"]));
    // The first to end hands its place to the first waiting, whichever of the two it is.
    end("b");
    expect(await asked[1]).toEqual({ status: "found", value: "b" });
    await vi.waitFor(() => expect(log).toContain("begin c"));
    expect(log).toEqual(["begin a", "begin b", "end b", "begin c"]);
    expect(queue.load()).toEqual({ running: 2, waiting: 1 });
    end("a");
    await vi.waitFor(() => expect(log).toContain("begin d"));
    end("c");
    end("d");
    expect(await Promise.all(asked)).toEqual(["a", "b", "c", "d"].map((value) => ({ status: "found", value })));
    expect(log.indexOf("begin d")).toBeGreaterThan(log.indexOf("end a"));
    expect(queue.load()).toEqual({ running: 0, waiting: 0 });
  });

  it("still gives a shared place on when telling a caller fails", async () => {
    const places = createPlaces(1);
    const titles = createSearchQueue<string>({ ...options, places });
    const text = createSearchQueue<string>({ ...options, places });
    // A caller whose signal cannot be let go of: telling it the answer throws.
    const awkward = {
      aborted: false,
      addEventListener() {},
      removeEventListener() {
        throw new Error("cannot");
      },
    } as unknown as AbortSignal;
    // Both searches answer at once, so nothing here waits on a clock: with the one place given on, the second is
    // answered before any timer can go off, and with it kept, never (the test would wait for ever, so it is told).
    void titles.ask("a", async () => "a", awkward);
    const next = text.ask("b", async () => "b");
    expect(await Promise.race([next, sleep(500).then(() => "stalled")])).toEqual({ status: "found", value: "b" });
    expect(places.taken()).toBe(0);
  });

  it("drops a search nobody is waiting for before it begins, and lets one that has begun finish and keeps its answer", async () => {
    const queue = createSearchQueue<string>(options);
    const log: string[] = [];
    const { search, end } = heldSearches(log);
    const gone = new AbortController();
    const asked = ["a", "b", "c", "d"].map((name) => queue.ask(name, search(name), gone.signal));
    gone.abort();
    expect(await Promise.all(asked)).toEqual(Array(4).fill({ status: "gone" }));
    // Two had begun and hold their places to the end; the other two never reach kiwix-serve.
    expect(queue.load()).toEqual({ running: 2, waiting: 0 });
    await vi.waitFor(() => expect(log).toEqual(["begin a", "begin b"]));
    end("a");
    end("b");
    await vi.waitFor(() => expect(queue.load()).toEqual({ running: 0, waiting: 0 }));
    expect(log.sort()).toEqual(["begin a", "begin b", "end a", "end b"]);
    // What was finished for nobody is not thrown away.
    expect(await queue.ask("a", search("a again"))).toEqual({ status: "found", value: "a" });
    expect(log).not.toContain("begin a again");
  });

  it("shares one search between two callers, and one caller leaving does not stop it for the other", async () => {
    const queue = createSearchQueue<string>(options);
    const log: string[] = [];
    const { search, end } = heldSearches(log);
    const first = new AbortController();
    const one = queue.ask("a", search("a"), first.signal);
    const two = queue.ask("a", search("a twice"));
    first.abort();
    expect(await one).toEqual({ status: "gone" });
    await vi.waitFor(() => expect(log).toEqual(["begin a"]));
    expect(queue.load()).toEqual({ running: 1, waiting: 0 });
    end("a");
    expect(await two).toEqual({ status: "found", value: "a" });
    expect(log).toEqual(["begin a", "end a"]);
  });

  it("stops waiting at the limit, counted from when the search began, and still keeps the late answer", async () => {
    const clock = ownClock();
    const queue = createSearchQueue<string>({ ...options, concurrency: 1, limitMs: 80 });
    const log: string[] = [];
    const answers: Record<string, Asked<string>> = {};
    void queue.ask("quick", slow(log, "quick", 60)).then((answer) => {
      answers.quick = answer;
    });
    void queue.ask("late", slow(log, "late", 150)).then((answer) => {
      answers.late = answer;
    });
    await clock.pass(59);
    expect(answers).toEqual({});
    await clock.pass(1);
    expect(answers).toEqual({ quick: { status: "found", value: "quick" } });
    expect(log).toEqual(["begin quick", "end quick", "begin late"]);
    // "late" waited 60 ms for its turn; that is not held against it: its 80 ms run from when it began.
    await clock.pass(79);
    expect(answers.late).toBeUndefined();
    await clock.pass(1);
    expect(answers.late).toEqual({ status: "slow" });
    expect(queue.load().running).toBe(1);
    // It ends 150 ms after it began, and is kept.
    await clock.pass(69);
    expect(queue.load().running).toBe(1);
    await clock.pass(1);
    expect(log.at(-1)).toBe("end late");
    expect(queue.load().running).toBe(0);
    expect(await queue.ask("late", slow(log, "late again", 10))).toEqual({ status: "found", value: "late" });
    expect(log).not.toContain("begin late again");
  });

  it("gives up on a search that goes on past the ceiling, and reports one that fails", async () => {
    // The ceiling is on the machine's clock, and is all that is: the search never ends unless it is given up on,
    // and the limit is out of the way. A loaded machine reaches the ceiling later, and nothing else sooner.
    const queue = createSearchQueue<string>({ ...options, ceilingMs: 60 });
    const endless = (signal: AbortSignal) =>
      new Promise<string>((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("given up"))));
    expect(await queue.ask("endless", endless)).toEqual({ status: "failed", message: "given up" });
    expect(queue.load()).toEqual({ running: 0, waiting: 0 });
    expect(
      await queue.ask("broken", async () => {
        throw new Error("no such archive");
      }),
    ).toEqual({ status: "failed", message: "no such archive" });
    // A failure is not remembered: asking again tries again.
    expect(await queue.ask("broken", async () => "mended")).toEqual({ status: "found", value: "mended" });
  });

  it("forgets the answers kept longest when there are too many, and all of them in time", async () => {
    // The date is the test's to move: by the machine's clock, a pause of 50 ms between two lines here forgets "c".
    const clock = ownClock();
    const queue = createSearchQueue<string>({ ...options, remember: 2, rememberMs: 50 });
    for (const name of ["a", "b", "c"]) await queue.ask(name, async () => name);
    expect(await queue.ask("a", async () => "a anew")).toEqual({ status: "found", value: "a anew" });
    expect(await queue.ask("c", async () => "c anew")).toEqual({ status: "found", value: "c" });
    // Kept for 50 ms and no longer.
    await clock.pass(50);
    expect(await queue.ask("c", async () => "c anew")).toEqual({ status: "found", value: "c" });
    await clock.pass(1);
    expect(await queue.ask("c", async () => "c anew")).toEqual({ status: "found", value: "c anew" });
  });
});

describe("helpers", () => {
  it("asks each archive for no more than is shown", () => {
    expect([1, 2, 4, 7, 24, 29, 100].map(resultsFromEach)).toEqual([10, 10, 5, 3, 3, 3, 3]);
  });

  it("takes collections' results in turn and names the ones that are missing", () => {
    const hit = (title: string) => ({ title }) as never;
    const parts = [
      { collectionId: "a", title: "A", results: [hit("a1"), hit("a2"), hit("a3")] },
      { collectionId: "b", title: "B", results: [] },
      { collectionId: "c", title: "C", results: [hit("c1")] },
    ];
    expect(inTurn(parts).map((result) => result.title)).toEqual(["a1", "c1", "a2", "a3"]);
    expect(missingMessage([])).toBeNull();
    expect(
      missingMessage([
        { collectionId: "a", title: "Appropedia", reason: "slow" },
        { collectionId: "b", title: "Wikivoyage", reason: "slow" },
        { collectionId: "c", title: "Old archive", reason: "failed" },
      ]),
    ).toBe(
      "Not searched in time, so missing from these results: “Appropedia”, “Wikivoyage”. Could not be searched, so missing from these results: “Old archive”.",
    );
  });
});

describe("search in two parts", () => {
  beforeEach(() => {
    // Out of the way: a collection is waited for until it answers, however busy the machine, and a fault shows as
    // the test's own limit. The tests of the limit and of the budget set theirs, and say when they run out.
    Object.assign(referenceTimings, { archiveLimitMs: 60_000, archiveCeilingMs: 60_000, titleLimitMs: 60_000 });
    Object.assign(referenceBudgets, { onePartMs: 60_000, inPartsMs: 60_000 });
  });

  it("answers with what Outpost holds at once, and with each collection's articles as that collection answers", async () => {
    // The slow collection's full text answers when the test lets it, not after a time: "under 300 ms" for what must
    // not wait for it failed on a loaded machine. Its limits are out of the way, so that only the test lets it go.
    const { held, letGo } = gate();
    // The second quick one answers once the first has, so that the order they come in is the test's: both given
    // 20 ms, a loaded machine sent the second first.
    const second = gate();
    const { app, base, kiwix, ids } = await world([book(1, 20), book(2, 20, { gate: second.held }), book(3, 450, { gate: held })]);

    // What Outpost holds comes without the reference collections: one of them never answers until it is let go.
    const own = await Promise.race([
      app.api("GET", "/api/search?q=water&reference=later"),
      sleep(10_000).then(() => "waited for a reference collection" as const),
    ]);
    if (own === "waited for a reference collection") throw new Error(own);
    expect(own.body.results.map((result: Line) => result.kind).sort()).toEqual(["document", "note"]);
    expect(own.body).toMatchObject({ total: 2, facets: { document: 1, note: 1 }, warnings: [], referenceToCome: true });
    expect((await app.api("GET", "/api/search?q=water&reference=later&kinds=note")).body.referenceToCome).toBe(true);
    expect(own.body.facets.reference).toBeUndefined();

    // Let go once the quick ones and the slow one's titles have come, its full text still being searched.
    let letGoAt = -1;
    let stillSearched = false;
    // Let go in any case in the end, so that a fault fails on what came rather than on the test's time.
    const regardless = setTimeout(() => {
      second.letGo();
      letGo();
    }, 12_000);
    const lines = await readReference(base, "water", undefined, undefined, (seen) => {
      if (finals(seen).some((line) => line.collectionId === ids[0])) second.letGo();
      if (letGoAt >= 0) return;
      const quick = finals(seen).filter((line) => line.collectionId !== ids[2]).length === 2;
      const titles = seen.some((line) => line.type === "collection" && line.done === false && line.collectionId === ids[2]);
      if (!quick || !titles) return;
      stillSearched = kiwix.started.includes("book-03: water") && kiwix.running() > 0;
      letGoAt = seen.length;
      letGo();
    });
    clearTimeout(regardless);
    expect(lines[0]).toMatchObject({ type: "start", collections: 3, more: 0, ranked: true });
    const last = finals(lines);
    expect(last.map((line) => line.title)).toEqual(["Book 01", "Book 02", "Book 03"]);
    // The slow collection held nothing back: the quick ones were sent while it was still being searched, and its
    // titles, which kiwix-serve finds at once, before its full text.
    expect(letGoAt, "the quick collections and the slow one's titles came before it was let go").toBeGreaterThan(0);
    expect(stillSearched).toBe(true);
    expect(lines.indexOf(last[1] as (typeof lines)[number])).toBeLessThan(letGoAt);
    expect(lines.indexOf(last[2] as (typeof lines)[number])).toBeGreaterThanOrEqual(letGoAt);
    const firstLook = lines.find((line) => line.type === "collection" && line.done === false && line.collectionId === ids[2]);
    expect(lines.indexOf(firstLook!)).toBeLessThan(letGoAt);
    // Asked in one part, the answer does not carry the field. (Another word: answers are remembered.)
    expect((await app.api("GET", "/api/search?q=walnut")).body.referenceToCome).toBeUndefined();
    expect(firstLook!.results.map((result: Line) => result.title)).toEqual(["Water", "Water wheel", "Watermill"]);
    expect(last[0]).toMatchObject({ type: "collection", collectionId: ids[0], done: true });
    expect(last[0]!.results).toHaveLength(3);
    expect(last[0]!.results[0]).toMatchObject({
      kind: "reference",
      entityId: `${ids[0]}:Water`,
      title: "Water",
      collection: "Book 01",
      url: `/library/read/${ids[0]}/Water`,
      why: "In the title",
      sources: ["reference"],
      passages: [
        {
          segments: [
            { text: "...about ", hit: false },
            { text: "water", hit: true },
            { text: " in Book 01...", hit: false },
          ],
        },
      ],
    });
    expect(lines.at(-1)).toMatchObject({ type: "end", searched: 3, missing: [], message: null });
  });

  it("does not wait for a collection past its limit, and names it as missing", async () => {
    // The slow collection's full text never answers until the test lets it, and the wait for it runs out when the
    // test says (`heldLimits`), not by the machine's clock: "ended before 950 ms" against a limit of 600 was 1,113 ms
    // on a loaded machine, and the slow one's 1,000 ms could as well have run past the 1,500 ms it was given up at.
    const LIMIT_MS = 600;
    Object.assign(referenceTimings, { archiveLimitMs: LIMIT_MS });
    const limits = heldLimits();
    const slow = gate();
    // The third answers once the first has, so that the order they come in is the test's too.
    const third = gate();
    const { app, base, kiwix, ids } = await world([book(1, 0), book(2, 0, { gate: slow.held }), book(3, 0, { gate: third.held })]);
    const lastWordOf = (lines: Line[], index: number) => finals(lines).some((line) => line.collectionId === ids[index]);

    let seen: Line[] = [];
    let ranOut = false;
    let endedBefore = false;
    const reading = readReference(base, "water", undefined, undefined, (lines) => {
      seen = lines;
      if (lastWordOf(lines, 0)) third.letGo();
    });
    void reading.then(() => {
      endedBefore = !ranOut;
    });
    // Everything but the slow one's full text has come: the others' last word, and the slow one's titles.
    await soon(() => {
      expect(finals(seen).map((line) => line.title)).toEqual(["Book 01", "Book 03"]);
      expect(seen.some((line) => line.type === "collection" && line.done === false && line.collectionId === ids[1])).toBe(true);
    });
    // The search is still open, waiting for the slow one, and for no longer than its limit: of the three waits of
    // that length begun, one for each collection's full text, the slow one's alone is still running.
    expect(limits.asked.filter((ms) => ms === LIMIT_MS)).toHaveLength(3);
    expect(limits.running(LIMIT_MS)).toBe(1);
    expect(seen.at(-1)!.type).not.toBe("end");
    ranOut = true;
    limits.runOut(LIMIT_MS);
    const lines = await reading;
    // It ended because the limit ran out, not before, and without the slow collection, still being searched.
    expect(endedBefore).toBe(false);
    expect(kiwix.started).toContain("book-02: water");
    expect(kiwix.running()).toBe(1);
    // The slow one's titles still came, found by its title search; its full text is what is missing.
    expect(finals(lines).map((line) => line.title)).toEqual(["Book 01", "Book 03", "Book 02"]);
    expect(finals(lines)[2]!.results.map((result: Line) => result.title)).toEqual(["Water", "Water wheel", "Watermill"]);
    const end = lines.at(-1)!;
    expect(end).toMatchObject({ type: "end", searched: 2, missing: [{ title: "Book 02", reason: "slow" }], message: null });

    // The whole answer in one part says the same in its warnings, and still has everything else.
    const asking = app.api("GET", "/api/search?q=wave");
    // Again the others have answered (their waits called off) and the slow one is being searched, its wait running.
    await soon(() => {
      expect(kiwix.started).toEqual(expect.arrayContaining(["book-01: wave", "book-02: wave", "book-03: wave"]));
      expect(limits.running(LIMIT_MS)).toBe(1);
    });
    limits.runOut(LIMIT_MS);
    const whole = (await asking).body;
    expect(whole.warnings).toEqual([{ source: "reference", message: "Not searched in time, so missing from these results: “Book 02”." }]);
    // Two articles found by their full text, and the slow one's found by its title.
    expect(whole.facets).toMatchObject({ reference: 3 });

    // The slow search was let finish, and its answer kept: asked again, nothing is missing, kiwix-serve is not asked
    // and nothing is waited for.
    slow.letGo();
    await kiwix.idle();
    await soon(() => expect(app.ctx.services.kiwix.searchLoad()).toEqual({ running: 0, waiting: 0 }));
    const asked = kiwix.started.length;
    const waits = limits.asked.length;
    const again = await readReference(base, "water");
    expect(again.at(-1)).toMatchObject({ searched: 3, missing: [] });
    expect(kiwix.started.length).toBe(asked);
    expect(limits.asked.length).toBe(waits);
  });

  it("stops at its budget for the whole search and names every collection it did not reach", async () => {
    // The first three answer at once and the rest never do, and the budget runs out when the test says, not by the
    // machine's clock: with 180 ms each against 300, a loaded machine reached fewer (outpost-ehet). The ceiling the
    // three left under way are given up at is the test's to bring too: on the machine's clock it could come before
    // the budget was spent, and let two more begin.
    Object.assign(referenceBudgets, { inPartsMs: 1000 });
    const asked: number[] = [];
    const budget = new AbortController();
    const ceiling = new AbortController();
    const real = { budget: referenceClock.budget, ceiling: queueClock.ceiling };
    referenceClock.budget = (ms) => {
      asked.push(ms);
      return budget.signal;
    };
    queueClock.ceiling = () => ceiling.signal;
    try {
      const books = Array.from({ length: 8 }, (_, index) => book(index + 1, index < 3 ? 0 : Number.POSITIVE_INFINITY));
      const { base, kiwix } = await world(books);
      const reading = readReference(base, "water");
      // Three at a time: the first three answered and the next three are under way.
      await soon(() => expect(kiwix.started).toHaveLength(6));
      let spent = false;
      let endedBefore = false;
      void reading.then(() => (endedBefore = !spent));
      setTimeout(() => {
        spent = true;
        budget.abort();
      }, 50);
      const lines = await reading;
      expect(endedBefore).toBe(false);
      const end = lines.at(-1)!;
      expect(asked).toEqual([1000]);
      expect(end.searched).toBe(3);
      expect(end.missing.map((item: Line) => item.title)).toEqual(["Book 04", "Book 05", "Book 06", "Book 07", "Book 08"]);
      // It ended because the budget was spent (the three under way never answer, so nothing else could end it), and
      // no later: nothing more was asked, and what was under way was left at kiwix-serve
      expect(kiwix.started).toHaveLength(6);
      expect(kiwix.running()).toBe(3);
      expect(kiwix.wasted()).toBe(0);
      // until its ceiling, and then given up.
      ceiling.abort();
      await kiwix.idle();
      expect(kiwix.started).toHaveLength(6);
      expect(kiwix.wasted()).toBe(3);
    } finally {
      Object.assign(referenceClock, { budget: real.budget });
      Object.assign(queueClock, { ceiling: real.ceiling });
    }
  });

  it("says which collection could not be searched", async () => {
    const { app, base } = await world([book(1, 10), book(2, 10, { broken: true })]);
    const lines = await readReference(base, "water");
    expect(lines.at(-1)).toMatchObject({ searched: 1, missing: [{ title: "Book 02", reason: "failed" }] });
    expect((await app.api("GET", "/api/search?q=water")).body.warnings).toEqual([
      { source: "reference", message: "Could not be searched, so missing from these results: “Book 02”." },
    ]);
  });

  it("keeps counts and pages the same from one page to the next", async () => {
    const { app } = await world([book(1, 5), book(2, 5), book(3, 5), book(4, 5)]);
    // Four collections are asked for five articles each, and all five match "wa": twenty, and two of Outpost's own.
    const pages = [];
    for (const offset of [0, 5, 10, 15, 20, 25]) pages.push((await app.api("GET", `/api/search?q=wa&limit=5&offset=${offset}`)).body);
    for (const page of pages) expect(page).toMatchObject({ total: 22, facets: { reference: 20, note: 1, document: 1 } });
    const seen = pages.flatMap((page) => page.results.map((result: Line) => `${result.kind}:${result.entityId}`));
    expect(seen).toHaveLength(22);
    expect(new Set(seen).size).toBe(22);
    expect(pages[5].results).toEqual([]);

    // Reference on its own pages the same way.
    const reference = [];
    for (const offset of [0, 10]) reference.push((await app.api("GET", `/api/search?q=wa&kinds=reference&limit=10&offset=${offset}`)).body);
    expect(reference.map((page) => [page.total, page.results.length])).toEqual([
      [20, 10],
      [20, 10],
    ]);
    // Each collection's best match comes before any collection's second.
    expect(reference[0].results.slice(0, 4).map((result: Line) => result.collection)).toEqual(["Book 01", "Book 02", "Book 03", "Book 04"]);

    // In two parts, the first part counts and pages Outpost's own and nothing else.
    const own = [];
    for (const offset of [0, 1, 2]) own.push((await app.api("GET", `/api/search?q=wa&limit=1&offset=${offset}&reference=later`)).body);
    expect(own.map((page) => [page.total, page.results.length])).toEqual([
      [2, 1],
      [2, 1],
      [2, 0],
    ]);
    for (const page of own) expect(page.facets).toEqual({ note: 1, document: 1 });
    expect((await app.api("GET", "/api/search?q=wa&kinds=reference&reference=later")).body).toMatchObject({ total: 0, results: [] });
  });

  it("has nothing to send when searching inside collections is turned off, kiwix-serve is down, or nothing was typed", async () => {
    const { app, base, kiwix } = await world([book(1, 5)]);
    expect((await readReference(base, "  ")).map(({ at: _at, tookMs: _took, ...line }) => line)).toEqual([
      { type: "start", collections: 0, more: 0, ranked: true },
      { type: "end", searched: 0, missing: [], message: null, more: 0 },
    ]);
    await app.api("PATCH", "/api/settings", { "search.includeReference": false });
    expect((await readReference(base, "water"))[0]).toMatchObject({ type: "start", collections: 0 });
    expect((await app.api("GET", "/api/search?q=water&reference=later")).body.referenceToCome).toBe(false);
    expect(kiwix.started).toEqual([]);
    expect((await app.api("GET", `/api/search/reference?q=${"x".repeat(501)}`)).status).toBe(400);

    const down = await world([book(1, 5)], { OUTPOST_KIWIX_URL: "http://127.0.0.1:9" });
    const lines = await readReference(down.base, "water");
    expect(lines[0]).toMatchObject({ type: "start", collections: 0 });
    expect(lines.at(-1)).toMatchObject({ type: "end", searched: 0, missing: [] });
    expect(lines.at(-1)!.message).toMatch(/not answering/);
  });
});

describe("a search that is dropped", () => {
  // A search of a book ends when the test lets it: none of the first three can finish, and let a fourth begin,
  // before the person has gone and the server has seen them go, however long a busy machine takes over that.
  const TWENTY_FOUR = (held: SlowBook["gate"]) => Array.from({ length: 24 }, (_, index) => book(index + 1, 0, { gate: held }));

  it("asks kiwix-serve for nothing more once the person has gone", async () => {
    const books = gate();
    const { app, base, kiwix } = await world(TWENTY_FOUR(books.held));
    const gone = new AbortController();
    const reading = readReference(base, "water", gone.signal).catch((error: Error) => error.name);
    await soon(() => expect(kiwix.started).toHaveLength(3));
    gone.abort();
    expect(await reading).toBe("AbortError");
    // Only the three that had begun are at kiwix-serve; the other twenty-one were never sent.
    await soon(() => expect(app.ctx.services.kiwix.searchLoad()).toEqual({ running: 3, waiting: 0 }));
    books.letGo();
    await kiwix.idle();
    expect(kiwix.started).toHaveLength(3);
    expect(kiwix.wasted()).toBe(0);
    await soon(() => expect(app.ctx.services.kiwix.searchLoad()).toEqual({ running: 0, waiting: 0 }));
  });

  it("does the same for a search asked for in one part", async () => {
    const books = gate();
    const { app, base, kiwix } = await world(TWENTY_FOUR(books.held));
    const gone = new AbortController();
    const asking = fetch(`${base}/api/search?q=water`, { signal: gone.signal }).catch((error: Error) => error.name);
    await soon(() => expect(kiwix.started).toHaveLength(3));
    gone.abort();
    expect(await asking).toBe("AbortError");
    await soon(() => expect(app.ctx.services.kiwix.searchLoad().waiting).toBe(0));
    books.letGo();
    await kiwix.idle();
    expect(kiwix.started).toHaveLength(3);
  });

  it("leaves nothing piled up inside kiwix-serve when three letters are typed quickly", async () => {
    // "Quickly" is each letter typed while the searches for the one before are still at kiwix-serve. The searches
    // for the first two letters end when the test lets them, so that this is so however busy the machine: by the
    // clock (a letter every 70 ms, 120 ms a search) how many had begun by the next letter was the machine's to say,
    // and the six allowed for were all that a quiet one begins.
    const words = { w: gate(), wa: gate() };
    const { app, base, kiwix } = await world(TWENTY_FOUR((word) => words[word as "w" | "wa"]?.held));
    const load = () => app.ctx.services.kiwix.searchLoad();
    const beganFor = (q: string) => kiwix.started.filter((entry) => entry.endsWith(`: ${q}`)).length;
    /** Types a letter, and then the next (so that this search is dropped) once `then` holds. */
    const typed = async (q: string, then: () => Promise<void>) => {
      const gone = new AbortController();
      const reading = readReference(base, q, gone.signal).catch(() => undefined);
      await then();
      gone.abort();
      await reading;
      // Dropped: its three stay at kiwix-serve to the end, and the rest of it is no longer waiting.
      await soon(() => expect(load()).toEqual({ running: 3, waiting: 0 }));
    };

    await typed("w", () => soon(() => expect(beganFor("w")).toBe(3)));
    await typed("wa", async () => {
      // Behind the first letter's three: none of its own can begin until they end.
      await soon(() => expect(load().waiting).toBeGreaterThan(0));
      expect(beganFor("wa")).toBe(0);
      words.w.letGo();
      await soon(() => expect(beganFor("wa")).toBe(3));
    });
    let seen: Line[] = [];
    const reading = readReference(base, "wat", undefined, "all", (lines) => {
      seen = lines;
    });
    await soon(() => expect(load().waiting).toBeGreaterThan(0));
    expect(beganFor("wat")).toBe(0);
    expect(seen.some((line) => line.type === "end")).toBe(false);
    words.wa.letGo();
    const lines = await reading;
    expect(lines.at(-1)).toMatchObject({ type: "end", searched: 24, missing: [] });
    await kiwix.idle();
    // Never more than three at kiwix-serve, none waiting inside it, and at most three begun for each search that was dropped.
    expect(kiwix.peak()).toBeLessThanOrEqual(3);
    expect(kiwix.started.length).toBeLessThanOrEqual(24 + 6);
    expect([beganFor("w"), beganFor("wa"), beganFor("wat")]).toEqual([3, 3, 24]);
    await soon(() => expect(load()).toEqual({ running: 0, waiting: 0 }));
  });
});
