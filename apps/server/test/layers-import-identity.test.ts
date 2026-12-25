/**
 * What makes two imported rows the same record (outpost-loks). A row of a person's file with no id of its own was given
 * `line-N` or `feature-N`, and the duplicate check matched those across every import whatever the layer, so line 2 of a
 * second file was hidden as "the same" as line 2 of the first. Rows with no id are now the same only when what they say
 * is the same (layer, kind, name, position and shape); the same file brought twice is still recognised. A database
 * marked wrongly by an earlier Outpost is put right when the server starts.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

let app: TestApp;
let dir: string;
let storageRoot: string;
let locationId: string;

const open = async () => {
  app = await createTestApp({}, dir);
  locationId = app.ctx.services.storage.getDefault().id;
  storageRoot = app.ctx.services.storage.resolve(locationId, "");
};

const write = (relPath: string, content: string) => {
  const file = path.join(storageRoot, relPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return relPath;
};

async function importFile(format: string, relPath: string, options: Record<string, string>, title: string) {
  const started = await app.api("POST", "/api/reference/imports/from-storage", { format, locationId, relPath, title, options });
  expect(started.status).toBe(200);
  await app.ctx.jobs.whenIdle();
  const job = (await app.api("GET", `/api/jobs/${started.body.jobId}`)).body;
  const done = job.job ?? job;
  expect(done.state, done.error).toBe("succeeded");
  return done.result as { packId: string; imported: number; duplicates: number };
}

const HEADER = "name,latitude,longitude,layer,kind,provenance,publisher,license,accuracy";
/** A file of places with no ids, each a little way along from the last. */
const csv = (layer: string, names: string[], lat: number) =>
  [HEADER, ...names.map((name, i) => `${name},${lat + i * 0.01},-4.05,${layer},Test,public-record,A council (test),OGL,To the door`)].join(
    "\n",
  );
const geojson = (names: string[], lat: number) =>
  JSON.stringify({
    type: "FeatureCollection",
    features: names.map((name, i) => ({
      type: "Feature",
      properties: { name },
      geometry: { type: "Point", coordinates: [-3.9, lat + i * 0.01] },
    })),
  });
const geoOptions = (layer: string) => ({
  layer,
  provenance: "public-record",
  publisher: "A council (test)",
  license: "OGL",
  accuracy: "As drawn",
});

const found = async (q: string) =>
  ((await app.api("GET", `/api/reference/search?q=${encodeURIComponent(q)}`)).body.hits as Array<{ name: string }>).map((hit) => hit.name);

const duplicatesOf = (packId: string) =>
  (
    app.ctx.sqlite
      .prepare("SELECT count(*) AS n FROM reference_features WHERE collection_id = ? AND duplicate_of IS NOT NULL")
      .get(packId) as { n: number }
  ).n;

beforeAll(async () => {
  dir = tempDir("outpost-import-identity-");
  await open();
});

afterAll(async () => {
  await app.close();
});

describe("rows of imported files with no id of their own", () => {
  const packs: Record<string, string> = {};

  it("never hides a second CSV as duplicates of the first, in the same layer or another", async () => {
    write("imports/shelters-a.csv", csv("shelters", ["Neuadd Alpha", "Neuadd Beta", "Neuadd Gamma"], 53.0));
    write("imports/shelters-b.csv", csv("shelters", ["Noddfa Un", "Noddfa Dau", "Noddfa Tri"], 53.0));
    write("imports/hospitals.csv", csv("hospitals", ["Ysbyty Un", "Ysbyty Dau", "Ysbyty Tri"], 53.0));
    const a = await importFile("features-csv", "imports/shelters-a.csv", {}, "Shelters A");
    const b = await importFile("features-csv", "imports/shelters-b.csv", {}, "Shelters B");
    const h = await importFile("features-csv", "imports/hospitals.csv", {}, "Hospitals");
    packs.a = a.packId;
    expect([a.duplicates, b.duplicates, h.duplicates]).toEqual([0, 0, 0]);
    expect(await found("Noddfa")).toHaveLength(3);
    expect(await found("Ysbyty")).toHaveLength(3);
    expect(await found("Neuadd")).toHaveLength(3);
  });

  it("never hides a second GeoJSON as duplicates of the first, in the same layer or another", async () => {
    write("imports/zones-a.geojson", geojson(["Man Un", "Man Dau"], 52.5));
    write("imports/zones-b.geojson", geojson(["Lle Un", "Lle Dau"], 52.5));
    write("imports/zones-c.geojson", geojson(["Pwynt Un", "Pwynt Dau"], 52.5));
    const a = await importFile("geojson", "imports/zones-a.geojson", geoOptions("shelters"), "Places A");
    const b = await importFile("geojson", "imports/zones-b.geojson", geoOptions("shelters"), "Places B");
    const c = await importFile("geojson", "imports/zones-c.geojson", geoOptions("emergency"), "Places C");
    packs.g = a.packId;
    expect([a.duplicates, b.duplicates, c.duplicates]).toEqual([0, 0, 0]);
    expect(await found("Lle")).toHaveLength(2);
    expect(await found("Pwynt")).toHaveLength(2);
  });

  it("does not take two features with no names, at different places, for one", async () => {
    // Both files' features are named "Feature 1" and "Feature 2" for want of a name of their own.
    write("imports/unnamed-a.geojson", geojson(["", ""], 51.5));
    write("imports/unnamed-b.geojson", geojson(["", ""], 51.7));
    const a = await importFile("geojson", "imports/unnamed-a.geojson", geoOptions("shelters"), "Unnamed A");
    const b = await importFile("geojson", "imports/unnamed-b.geojson", geoOptions("shelters"), "Unnamed B");
    expect([a.duplicates, b.duplicates]).toEqual([0, 0]);
  });

  it("still recognises the same file brought twice as the same records", async () => {
    // A file already imported cannot be imported again from the same place: a copy of it, somewhere else.
    const copy = (from: string, to: string) => write(to, fs.readFileSync(path.join(storageRoot, from), "utf8"));
    const again = await importFile("features-csv", copy("imports/shelters-a.csv", "copies/shelters-a.csv"), {}, "Shelters A again");
    expect(again).toMatchObject({ imported: 3, duplicates: 3 });
    expect(await found("Neuadd")).toHaveLength(3);
    const geoAgain = await importFile(
      "geojson",
      copy("imports/zones-a.geojson", "copies/zones-a.geojson"),
      geoOptions("shelters"),
      "Places A again",
    );
    expect(geoAgain).toMatchObject({ imported: 2, duplicates: 2 });
    packs.again = again.packId;
  });

  it("takes the ids a file gives as its publisher's, in one layer", async () => {
    const withIds = (layer: string, publisher: string, names: string[]) =>
      [
        `${HEADER},source_id`,
        ...names.map((name, i) => `${name},50.${i + 1},-3.5,${layer},Test,public-record,${publisher},OGL,Door,${i + 1}`),
      ].join("\n");
    write("imports/ids-a.csv", withIds("shelters", "A council", ["Lloches Un", "Lloches Dau"]));
    write("imports/ids-b.csv", withIds("hospitals", "A council", ["Clinig Un", "Clinig Dau"]));
    write("imports/ids-c.csv", withIds("shelters", "Another council", ["Canolfan Un", "Canolfan Dau"]));
    const a = await importFile("features-csv", "imports/ids-a.csv", {}, "Ids A");
    const b = await importFile("features-csv", "imports/ids-b.csv", {}, "Ids B");
    const c = await importFile("features-csv", "imports/ids-c.csv", {}, "Ids C");
    expect([a.duplicates, b.duplicates, c.duplicates]).toEqual([0, 0, 0]);
    // The same file's own ids, brought again, are the same records.
    write("copies/ids-a.csv", fs.readFileSync(path.join(storageRoot, "imports/ids-a.csv"), "utf8"));
    expect((await importFile("features-csv", "copies/ids-a.csv", {}, "Ids A again")).duplicates).toBe(2);
  });

  it("draws a place listed twice in one file, the same in every way, once", async () => {
    const row = (lat: number) => `Ysbyty Dyblyg,${lat},-4.2,hospitals,Test,public-record,A council (test),OGL,To the door`;
    // Twice at one point, and once 15 m north: that one may be another building of the same name, and is kept.
    write("imports/repeated.csv", [HEADER, row(52.2), row(52.2), row(52.200135)].join("\n"));
    const repeated = await importFile("features-csv", "imports/repeated.csv", {}, "Repeated");
    expect(repeated).toMatchObject({ imported: 3, duplicates: 1 });
    expect(await found("Ysbyty Dyblyg")).toHaveLength(2);
    // With ids of its own, the same id twice in one layer is one record.
    write(
      "imports/repeated-ids.csv",
      [
        `${HEADER},source_id`,
        ...[1, 1, 2].map((id, i) => `Clinig Dyblyg ${id},52.3${i},-4.2,hospitals,Test,public-record,A third council,OGL,Door,${id}`),
      ].join("\n"),
    );
    expect(await importFile("features-csv", "imports/repeated-ids.csv", {}, "Repeated ids")).toMatchObject({ imported: 3, duplicates: 1 });
  });

  it("files a file whose every row names one country under that country on Offline maps, not World basics", async () => {
    const rows = (code: (i: number) => string) =>
      [
        `${HEADER},country`,
        ...[0, 1].map((i) => `Gwlad ${code(i)} ${i},51.4${i},-3.2,shelters,Test,public-record,A council (test),OGL,To the door,${code(i)}`),
      ].join("\n");
    write(
      "imports/welsh.csv",
      rows(() => "GB"),
    );
    write(
      "imports/two-countries.csv",
      rows((i) => (i === 0 ? "GB" : "IE")),
    );
    const welsh = await importFile("features-csv", "imports/welsh.csv", {}, "Welsh shelters");
    const mixed = await importFile("features-csv", "imports/two-countries.csv", {}, "Two countries");
    const data = (await app.api("GET", "/api/maps/data")).body as {
      countries: Array<{ country: string; rows: Array<{ items: Array<{ packId?: string }> }> }>;
      world: Array<{ packId?: string }>;
      other: Array<{ packId?: string }>;
    };
    const under = (packId: string) =>
      data.countries.find((country) => country.rows.some((row) => row.items.some((item) => item.packId === packId)))?.country ?? null;
    expect(under(welsh.packId)).toBe("GB");
    // Rows of two countries say nothing of one: the file stays where any other is.
    expect(under(mixed.packId)).toBeNull();
    expect([...data.world, ...data.other].some((item) => item.packId === mixed.packId)).toBe(true);
  });

  it("puts right, at the next start, rows an earlier Outpost hid as duplicates of another file's", async () => {
    // What the old check did: the second file's line 2 marked as the first file's line 2, and so on.
    const first = app.ctx.sqlite
      .prepare("SELECT id, source_id AS sourceId FROM reference_features WHERE collection_id = ?")
      .all(packs.a) as Array<{ id: number; sourceId: string }>;
    const noddfa = app.ctx.sqlite
      .prepare("SELECT id, source_id AS sourceId, collection_id AS packId FROM reference_features WHERE name LIKE 'Noddfa%'")
      .all() as Array<{ id: number; sourceId: string; packId: string }>;
    const mark = app.ctx.sqlite.prepare("UPDATE reference_features SET duplicate_of = ? WHERE id = ?");
    for (const row of noddfa) mark.run(first.find((each) => each.sourceId === row.sourceId)!.id, row.id);
    expect(await found("Noddfa")).toHaveLength(0);
    const before = duplicatesOf(packs.again!);
    expect(before).toBe(3);

    await app.close();
    await open();
    await app.ctx.services.layers.repairImportDuplicates();
    expect(await found("Noddfa")).toHaveLength(3);
    expect(duplicatesOf(noddfa[0]!.packId)).toBe(0);
    // The same file brought twice stays recognised.
    expect(duplicatesOf(packs.again!)).toBe(3);
  });
});
