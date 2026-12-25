/**
 * The duplicate check over a made-up country's sets, shaped as England's are (fixtures/layers/country-like.ts): an
 * older and smaller country's set sharing some of its places, the Food Standards Agency's shops, a council's list of
 * hospitals and stations, the country's own set, Wikidata's nuclear sites; then the country's set updated, and removed.
 *
 * The digests are of which record is hidden under which at each step, as Outpost marked them before the check was made
 * to hold the server's thread less (outpost-g1h3, 25 December 2026): any change to them is a change in what people see.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeCountryPbf, writeFsaAnswer, writeImportCsv, writeWikidataNuclear } from "./fixtures/layers/country-like.ts";
import {
  duplicatesSnapshot,
  importCsv,
  installDownloaded,
  readCountrySet,
  removeSet,
  storageRoot,
} from "./fixtures/layers/country-sets.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const RECORDS = 12_000;
const SHARED = 3_000;
const OWN = 1_000;

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
  const root = storageRoot(app);
  fs.mkdirSync(path.join(root, "country-files"), { recursive: true });
  fs.mkdirSync(path.join(root, "collections/reference/fsa"), { recursive: true });
  fs.mkdirSync(path.join(root, "collections/reference/wikidata"), { recursive: true });
  fs.mkdirSync(path.join(root, "imports"), { recursive: true });
  writeCountryPbf(path.join(root, "country-files/older.osm.pbf"), [
    { seed: 1, first: RECORDS - SHARED, count: SHARED },
    { seed: 2, first: 0, count: OWN },
  ]);
  writeCountryPbf(path.join(root, "country-files/large.osm.pbf"), [{ seed: 1, first: 0, count: RECORDS }]);
  writeFsaAnswer(path.join(root, "collections/reference/fsa/shops.json"), 1, RECORDS);
  writeWikidataNuclear(path.join(root, "collections/reference/wikidata/nuclear.json"), 1, 40);
  writeImportCsv(path.join(root, "imports/council.csv"), 1, RECORDS);
});
afterAll(async () => {
  await app?.close();
});

describe("the duplicate check over a country's sets", () => {
  const seen: Record<string, { digest: string; records: number; hidden: number }> = {};
  const take = (step: string) => {
    const { lines: _lines, ...snapshot } = duplicatesSnapshot(app);
    seen[step] = snapshot;
    return snapshot;
  };
  let large = "";

  it("hides the same records under the same others as it did, set by set", async () => {
    await readCountrySet(app, "country-files/older.osm.pbf", "older", "Older set");
    take("older");
    await installDownloaded(app, "fsa", "food", "collections/reference/fsa/shops.json", "Shops");
    take("shops");
    await importCsv(app, "imports/council.csv", "Council list");
    take("council");
    large = (await readCountrySet(app, "country-files/large.osm.pbf", "large", "Large set")).id;
    take("large");
    await installDownloaded(app, "wikidata", "nuclear", "collections/reference/wikidata/nuclear.json", "Nuclear sites");
    take("nuclear");
    expect(seen).toEqual(EXPECTED_INSTALLED);
  }, 120_000);

  it("and the same when the country's set is updated and then removed", async () => {
    // Read again from the same file: the update replaces the set it read before, whole.
    const updated = (await readCountrySet(app, "country-files/large.osm.pbf", "large", "Large set")).id;
    expect(updated).not.toBe(large);
    const packs = (await app.api("GET", "/api/reference/packs")).body.packs as Array<{ id: string }>;
    expect(packs.some((pack) => pack.id === large)).toBe(false);
    // The ids of the sets differ, the titles do not: the digest is by title.
    take("updated");
    await removeSet(app, updated);
    take("removed");
    const shops = (await app.api("GET", "/api/reference/packs")).body.packs.find((pack: { title: string }) => pack.title === "Shops").id;
    await removeSet(app, shops);
    take("shops removed");
    expect({ updated: seen.updated, removed: seen.removed, "shops removed": seen["shops removed"] }).toEqual(EXPECTED_AFTER);
  }, 120_000);
});

const EXPECTED_INSTALLED = {
  older: { digest: "e3d63ef9484dc2c79bf9e882a24a7348f91fcf065ab381656dda9680816f5796", records: 4_000, hidden: 0 },
  shops: { digest: "1568ab20f31366d3e2a0f97cc4a57c1f984098abc930741dadd895dcf1a49755", records: 6_098, hidden: 260 },
  council: { digest: "688f3ca3381296dfefe30402876a1f7ef9c6f75777e57fc7c956cdc00d17d18a", records: 6_243, hidden: 307 },
  large: { digest: "0dbd83db6924df75add0f8666f160dc61ad2e8752e9be8ba5e8cdad0802dd9d6", records: 18_243, hidden: 4_195 },
  nuclear: { digest: "1d932b28dd0f67c750c0eea6a4a83a1d0793e52620aff359197f5ee26f320041", records: 18_286, hidden: 4_198 },
};
const EXPECTED_AFTER = {
  updated: { digest: "1a51f9d386529a7521e92ba606af65431bbc722013a569bbdbad8b89796d3850", records: 18_286, hidden: 4_198 },
  removed: { digest: "c0fd51103b65587148f6735cc5e6a7b7ee4faf2c9e65a63506a1f590ea37624b", records: 6_286, hidden: 307 },
  "shops removed": { digest: "75f01fb02c51a584cd9243330d962662befb13442425a91df63f167c97e64cde", records: 4_188, hidden: 47 },
};
