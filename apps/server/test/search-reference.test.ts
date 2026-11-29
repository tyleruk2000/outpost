/**
 * Search in two parts: what Outpost holds at once, and what reference collections hold
 * as each of them answers. kiwix-serve is stood in for by one whose archives are slow.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { referenceTimings, resultsFromEach } from "../src/modules/kiwix/index.ts";
import { createPlaces, createSearchQueue } from "../src/modules/kiwix/search-queue.ts";
import { inTurn, missingMessage, referenceBudgets, referenceClock } from "../src/modules/search/service.ts";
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

describe("the queue in front of kiwix-serve", () => {
  const options = { concurrency: 2, limitMs: 80, ceilingMs: 400, remember: 10, rememberMs: 60_000 };
  /** A search that takes a while and says when it began and ended. */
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

  it("lets only so many through at once, and answers each in turn", async () => {
    // Each search ends when the test says, not after a time: under load a 30 ms search ran past the 80 ms limit.
    // The limits are out of the way; they have tests of their own.
    const queue = createSearchQueue<string>({ ...options, limitMs: 60_000, ceilingMs: 60_000 });
    const log: string[] = [];
    const finish = new Map<string, () => void>();
    const held = (name: string) => async () => {
      log.push(`begin ${name}`);
      await new Promise<void>((resolve) => finish.set(name, resolve));
      log.push(`end ${name}`);
      return name;
    };
    const asked = ["a", "b", "c", "d"].map((name) => queue.ask(name, held(name)));
    expect(queue.load()).toEqual({ running: 2, waiting: 2 });
    await vi.waitFor(() => expect(log).toEqual(["begin a", "begin b"]));
    // The first to end hands its place to the first waiting, whichever of the two it is.
    finish.get("b")!();
    expect(await asked[1]).toEqual({ status: "found", value: "b" });
    await vi.waitFor(() => expect(log).toContain("begin c"));
    expect(log).toEqual(["begin a", "begin b", "end b", "begin c"]);
    expect(queue.load()).toEqual({ running: 2, waiting: 1 });
    finish.get("a")!();
    await vi.waitFor(() => expect(log).toContain("begin d"));
    finish.get("c")!();
    finish.get("d")!();
    expect(await Promise.all(asked)).toEqual(["a", "b", "c", "d"].map((value) => ({ status: "found", value })));
    expect(log.indexOf("begin d")).toBeGreaterThan(log.indexOf("end a"));
    expect(queue.load()).toEqual({ running: 0, waiting: 0 });
  });

  it("still gives a shared place on when telling a caller fails", async () => {
    const places = createPlaces(1);
    const titles = createSearchQueue<string>({ ...options, places });
    const text = createSearchQueue<string>({ ...options, places });
    const log: string[] = [];
    // A caller whose signal cannot be let go of: telling it the answer throws.
    const awkward = {
      aborted: false,
      addEventListener() {},
      removeEventListener() {
        throw new Error("cannot");
      },
    } as unknown as AbortSignal;
    void titles.ask("a", slow(log, "a", 10), awkward);
    const next = text.ask("b", slow(log, "b", 10));
    expect(await Promise.race([next, sleep(500).then(() => "stalled")])).toEqual({ status: "found", value: "b" });
    expect(places.taken()).toBe(0);
  });

  it("drops a search nobody is waiting for before it begins, and lets one that has begun finish and keeps its answer", async () => {
    const queue = createSearchQueue<string>(options);
    const log: string[] = [];
    const gone = new AbortController();
    const asked = ["a", "b", "c", "d"].map((name) => queue.ask(name, slow(log, name, 40), gone.signal));
    gone.abort();
    expect(await Promise.all(asked)).toEqual(Array(4).fill({ status: "gone" }));
    // Two had begun and hold their places to the end; the other two never reach kiwix-serve.
    expect(queue.load()).toEqual({ running: 2, waiting: 0 });
    await sleep(70);
    expect(log.sort()).toEqual(["begin a", "begin b", "end a", "end b"]);
    expect(queue.load()).toEqual({ running: 0, waiting: 0 });
    // What was finished for nobody is not thrown away.
    expect(await queue.ask("a", slow(log, "a again", 40))).toEqual({ status: "found", value: "a" });
    expect(log).not.toContain("begin a again");
  });

  it("shares one search between two callers, and one caller leaving does not stop it for the other", async () => {
    const queue = createSearchQueue<string>(options);
    const log: string[] = [];
    const first = new AbortController();
    const one = queue.ask("a", slow(log, "a", 30), first.signal);
    const two = queue.ask("a", slow(log, "a twice", 30));
    first.abort();
    expect(await one).toEqual({ status: "gone" });
    expect(await two).toEqual({ status: "found", value: "a" });
    expect(log).toEqual(["begin a", "end a"]);
  });

  it("stops waiting at the limit, counted from when the search began, and still keeps the late answer", async () => {
    const queue = createSearchQueue<string>({ ...options, concurrency: 1 });
    const log: string[] = [];
    const started = performance.now();
    const quick = queue.ask("quick", slow(log, "quick", 60));
    const late = queue.ask("late", slow(log, "late", 150));
    expect(await quick).toEqual({ status: "found", value: "quick" });
    // "late" waited 60 ms for its turn; that is not held against it.
    expect(await late).toEqual({ status: "slow" });
    expect(performance.now() - started).toBeGreaterThanOrEqual(60 + 80 - 5);
    expect(queue.load().running).toBe(1);
    await sleep(100);
    expect(await queue.ask("late", slow(log, "late again", 10))).toEqual({ status: "found", value: "late" });
  });

  it("gives up on a search that goes on past the ceiling, and reports one that fails", async () => {
    const queue = createSearchQueue<string>({ ...options, limitMs: 1000, ceilingMs: 60 });
    const log: string[] = [];
    expect(await queue.ask("endless", slow(log, "endless", 5000))).toMatchObject({ status: "failed" });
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
    const queue = createSearchQueue<string>({ ...options, remember: 2, rememberMs: 50 });
    for (const name of ["a", "b", "c"]) await queue.ask(name, async () => name);
    expect(await queue.ask("a", async () => "a anew")).toEqual({ status: "found", value: "a anew" });
    expect(await queue.ask("c", async () => "c anew")).toEqual({ status: "found", value: "c" });
    await sleep(70);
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
    Object.assign(referenceTimings, { archiveLimitMs: 600, archiveCeilingMs: 1500 });
    Object.assign(referenceBudgets, { onePartMs: 2500, inPartsMs: 2500 });
  });

  it("answers with what Outpost holds at once, and with each collection's articles as that collection answers", async () => {
    // The slow collection's full text answers when the test lets it, not after a time: "under 300 ms" for what must
    // not wait for it failed on a loaded machine. Its limits are out of the way, so that only the test lets it go.
    let letGo!: () => void;
    const gate = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    Object.assign(referenceTimings, { archiveLimitMs: 60_000, archiveCeilingMs: 60_000, titleLimitMs: 60_000 });
    Object.assign(referenceBudgets, { onePartMs: 60_000, inPartsMs: 60_000 });
    const { app, base, kiwix, ids } = await world([book(1, 20), book(2, 20), book(3, 450, { gate })]);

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
    const regardless = setTimeout(letGo, 12_000);
    const lines = await readReference(base, "water", undefined, undefined, (seen) => {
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
    const { app, base, kiwix } = await world([book(1, 20), book(2, 1000), book(3, 20)]);
    const lines = await readReference(base, "water");
    // The slow one's titles still came, found by its title search; its full text is what is missing.
    expect(finals(lines).map((line) => line.title)).toEqual(["Book 01", "Book 03", "Book 02"]);
    expect(finals(lines)[2]!.results.map((result: Line) => result.title)).toEqual(["Water", "Water wheel", "Watermill"]);
    const end = lines.at(-1)!;
    expect(end).toMatchObject({ type: "end", searched: 2, missing: [{ title: "Book 02", reason: "slow" }], message: null });
    expect(end.at).toBeGreaterThanOrEqual(590);
    expect(end.at).toBeLessThan(950);

    // The whole answer in one part says the same in its warnings, and still has everything else.
    const whole = (await app.api("GET", "/api/search?q=wave")).body;
    expect(whole.warnings).toEqual([{ source: "reference", message: "Not searched in time, so missing from these results: “Book 02”." }]);
    // Two articles found by their full text, and the slow one's found by its title.
    expect(whole.facets).toMatchObject({ reference: 3 });

    // The slow search was let finish, and its answer kept: asked again, nothing is missing and kiwix-serve is not asked.
    await kiwix.idle();
    const asked = kiwix.started.length;
    const again = await readReference(base, "water");
    expect(again.at(-1)).toMatchObject({ searched: 3, missing: [] });
    expect(again.at(-1)!.at).toBeLessThan(200);
    expect(kiwix.started.length).toBe(asked);
  });

  it("stops at its budget for the whole search and names every collection it did not reach", async () => {
    // The first three answer at once and the rest never do, and the budget runs out when the test says, not by the
    // machine's clock: with 180 ms each against 300, a loaded machine reached fewer (outpost-ehet).
    Object.assign(referenceBudgets, { inPartsMs: 1000 });
    const asked: number[] = [];
    const budget = new AbortController();
    const real = referenceClock.budget;
    referenceClock.budget = (ms) => {
      asked.push(ms);
      return budget.signal;
    };
    try {
      const books = Array.from({ length: 8 }, (_, index) => book(index + 1, index < 3 ? 0 : Number.POSITIVE_INFINITY));
      const { base, kiwix } = await world(books);
      const reading = readReference(base, "water");
      // Three at a time: the first three answered and the next three are under way.
      await vi.waitFor(() => expect(kiwix.started).toHaveLength(6), { timeout: 15_000, interval: 5 });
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
      // no later: nothing more was asked, and what was under way was given up.
      await kiwix.idle();
      expect(kiwix.started).toHaveLength(6);
      expect(kiwix.wasted()).toBe(3);
    } finally {
      referenceClock.budget = real;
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
  // Long enough that none of the first three can finish, and let a fourth begin, between the third
  // beginning and the person going: the test waits for the one and then does the other, not for a time.
  const TWENTY_FOUR = (delayMs = 400) => Array.from({ length: 24 }, (_, index) => book(index + 1, delayMs));
  /** Waits for something the server does in its own time, however busy the machine. */
  const soon = (check: () => void) => vi.waitFor(check, { timeout: 15_000, interval: 5 });

  it("asks kiwix-serve for nothing more once the person has gone", async () => {
    const { app, base, kiwix } = await world(TWENTY_FOUR());
    const gone = new AbortController();
    const reading = readReference(base, "water", gone.signal).catch((error: Error) => error.name);
    await soon(() => expect(kiwix.started).toHaveLength(3));
    gone.abort();
    expect(await reading).toBe("AbortError");
    // Only the three that had begun are at kiwix-serve; the other twenty-one were never sent.
    await soon(() => expect(app.ctx.services.kiwix.searchLoad()).toEqual({ running: 3, waiting: 0 }));
    await kiwix.idle();
    expect(kiwix.started).toHaveLength(3);
    expect(kiwix.wasted()).toBe(0);
    await soon(() => expect(app.ctx.services.kiwix.searchLoad()).toEqual({ running: 0, waiting: 0 }));
  });

  it("does the same for a search asked for in one part", async () => {
    const { app, base, kiwix } = await world(TWENTY_FOUR());
    const gone = new AbortController();
    const asking = fetch(`${base}/api/search?q=water`, { signal: gone.signal }).catch((error: Error) => error.name);
    await soon(() => expect(kiwix.started).toHaveLength(3));
    gone.abort();
    expect(await asking).toBe("AbortError");
    await soon(() => expect(app.ctx.services.kiwix.searchLoad().waiting).toBe(0));
    await kiwix.idle();
    expect(kiwix.started).toHaveLength(3);
  });

  it("leaves nothing piled up inside kiwix-serve when three letters are typed quickly", async () => {
    // What is counted here is bounded, not exact, so the books may be quicker.
    const { app, base, kiwix } = await world(TWENTY_FOUR(120));
    for (const q of ["w", "wa"]) {
      const gone = new AbortController();
      const reading = readReference(base, q, gone.signal).catch(() => undefined);
      await sleep(70);
      gone.abort();
      await reading;
    }
    const lines = await readReference(base, "wat", undefined, "all");
    expect(lines.at(-1)).toMatchObject({ type: "end", searched: 24, missing: [] });
    await kiwix.idle();
    // Never more than three at kiwix-serve, none waiting inside it, and at most three begun for each search that was dropped.
    expect(kiwix.peak()).toBeLessThanOrEqual(3);
    expect(kiwix.started.length).toBeLessThanOrEqual(24 + 6);
    expect(kiwix.started.filter((entry) => entry.endsWith(": wat"))).toHaveLength(24);
    await soon(() => expect(app.ctx.services.kiwix.searchLoad()).toEqual({ running: 0, waiting: 0 }));
  });
});
