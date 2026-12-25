/**
 * Map data by place: each country one place whose Map, Routes, Nearby places and Walk/cycle say
 * where they stand in one word; drawn areas and the world's basics apart; a download that feeds
 * two bundles counted once; sets made once (ageless) never "over a year old". And "Where?" for
 * Add a place, answered offline: countries by name, parts once Geofabrik's list is read, the
 * country of a point, several countries from a link.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { MapDataCountry, MapDataItem, MapDataWhereResponse } from "@outpost/shared";
import { isMapItemStale, mapBundleOf, mapPlacesOf } from "@outpost/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegionIndex } from "../src/core/geo/geofabrik-regions.ts";
import { createHttpClient } from "../src/core/http.ts";
import { partOfDivision } from "../src/modules/maps/map-data.ts";
import { createGeofabrikStandIn } from "./fixtures/layers/geofabrik-stand-in.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const NOW = Date.parse("2026-11-23T12:00:00Z");

function item(over: Partial<MapDataItem> & Pick<MapDataItem, "key" | "kind">): MapDataItem {
  return {
    title: "France",
    state: "ready",
    sizeBytes: 100,
    locationId: "internal",
    locationName: "Internal storage",
    dataDate: "2026-11-01",
    progress: null,
    reason: null,
    ahead: null,
    count: null,
    layers: [],
    regionId: null,
    collectionId: over.key,
    networkId: null,
    packId: null,
    downloadId: null,
    taskId: null,
    ...over,
  };
}

function country(code: string, name: string, items: MapDataItem[], regionId: string | null = null): MapDataCountry {
  const kinds = ["map", "terrain", "names", "roads", "places", "extract", "streets"] as const;
  return {
    country: code,
    name,
    regionId,
    rows: kinds.map((kind) => ({ kind, items: items.filter((each) => each.kind === kind) })),
    lastRead: null,
  };
}

describe("places from the rows", () => {
  it("makes one place per country with a word for each bundle", () => {
    const download = { current: 43, total: 100, unit: "bytes", message: null, step: null };
    const places = mapPlacesOf(
      {
        countries: [
          country("FR", "France", [
            item({ key: "c:map", kind: "map" }),
            item({ key: "c:terrain", kind: "terrain", title: "France (terrain)" }),
            item({ key: "c:names", kind: "names" }),
            // One download read for routes and kept as the source file: on its way in both, counted once.
            item({ key: "download:d1:roads", kind: "roads", state: "downloading", downloadId: "d1", sizeBytes: 4_900, progress: download }),
            item({
              key: "download:d1:extract",
              kind: "extract",
              state: "downloading",
              downloadId: "d1",
              sizeBytes: 4_900,
              progress: download,
            }),
          ]),
        ],
        world: [item({ key: "w:map", kind: "map", title: "World overview" })],
        other: [
          item({ key: "a:map", kind: "map", title: "Chamonix valley" }),
          item({ key: "a:terrain", kind: "terrain", title: "Chamonix valley (terrain)" }),
          item({ key: "i:1", kind: "imagery", title: "Lake shore" }),
        ],
      },
      { streets: true, now: NOW },
    );
    expect(places.map((place) => [place.type, place.name])).toEqual([
      ["country", "France"],
      ["area", "Chamonix valley"],
      ["area", "Lake shore"],
      ["world", "World basics"],
    ]);
    const france = places[0]!;
    expect(france.bundles.map((bundle) => [bundle.kind, bundle.state])).toEqual([
      ["map", "ready"],
      ["routes", "downloading"],
      ["nearby", "none"],
      ["walk", "none"],
    ]);
    expect(france.bundles[1]!.fraction).toBeCloseTo(0.43);
    expect(france.sourceFile?.downloadId).toBe("d1");
    // On disk: the map, terrain and names; the download is not yet.
    expect(france.sizeBytes).toBe(300);
    // A drawn area always offers a map and its nearby places, as Add a place does for an area.
    expect(places[1]!.bundles.map((bundle) => bundle.kind)).toEqual(["map", "nearby"]);
    expect(places[1]!.items).toHaveLength(2);
    expect(places[2]!.bundles.map((bundle) => [bundle.kind, bundle.state])).toEqual([
      ["map", "none"],
      ["nearby", "none"],
      ["imagery", "ready"],
    ]);
  });

  it("lists a drawn box's shops beside its map and under its country, without borrowing overlapping or country-wide sets", () => {
    const box: [number, number, number, number] = [-3.2, 54.5, -3, 54.7];
    const shops = item({ key: "shops", kind: "places", layers: ["food"], covers: { type: "area", name: "Valley", bbox: box } });
    const overlapping = item({ key: "overlap", kind: "places", covers: { type: "area", name: "Valley", bbox: [-3.1, 54.5, -2.9, 54.7] } });
    const whole = item({ key: "whole", kind: "places", covers: { type: "country", name: "United Kingdom" } });
    const places = mapPlacesOf({
      countries: [country("GB", "United Kingdom", [shops, overlapping, whole])],
      other: [
        item({ key: "valley", kind: "map", title: "Valley", bbox: box }),
        item({ key: "terrain", kind: "terrain", title: "Valley (terrain)", bbox: box }),
        item({ key: "elsewhere", kind: "map", title: "Elsewhere", bbox: [-4, 54.5, -3.8, 54.7] }),
      ],
      world: [],
    });
    const area = places.find((place) => place.name === "Valley")!;
    expect(area.items.map((each) => each.key)).toEqual(["valley", "terrain", "shops"]);
    expect(area.bundles.find((bundle) => bundle.kind === "nearby")).toMatchObject({ state: "ready", items: ["shops"] });
    expect(area.sizeBytes).toBe(300);
    expect(places[0]!.items.map((each) => each.key)).toEqual(["shops", "overlap", "whole"]);
    expect(places.find((place) => place.name === "Elsewhere")!.items).toHaveLength(1);
  });

  it("calls Map ready only where the map itself is held: names or hills without one are listed, not ticked", () => {
    // Street names read with a country's routes, and no map of it: Map is not held, and the names are still its items.
    const names = item({ key: "streets", kind: "names", namesDataset: "osm-streets" });
    const alone = mapBundleOf("map", [names]);
    expect(alone.state).toBe("none");
    expect(alone.items).toEqual(["streets"]);
    expect(alone.sizeBytes).toBe(100);
    expect(mapBundleOf("map", [names, item({ key: "hills", kind: "terrain" })]).state).toBe("none");
    // With the map it is ready; with the map on its way it says so; names on their way still show without one.
    expect(mapBundleOf("map", [names, item({ key: "map", kind: "map" })]).state).toBe("ready");
    expect(mapBundleOf("map", [names, item({ key: "map", kind: "map", state: "downloading" })]).state).toBe("downloading");
    expect(mapBundleOf("map", [item({ key: "streets", kind: "names", state: "processing" })]).state).toBe("building");
    // The other bundles are as they were.
    expect(mapBundleOf("routes", [item({ key: "roads", kind: "roads" })]).state).toBe("ready");
  });

  it("says what is under way before a failed copy of the same thing", () => {
    const bundle = mapBundleOf("routes", [
      item({ key: "download:old", kind: "roads", state: "failed", reason: "A block of the file could not be decompressed." }),
      item({ key: "download:new", kind: "roads", state: "downloading", downloadId: "new" }),
    ]);
    expect(bundle.state).toBe("downloading");
    const failed = mapBundleOf("routes", [item({ key: "x", kind: "roads", state: "failed", reason: "Its file is missing." })]);
    expect(failed).toMatchObject({ state: "failed", reason: "Its file is missing." });
  });

  it("hides a failed download that a later one for the same region made good, and counts its bytes nowhere", () => {
    // The owner's Pi: a first, damaged attempt at the United Kingdom beside the routes and kept file of a second.
    const region = "europe/united-kingdom";
    const failed = { state: "failed" as const, downloadId: "first", regionId: region, reason: "Checksum did not match." };
    const [uk] = mapPlacesOf(
      {
        countries: [
          country(
            "GB",
            "United Kingdom",
            [
              item({ key: "download:first:roads", kind: "roads", sizeBytes: null, ...failed }),
              item({ key: "download:first:extract", kind: "extract", sizeBytes: 2_291_161_370, ...failed }),
              item({ key: "road-network:n1", kind: "roads", sizeBytes: 31_418_680, regionId: region }),
              item({ key: "collection:file", kind: "extract", sizeBytes: 2_291_161_370, regionId: region }),
            ],
            region,
          ),
        ],
        world: [],
        other: [],
      },
      { streets: false, now: NOW },
    );
    const routes = uk!.bundles.find((bundle) => bundle.kind === "routes")!;
    expect(routes).toMatchObject({ state: "ready", sizeBytes: 31_418_680, reason: null });
    expect(uk!.items.map((each) => each.key)).not.toContain("download:first:roads");
    expect(uk!.sourceFile?.key).toBe("collection:file");
    // A failure with nothing to take its place is still said.
    const alone = mapBundleOf("routes", [item({ key: "download:x:roads", kind: "roads", sizeBytes: 900, ...failed })]);
    expect(alone).toMatchObject({ state: "failed", sizeBytes: 0 });
  });

  it("never takes a failed map of an area for a copy of the country's map held beside it", () => {
    const failed = item({
      key: "download:llyn",
      kind: "map",
      title: "Llyn valley",
      state: "failed",
      downloadId: "llyn",
      reason: "HTTP 500",
    });
    const [uk] = mapPlacesOf(
      {
        countries: [
          country("GB", "United Kingdom", [item({ key: "uk", kind: "map", title: "United Kingdom", regionId: "country-gb" }), failed]),
        ],
        world: [],
        other: [],
      },
      { streets: false, now: NOW },
    );
    expect(uk!.items.map((each) => each.key)).toContain("download:llyn");
    // A failed copy of the same area, made good by a later one, is still hidden.
    const again = item({ key: "llyn", kind: "map", title: "Llyn valley" });
    expect(mapBundleOf("map", [failed, again]).items).toEqual(["llyn"]);
  });

  it("leaves a map held at Ready while its hills and heights or place names are on their way or have failed", () => {
    const map = item({ key: "map", kind: "map", title: "Llyn valley" });
    for (const state of ["downloading", "waiting", "paused", "failed"] as const) {
      const hills = item({ key: "hills", kind: "terrain", title: "Llyn valley (terrain)", state, downloadId: "h" });
      expect(mapBundleOf("map", [map, hills]), state).toMatchObject({ state: "ready", fraction: null, reason: null });
      expect(mapBundleOf("map", [map, { ...hills, kind: "names" }]).state, state).toBe("ready");
    }
    // The map itself on its way, or failed, is still said.
    expect(mapBundleOf("map", [map, item({ key: "more", kind: "map", state: "waiting", downloadId: "m" })]).state).toBe("waiting");
    expect(
      mapBundleOf("map", [item({ key: "m", kind: "map", state: "downloading" }), item({ key: "t", kind: "terrain", state: "downloading" })])
        .state,
    ).toBe("downloading");
  });

  it("never counts a set made once as over a year old", () => {
    const old = item({ key: "ne", kind: "places", dataDate: "2022-05-13" });
    expect(isMapItemStale(old, NOW)).toBe(true);
    expect(isMapItemStale({ ...old, ageless: true }, NOW)).toBe(false);
    const [world] = mapPlacesOf({ countries: [], world: [{ ...old, ageless: true }], other: [] }, { streets: false, now: NOW });
    expect(world!.stale).toBe(0);
    expect(world!.bundles.find((bundle) => bundle.kind === "nearby")!.dataDate).toBeNull();
  });

  it("names the parts of a country added on their own", () => {
    const [de] = mapPlacesOf(
      {
        countries: [
          country(
            "DE",
            "Germany",
            [
              item({ key: "r:1", kind: "roads", title: "Bayern", regionId: "bayern" }),
              item({ key: "r:2", kind: "roads", title: "Germany", regionId: "germany" }),
            ],
            "germany",
          ),
        ],
        world: [],
        other: [],
      },
      { streets: false, now: NOW },
    );
    expect(de!.parts).toEqual(["Bayern"]);
  });
});

describe("where, offline", () => {
  let app: TestApp;
  let server: http.Server;
  const standIn = createGeofabrikStandIn();
  const where = async (query: string) => {
    const answer = await app.api("GET", `/api/maps/data/where?${query}`);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return answer.body as MapDataWhereResponse;
  };

  beforeAll(async () => {
    server = http.createServer((request, response) => standIn.handle(request, response));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    app = await createTestApp({ OUTPOST_GEOFABRIK_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  });
  afterAll(async () => {
    await app.close();
    await new Promise((resolve) => server.close(resolve));
  });

  it("finds a country by name and several from a link, asking nothing of anyone", async () => {
    standIn.requests.length = 0;
    const found = await where("q=fran");
    expect(found.regionsListed).toBe(false);
    expect(found.results[0]).toMatchObject({ type: "country", country: "FR", name: "France", regionId: null });
    expect(found.results[0]!.bbox).toHaveLength(4);
    const both = await where("countries=FR,CH");
    expect(both.results.map((result) => result.country)).toEqual(["FR", "CH"]);
    expect(standIn.requests).toEqual([]);
  });

  it("finds a part by its English name before Geofabrik's list is read", async () => {
    standIn.requests.length = 0;
    const found = await where("q=Bavaria");
    expect(found.regionsListed).toBe(false);
    expect(found.results[0]).toMatchObject({
      type: "part",
      name: "Bayern (Bavaria)",
      country: "DE",
      part: { regionId: "bayern", name: "Bayern (Bavaria)" },
    });
    expect((await where("q=catal")).results[0]).toMatchObject({ part: { regionId: "cataluna" } });
    expect(standIn.requests).toEqual([]);
  });

  it("finds the country of a point tapped on the map", async () => {
    const found = await where("lat=48.86&lon=2.35");
    expect(found.results[0]).toMatchObject({ type: "country", country: "FR" });
  });

  it("finds parts once Geofabrik's list is read, with their country", async () => {
    expect((await app.api("POST", "/api/reference/regions")).status).toBe(200);
    const found = await where("q=bayern");
    expect(found.regionsListed).toBe(true);
    expect(found.results).toContainEqual(
      expect.objectContaining({
        type: "part",
        name: "Bayern",
        country: "DE",
        regionId: "germany",
        part: { regionId: "bayern", name: "Bayern" },
      }),
    );
    expect((await where("q=germany")).results[0]).toMatchObject({ type: "country", regionId: "germany" });
    // And by its English name, as Geofabrik's list has it.
    expect((await where("q=bavaria")).results[0]).toMatchObject({
      type: "part",
      name: "Bayern (Bavaria)",
      regionId: "germany",
      part: { regionId: "bayern" },
    });
  });

  it("gives a part its own box for a map of it alone, not its country's", async () => {
    expect((await app.api("POST", "/api/reference/regions")).status).toBe(200);
    const england = (await where("q=england")).results.find((result) => result.type === "part");
    expect(england).toMatchObject({ part: { regionId: "england" }, country: "GB" });
    // The ready-made England, not the United Kingdom's box.
    expect(england!.partBbox).toEqual([-6.45, 49.85, 1.77, 55.82]);
    expect(england!.bbox).not.toEqual(england!.partBbox);
    // Cumbria has no ready-made area and no regions layer is held: no box is made up.
    expect((await where("q=cumbria")).results.find((result) => result.type === "part")?.partBbox).toBeNull();
  });

  it("finds the part a town is in by its place names' division, with no regions layer", () => {
    const listed = createRegionIndex(app.ctx, createHttpClient({ allowPrivate: true })).kept()!.regions;
    expect(partOfDivision(listed, "GB", { source: "geonames", admin1: "ENG" })?.id).toBe("england");
    expect(partOfDivision(listed, "US", { source: "geonames", admin1: "OH" })?.id).toBe("us/ohio");
    expect(partOfDivision(listed, "GB", { source: "os", admin1: "Keswick, Cumbria, England" })?.id).toBe("cumbria");
    expect(partOfDivision(listed, "GB", { source: "geonames", admin1: "WLS" })).toBeNull();
    expect(partOfDivision(listed, "DE", { source: "geonames", admin1: null })).toBeNull();
  });

  it("refuses what is not a place to look for", async () => {
    expect((await app.api("GET", "/api/maps/data/where?countries=France")).status).toBe(400);
  });
});
