/**
 * A large set's figures (its records, duplicates, kinds and size, as the list of sets shows them) are
 * never counted on the server's thread (outpost-g1h3). On a Raspberry Pi on 27 December 2026, with
 * England's set just made visible and its duplicate check under way, the list of sets counted the set's
 * records on the server's thread: four statements of 1.1 to 5.6 s, and a health check that waited 13.7 s.
 * The set's figures were read in a worker only once the duplicate check had ended, minutes later, and the
 * list counted the records again on every request, since their count was how it knew what it kept was
 * still true.
 *
 * What is asked of the server's own connection is watched (`watchSlowStatements`, with no limit), so the
 * test says which statement read the records, and does not depend on how fast this machine is.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { watchSlowStatements } from "../src/core/slow-statements.ts";
import { bigSet } from "../src/modules/layers/store.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

let app: TestApp | undefined;
const usual = bigSet.records;
beforeEach(() => {
  bigSet.records = 1_000;
});
afterEach(async () => {
  bigSet.records = usual;
  await app?.close();
  app = undefined;
});

const LAYERS = ["shelters", "hospitals", "emergency", "military", "towns"];

function writeCsv(file: string, count: number, shared: number, seed: number): void {
  const lines = ["name,lat,lon,layer,kind,country,provenance,publisher,license,accuracy,source_id"];
  for (let i = 0; i < count; i += 1) {
    const id = i < shared ? `shared-${i}` : `own-${seed}-${i}`;
    lines.push(
      `Place ${seed}-${i},${(50.1 + (i % 500) * 0.01).toFixed(5)},${(-5.6 + (i % 700) * 0.01).toFixed(5)},${LAYERS[i % LAYERS.length]},Test place,GB,public-record,Test,ODbL 1.0,As made up,${id}`,
    );
  }
  fs.writeFileSync(file, `${lines.join("\n")}\n`);
}

async function importPack(server: TestApp, relPath: string, title: string): Promise<string> {
  const location = server.ctx.services.storage.getDefault();
  const started = await server.api("POST", "/api/reference/imports/from-storage", {
    format: "features-csv",
    locationId: location.id,
    relPath,
    title,
    options: {},
  });
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  for (;;) {
    const { job } = (await server.api("GET", `/api/jobs/${started.body.jobId}/detail`)).body;
    if (job.state !== "queued" && job.state !== "running") {
      expect(job.state, job.error).toBe("succeeded");
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const packs = (await server.api("GET", "/api/reference/packs")).body.packs as Array<{ id: string; title: string }>;
  return packs.find((pack) => pack.title === title)!.id;
}

interface Listed {
  id: string;
  records: number;
  duplicates: number;
  layers: string[];
  sizeBytes: number;
  byLayer?: Array<{ layer: string; records: number }>;
}

/** The list of sets, with every statement that read the records on the server's own connection while it was made. */
async function listWatched(server: TestApp): Promise<{ packs: Listed[]; readRecords: string[] }> {
  const readRecords: string[] = [];
  const stop = watchSlowStatements(server.ctx.sqlite, 0, (sql) => {
    if (/FROM reference_features\b/.test(sql)) readRecords.push(sql);
  });
  try {
    const answer = await server.api("GET", "/api/reference/packs");
    expect(answer.status).toBe(200);
    return { packs: answer.body.packs as Listed[], readRecords };
  } finally {
    stop();
  }
}

/** Asks for the list until `ready` says it is as wanted; no request may read the records on the server's thread. */
async function listUntil(server: TestApp, ready: (packs: Listed[]) => boolean): Promise<Listed[]> {
  for (let tries = 0; ; tries += 1) {
    const { packs, readRecords } = await listWatched(server);
    expect(readRecords).toEqual([]);
    if (ready(packs)) return packs;
    expect(tries, JSON.stringify(packs)).toBeLessThan(200);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("a large set's figures", () => {
  it("are given to the list of sets without reading its records on the server's thread", async () => {
    app = await createTestApp();
    const root = app.ctx.services.storage.resolve(app.ctx.services.storage.getDefault().id, "");
    fs.mkdirSync(path.join(root, "imports"), { recursive: true });
    writeCsv(path.join(root, "imports/large.csv"), 3_000, 0, 1);
    const id = await importPack(app, "imports/large.csv", "Large set");

    const { packs, readRecords } = await listWatched(app);
    expect(readRecords).toEqual([]);
    const pack = packs.find((entry) => entry.id === id)!;
    expect(pack).toMatchObject({ records: 3_000, duplicates: 0 });
    expect([...pack.layers].sort()).toEqual([...LAYERS].sort());
    // As the same figures counted on this thread give it.
    const store = app.ctx.services.layers.store;
    bigSet.records = usual;
    const here = store.countsOf(id);
    bigSet.records = 1_000;
    expect(store.countsOf(id, 3_000)).toEqual(here);
  }, 60_000);

  it("are read again in a worker once another set's install has changed them", async () => {
    app = await createTestApp();
    const root = app.ctx.services.storage.resolve(app.ctx.services.storage.getDefault().id, "");
    fs.mkdirSync(path.join(root, "imports"), { recursive: true });
    writeCsv(path.join(root, "imports/first.csv"), 3_000, 500, 1);
    writeCsv(path.join(root, "imports/second.csv"), 2_000, 500, 2);
    const first = await importPack(app, "imports/first.csv", "First set");
    const second = await importPack(app, "imports/second.csv", "Second set");

    const packs = await listUntil(app, (all) => all.reduce((sum, pack) => sum + pack.duplicates, 0) === 500);
    expect(packs.find((pack) => pack.id === first)!.records).toBe(3_000);
    expect(packs.find((pack) => pack.id === second)!.records).toBe(2_000);

    // With the second set gone, what was hidden under its records is shown again.
    expect((await app.api("DELETE", `/api/reference/packs/${second}`)).status).toBe(200);
    await app.ctx.jobs.whenIdle();
    const after = await listUntil(app, (all) => all.length === 1 && all[0]!.duplicates === 0);
    expect(after[0]).toMatchObject({ id: first, records: 3_000 });
  }, 60_000);

  it("are known shortly after a start, the list meanwhile saying what the set was read as", async () => {
    const dir = tempDir("outpost-figures-");
    app = await createTestApp({}, dir);
    const root = app.ctx.services.storage.resolve(app.ctx.services.storage.getDefault().id, "");
    fs.mkdirSync(path.join(root, "imports"), { recursive: true });
    writeCsv(path.join(root, "imports/large.csv"), 3_000, 0, 1);
    const id = await importPack(app, "imports/large.csv", "Large set");
    const before = (await listWatched(app)).packs.find((pack) => pack.id === id)!;
    await app.close();

    app = await createTestApp({}, dir);
    const first = await listWatched(app);
    expect(first.readRecords).toEqual([]);
    expect(first.packs.find((pack) => pack.id === id)!.records).toBe(3_000);
    const packs = await listUntil(app, (all) => all.find((pack) => pack.id === id)?.sizeBytes === before.sizeBytes);
    expect(packs.find((pack) => pack.id === id)).toEqual(before);
  }, 60_000);

  it("are still counted on the server's thread for a small set, exactly and at once", async () => {
    bigSet.records = usual;
    app = await createTestApp();
    const root = app.ctx.services.storage.resolve(app.ctx.services.storage.getDefault().id, "");
    fs.mkdirSync(path.join(root, "imports"), { recursive: true });
    writeCsv(path.join(root, "imports/small.csv"), 300, 0, 1);
    const id = await importPack(app, "imports/small.csv", "Small set");
    const { packs } = await listWatched(app);
    expect(packs.find((pack) => pack.id === id)).toMatchObject({ records: 300, duplicates: 0 });
  }, 60_000);
});
