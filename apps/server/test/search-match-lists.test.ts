/**
 * The index's answer for a match is kept between identical searches (keyword.ts `matchList`; PF-3 of
 * docs/audit/3-performance.md). What is kept must be exactly what the index would say now: these hold it to being used
 * when nothing has changed, and to being dropped whoever changed something, and however.
 */
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { matchListsKept } from "../src/modules/search/keyword.ts";
import type { SearchResponse } from "../src/modules/search/service.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

describe("the index's answers kept between identical searches", () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createTestApp();
    for (let index = 0; index < 30; index += 1) {
      app.ctx.services.search.upsert({
        kind: "note",
        entityId: `n${index}`,
        title: `Rainwater barrel ${index}`,
        url: `/notes/n${index}`,
        sections: [{ text: `Keep the barrel covered. Barrel ${index} holds ${100 + index} litres of rainwater for the garden.` }],
      });
    }
  });
  afterEach(async () => {
    await app.close();
  });

  const ask = async (more = "&limit=10") => {
    const { status, body } = await app.api<SearchResponse>("GET", `/api/search?q=rainwater+barrel&mode=keyword${more}`);
    expect(status).toBe(200);
    return body;
  };
  const ids = (body: SearchResponse) => body.results.map((result) => result.entityId);
  const kept = () => matchListsKept(app.ctx.sqlite);
  /** Everything of an answer but how long it took. */
  const answer = ({ tookMs: _tookMs, ...rest }: SearchResponse) => rest;

  it("reads the index once for a question, its next page and another tab, and answers as if it had read it each time", async () => {
    const first = await ask();
    expect(first.total).toBe(30);
    const read = kept();
    expect(read.lists).toBeGreaterThan(0);

    const again = await ask();
    const nextPage = await ask("&limit=10&offset=10");
    const tab = await ask("&limit=10&kinds=note");
    expect(kept().reused).toBeGreaterThanOrEqual(read.reused + 3);
    expect(kept().lists).toBe(read.lists);
    expect(answer(again)).toEqual(answer(first));

    // The same three, read from the index afresh: something in the database changes before each (a temporary table).
    app.ctx.sqlite.exec("CREATE TEMP TABLE touched (n INTEGER)");
    const fresh: SearchResponse[] = [];
    for (const more of ["&limit=10", "&limit=10&offset=10", "&limit=10&kinds=note"]) {
      app.ctx.sqlite.exec("INSERT INTO temp.touched VALUES (1)");
      const before = kept().reused;
      fresh.push(await ask(more));
      expect(kept().reused, "nothing kept was used").toBe(before);
    }
    expect(answer(fresh[0]!)).toEqual(answer(first));
    expect(answer(fresh[1]!)).toEqual(answer(nextPage));
    expect(answer(fresh[2]!)).toEqual(answer(tab));
  });

  it("finds a page written after the question was first asked, and no longer one removed", async () => {
    expect((await ask()).total).toBe(30);
    app.ctx.services.search.upsert({
      kind: "note",
      entityId: "new",
      title: "Rainwater barrel, the new one",
      url: "/notes/new",
      sections: [{ text: "A second rainwater barrel by the shed." }],
    });
    const added = await ask("&limit=50");
    expect(added.total).toBe(31);
    expect(ids(added)).toContain("new");

    app.ctx.services.search.remove("note", "new");
    app.ctx.services.search.remove("note", "n3");
    const removed = await ask("&limit=50");
    expect(removed.total).toBe(29);
    expect(ids(removed)).not.toContain("new");
    expect(ids(removed)).not.toContain("n3");
  });

  it("drops what it kept when passages are removed by a statement of any other part of Outpost", async () => {
    expect((await ask()).total).toBe(30);
    app.ctx.sqlite.prepare("DELETE FROM chunks WHERE entity_row_id = (SELECT id FROM search_entities WHERE entity_id = 'n7')").run();
    const after = await ask("&limit=50");
    expect(after.total).toBe(29);
    expect(ids(after)).not.toContain("n7");
  });

  it("drops what it kept when another connection to the database removes passages", async () => {
    expect((await ask()).total).toBe(30);
    const other = new Database(app.ctx.sqlite.name);
    other.pragma("foreign_keys = ON");
    other.prepare("DELETE FROM search_entities WHERE entity_id = 'n9'").run();
    other.close();
    const after = await ask("&limit=50");
    expect(after.total).toBe(29);
    expect(ids(after)).not.toContain("n9");
  });

  it("keeps nothing read while a transaction is open, and uses nothing kept: what it wrote may be undone", async () => {
    expect((await ask("&limit=50")).total).toBe(30);
    const before = kept();
    app.ctx.sqlite.exec("BEGIN");
    app.ctx.sqlite.prepare("DELETE FROM chunks WHERE entity_row_id = (SELECT id FROM search_entities WHERE entity_id = 'n11')").run();
    const during = await ask("&limit=50");
    expect(during.total).toBe(29);
    expect(kept()).toEqual(before);
    app.ctx.sqlite.exec("ROLLBACK");
    const after = await ask("&limit=50");
    expect(after.total).toBe(30);
    expect(ids(after)).toContain("n11");
  });
});
