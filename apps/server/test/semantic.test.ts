import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkCitations } from "../src/modules/retrieval/context.ts";
import { type EmbeddingProvider, normalise } from "../src/modules/semantic/providers.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

/**
 * A stand-in embedding model for tests: each of a few concepts is an axis, and a text
 * points along the axes of the concept words it contains. It gives "boil" and
 * "purify" the same direction without sharing a single keyword, which is exactly the
 * behaviour semantic search exists for, with none of the weight of a real model.
 */
const concepts: Record<string, number> = {
  water: 0,
  boil: 0,
  boiling: 0,
  purify: 0,
  purification: 0,
  drinking: 0,
  filter: 0,
  hydrate: 0,
  thirst: 0,
  knot: 1,
  hitch: 1,
  rope: 1,
  bowline: 1,
  tie: 1,
  lashing: 1,
  wound: 2,
  bandage: 2,
  bleeding: 2,
  injury: 2,
  dressing: 2,
  stove: 3,
  tent: 3,
  shelter: 3,
  camp: 3,
};
function conceptProvider(modelId = "test:concepts", dimensions = 4): EmbeddingProvider & { calls: number } {
  const provider = {
    modelId,
    provider: "test",
    model: "concepts",
    calls: 0,
    async embed(texts: string[]) {
      provider.calls += 1;
      return texts.map((text) => {
        const vector = new Float32Array(dimensions);
        for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
          const axis = concepts[word];
          if (axis !== undefined && axis < dimensions) vector[axis] = vector[axis]! + 1;
        }
        if (vector.every((value) => value === 0)) vector[dimensions - 1] = 0.001;
        return normalise(vector);
      });
    },
    async check() {
      return { ok: true as const, dimensions };
    },
  };
  return provider;
}

describe("semantic and hybrid search", () => {
  let app: TestApp;
  let provider: ReturnType<typeof conceptProvider>;

  beforeEach(async () => {
    app = await createTestApp();
    const { search } = app.ctx.services;
    search.upsert({
      kind: "document",
      entityId: "d-water",
      title: "Field hygiene",
      url: "/library/documents/d-water",
      collection: "Medicine and first aid",
      sourcePath: "documents/d-water/hygiene.pdf",
      sections: [{ page: 3, heading: "Safe drinking", text: "Boil it for one minute, or filter and treat it, before drinking." }],
    });
    search.upsert({
      kind: "document",
      entityId: "d-knots",
      title: "Ropework",
      url: "/library/documents/d-knots",
      sections: [{ page: 1, text: "A bowline makes a fixed loop. A clove hitch holds a rope to a post." }],
    });
    search.upsert({
      kind: "note",
      entityId: "n-kit",
      title: "Kit list",
      url: "/notes/n-kit",
      sections: [{ text: "Tent, stove, sleeping bag and a bandage for each person." }],
    });
    provider = conceptProvider();
    app.ctx.services.semantic.overrideProvider(provider);
  });
  afterEach(() => app.close());

  async function buildIndex() {
    expect((await app.api("POST", "/api/semantic/index")).status).toBe(200);
    await app.ctx.jobs.whenIdle();
  }

  it("follows a retitled item's passages to their new numbers without reading every vector again", async () => {
    await buildIndex();
    const { index } = app.ctx.services.semantic;
    const first = (await app.api("GET", "/api/search?q=purification&mode=semantic")).body;
    const before = first.results[0].passages[0].chunkId as number;
    const loads = index.loads();
    expect(loads).toBeGreaterThan(0);
    app.ctx.services.search.upsert({
      kind: "document",
      entityId: "d-water",
      title: "Field hygiene, second edition",
      url: "/library/documents/d-water",
      collection: "Medicine and first aid",
      sourcePath: "documents/d-water/hygiene.pdf",
      sections: [{ page: 3, heading: "Safe drinking", text: "Boil it for one minute, or filter and treat it, before drinking." }],
    });
    const { body } = await app.api("GET", "/api/search?q=purification&mode=semantic");
    expect(body.results[0]).toMatchObject({ entityId: "d-water", title: "Field hygiene, second edition" });
    const after = body.results[0].passages[0].chunkId as number;
    expect(after).not.toBe(before);
    expect(index.loads()).toBe(loads);
  });

  it("leaves out vectors made for passages that went while they were being made", async () => {
    await buildIndex();
    const { index } = app.ctx.services.semantic;
    const before = index.count("test:concepts");
    const live = (app.ctx.sqlite.prepare("SELECT max(id) AS id FROM chunks").get() as { id: number }).id;
    const vector = new Float32Array([1, 0, 0, 0]);
    // A passage retitled mid-build has a new number; the vector made for its old one has nowhere to go.
    expect(() =>
      index.upsert("test:concepts", [
        { chunkId: live + 1000, contentHash: "gone", vector },
        { chunkId: live, contentHash: "h", vector },
      ]),
    ).not.toThrow();
    expect(index.count("test:concepts")).toBe(before);
  });

  it("stays a keyword search, and says so, until vectors exist", async () => {
    const { body } = await app.api("GET", "/api/search?q=purification&mode=semantic");
    expect(body.mode).toBe("keyword");
    expect(body.warnings[0].source).toBe("semantic");
    expect(body.total).toBe(0);
  });

  it("builds vectors for every passage and reports progress in status", async () => {
    await buildIndex();
    const status = (await app.api("GET", "/api/semantic/status")).body;
    expect(status).toMatchObject({
      modelId: "test:concepts",
      ready: true,
      dimensions: 4,
      totalChunks: 3,
      embeddedChunks: 3,
      indexing: false,
    });
  });

  it("finds a passage by meaning that shares no keyword with the query", async () => {
    await buildIndex();
    const keyword = (await app.api("GET", "/api/search?q=purification&mode=keyword")).body;
    expect(keyword.total).toBe(0);
    const semantic = (await app.api("GET", "/api/search?q=purification&mode=semantic")).body;
    expect(semantic.mode).toBe("semantic");
    expect(semantic.results[0]).toMatchObject({ entityId: "d-water", sources: ["semantic"], url: "/library/documents/d-water?page=3" });
    expect(semantic.results[0].passages[0]).toMatchObject({ page: 3, heading: "Safe drinking" });
  });

  it("fuses keyword and semantic rankings in hybrid mode", async () => {
    await buildIndex();
    // "bandage" appears literally in the note; semantically it sits with wounds.
    const { body } = await app.api("GET", "/api/search?q=bandage+knot&mode=hybrid");
    expect(body.mode).toBe("hybrid");
    const ids = body.results.map((result: { entityId: string }) => result.entityId);
    expect(ids).toContain("n-kit");
    expect(ids).toContain("d-knots");
    const kit = body.results.find((result: { entityId: string }) => result.entityId === "n-kit");
    expect(kit.sources.sort()).toEqual(["keyword", "semantic"]);
  });

  it("embeds only what is new or changed", async () => {
    await buildIndex();
    const callsAfterFirstBuild = provider.calls;
    await buildIndex();
    expect(provider.calls).toBe(callsAfterFirstBuild + 0);
    app.ctx.services.search.upsert({
      kind: "note",
      entityId: "n-kit",
      title: "Kit list",
      url: "/notes/n-kit",
      sections: [{ text: "Rope and a tarp for shelter." }],
    });
    await buildIndex();
    expect(provider.calls).toBe(callsAfterFirstBuild + 1);
    expect((await app.api("GET", "/api/semantic/status")).body.embeddedChunks).toBe(3);
  });

  it("says, with a search by meaning, that a build stopped part-way, counting a passage changed since as not read", async () => {
    await buildIndex();
    const reading = () => app.api("GET", "/api/search?q=shelter&mode=hybrid").then((response) => response.body.warnings);
    expect(await reading()).toEqual([]);
    app.ctx.services.search.upsert({
      kind: "note",
      entityId: "n-kit",
      title: "Kit list",
      url: "/notes/n-kit",
      sections: [{ text: "Rope and a tarp for shelter." }],
    });
    // The model stops answering once the build has started, so the build that would read the changed passage fails.
    const answering = provider.check;
    provider.check = async () => {
      provider.check = async () => ({ ok: false as const, reason: "The model is not answering." }) as never;
      return answering();
    };
    await buildIndex();
    expect((await app.api("GET", "/api/semantic/status")).body.build.state).toBe("failed");
    expect(await reading()).toEqual([
      {
        source: "semantic-reading",
        message:
          "Search by meaning has read 2 of 3 passages of your library and stopped there: the rest are not found by meaning. It carries on from Settings, under Search by meaning.",
      },
    ]);
  });

  it("keeps a question's vector for the household that asked it, never for another", async () => {
    await buildIndex();
    // Each question the model is asked to read, as it is asked: a question kept for later is not asked again.
    const questions: string[] = [];
    const embed = provider.embed.bind(provider);
    provider.embed = async (texts, kind, signal) => {
      if (kind === "query") questions.push(...texts);
      return embed(texts, kind, signal);
    };
    const family = (await app.api("POST", "/api/households", { name: "Family" })).body.household;
    const use = async (id: string) => expect((await app.api("PUT", "/api/households/current", { id })).status).toBe(200);
    const ask = async () => {
      const { status, body } = await app.api("GET", "/api/search?q=purification&mode=semantic");
      expect(status).toBe(200);
      return body.results.map((result: { entityId: string }) => result.entityId);
    };

    const first = await ask();
    expect(questions).toEqual(["purification"]);
    // Asked again in the same household: the vector kept is used.
    expect(await ask()).toEqual(first);
    expect(questions).toHaveLength(1);
    // Another household asking the same words is not answered from the first's: the model reads the question again,
    // so that how soon it comes back says nothing of what the first household asked.
    await use(family.id);
    await ask();
    expect(questions).toEqual(["purification", "purification"]);
    await ask();
    expect(questions).toHaveLength(2);
    // And the first household's is still its own.
    await use("household");
    expect(await ask()).toEqual(first);
    expect(questions).toHaveLength(2);
  });

  it("keeps vectors from different models and dimensions apart", async () => {
    await buildIndex();
    app.ctx.services.semantic.overrideProvider(conceptProvider("test:concepts-wide", 8));
    await buildIndex();
    const status = (await app.api("GET", "/api/semantic/status")).body;
    expect(status).toMatchObject({ modelId: "test:concepts-wide", dimensions: 8, embeddedChunks: 3 });
    expect(status.otherModels).toEqual([{ modelId: "test:concepts", dimensions: 4, vectors: 3 }]);
    expect((await app.api("GET", "/api/search?q=rope&mode=semantic")).body.results[0].entityId).toBe("d-knots");
    expect((await app.api("DELETE", `/api/semantic/models/${encodeURIComponent("test:concepts")}`)).body.removed).toBe(3);
  });

  it("lists the passages it has no vector for, for another computer to read, and takes the vectors back", async () => {
    const passagesOf = async (query = "") => {
      const response = await app.app.inject({
        method: "GET",
        url: `/api/semantic/passages?model=test:concepts${query}`,
        headers: { host: "localhost" },
      });
      expect(response.statusCode).toBe(200);
      const [header, ...lines] = gunzipSync(response.rawPayload)
        .toString("utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      return { header, lines: lines as Array<{ h: string; t: string }> };
    };
    const asked = await passagesOf();
    expect(asked.header).toMatchObject({ format: "outpost-passages", modelId: "test:concepts", passages: 3 });
    // Read as the build reads them: with the title and heading.
    expect(asked.lines.map((line) => line.t)).toContain(
      "Field hygiene\nSafe drinking\nBoil it for one minute, or filter and treat it, before drinking.",
    );
    // Another computer reads them and sends back an export.
    const vectors = await conceptProvider().embed(
      asked.lines.map((line) => line.t),
      "passage",
    );
    const file = [
      JSON.stringify({
        format: "outpost-embeddings",
        version: 1,
        modelId: "test:concepts",
        provider: "test",
        model: "concepts",
        dimensions: 4,
      }),
      ...asked.lines.map((line, index) => JSON.stringify({ h: line.h, v: Buffer.from(vectors[index]!.buffer).toString("base64") })),
    ].join("\n");
    const imported = await app.app.inject({
      method: "POST",
      url: "/api/semantic/import",
      headers: { host: "localhost", "x-outpost-request": "1", "content-type": "application/gzip" },
      payload: gzipSync(file),
    });
    expect(imported.json()).toMatchObject({ passagesUpdated: 3, vectorsWithoutPassage: 0 });
    expect((await app.api("GET", "/api/semantic/status")).body).toMatchObject({ totalChunks: 3, embeddedChunks: 3 });
    // Nothing is left to read, and the build that runs now has nothing to do.
    expect((await passagesOf()).lines).toEqual([]);
    expect((await passagesOf("&all=1")).lines).toHaveLength(3);
    await buildIndex();
    expect(provider.calls).toBe(0);
    expect((await app.api("GET", "/api/search?q=purification&mode=semantic")).body.results[0].entityId).toBe("d-water");
  });

  it("exports vectors and imports them into another installation with the same passages", async () => {
    await buildIndex();
    const exported = await app.app.inject({ method: "GET", url: "/api/semantic/export", headers: { host: "localhost" } });
    expect(exported.statusCode).toBe(200);
    const lines = gunzipSync(exported.rawPayload).toString("utf8").trim().split("\n");
    expect(JSON.parse(lines[0]!)).toMatchObject({ format: "outpost-embeddings", version: 1, modelId: "test:concepts", dimensions: 4 });
    expect(lines).toHaveLength(4);

    const other = await createTestApp();
    try {
      // Same water passage, different ids; the knots document is absent here.
      other.ctx.services.search.upsert({
        kind: "document",
        entityId: "another-id",
        title: "Field hygiene",
        url: "/library/documents/another-id",
        sections: [{ page: 3, heading: "Safe drinking", text: "Boil it for one minute, or filter and treat it, before drinking." }],
      });
      const imported = await other.app.inject({
        method: "POST",
        url: "/api/semantic/import",
        headers: { host: "localhost", "x-outpost-request": "1", "content-type": "application/gzip" },
        payload: exported.rawPayload,
      });
      expect(imported.statusCode).toBe(200);
      expect(imported.json()).toMatchObject({ modelId: "test:concepts", vectorsInFile: 3, passagesUpdated: 1, vectorsWithoutPassage: 2 });
      // The receiving installation can search by meaning once it has a provider for queries.
      other.ctx.services.semantic.overrideProvider(conceptProvider());
      const { body } = await other.api("GET", "/api/search?q=thirst&mode=semantic");
      expect(body.results[0].entityId).toBe("another-id");
    } finally {
      await other.close();
    }
  });

  it("refuses vectors for a model it holds already at another size, and keeps the ones it has", async () => {
    await buildIndex();
    const before = app.ctx.services.semantic.index.count("test:concepts");
    const header = {
      format: "outpost-embeddings",
      version: 1,
      modelId: "test:concepts",
      provider: "test",
      model: "concepts",
      dimensions: 8,
    };
    const vector = Buffer.from(new Float32Array(8).fill(0.5).buffer).toString("base64");
    const response = await app.app.inject({
      method: "POST",
      url: "/api/semantic/import",
      headers: { host: "localhost", "x-outpost-request": "1", "content-type": "application/gzip" },
      payload: gzipSync(`${JSON.stringify(header)}\n${JSON.stringify({ h: "x", v: vector })}\n`),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toMatch(/8 numbers.*4/);
    expect(app.ctx.services.semantic.index.count("test:concepts")).toBe(before);
    const { body } = await app.api("GET", "/api/search?q=thirst&mode=semantic");
    expect(body.results.length).toBeGreaterThan(0);
  });

  it("takes a raw file body on the import route only", async () => {
    const response = await app.app.inject({
      method: "PATCH",
      url: "/api/settings",
      headers: { host: "localhost", "x-outpost-request": "1", "content-type": "application/octet-stream" },
      payload: Buffer.from("{}"),
    });
    expect(response.statusCode).toBe(415);
  });

  it("rejects an import that is not an embeddings export", async () => {
    const response = await app.app.inject({
      method: "POST",
      url: "/api/semantic/import",
      headers: { host: "localhost", "x-outpost-request": "1", "content-type": "application/gzip" },
      payload: Buffer.from("not gzip at all"),
    });
    expect(response.statusCode).toBe(400);
  });

  it("stops reading a line far longer than any an export holds, instead of keeping all of it in memory", async () => {
    // 64 MB of one character, which gzip packs into a few kilobytes: a small upload that would unpack into one huge line.
    const payload = gzipSync(Buffer.alloc(64 * 1024 * 1024, 0x61));
    const response = await app.app.inject({
      method: "POST",
      url: "/api/semantic/import",
      headers: { host: "localhost", "x-outpost-request": "1", "content-type": "application/gzip" },
      payload,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toMatch(/longer than any/);
  });

  it("still offers the word put right when only meaning found anything, and lists those below what the words find", async () => {
    const { search } = app.ctx.services;
    for (let index = 0; index < 6; index += 1) {
      search.upsert({
        kind: "note",
        entityId: `n-water-${index}`,
        title: `Drinking ${index}`,
        url: `/notes/n-water-${index}`,
        sections: [{ text: `Purify it by boiling for a minute, batch ${index}.` }],
      });
    }
    await buildIndex();
    // "purifiy" and "water" are in no passage; meaning finds the boiling notes anyway, and says how.
    const { body } = await app.api("GET", "/api/search?q=purifiy%20water");
    expect(body.mode).toBe("hybrid");
    expect(body.results.length).toBeGreaterThanOrEqual(5);
    expect(body.results.every((result: { why: string }) => result.why === "Similar in meaning")).toBe(true);
    expect(body.didYouMean?.query).toBe("purify water");
    // Asked rightly, the words find them, and a result by meaning alone comes after all of them.
    const right = (await app.api("GET", "/api/search?q=purify")).body;
    expect(right.didYouMean).toBeNull();
    const firstByMeaningAlone = right.results.findIndex((result: { sources: string[] }) => !result.sources.includes("keyword"));
    const lastByWords = right.results.findLastIndex((result: { sources: string[] }) => result.sources.includes("keyword"));
    expect(lastByWords).toBeGreaterThanOrEqual(5);
    if (firstByMeaningAlone !== -1) expect(firstByMeaningAlone).toBeGreaterThan(lastByWords);
  });

  it("explains what is missing when no provider is configured", async () => {
    app.ctx.services.semantic.overrideProvider(undefined);
    expect((await app.api("POST", "/api/semantic/index")).status).toBe(409);
    const status = (await app.api("GET", "/api/semantic/status")).body;
    expect(status.ready).toBe(false);
  });
});

describe("retrieval for future question answering", () => {
  let app: TestApp;
  beforeEach(async () => {
    app = await createTestApp();
    app.ctx.services.search.upsert({
      kind: "document",
      entityId: "d1",
      title: "Home canning guide",
      url: "/library/documents/d1",
      collection: "Food preservation",
      sourcePath: "documents/d1/canning.pdf",
      sections: [
        {
          page: 12,
          heading: "Processing times",
          text: "Process pint jars of tomatoes in a boiling-water canner for 40 minutes at sea level.",
        },
        { page: 13, heading: "Altitude", text: "Add 5 minutes of processing time above 1,000 feet." },
      ],
    });
    app.ctx.services.search.upsert({
      kind: "note",
      entityId: "n1",
      title: "Allotment diary",
      url: "/notes/n1",
      sections: [{ text: "Tomatoes ripened late this year." }],
    });
  });
  afterEach(() => app.close());

  it("returns passages with the provenance needed to cite them", async () => {
    const { body } = await app.api("POST", "/api/retrieval/passages", { query: "tomatoes processing" });
    const passage = body.passages.find((item: { entityId: string }) => item.entityId === "d1");
    expect(passage).toMatchObject({
      kind: "document",
      title: "Home canning guide",
      collection: "Food preservation",
      sourcePath: "documents/d1/canning.pdf",
      page: 12,
      heading: "Processing times",
      url: "/library/documents/d1?page=12",
      indexVersion: 1,
      retrievedBy: ["keyword"],
    });
    expect(passage.text).toContain("40 minutes");
    expect(passage.contentHash).toMatch(/^[0-9a-f]{32}$/);
    expect(typeof passage.chunkId).toBe("number");
    expect(passage.charEnd).toBeGreaterThan(passage.charStart);
  });

  it("assembles numbered context with exact quotes and flags safety-critical sources", async () => {
    const { body } = await app.api("POST", "/api/retrieval/context", { query: "tomatoes" });
    expect(body.safetyCritical).toBe(true);
    expect(body.citations.length).toBeGreaterThanOrEqual(2);
    expect(body.citations[0].marker).toBe(1);
    for (const citation of body.citations) expect(body.text).toContain(`[${citation.marker}] `);
    const canning = body.citations.find((citation: { entityId: string }) => citation.entityId === "d1");
    expect(body.text).toContain(canning.quote);
  });

  it("respects the context budget", async () => {
    const { body } = await app.api("POST", "/api/retrieval/context", { query: "tomatoes", maxChars: 200, limit: 1 });
    expect(body.citations).toHaveLength(1);
  });

  it("detects citation markers that point at no source", () => {
    const citations = [{ marker: 1 }, { marker: 2 }] as never;
    expect(checkCitations("Process for 40 minutes [1]. Add salt [3].", citations)).toEqual({ used: [1], unsupported: [3] });
  });
});
