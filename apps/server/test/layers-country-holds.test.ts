/**
 * A made-up country's set of nearby places, shaped as England's is (fixtures/layers/country-like.ts), installed beside
 * an older country's set, the Food Standards Agency's shops and a council's list, then Wikidata's nuclear sites, then
 * updated and removed, without holding the server's thread for long at any step (outpost-g1h3). On a Raspberry Pi on
 * 22 December 2026 England's set took 54 minutes to install and 35 to remove, and /api/health waited up to 14.6 s.
 * scripts/bench-places-country.ts measures the whole size; this is the same work at 30,000 records.
 *
 * Holds are this thread's own working time between two turns of a 5 ms timer, not the clock's, so that a machine busy
 * with other tests does not fail it (as in layers-publication-blocking.test.ts).
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeCountryPbf, writeFsaAnswer, writeImportCsv, writeWikidataNuclear } from "./fixtures/layers/country-like.ts";
import { importCsv, installDownloaded, readCountrySet, removeSet, storageRoot } from "./fixtures/layers/country-sets.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const RECORDS = 30_000;
/**
 * The longest hold allowed. Measured on an Apple M-series Mac on 25 December 2026, at this size: before, installing the
 * nuclear sites held the thread 3.5 s (a read of every record for each item), updating the set 3.8 s (every record's
 * owner rewritten with the set it replaced removed in one transaction, then the items checked again) and removing it
 * 0.73 s (every record read to list the sets to check again); after, no step over 45 ms.
 */
const LIMIT_MS = 150;

/** The longest stretch of this thread's own work between two turns of the event loop, while `work` runs. */
async function longestHold<T>(work: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const threadMs = () => {
    const { user, system } = process.threadCpuUsage();
    return (user + system) / 1000;
  };
  let longest = 0;
  let last = threadMs();
  const ticker = setInterval(() => {
    const now = threadMs();
    longest = Math.max(longest, now - last);
    last = now;
  }, 5);
  try {
    const value = await work();
    return { value, ms: Math.max(longest, threadMs() - last) };
  } finally {
    clearInterval(ticker);
  }
}

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
  const root = storageRoot(app);
  for (const folder of ["country-files", "collections/reference/fsa", "collections/reference/wikidata", "imports"])
    fs.mkdirSync(path.join(root, folder), { recursive: true });
  writeCountryPbf(path.join(root, "country-files/older.osm.pbf"), [
    { seed: 1, first: RECORDS - 4_000, count: 4_000 },
    { seed: 2, first: 0, count: 1_000 },
  ]);
  writeCountryPbf(path.join(root, "country-files/large.osm.pbf"), [{ seed: 1, first: 0, count: RECORDS }]);
  writeFsaAnswer(path.join(root, "collections/reference/fsa/shops.json"), 1, RECORDS);
  writeWikidataNuclear(path.join(root, "collections/reference/wikidata/nuclear.json"), 1, 400);
  writeImportCsv(path.join(root, "imports/council.csv"), 1, RECORDS);
  await readCountrySet(app, "country-files/older.osm.pbf", "older", "Older set");
  await installDownloaded(app, "fsa", "food", "collections/reference/fsa/shops.json", "Shops");
  await importCsv(app, "imports/council.csv", "Council list");
}, 120_000);
afterAll(async () => {
  await app?.close();
});

describe("a country's set of nearby places beside others", () => {
  it("is installed, updated and removed, and Wikidata's items checked against it, without holding the server's thread for long", async () => {
    const holds: Record<string, number> = {};
    const installed = await longestHold(() => readCountrySet(app, "country-files/large.osm.pbf", "large", "Large set"));
    holds.install = installed.ms;
    expect(installed.value.records).toBe(RECORDS);
    holds.nuclear = (
      await longestHold(() => installDownloaded(app, "wikidata", "nuclear", "collections/reference/wikidata/nuclear.json", "Nuclear sites"))
    ).ms;
    const updated = await longestHold(() => readCountrySet(app, "country-files/large.osm.pbf", "large", "Large set"));
    holds.update = updated.ms;
    holds.remove = (await longestHold(() => removeSet(app, updated.value.id))).ms;
    const packs = (await app.api("GET", "/api/reference/packs")).body.packs as Array<{ title: string; duplicates: number }>;
    expect(packs.map((pack) => pack.title).sort()).toEqual(["Council list", "Nuclear sites", "Older set", "Shops"]);
    // Every step that held the thread too long, with how long.
    const over = Object.entries(holds).filter(([, ms]) => ms >= LIMIT_MS);
    expect(Object.fromEntries(over.map(([step, ms]) => [step, Math.round(ms)]))).toEqual({});
  }, 180_000);
});
