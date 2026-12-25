/**
 * A record of one source joined to the nearest record of another with the same name, not the first the spatial index
 * gives (outpost-bvpm). Two power stations of one name 778 m apart in OpenStreetMap; the Wikidata item stands on the
 * second, and must be joined to it.
 */
import fs from "node:fs";
import path from "node:path";
import type { ReferenceFeatureDetail } from "@outpost/shared";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { DownloadRow } from "../src/modules/downloads/types.ts";
import type { ReferenceMeta } from "../src/modules/layers/types.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

let app: TestApp;
let storageRoot: string;
let locationId: string;

beforeAll(async () => {
  app = await createTestApp();
  locationId = app.ctx.services.storage.getDefault().id;
  storageRoot = app.ctx.services.storage.resolve(locationId, "");
});

afterAll(async () => {
  await app.close();
});

async function install(relPath: string, content: string, meta: Pick<ReferenceMeta, "provider" | "key" | "layers">) {
  const filePath = path.join(storageRoot, relPath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  const reference: ReferenceMeta = {
    title: meta.key,
    request: null,
    countries: ["FR"],
    bbox: null,
    sourceUrl: null,
    origin: "download",
    ...meta,
  };
  const download = { id: `test-${meta.key}`, kind: "dataset", locationId, relPath, meta: { reference } } as unknown as DownloadRow;
  return app.ctx.services.layers.installer({
    download,
    filePath,
    sizeBytes: fs.statSync(filePath).size,
    sha256: "0".repeat(64),
    signal: new AbortController().signal,
    progress: () => {},
  });
}

const plant = (id: number, lat: number) => ({
  type: "node",
  id,
  lat,
  lon: 6.2,
  tags: { power: "plant", "plant:source": "nuclear", name: "Alpha Station" },
});

it("joins a Wikidata item to the same-named station beside it, not to one 778 m away", async () => {
  await install(
    "collections/reference/osm/alpha.json",
    JSON.stringify({ version: 0.6, osm3s: { timestamp_osm_base: "2026-11-16T10:00:00Z" }, elements: [plant(1, 49.4), plant(2, 49.407)] }),
    { provider: "osm", key: "osm:nuclear:alpha", layers: ["nuclear"] },
  );
  await install(
    "collections/reference/wikidata/alpha.json",
    JSON.stringify({
      head: { vars: [] },
      results: {
        bindings: [
          {
            item: { type: "uri", value: "http://www.wikidata.org/entity/Q7" },
            itemLabel: { type: "literal", value: "Alpha Station" },
            kind: { type: "literal", value: "wikidata:nuclear-power-plant" },
            coord: { type: "literal", value: "Point(6.2 49.407)" },
            iso: { type: "literal", value: "FR" },
          },
        ],
      },
    }),
    { provider: "wikidata", key: "wikidata-alpha", layers: ["nuclear"] },
  );
  const rows = app.ctx.sqlite
    .prepare("SELECT id, provider, source_id AS sourceId, duplicate_of AS duplicateOf FROM reference_features ORDER BY id")
    .all() as Array<{ id: number; provider: string; sourceId: string; duplicateOf: number | null }>;
  const near = rows.find((row) => row.sourceId === "node/2")!;
  expect(rows.find((row) => row.provider === "wikidata")).toMatchObject({ duplicateOf: near.id });
  const detail = (await app.api("GET", `/api/reference/features/${near.id}`)).body.feature as ReferenceFeatureDetail;
  expect(detail.alsoFrom).toEqual([expect.objectContaining({ provider: "wikidata", sourceId: "Q7" })]);
});
