/**
 * Street names from OpenStreetMap: the named streets of a country's source file read into place
 * search. The reader on a made-up file (one street of several ways, one name in two places, a
 * street OS has too, what is left out); then, against stand-ins for Geofabrik and Ordnance
 * Survey, the read as a step of the source file's read, its rows beside OS Open Names and
 * GeoNames in search, one result where both have a street, the credits, an address, an update
 * that replaces, and removing it and the source file. Nothing reaches the internet.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { haversineMeters, type MapDataResponse, type OsNamesCheck, type PlaceSearchResponse, type PlacesDataset } from "@outpost/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DownloadRow, InstallContext } from "../src/modules/downloads/types.ts";
import { SAME_STREET_FLOOR_METERS } from "../src/modules/maps/places.ts";
import type { StreetRow } from "../src/modules/maps/street-names-read.ts";
import { readStreetsInWorker as readStreets } from "../src/modules/maps/street-names-worker.ts";
import { waitFor } from "./fixtures/downloads/file-server.ts";
import { createGeofabrikStandIn } from "./fixtures/layers/geofabrik-stand-in.ts";
import { createOsNamesStandIn, type OsNamesStandIn } from "./fixtures/maps/os-names-sample.ts";
import { streetNamesPbf } from "./fixtures/maps/street-names-sample.ts";
import { buildZip, geonamesLine } from "./fixtures/maps/zip.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

async function readAll(body: Buffer, batch?: number): Promise<{ rows: StreetRow[]; ways: number; dataDate: string | null }> {
  const file = path.join(tempDir("outpost-streets-"), "sample.osm.pbf");
  fs.writeFileSync(file, body);
  const rows: StreetRow[] = [];
  const result = await readStreets(file, { onStreets: async (each) => void rows.push(...each), ...(batch ? { batch } : {}) });
  expect(result.streets).toBe(rows.length);
  return { rows, ways: result.ways, dataDate: result.dataDate };
}

describe("reading the streets of a source file", () => {
  it("makes one street of the ways of one name that touch or come close, at the middle of them all", async () => {
    const { rows, ways, dataDate } = await readAll(streetNamesPbf());
    expect(dataDate).toBe("2026-11-21");
    // Eleven named ways of the classes read; the unnamed street, the steps, the proposed road and the building are not.
    expect(ways).toBe(11);
    const compston = rows.filter((row) => row.name === "Compston Road");
    expect(compston).toHaveLength(1);
    expect(compston[0]).toMatchObject({ settlement: "Ambleside", highway: "tertiary", altNames: "Compston Street" });
    // From its first point to its last is about 470 m: its reach is about half that.
    expect(compston[0]!.reach).toBeGreaterThan(200);
    expect(compston[0]!.reach).toBeLessThan(300);
    expect(rows.map((row) => row.name).sort()).toEqual([
      "Ambleside Road",
      "Church Street",
      "Church Street",
      "Compston Road",
      "Ffordd Caradog",
      // Its further stretch, past a gap: a street of its own in the list, and one road in a search (below).
      "Ffordd Caradog",
      "Lake Road",
      "Stock Ghyll Path",
    ]);
  });

  it("keeps the same name in two places as two streets, each with its place", async () => {
    const { rows } = await readAll(streetNamesPbf());
    const church = rows.filter((row) => row.name === "Church Street").map((row) => row.settlement);
    expect(church.sort()).toEqual(["Ambleside", "Grasmere"]);
    expect(rows.find((row) => row.name === "Ambleside Road")?.settlement).toBe("Grasmere");
    expect(rows.find((row) => row.name === "Ffordd Caradog")).toMatchObject({ settlement: "Aberystwyth", altNames: "Caradog Road" });
  });

  it("keeps other names, and names a footpath's class", async () => {
    const { rows } = await readAll(streetNamesPbf(), 2);
    expect(
      rows
        .find((row) => row.name === "Lake Road")
        ?.altNames.split(",")
        .sort(),
    ).toEqual(["Ffordd y Llyn", "Old Lake Lane", "Waterhead Road"]);
    expect(rows.find((row) => row.name === "Stock Ghyll Path")?.highway).toBe("footway");
  });

  it("finishes even when the server runs in Node watch mode", async () => {
    const original = process.execArgv;
    process.execArgv = [...original, "--watch"];
    try {
      expect((await readAll(streetNamesPbf())).rows).toHaveLength(8);
    } finally {
      process.execArgv = original;
    }
  });

  it("stops when the consumer fails instead of continuing to send batches", async () => {
    const file = path.join(tempDir("outpost-streets-"), "sample.osm.pbf");
    fs.writeFileSync(file, streetNamesPbf());
    let batches = 0;
    await expect(
      readStreets(file, {
        batch: 1,
        onStreets: async () => {
          batches += 1;
          throw new Error("Database refused the batch");
        },
      }),
    ).rejects.toThrow("Database refused the batch");
    expect(batches).toBe(1);
  });

  it("cancels a read while a batch is waiting for the database", async () => {
    const file = path.join(tempDir("outpost-streets-"), "sample.osm.pbf");
    fs.writeFileSync(file, streetNamesPbf());
    const controller = new AbortController();
    await expect(
      readStreets(file, {
        signal: controller.signal,
        batch: 1,
        onStreets: () => {
          controller.abort(new Error("Read cancelled"));
          return new Promise<void>(() => {});
        },
      }),
    ).rejects.toThrow("Read cancelled");
  });

  it("refuses a file that is not OpenStreetMap's", async () => {
    await expect(readAll(Buffer.from("not a pbf file at all, just words"))).rejects.toThrow(/not an OpenStreetMap PBF file/);
  });
});

/** Ambleside and Grasmere as GeoNames has them, and a hill. */
function geonamesZip(): Buffer {
  const lines = [
    geonamesLine({
      id: 2657360,
      name: "Ambleside",
      lat: 54.4286,
      lon: -2.9613,
      featureClass: "P",
      featureCode: "PPL",
      country: "GB",
      admin1: "ENG",
      population: 2600,
    }),
    geonamesLine({
      id: 2648201,
      name: "Grasmere",
      lat: 54.4581,
      lon: -3.0247,
      featureClass: "P",
      featureCode: "PPL",
      country: "GB",
      admin1: "ENG",
      population: 1458,
    }),
    geonamesLine({
      id: 9100001,
      name: "Wansfell Pike",
      lat: 54.4275,
      lon: -2.9349,
      featureClass: "T",
      featureCode: "PK",
      country: "GB",
      admin1: "ENG",
    }),
  ];
  return buildZip([{ name: "GB.txt", content: lines.join("\n") }]);
}

describe("street names in place search", () => {
  let app: TestApp;
  let server: http.Server;
  let osStandIn: OsNamesStandIn;
  const standIn = createGeofabrikStandIn();
  const put = (body: Buffer, day: string) =>
    standIn.files.set("europe/united-kingdom", {
      path: "europe/united-kingdom",
      body,
      md5: crypto.createHash("md5").update(body).digest("hex"),
      latest: day,
      dated: [day],
    });
  put(streetNamesPbf(), "261121");

  beforeAll(async () => {
    server = http.createServer((request, response) => standIn.handle(request, response));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    osStandIn = createOsNamesStandIn();
    await osStandIn.listen();
    app = await createTestApp({
      OUTPOST_GEOFABRIK_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      OUTPOST_OS_DOWNLOADS_URL: osStandIn.base,
    });
    expect((await app.api("POST", "/api/reference/regions")).status).toBe(200);
    // OS Open Names, as Add a place fetches it for Great Britain.
    expect((await app.api<OsNamesCheck>("POST", "/api/maps/places/os-names/check")).status).toBe(200);
    const started = await app.api("POST", "/api/maps/places/os-names", {});
    expect(started.status).toBe(200);
    await settled(started.body.download.id);
    // GeoNames' list for the country, installed as its download would be.
    const location = app.ctx.services.storage.getDefault();
    const relPath = "collections/places/GB.zip";
    const filePath = path.join(location.path, relPath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const zip = geonamesZip();
    fs.writeFileSync(filePath, zip);
    await app.ctx.services.maps.places.installer({
      download: {
        id: "download-gb",
        kind: "places",
        title: "Place names: GB in detail",
        locationId: location.id,
        relPath,
        catalogEntryId: null,
        meta: { dataset: "GB", country: "GB" },
      } as unknown as DownloadRow,
      filePath,
      sizeBytes: zip.length,
      sha256: "a".repeat(64),
      signal: new AbortController().signal,
      progress: () => undefined,
    } as InstallContext);
  });
  afterAll(async () => {
    await app.close();
    await osStandIn.close();
    await new Promise((resolve) => server.close(resolve));
  });

  async function settled(id: string): Promise<DownloadRow> {
    return waitFor(
      () => {
        const row = app.ctx.services.downloads.get(id);
        return row && ["completed", "failed", "cancelled"].includes(row.state) ? row : undefined;
      },
      "the download to finish",
      20_000,
    );
  }
  const search = async (q: string, near?: { lat: number; lon: number }) =>
    (await app.api<PlaceSearchResponse>("GET", `/api/maps/places?q=${encodeURIComponent(q)}${near ? `&near=${near.lat},${near.lon}` : ""}`))
      .body;
  const data = async () => (await app.api<MapDataResponse>("GET", "/api/maps/data")).body;
  const namesOf = (answer: MapDataResponse) =>
    answer.countries.find((country) => country.country === "GB")?.rows.find((row) => row.kind === "names")?.items ?? [];
  const streetDatasets = async () =>
    (await app.api<{ datasets: PlacesDataset[] }>("GET", "/api/maps/places/datasets")).body.datasets.filter(
      (dataset) => dataset.dataset === "osm-streets",
    );

  it("reads nothing until asked: a country held offers its street names, and nothing is fetched", async () => {
    expect(await streetDatasets()).toEqual([]);
    expect(standIn.requests.filter((line) => line.endsWith(".osm.pbf"))).toEqual([]);
    expect((await search("Compston Road")).places.some((place) => place.source === "osm")).toBe(false);
  });

  it("reads the street names as a step of the source file's read, on a press, and lists them on the country's row", async () => {
    const added = await app.api("POST", "/api/maps/data/add", { regionId: "united-kingdom", kinds: ["street-names"], keep: true });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(added.body.countryFile).toMatchObject({ source: "download", fileName: "united-kingdom-261121.osm.pbf" });
    const download = app.ctx.services.downloads.get(added.body.downloadIds[0])!;
    expect(download.title).toBe("United Kingdom: street names");
    await app.ctx.jobs.whenIdle();
    expect(app.ctx.services.downloads.get(download.id)?.state).toBe("completed");

    const [dataset] = await streetDatasets();
    expect(dataset).toMatchObject({
      name: "Street names from OpenStreetMap: United Kingdom",
      source: "osm",
      countries: ["GB"],
      count: 8,
      credit: "© OpenStreetMap contributors",
    });
    const names = namesOf(await data());
    const streets = names.find((item) => item.namesDataset === "osm-streets");
    expect(streets).toMatchObject({
      kind: "names",
      state: "ready",
      count: 8,
      locationId: null,
      locationName: "Outpost's own data",
      dataDate: "2026-11-21",
      regionId: "united-kingdom",
      update: { how: "country-file" },
    });
    // What its rows take in the database: more than their text, and said beside OS's names on the same row.
    expect(streets!.sizeBytes).toBeGreaterThan(7 * 100);
    expect(names.some((item) => item.namesDataset === "os-open-names")).toBe(true);
    // Its own record beside the kept source file, never the source file itself.
    const row = app.ctx.services.collections.get(streets!.collectionId!)!;
    const [kept] = app.ctx.services.collections.list({ kind: "extract" });
    expect(row.relPath).toMatch(/^collections\/places\/osm-streets-united-kingdom-.+\.read\.json$/);
    expect(row.relPath).not.toBe(kept!.relPath);
  });

  it("finds a street OS Open Names lacks, said as a street, in its place, with OpenStreetMap's credit", async () => {
    const answer = await search("Compston Road");
    expect(answer.places).toHaveLength(1);
    expect(answer.places[0]).toMatchObject({ source: "osm", kindLabel: "Street or road", admin1: "Ambleside", country: "GB" });
    expect(answer.credits).toEqual(["© OpenStreetMap contributors"]);
    // Its other name, and a path as a path.
    expect((await search("Compston Street")).places[0]?.name).toBe("Compston Road");
    expect((await search("Waterhead Road")).places[0]?.name).toBe("Lake Road");
    expect((await search("Stock Ghyll")).places[0]).toMatchObject({ name: "Stock Ghyll Path", kindLabel: "Path" });
    // What was left out is not found.
    for (const missing of ["Kirkstone Steps", "Bypass Road", "Armitt Museum"])
      expect((await search(missing)).places.map((place) => place.name)).not.toContain(missing);
  });

  it("keeps two streets of one name in two places apart, the nearer first", async () => {
    const grasmere = { lat: 54.4581, lon: -3.0247 };
    const answer = await search("Church Street", grasmere);
    expect(answer.places.map((place) => place.admin1)).toEqual(["Grasmere", "Ambleside"]);
  });

  it("puts a town before the streets named for it, from OS Open Names and GeoNames alike", async () => {
    const answer = await search("Ambleside");
    // The town once (OS says which GeoNames record it is), then roads named Ambleside: OS's, and the one only OpenStreetMap has.
    expect(answer.places[0]).toMatchObject({ name: "Ambleside", country: "GB" });
    expect(answer.places[0]!.kindLabel).not.toBe("Street or road");
    expect(answer.places.filter((place) => place.name === "Ambleside" && place.kindLabel !== "Street or road")).toHaveLength(1);
    const road = answer.places.findIndex((place) => place.name === "Ambleside Road");
    expect(road).toBeGreaterThan(0);
    expect(answer.places[road]).toMatchObject({ source: "osm", admin1: "Grasmere" });
    expect(answer.credits).toEqual(expect.arrayContaining(["© OpenStreetMap contributors"]));
    // A hill from GeoNames is found as before.
    expect((await search("Wansfell")).places[0]).toMatchObject({ source: "geonames", kindLabel: "Peak" });
  });

  it("shows a street OS Open Names has too once, as OS's, whichever of its names is typed", async () => {
    for (const q of ["Ffordd Caradog", "Caradog Road"]) {
      const answer = await search(q);
      expect(answer.places.map((place) => [place.name, place.source])).toEqual([["Ffordd Caradog", "os"]]);
      expect(answer.credits?.some((credit) => credit.includes("OS data"))).toBe(true);
      expect(answer.credits).not.toContain("© OpenStreetMap contributors");
    }
    // The fixture's file has the road in two stretches, the further a kilometre from the point OS gives: neither is shown.
    expect(SAME_STREET_FLOOR_METERS).toBeGreaterThan(1_000);
  });

  it("answers an address with its postcode and the street only OpenStreetMap names", async () => {
    const answer = await search("12 Compston Road, Ambleside LA22 9DB");
    expect(answer.places.map((place) => [place.name, place.source])).toEqual([
      ["LA22 9DB", "os"],
      ["Compston Road", "osm"],
    ]);
    expect(answer.notice).toMatch(
      /House numbers are not in the place names installed; showing the postcode LA22 9DB.*and Compston Road nearby/,
    );
    expect(answer.credits).toEqual(expect.arrayContaining(["© OpenStreetMap contributors"]));
    const postcode = answer.places[0]!;
    const street = answer.places[1]!;
    expect(haversineMeters(postcode.lat, postcode.lon, street.lat, street.lon)).toBeLessThan(2_000);
  });

  it("is refused an update of its own: it is read again from the source file", async () => {
    const [dataset] = await streetDatasets();
    const refused = await app.api("POST", "/api/maps/data/update", { collectionId: dataset!.id });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toMatch(/read again from the country's source file/);
  });

  it("is read again with the routes from a newer source file, and the new list replaces the old once it is in", async () => {
    const [before] = await streetDatasets();
    put(streetNamesPbf({ newStreet: true, timestamp: Date.UTC(2026, 11, 1) / 1000 }), "261201");
    const added = await app.api("POST", "/api/maps/data/add", {
      regionId: "united-kingdom",
      kinds: ["roads"],
      keep: true,
      newerThan: "2026-11-22",
    });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(app.ctx.services.downloads.get(added.body.downloadIds[0])?.title).toBe("United Kingdom: routes and street names");
    // While it is read, the row says so beside the list held, which is searched meanwhile.
    expect(namesOf(await data()).filter((item) => item.namesDataset === "osm-streets").length).toBeGreaterThanOrEqual(1);
    await app.ctx.jobs.whenIdle();
    const finished = app.ctx.services.downloads.get(added.body.downloadIds[0])!;
    expect(finished.state, finished.error ?? "").toBe("completed");
    const after = await streetDatasets();
    expect(after).toHaveLength(1);
    expect(after[0]!.id).not.toBe(before!.id);
    expect(after[0]!.count).toBe(9);
    expect((await search("Rothay Gardens")).places[0]).toMatchObject({ source: "osm" });
    expect(app.ctx.services.collections.get(before!.id)).toBeUndefined();
    const rows = app.ctx.sqlite.prepare("SELECT count(*) AS n FROM places WHERE collection_id = ?").get(before!.id) as { n: number };
    expect(rows.n).toBe(0);
  });

  it("is not read again from a kept file no newer than it was read from", async () => {
    const [before] = await streetDatasets();
    const added = await app.api("POST", "/api/maps/data/add", { regionId: "united-kingdom", kinds: ["roads"], keep: true });
    expect(added.status).toBe(200);
    await app.ctx.jobs.whenIdle();
    expect((await streetDatasets())[0]!.id).toBe(before!.id);
  });

  it("reads a kept file again on a press as a task of its own, with progress, and nothing downloaded", async () => {
    standIn.requests.length = 0;
    const [before] = await streetDatasets();
    const added = await app.api("POST", "/api/maps/data/add", { regionId: "united-kingdom", kinds: ["street-names"], keep: true });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(added.body).toMatchObject({ countryFile: { source: "kept" }, downloadIds: [] });
    const taskId = added.body.taskIds[0] as string;
    expect(app.ctx.jobs.get(taskId)?.title).toBe("United Kingdom: street names");
    // Under way, the country's row says so under place names.
    const pending = namesOf(await data()).find((item) => item.taskId === taskId);
    expect(pending).toMatchObject({ kind: "names", namesDataset: "osm-streets" });
    await app.ctx.jobs.whenIdle();
    const job = app.ctx.jobs.get(taskId)!;
    expect(job.state, job.error ?? "").toBe("succeeded");
    expect(job.progressMessage).toMatch(/^Reading the street names: /);
    expect(standIn.requests.filter((line) => line.endsWith(".osm.pbf"))).toEqual([]);
    const after = await streetDatasets();
    expect(after).toHaveLength(1);
    expect(after[0]!.id).not.toBe(before!.id);
  });

  it("stays when the source file is removed, and goes with its own Remove, its record with it", async () => {
    const [kept] = app.ctx.services.collections.list({ kind: "extract" });
    const keptPath = app.ctx.services.storage.resolve(kept!.locationId, kept!.relPath);
    await app.ctx.services.collections.remove(kept!.id, { deleteFiles: true });
    expect(fs.existsSync(keptPath)).toBe(false);
    const [dataset] = await streetDatasets();
    expect(dataset).toBeDefined();
    expect((await search("Compston Road")).places[0]?.source).toBe("osm");

    const row = app.ctx.services.collections.get(dataset!.id)!;
    const record = app.ctx.services.storage.resolve(row.locationId, row.relPath);
    expect(fs.existsSync(record)).toBe(true);
    expect((await app.api("DELETE", `/api/maps/places/datasets/${dataset!.id}`)).body).toEqual({ ok: true });
    expect(await streetDatasets()).toEqual([]);
    expect(fs.existsSync(record)).toBe(false);
    expect((await search("Compston Road")).places.some((place) => place.source === "osm")).toBe(false);
    // OS's names are untouched.
    expect((await search("Lon Ystwyth")).places[0]?.source).toBe("os");
  });
});
