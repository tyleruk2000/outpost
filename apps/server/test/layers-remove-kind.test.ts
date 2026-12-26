/**
 * Removing one kind of nearby place from a set (`DELETE /api/reference/packs/:id/layers/:layer`): a country's set
 * holds several kinds read from one source file, so food and supplies can go while hospitals stay; the set then no
 * longer reads it on an update; its last kind removes the set; an imported file is never deleted. A local stand-in
 * plays Geofabrik (fixtures/layers/geofabrik-stand-in.ts); nothing reaches the internet.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { MapDataResponse, ReferencePackDto } from "@outpost/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPbf } from "./fixtures/layers/builders.ts";
import { createGeofabrikStandIn } from "./fixtures/layers/geofabrik-stand-in.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

/** A made-up Monaco: a hospital, a pharmacy and a supermarket. */
function monaco(): Buffer {
  return buildPbf({
    nodes: [
      { id: 10, lat: 43.734, lon: 7.421, tags: { amenity: "hospital", name: "Made-up Hospital (test)" } },
      { id: 11, lat: 43.732, lon: 7.419, tags: { amenity: "pharmacy", name: "Made-up Pharmacy (test)" } },
      { id: 12, lat: 43.736, lon: 7.423, tags: { shop: "supermarket", name: "Made-up Market (test)" } },
    ],
    ways: [],
    relations: [],
    timestamp: Date.UTC(2026, 10, 21) / 1000,
  });
}

describe("removing one kind of nearby place", () => {
  let app: TestApp;
  let server: http.Server;
  const standIn = createGeofabrikStandIn();
  const body = monaco();
  standIn.files.set("europe/monaco", {
    path: "europe/monaco",
    body,
    md5: crypto.createHash("md5").update(body).digest("hex"),
    latest: "261121",
    dated: ["261121"],
  });

  beforeAll(async () => {
    server = http.createServer((request, response) => standIn.handle(request, response));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    app = await createTestApp({ OUTPOST_GEOFABRIK_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
    expect((await app.api("POST", "/api/reference/regions")).status).toBe(200);
  });
  afterAll(async () => {
    await app.close();
    await new Promise((resolve) => server.close(resolve));
  });

  const packs = async () => (await app.api("GET", "/api/reference/packs")).body.packs as ReferencePackDto[];
  const monacoSet = async () => (await packs()).find((pack) => pack.provider === "osm-extract");
  const kindsOf = (pack: ReferencePackDto | undefined) => [...(pack?.request?.layers ?? [])].sort();
  const count = (layer: string) =>
    (app.ctx.sqlite.prepare("SELECT count(*) AS n FROM reference_features WHERE layer = ?").get(layer) as { n: number }).n;

  it("says each kind a set holds, with how many places and about what they take", async () => {
    const added = await app.api("POST", "/api/maps/data/add", {
      regionId: "monaco",
      kinds: ["places"],
      keep: true,
      layers: ["hospitals", "food", "shelters"],
    });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    await app.ctx.jobs.whenIdle();
    const set = await monacoSet();
    expect(kindsOf(set)).toEqual(["food", "hospitals", "shelters"]);
    const byLayer = Object.fromEntries((set?.byLayer ?? []).map((entry) => [entry.layer, entry]));
    expect(byLayer.hospitals).toMatchObject({ records: 1, sizeBytes: expect.any(Number) });
    expect(byLayer.food).toMatchObject({ records: 2 });
    // Read for, but none in the file: held, with no places.
    expect(byLayer.shelters).toEqual({ layer: "shelters", records: 0, sizeBytes: 0 });
    // The kinds' sizes add up to what the set's records take, apart from its short record of the file.
    const row = app.ctx.services.collections.get(set!.id)!;
    expect(byLayer.hospitals!.sizeBytes + byLayer.food!.sizeBytes).toBe(set!.sizeBytes - row.sizeBytes);
    // Offline maps carries the same figures, and who the set is from.
    const data = (await app.api("GET", "/api/maps/data")).body as MapDataResponse;
    const item = data.countries.find((c) => c.country === "MC")?.rows.find((r) => r.kind === "places")?.items[0];
    expect(item).toMatchObject({ provider: "osm-extract", imported: false, packId: set!.id });
    expect(item?.byLayer?.map((entry) => entry.layer).sort()).toEqual(["food", "hospitals", "shelters"]);
    // Read from the whole country's source file: it covers Monaco.
    expect(item?.covers).toEqual({ type: "country", name: "Monaco" });
  });

  it("takes one kind out of a set of several: its places go, the rest stay, and an update does not bring it back", async () => {
    const set = (await monacoSet())!;
    const foodBytes = set.byLayer!.find((entry) => entry.layer === "food")!.sizeBytes;
    const removed = await app.api("DELETE", `/api/reference/packs/${set.id}/layers/food`);
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect(removed.body).toMatchObject({ removed: "kind", records: 2, freedBytes: foodBytes });
    expect(count("food")).toBe(0);
    expect(count("hospitals")).toBe(1);
    const after = (await monacoSet())!;
    expect(after.id).toBe(set.id);
    expect(kindsOf(after)).toEqual(["hospitals", "shelters"]);
    expect(after.records).toBe(1);
    expect(after.sizeBytes).toBe(set.sizeBytes - foodBytes);
    expect(after.byLayer?.map((entry) => entry.layer).sort()).toEqual(["hospitals", "shelters"]);

    // An update names no kinds: the kinds held, which no longer include food and supplies.
    const update = await app.api("POST", "/api/maps/data/add", { regionId: "monaco", kinds: ["places"], keep: true });
    expect(update.status, JSON.stringify(update.body)).toBe(200);
    await app.ctx.jobs.whenIdle();
    expect(kindsOf(await monacoSet())).toEqual(["hospitals", "shelters"]);
    expect(count("food")).toBe(0);
    expect(count("hospitals")).toBe(1);

    // Added again on purpose (Add in the row): it comes back, read from the kept file.
    await app.api("POST", "/api/maps/data/add", { regionId: "monaco", kinds: ["places"], keep: true, layers: ["food"] });
    await app.ctx.jobs.whenIdle();
    expect(kindsOf(await monacoSet())).toEqual(["food", "hospitals", "shelters"]);
    expect(count("food")).toBe(2);
  });

  it("refuses a kind the set does not hold, an unknown kind, and a set that is not held, in words", async () => {
    const set = (await monacoSet())!;
    const notHeld = await app.api("DELETE", `/api/reference/packs/${set.id}/layers/airports`);
    expect(notHeld.status).toBe(404);
    expect(notHeld.body.error.message).toMatch(/does not hold airports/);
    const unknown = await app.api("DELETE", `/api/reference/packs/${set.id}/layers/schools`);
    expect(unknown.status).toBe(400);
    const gone = await app.api("DELETE", "/api/reference/packs/no-such-set/layers/food");
    expect(gone.status).toBe(404);
    expect(gone.body.error.message).toMatch(/not held/);
    expect(kindsOf(await monacoSet())).toEqual(["food", "hospitals", "shelters"]);
  });

  it("removes the set with its last kind, leaving the kept source file where it is", async () => {
    const set = (await monacoSet())!;
    const file = app.ctx.services.collections.list({ kind: "extract" })[0]!;
    for (const layer of ["food", "shelters"]) {
      const removed = await app.api("DELETE", `/api/reference/packs/${set.id}/layers/${layer}`);
      expect(removed.body.removed).toBe("kind");
    }
    const last = await app.api("DELETE", `/api/reference/packs/${set.id}/layers/hospitals`);
    expect(last.status, JSON.stringify(last.body)).toBe(200);
    expect(last.body).toMatchObject({ removed: "set", records: 1, pack: null });
    expect(await monacoSet()).toBeUndefined();
    expect(count("hospitals")).toBe(0);
    // The source file is not the set's: it stays, kept, for the next read.
    expect(fs.existsSync(app.ctx.services.storage.resolve(file.locationId, file.relPath))).toBe(true);
  });

  it("never deletes a file the person imported, even with its set's last kind", async () => {
    const location = app.ctx.services.storage.getDefault();
    const relPath = "imports/rest-centres.csv";
    const filePath = app.ctx.services.storage.resolve(location.id, relPath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(
      filePath,
      [
        "name,lat,lon,layer,kind,country,provenance,publisher,license,accuracy",
        "Rest centre (test),43.73,7.42,shelters,Rest centre,MC,public-record,Example Council,Open Government Licence v3.0,To the building",
      ].join("\n"),
    );
    const started = await app.api("POST", "/api/reference/imports/from-storage", {
      format: "features-csv",
      locationId: location.id,
      relPath,
      title: "Rest centres",
      options: {},
    });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    await app.ctx.jobs.whenIdle();
    const job = (await app.api("GET", `/api/jobs/${started.body.jobId}`)).body;
    const imported = (await packs()).find((pack) => pack.title === "Rest centres");
    expect(imported, JSON.stringify(job)).toBeDefined();
    expect(imported!.origin).toBe("import");
    // A file of the person's own covers what it holds, never Monaco as a whole.
    const data = (await app.api("GET", "/api/maps/data")).body as MapDataResponse;
    const listed = [...data.countries.flatMap((country) => country.rows.flatMap((row) => row.items)), ...data.world].find(
      (each) => each.packId === imported!.id,
    );
    expect(listed?.covers).toEqual({ type: "file", name: null });
    const removed = await app.api("DELETE", `/api/reference/packs/${imported!.id}/layers/shelters`);
    expect(removed.body).toMatchObject({ removed: "set" });
    expect((await packs()).some((pack) => pack.id === imported!.id)).toBe(false);
    expect(fs.existsSync(filePath)).toBe(true);
  });

  it("never deletes a file the person imported when its set is removed whole, whatever the request asks", async () => {
    const location = app.ctx.services.storage.getDefault();
    const relPath = "imports/meeting-points.csv";
    const filePath = app.ctx.services.storage.resolve(location.id, relPath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(
      filePath,
      [
        "name,lat,lon,layer,kind,country,provenance,publisher,license,accuracy",
        "Meeting point (test),43.73,7.42,shelters,Meeting point,MC,public-record,Example Council,Open Government Licence v3.0,To the building",
      ].join("\n"),
    );
    const started = await app.api("POST", "/api/reference/imports/from-storage", {
      format: "features-csv",
      locationId: location.id,
      relPath,
      title: "Meeting points",
      options: {},
    });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    await app.ctx.jobs.whenIdle();
    const imported = (await packs()).find((pack) => pack.title === "Meeting points");
    expect(imported?.origin).toBe("import");
    const data = (await app.api("GET", "/api/maps/data")).body as MapDataResponse;
    const listed = [...data.countries.flatMap((country) => country.rows.flatMap((row) => row.items)), ...data.world].find(
      (each) => each.packId === imported!.id,
    );
    expect(listed?.imported).toBe(true);
    expect((await app.api("DELETE", `/api/reference/packs/${imported!.id}?deleteFiles=1`)).status).toBe(200);
    expect((await packs()).some((pack) => pack.id === imported!.id)).toBe(false);
    expect(fs.existsSync(filePath)).toBe(true);
  });
});
