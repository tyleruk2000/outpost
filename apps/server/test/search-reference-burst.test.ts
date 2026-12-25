/**
 * Reference collections through a burst of searches (outpost-9wf1). On a Raspberry Pi, straight after 165 searches,
 * the next 14 came back in under 300 ms with no reference article at all, and a few minutes later had them again.
 * Two ways a whole source went missing are stood in for here: kiwix-serve so busy with Outpost's own searches that
 * the small request asking whether it is there ran out of time, and the storage location holding the archives
 * marked as not answering its check. Either way the source must come back promptly, and while it is missing the
 * answer must say so.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectionTimings, referenceTimings } from "../src/modules/kiwix/tuning.ts";
import { referenceBudgets } from "../src/modules/search/reference-parts.ts";
import { NOT_ANSWERING } from "../src/modules/storage/service.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { type SlowBook, type SlowKiwix, startSlowKiwix, uuidFor, writeArchives } from "./slow-kiwix.ts";

const cleanups: Array<() => Promise<void> | void> = [];
const timings = { ...referenceTimings };
const budgets = { ...referenceBudgets };
const connection = { ...connectionTimings };
beforeEach(() => {
  // A collection is waited for until it answers, however busy the machine: here only the test lets one go.
  Object.assign(referenceTimings, { archiveLimitMs: 60_000, archiveCeilingMs: 60_000, titleLimitMs: 60_000 });
  Object.assign(referenceBudgets, { onePartMs: 60_000, inPartsMs: 60_000 });
  // Every search asks whether kiwix-serve is there, and is not kept waiting long for the answer.
  Object.assign(connectionTimings, { probeTimeoutMs: 200, probeFreshMs: 0 });
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  Object.assign(referenceTimings, timings);
  Object.assign(referenceBudgets, budgets);
  Object.assign(connectionTimings, connection);
});

const soon = (check: () => void) => vi.waitFor(check, { timeout: 15_000, interval: 5 });
// biome-ignore lint/suspicious/noExplicitAny: tests read results loosely and assert on them
type Result = Record<string, any>;
const references = (body: { results: Result[] }) => body.results.filter((result) => result.kind === "reference");

const book = (index: number, extra: Partial<SlowBook> = {}): SlowBook => ({
  uuid: uuidFor(index),
  name: `book-${String(index).padStart(2, "0")}`,
  title: `Book ${String(index).padStart(2, "0")}`,
  delayMs: 0,
  articles: ["Water", "Watermill", "Wave"],
  ...extra,
});

async function world(books: SlowBook[], kiwixOptions: { threads?: number; catalogueWaits?: boolean } = {}) {
  const kiwix: SlowKiwix = await startSlowKiwix({ books, ...kiwixOptions });
  cleanups.push(() => kiwix.close());
  const app: TestApp = await createTestApp({ OUTPOST_KIWIX_URL: kiwix.url });
  cleanups.push(() => app.close());
  return { app, kiwix };
}

async function importInto(app: TestApp, locationId: string, folder: string, books: SlowBook[]): Promise<string[]> {
  const ids: string[] = [];
  for (const [index, relPath] of writeArchives(folder, books).entries()) {
    const imported = await app.api("POST", "/api/kiwix/import", { locationId, relPath, title: books[index]!.title });
    expect(imported.status).toBe(200);
    ids.push(imported.body.collection.id);
  }
  return ids;
}

/** What a storage check writes of a location that did not answer in time, or of one that has come back. */
function setAway(app: TestApp, locationId: string, away: boolean): void {
  app.ctx.sqlite
    .prepare("UPDATE storage_locations SET status = ?, status_detail = ? WHERE id = ?")
    .run(away ? "unavailable" : "available", away ? NOT_ANSWERING : null, locationId);
}

describe("a burst of searches", () => {
  it("keeps asking reference collections while kiwix-serve is busy with Outpost's own searches", async () => {
    // Every place kiwix-serve has is taken by a search that has not ended: on the Pi, Outpost's own and those it had
    // stopped waiting for, which kiwix-serve goes on with. Its catalogue waits behind them, as every request does.
    let letGo!: () => void;
    const held = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    const books = [book(1, { gate: held }), book(2, { gate: held }), book(3, { gate: held })];
    const { app, kiwix } = await world(books, { threads: 3, catalogueWaits: true });
    const location = app.ctx.services.storage.getDefault();
    await importInto(app, location.id, location.path, books);

    const first = app.api("GET", "/api/search?q=water");
    await soon(() => expect(kiwix.running()).toBe(3));
    // The next search asks whether kiwix-serve is there; the question waits behind the searches and runs out of time.
    const second = app.api("GET", "/api/search?q=wave");
    await soon(() => expect(kiwix.catalogueGivenUp()).toBeGreaterThan(0));
    letGo();
    const [one, two] = await Promise.all([first, second]);
    expect(references(one.body).length).toBeGreaterThan(0);
    // Busy is not gone: the second search waited its turn and has the collections' articles, with nothing missing.
    expect(two.body.warnings).toEqual([]);
    expect(references(two.body).map((result) => result.title)).toContain("Wave");

    // A kiwix-serve that has really gone is still said to be, at once, however lately it was asked for something.
    await kiwix.close();
    const after = await app.api("GET", "/api/search?q=watermill");
    expect(references(after.body)).toEqual([]);
    expect(after.body.warnings).toEqual([{ source: "reference", message: expect.stringMatching(/not answering/) }]);
  });

  it("says reference collections were not searched while the location holding them is not answering, and searches them again once it answers", async () => {
    const books = [book(1), book(2)];
    const { app } = await world(books);
    const location = app.ctx.services.storage.getDefault();
    await importInto(app, location.id, location.path, books);
    expect(references((await app.api("GET", "/api/search?q=water")).body).length).toBeGreaterThan(0);

    setAway(app, location.id, true);
    const away = (await app.api("GET", "/api/search?q=wave")).body;
    expect(references(away)).toEqual([]);
    expect(away.warnings).toEqual([
      {
        source: "reference",
        message: `“${location.name}”, where your reference collections are kept, is not answering just now, so their articles are missing from these results.`,
      },
    ]);
    // In two parts, the search screen is told reference collections are to come, and their part says why there are none.
    expect((await app.api("GET", "/api/search?q=wave&reference=later")).body.referenceToCome).toBe(true);
    const stream = await app.api("GET", "/api/search/reference?q=wave");
    const lines = String(stream.body)
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    expect(lines.at(-1)).toMatchObject({ type: "end", searched: 0, message: away.warnings[0].message });

    // Nothing is remembered of it: the first search once the location answers has the articles again.
    setAway(app, location.id, false);
    const back = (await app.api("GET", "/api/search?q=wave")).body;
    expect(back.warnings).toEqual([]);
    expect(references(back).map((result) => result.title)).toContain("Wave");
  });

  it("names the collections on a location that is not answering when others were searched", async () => {
    const { app } = await world([book(1), book(2)]);
    const { storage } = app.ctx.services;
    const internal = storage.getDefault();
    const nasPath = path.join(app.dir, "storage", "nas");
    fs.mkdirSync(nasPath, { recursive: true });
    const nas = await storage.add({ name: "NAS", path: nasPath, kind: "network" });
    await importInto(app, internal.id, internal.path, [book(1)]);
    await importInto(app, nas.id, nas.path, [book(2)]);

    setAway(app, nas.id, true);
    const body = (await app.api("GET", "/api/search?q=wave")).body;
    expect(new Set(references(body).map((result) => result.collection))).toEqual(new Set(["Book 01"]));
    expect(body.warnings).toEqual([{ source: "reference", message: "Could not be searched, so missing from these results: “Book 02”." }]);
  });
});
