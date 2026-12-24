/**
 * The search index's tables and the emergency plans' table are read and written by their
 * own modules; every other module asks the owner (audit finding AR-2). The first part
 * reads the source for SQL that names those tables from anywhere else; the second holds
 * what the owners' methods answer, which is what the modules that used to write that SQL
 * themselves now rely on.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";

const MODULES = path.join(import.meta.dirname, "../src/modules");

/** The whole-database tools: they copy, compare or count every table, and are expected to name them. */
const WHOLE_DATABASE = ["database", "merge", "portable"];

/** `schema`: the tables' names in db/schema.ts, for a module that would reach them through Drizzle. */
const OWNED: Array<{ tables: string[]; schema: string[]; owners: string[] }> = [
  {
    tables: ["chunks", "search_entities", "embeddings", "chunks_fts", "chunks_words"],
    schema: ["chunks", "searchEntities", "embeddings"],
    owners: ["search", "semantic", "retrieval", ...WHOLE_DATABASE],
  },
  { tables: ["emergency_plans"], schema: ["emergencyPlans"], owners: ["emergency-plans", ...WHOLE_DATABASE] },
];

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

describe("SQL that names another module's tables", () => {
  it("is found by this check at all (or it checks nothing)", () => {
    const own = fs.readFileSync(path.join(MODULES, "emergency-plans/service.ts"), "utf8");
    expect(/\b(FROM|JOIN|INTO|UPDATE)\s+emergency_plans\b/i.test(own)).toBe(true);
  });

  it("is in the owning module or a whole-database tool, and nowhere else", () => {
    const found: string[] = [];
    for (const file of sourceFiles(MODULES)) {
      const module = path.relative(MODULES, file).split(path.sep)[0]!;
      const text = fs.readFileSync(file, "utf8");
      const imported = [...text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"[^"]*db\/schema\.ts"/g)].flatMap((match) =>
        match[1]!.split(",").map((name) => name.trim().split(/\s+as\s+/)[0]!),
      );
      for (const { tables, schema, owners } of OWNED) {
        if (owners.includes(module)) continue;
        for (const name of schema)
          if (imported.includes(name)) found.push(`${path.relative(MODULES, file)}: imports ${name} from db/schema.ts`);
        const sql = new RegExp(`\\b(FROM|JOIN|INTO|UPDATE)\\s+(${tables.join("|")})\\b`, "i");
        for (const [index, line] of text.split("\n").entries()) {
          if (sql.test(line)) found.push(`${path.relative(MODULES, file)}:${index + 1}: ${line.trim().slice(0, 120)}`);
        }
      }
    }
    expect(
      found,
      "These lines name a table that belongs to another module. Ask its owner (search: held.ts; vectors: semantic/vector-index.ts; emergency plans: its service), adding a method there if none answers the question.",
    ).toEqual([]);
  });
});

describe("what the search index answers about what it holds", () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await createTestApp({}, undefined, { voacapData: false });
    const { search } = app.ctx.services;
    search.upsert({
      kind: "document",
      entityId: "d1",
      title: "Water purification",
      url: "/library/documents/d1",
      sections: [
        { page: 1, text: "Boiling is the most reliable way to make water safe." },
        { page: 2, text: "Chlorine dioxide tablets take thirty minutes." },
        { page: 2, heading: "Filters", text: "Filters remove protozoa and bacteria." },
        { page: 3, text: "Store treated water in clean containers." },
      ],
    });
    search.upsert({ kind: "note", entityId: "n1", title: "Kit list", url: "/notes/n1", sections: [{ text: "Stove, gas, lighter." }] });
    search.upsert({ kind: "contact", entityId: "c1", title: "Ada", url: "/contacts/c1", sections: [{ text: "Neighbour." }] });
    search.upsert({ kind: "catalog", entityId: "k1", title: "An archive to fetch", url: "/explore/k1", sections: [{ text: "Medicine." }] });
    app.ctx.sqlite.exec("CREATE TABLE test_owner_a (id TEXT PRIMARY KEY); CREATE TABLE test_owner_b (id TEXT PRIMARY KEY)");
  });
  afterAll(async () => {
    await app?.close();
  });

  const raw = <T>(sql: string, ...params: unknown[]) =>
    app.ctx.sqlite
      .prepare(sql)
      .pluck()
      .all(...params) as T[];

  it("gives an item's passages in reading order, all of them or one page's, never more than asked for", () => {
    const { search } = app.ctx.services;
    const all = search.passagesOf("document", "d1", { limit: 400 });
    const ids = raw<number>(
      "SELECT c.id FROM chunks c JOIN search_entities e ON e.id = c.entity_row_id WHERE e.kind = 'document' AND e.entity_id = 'd1' ORDER BY c.ordinal",
    );
    expect(all.map((passage) => passage.chunkId)).toEqual(ids);
    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(all.every((passage) => passage.kind === "document" && passage.entityId === "d1")).toBe(true);
    expect(all).toEqual(search.getChunks(ids));

    const second = search.passagesOf("document", "d1", { page: 2, limit: 20 });
    expect(second.length).toBeGreaterThan(0);
    expect(second.every((passage) => passage.page === 2)).toBe(true);
    expect(second.map((passage) => passage.chunkId)).toEqual(all.filter((passage) => passage.page === 2).map((passage) => passage.chunkId));

    expect(search.passagesOf("document", "d1", { limit: 1 }).map((passage) => passage.chunkId)).toEqual(ids.slice(0, 1));
    expect(search.passagesOf("document", "d1", { page: 9, limit: 20 })).toEqual([]);
    expect(search.passagesOf("note", "d1", { limit: 400 })).toEqual([]);
  });

  it("counts and lists what it holds of a kind, and every passage", () => {
    const { search } = app.ctx.services;
    expect(search.entityIds("document")).toEqual(["d1"]);
    expect(search.entityCount("document")).toBe(1);
    expect(search.entityIds("nothing-of-this-kind")).toEqual([]);
    expect(search.entityCount("nothing-of-this-kind")).toBe(0);
    expect(search.passageCount()).toBe(raw<number>("SELECT count(*) FROM chunks")[0]);
    expect(search.passageCount()).toBeGreaterThanOrEqual(6);
  });

  it("measures the passages' text in bytes, and stops when told to", async () => {
    const { search } = app.ctx.services;
    const bytes = raw<number>(
      "SELECT sum(length(CAST(text AS BLOB)) + length(CAST(title AS BLOB)) + length(CAST(heading AS BLOB)) + length(CAST(tags AS BLOB))) FROM chunks",
    )[0];
    expect(await search.passageBytes(new AbortController().signal)).toBe(bytes);
    await expect(search.passageBytes(AbortSignal.abort())).rejects.toThrow();
  });

  it("names what it holds whose owner's row is gone from every table given", () => {
    const { search } = app.ctx.services;
    expect(search.orphans("document", ["test_owner_a", "test_owner_b"])).toEqual(["d1"]);
    app.ctx.sqlite.exec("INSERT INTO test_owner_b (id) VALUES ('d1')");
    expect(search.orphans("document", ["test_owner_a", "test_owner_b"])).toEqual([]);
    expect(search.orphans("document", ["test_owner_a"])).toEqual(["d1"]);
  });

  it("after an erase keeps only the kinds named, and of those with a table only what that table still holds", () => {
    const { search } = app.ctx.services;
    // The catalogue stays whatever there is; the document stays because its row is in the table; the note's is not.
    search.eraseAllBut({ catalog: null, document: "test_owner_b", note: "test_owner_a" });
    expect(raw<string>("SELECT kind || ':' || entity_id FROM search_entities ORDER BY 1")).toEqual(["catalog:k1", "document:d1"]);
    // Their passages went with them (the table's own cascade), and the keyword index, built again, finds none of their words.
    expect(raw<number>("SELECT count(*) FROM chunks c JOIN search_entities e ON e.id = c.entity_row_id WHERE e.kind = 'contact'")[0]).toBe(
      0,
    );
    search.rebuildKeywordIndexes();
    expect(raw<number>("SELECT count(*) FROM chunks_fts WHERE chunks_fts MATCH 'neighbour'")[0]).toBe(0);
    expect(raw<number>("SELECT count(*) FROM chunks_fts WHERE chunks_fts MATCH 'boiling'")[0]).toBe(1);
  });
});

describe("what the vector index answers about what is stored", () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await createTestApp({}, undefined, { voacapData: false });
  });
  afterAll(async () => {
    await app?.close();
  });

  it("counts every stored vector and its bytes, and forgets them all, a model's record or not", () => {
    const { search, semantic } = app.ctx.services;
    const { sqlite } = app.ctx;
    expect(semantic.index.total()).toBe(0);
    expect(semantic.index.stored()).toEqual({ count: 0, bytes: 0 });

    search.upsert({
      kind: "note",
      entityId: "n1",
      title: "Kit list",
      url: "/notes/n1",
      sections: [{ text: "Stove, gas, lighter." }, { heading: "Water", text: "Two bottles and tablets." }],
    });
    const chunkIds = sqlite.prepare("SELECT id FROM chunks ORDER BY id").pluck().all() as number[];
    expect(chunkIds.length).toBeGreaterThanOrEqual(2);
    sqlite
      .prepare("INSERT INTO embedding_models (id, provider, model, dimensions, created_at) VALUES ('test-model', 'test', 'test', 3, 1)")
      .run();
    const insert = sqlite.prepare("INSERT INTO embeddings (chunk_id, model_id, vector, content_hash, created_at) VALUES (?, ?, ?, 'h', 1)");
    insert.run(chunkIds[0], "test-model", Buffer.alloc(12));
    insert.run(chunkIds[1], "test-model", Buffer.alloc(12));

    expect(semantic.index.total()).toBe(2);
    // Four bytes for each of the model's three dimensions.
    expect(semantic.index.stored()).toEqual({ count: 2, bytes: 24 });
    expect(semantic.index.forgetStored()).toBe(2);
    expect(semantic.index.total()).toBe(0);
    expect(semantic.index.forgetStored()).toBe(0);
  });
});

describe("what the emergency plans answer about themselves", () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await createTestApp({}, undefined, { voacapData: false });
    const insert = app.ctx.sqlite.prepare(
      "INSERT INTO emergency_plans (id, household_id, name, kind, body, use, reviewed_at, created_at, updated_at) VALUES (?, ?, ?, 'other', ?, '{}', 5, ?, ?)",
    );
    insert.run("p2", "household", "Flood", JSON.stringify({ people: [{ name: "Ada" }, { name: 7 }, {}, null, { name: "ben" }] }), 20, 200);
    insert.run("p1", "household", "Fire", JSON.stringify({ people: [{ name: "Cy" }, { name: "Ada" }] }), 10, 300);
    // Bodies the plans' own service never writes: unreadable, people that is not a list, and no people at all.
    insert.run("p3", "household", "Broken", "{not json", 15, 100);
    insert.run("p4", "household", "Odd", JSON.stringify({ people: { name: "Nobody" } }), 16, 100);
    insert.run("p5", "caravan", "Storm", JSON.stringify({ steps: [{ text: "-----BEGIN PGP MESSAGE-----" }] }), 30, 400);
  });
  afterAll(async () => {
    await app?.close();
  });

  it("gives the names in every plan, oldest plan first, and passes over a plan it cannot read", () => {
    expect(app.ctx.services.emergencyPlans.peopleNames()).toEqual(["Cy", "Ada", "Ada", 7, undefined, undefined, "ben"]);
  });

  it("offers them on the board and to the learners' list, the readable plans' names even beside an unreadable plan", async () => {
    const learners = await app.api("GET", "/api/learning/learners");
    expect(learners.body.household).toEqual(["Ada", "ben", "Cy"].sort((a, b) => a.localeCompare(b)));
    const board = await app.api("GET", "/api/board/summary");
    expect(JSON.stringify(board.body)).toContain("Cy");
    expect(JSON.stringify(board.body)).toContain("Ada");
    expect(JSON.stringify(board.body)).toContain("ben");
  });

  it("gives a household's plans by id with when each last changed, and the binder's fingerprint of them is what it was", async () => {
    const { emergencyPlans } = app.ctx.services;
    expect(emergencyPlans.changes("household")).toEqual([
      { id: "p1", updatedAt: 300 },
      { id: "p2", updatedAt: 200 },
      { id: "p3", updatedAt: 100 },
      { id: "p4", updatedAt: 100 },
    ]);
    expect(emergencyPlans.changes("caravan")).toEqual([{ id: "p5", updatedAt: 400 }]);
    expect(emergencyPlans.changes("nobody")).toEqual([]);

    // As the fingerprint was made when it read the table itself: the source's name, then each row as SQLite gave it.
    const { createFingerprints } = await import("../src/modules/household-papers/fingerprints.ts");
    const crypto = await import("node:crypto");
    const hash = crypto.createHash("sha256");
    hash.update("plans\n");
    for (const row of app.ctx.sqlite
      .prepare("SELECT id, updated_at FROM emergency_plans WHERE household_id = ? ORDER BY id")
      .all("household"))
      hash.update(`${JSON.stringify(row)}\n`);
    expect(createFingerprints(app.ctx).of(["plans"])).toBe(hash.digest("base64url").slice(0, 22));
  });

  it("says whether any plan holds something encrypted", () => {
    const { emergencyPlans } = app.ctx.services;
    expect(emergencyPlans.anyEncrypted()).toBe(true);
    app.ctx.sqlite.prepare("DELETE FROM emergency_plans WHERE id = 'p5'").run();
    expect(emergencyPlans.anyEncrypted()).toBe(false);
  });

  it("gives every plan as stored, by name, for taking everything out", () => {
    const stored = app.ctx.services.emergencyPlans.stored();
    expect(stored.map((plan) => plan.name)).toEqual(["Broken", "Fire", "Flood", "Odd"]);
    expect(stored[1]).toEqual({
      name: "Fire",
      kind: "other",
      kindText: "",
      emergencyNumber: "112",
      reviewEveryDays: null,
      reviewedAt: 5,
      body: JSON.stringify({ people: [{ name: "Cy" }, { name: "Ada" }] }),
      use: "{}",
      createdAt: 10,
      updatedAt: 300,
      householdId: "household",
    });
  });
});
