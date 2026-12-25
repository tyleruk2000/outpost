/**
 * Search straight after Erase everything, without a restart. The erase clears the index's
 * rows and the stored vectors by SQL; what the search service holds in memory (what
 * `syncKind` was last given, the matrix of vectors) must not answer from, or skip work
 * because of, what was erased.
 */
import type { JobDto } from "@outpost/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type EmbeddingProvider, normalise } from "../src/modules/semantic/providers.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp({}, undefined, { voacapData: false });
});
afterEach(() => app.close());

async function erase() {
  const started = await app.api("POST", "/api/manage/cleanup/everything", { confirm: "erase everything" });
  expect(started.status).toBe(200);
  await app.ctx.jobs.whenIdle();
  expect(app.ctx.jobs.get((started.body.job as JobDto).id)?.state).toBe("succeeded");
}

const found = async (q: string) =>
  ((await app.api("GET", `/api/search?q=${encodeURIComponent(q)}&mode=keyword`)).body.results as Array<{ kind: string; title: string }>).map(
    (result) => result.title,
  );

describe("search after Erase everything", () => {
  it("indexes a supply again that comes back as it was, by the same id", async () => {
    const made = await app.api("POST", "/api/supplies/items", { name: "Paraffin", category: "fuel", quantity: 3 });
    expect(made.status).toBe(200);
    expect(await found("paraffin")).toContain("Paraffin");
    const row = app.ctx.sqlite.prepare("SELECT * FROM supply_items").get() as Record<string, unknown>;

    await erase();
    expect(await found("paraffin")).toEqual([]);

    // The same row back, unchanged (as a restore or a merge would bring it): it is found again.
    const columns = Object.keys(row);
    app.ctx.sqlite
      .prepare(`INSERT INTO supply_items (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
      .run(...columns.map((column) => row[column] as never));
    app.ctx.events.publish({ type: "supplies.changed" });
    expect(await found("paraffin")).toContain("Paraffin");
  });

  it("indexes a supply again whose place in search was erased while it stayed", async () => {
    await app.api("POST", "/api/supplies/items", { name: "Lamp oil", category: "fuel", quantity: 1 });
    expect(await found("lamp oil")).toContain("Lamp oil");
    // As the erase does once every module has erased its own: here the supply was not removed.
    app.ctx.services.search.eraseAllBut({ catalog: null, collection: "collections", document: "documents", note: "notes" });
    app.ctx.events.publish({ type: "supplies.changed" });
    expect(await found("lamp oil")).toContain("Lamp oil");
  });

  it("lets go of the vectors held in memory, so a search by meaning reads what is stored now", async () => {
    // Every text one direction: what matters here is which matrix answers, not how near.
    const provider: EmbeddingProvider = {
      modelId: "test:flat",
      provider: "test",
      model: "flat",
      async embed(texts: string[]) {
        return texts.map(() => normalise(new Float32Array([1, 0, 0, 0])));
      },
      async check() {
        return { ok: true as const, dimensions: 4 };
      },
    };
    app.ctx.services.semantic.overrideProvider(provider);
    // Indexed as a person's own item whose page is gone, so the erase takes it.
    const note = async (title: string) =>
      app.ctx.services.search.upsert({ kind: "note", entityId: title, title, url: "/notes/x", sections: [{ text: `${title} words.` }] });
    const build = async () => {
      expect((await app.api("POST", "/api/semantic/index")).status).toBe(200);
      await app.ctx.jobs.whenIdle();
    };
    await note("Before the erase");
    await build();
    const { index } = app.ctx.services.semantic;
    await app.api("GET", "/api/search?q=anything&mode=semantic");
    const loads = index.loads();
    expect(loads).toBeGreaterThan(0);

    await erase();
    expect(index.total()).toBe(0);
    await note("After the erase");
    await build();
    const { body } = await app.api("GET", "/api/search?q=anything&mode=semantic");
    expect(body.results.map((result: { title: string }) => result.title)).toEqual(["After the erase"]);
    // Read again from what is stored, not the matrix made before the erase.
    expect(index.loads()).toBe(loads + 1);
  });
});
