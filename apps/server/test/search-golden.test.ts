/**
 * Search, exactly as it is: every result, its place, its score, its reason and its snippets, for a fixed set of
 * searches over the evaluation set's fixture library (scripts/search-eval/library.mjs) and the recorded answers of
 * its reference collections, compared with what was written down in fixtures/search/golden.json.
 *
 * The other search tests say what must be true of a ranking ("the first aid manual is in the first three"); this one
 * says nothing may move. It is the net under changes that are meant to change nothing (a faster way to fetch
 * snippets, code moved between files): written and passing before such a change, and passing unchanged after it.
 *
 * Four parts:
 *  - words alone, Outpost's own results (`reference=later`): every question of the evaluation sets, with the ones
 *    asking what to do about an injury (search/instructions.ts, intent.ts), and the other ways of asking (a later
 *    page, kinds, a tag, as typed, a word still being typed). A digest of each whole answer, and its order in words
 *    so that a difference can be read; some answers written out in full;
 *  - passages for Answers (`/api/retrieval/passages`), by words;
 *  - the reference collections' articles with them (`reference=include`);
 *  - search by meaning on, when the built-in model's files are here (the `model` gate): order and snippets exactly,
 *    scores to two places, since they come from a model's arithmetic.
 *
 * A ranking changed on purpose changes this file's answers too. Look at what moved first (the failure shows the
 * order before and after), then write them down again and commit the file with the change:
 *
 *   SEARCH_GOLDEN_WRITE=1 pnpm exec vitest run test/search-golden.test.ts
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error: a plain JavaScript module shared with scripts/search-eval.mjs
import { library } from "../../../scripts/search-eval/library.mjs";
// @ts-expect-error: as above
import { loadQueries } from "../../../scripts/search-eval/metrics.mjs";
import { eachPassagePlan } from "../src/modules/search/keyword.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { modelGate } from "./model-gate.ts";
import { type SlowKiwix, startSlowKiwix, uuidFor, writeArchives } from "./slow-kiwix.ts";

const GOLDEN = fileURLToPath(new URL("./fixtures/search/golden.json", import.meta.url));
const WRITE = process.env.SEARCH_GOLDEN_WRITE === "1";

interface Recorded {
  collections: Array<{
    title: string;
    description: string | null;
    category: string | null;
    tags: string | null;
    language: string | null;
    hits: Array<{ title: string; path: string; snippet: string }>;
  }>;
}
interface Segment {
  text: string;
  hit: boolean;
}
interface Result {
  kind: string;
  entityId: string;
  title: string;
  titleSegments: Segment[];
  collection: string | null;
  url: string;
  score: number;
  why?: string;
  passages: Array<{ chunkId?: number; segments: Segment[]; page?: number | null; heading?: string | null }>;
  sources: string[];
}
type Body = Record<string, unknown> & { results: Result[] };
type Golden = Record<string, Record<string, unknown>>;

const recorded = JSON.parse(readFileSync(new URL("../../../scripts/search-eval/reference.json", import.meta.url), "utf8")) as Recorded;
const questions = (file: string): string[] =>
  (loadQueries(file) as Array<string | { q: string }>).map((query) => (typeof query === "string" ? query : query.q));

/** Every question of the evaluation sets, once each, in the order of the files. */
const EVERY = [
  ...new Set(["queries.json", "what-to-do.json", "held-out.json", "owner-29-nov.json", "nonsense.json", "blind-c.json"].flatMap(questions)),
];
const WHAT_TO_DO = questions("what-to-do.json");

/** Answers written out in full, so that a difference in a snippet can be read, not only seen to exist. */
const IN_FULL = [
  "water",
  "car battery flat",
  "How to change car battery",
  "tyre pressure",
  "purifiy water",
  "power cut",
  "rescue breaths for a child",
  "can I take paracetamol and ibuprofen together",
  "bleeding wont stop",
  "treat a burn",
  "batt",
  "wat",
  "sand water filter",
  "kid has the runs",
  "sharpen an axe",
  '"car battery" -radio',
  ...WHAT_TO_DO,
];

/** Other ways of asking: a later page, kinds, a tag, the words as typed, words alone, a word still being typed. */
const VARIANTS = [
  "q=water&limit=20&offset=20",
  "q=water&limit=5&offset=40",
  "q=water&limit=100",
  "q=water&kinds=note",
  "q=water&kinds=document,note&limit=7",
  "q=battery&kinds=document",
  "q=car%20battery&mode=keyword",
  "q=tyre%20pressure&exact=1",
  "q=burns&exact=1",
  "q=what%20to%20do%20for%20a%20burn&limit=3",
  "q=what%20to%20do%20for%20a%20burn&kinds=document",
  "q=how%20to%20stop%20severe%20bleeding&limit=20&offset=2",
  "q=b",
  "q=ba",
  "q=bat",
  "q=batt",
  "q=batte",
  "q=batter",
  "q=battery",
  "q=car%20b",
  "q=car%20batt",
  "q=first%20aid%20k",
  "q=wate&limit=50",
  "q=water%20filt",
  "q=",
  "q=the",
  "q=-water",
  "q=%22rescue%20breaths%22",
  "q=water%20-filter",
  "q=caf%C3%A9",
  "q=water&tag=garden",
  "q=barrel&tag=rain%20water",
  "q=barrel",
  "q=cabin%20water%20barrel",
];

/** The questions asked with the reference collections' articles among the answers. */
const WITH_REFERENCE = [
  "water",
  "purify water",
  "car battery flat",
  "How to change car battery",
  "tyre pressure",
  "power cut",
  "what to do for a burn",
  "treat a burn",
  "bitten by a snake",
  "someone is choking",
  "how to treat hypothermia",
  "can I take paracetamol and ibuprofen together",
  "bleeding wont stop",
  "rescue breaths for a child",
  "bowline",
  "how to pick a lock",
  "purifiy water",
  "asdfghjkl",
];

/** The questions asked with search by meaning on. */
const WITH_MEANING = [
  "water",
  "car battery flat",
  "car won't start",
  "How to change car battery",
  "rescue breaths for a child",
  "making water safe to drink",
  "lights went out",
  "keeping warm without electricity",
  "what to do for a burn",
  "bitten by a snake",
  "someone is choking",
  "broken arm what do I do",
  "how to treat hypothermia",
  "kid has the runs",
  "tyre pressure",
  "bleeding wont stop",
  "asdfghjkl",
  "qwertyuiop zxcvbnm",
];

/** The same thing whatever order its keys were set in. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}
const marked = (segments: Segment[]) => segments.map((segment) => (segment.hit ? `[${segment.text}]` : segment.text)).join("");
/**
 * A reference collection's id is made anew on every import, and its articles' ids and addresses hold it: the
 * collection and its articles are named by their titles.
 */
const madeOnImport = (result: Result) => result.kind === "reference" || result.kind === "collection";
const nameOf = (result: Result) =>
  madeOnImport(result) ? `${result.kind}:${result.collection ?? ""}:${result.title}` : `${result.kind}:${result.entityId}`;
/** The answer without how long it took, and without ids made anew on every import. */
function settled(body: Body): Body {
  const { tookMs: _tookMs, ...rest } = body;
  return {
    ...rest,
    results: body.results.map((result) => (madeOnImport(result) ? { ...result, entityId: "", url: "" } : result)),
  };
}
const digestOf = (body: Body) =>
  createHash("sha256")
    .update(JSON.stringify(canonical(settled(body))))
    .digest("hex")
    .slice(0, 16);
/** One line a result: its place is its line. Score, what it is, why, then each passage shown. */
const lines = (body: Body, withScore = true) =>
  body.results.map((result) =>
    [
      ...(withScore ? [result.score.toFixed(3)] : []),
      nameOf(result),
      result.sources.join("+"),
      result.why ?? "",
      marked(result.titleSegments),
      ...result.passages.map((passage) => `${passage.page ?? ""}|${passage.heading ?? ""}|${marked(passage.segments)}`),
    ].join(" ¦ "),
  );
/** Everything about the answer that is not a result. */
function about(body: Body): Record<string, unknown> {
  const { results: _results, ...rest } = settled(body);
  return rest;
}

describe("search, exactly as written down", () => {
  let app: TestApp;
  let kiwix: SlowKiwix;
  const golden: Golden = existsSync(GOLDEN) ? (JSON.parse(readFileSync(GOLDEN, "utf8")) as Golden) : {};
  const written: Golden = {};
  const search = async (query: string): Promise<Body> => {
    const { status, body } = await app.api<Body>("GET", `/api/search?${query}`);
    expect(status, query).toBe(200);
    return body;
  };
  /** Compares one part with what was written down, a question at a time so that a failure names it. */
  const same = (part: string, actual: Record<string, unknown>) => {
    written[part] = actual;
    if (WRITE) return;
    const expected = golden[part];
    expect(expected, `${part} is not in ${GOLDEN}: write it with SEARCH_GOLDEN_WRITE=1`).toBeDefined();
    expect(Object.keys(actual), part).toEqual(Object.keys(expected!));
    for (const [key, value] of Object.entries(actual)) expect(value, `${part}: ${key}`).toEqual(expected![key]);
  };

  beforeAll(async () => {
    const books = recorded.collections.map((collection, index) => ({
      uuid: uuidFor(index + 1),
      name: `recorded-${String(index + 1).padStart(2, "0")}`,
      title: collection.title,
      delayMs: 0,
      articles: [],
      hits: collection.hits,
    }));
    kiwix = await startSlowKiwix({ books, threads: 8 });
    app = await createTestApp({ OUTPOST_KIWIX_URL: kiwix.url });
    const location = app.ctx.services.storage.getDefault();
    const { collections } = app.ctx.services;
    for (const [index, relPath] of writeArchives(location.path, books).entries()) {
      const { body } = await app.api("POST", "/api/kiwix/import", { locationId: location.id, relPath, title: books[index]!.title });
      const aboutIt = recorded.collections[index]!;
      const row = collections.get(body.collection.id)!;
      collections.update(row.id, {
        description: aboutIt.description,
        category: aboutIt.category,
        meta: {
          ...row.meta,
          kiwix: { ...(row.meta.kiwix ?? {}), tags: aboutIt.tags ?? undefined, language: aboutIt.language ?? undefined },
        },
      });
    }
    for (const entity of library()) app.ctx.services.search.upsert(entity);
    // Two things the fixture library has none of: a tagged page, and a page of another household, which must be
    // neither found nor counted.
    app.ctx.services.search.upsert({
      kind: "note",
      entityId: "golden-rain-barrel",
      title: "Rain barrel upkeep",
      url: "/notes/golden-rain-barrel",
      sections: [{ text: "Clean the rain barrel filter each spring and check the water level after a storm." }],
      tags: ["garden", "rain water"],
    });
    app.ctx.services.search.upsert({
      kind: "note",
      entityId: "golden-other-household",
      title: "Water at the cabin",
      url: "/notes/golden-other-household",
      sections: [{ text: "The cabin's water barrel holds 200 litres. Boil water from the barrel before drinking it." }],
      household: "another-household",
    });
  }, 120_000);

  afterAll(async () => {
    if (WRITE) {
      // Parts not run this time (search by meaning, without the model) keep what was written before.
      mkdirSync(fileURLToPath(new URL("./fixtures/search/", import.meta.url)), { recursive: true });
      writeFileSync(GOLDEN, `${JSON.stringify({ ...golden, ...written }, null, 1)}\n`);
    }
    await app?.close();
    await kiwix?.close();
  });

  it("gives the same results in the same order with the same snippets for every question of the evaluation sets", async () => {
    expect(EVERY.length).toBeGreaterThan(280);
    const actual: Record<string, unknown> = {};
    for (const q of EVERY) {
      const body = await search(`q=${encodeURIComponent(q)}&limit=20&reference=later`);
      actual[q] = { digest: digestOf(body), order: body.results.map((result) => `${result.score.toFixed(3)} ${nameOf(result)}`) };
    }
    same("every question, words alone", actual);
  }, 120_000);

  it("gives the same answer in full, snippets and reasons too, for the searches that show each rule", async () => {
    const actual: Record<string, unknown> = {};
    for (const q of IN_FULL) {
      const body = await search(`q=${encodeURIComponent(q)}&limit=20&reference=later`);
      actual[q] = { digest: digestOf(body), about: about(body), results: lines(body) };
    }
    same("in full, words alone", actual);
    // The questions asking what to do are read so, and show a passage that says what to do: the path is taken.
    const burn = written["in full, words alone"]!["what to do for a burn"] as { results: string[] };
    expect(burn.results.join("\n")).toContain("favoured: first aid source");
  }, 60_000);

  it("gives the same answer for a later page, kinds, a tag, the words as typed and a word still being typed", async () => {
    const actual: Record<string, unknown> = {};
    for (const query of VARIANTS) {
      const body = await search(`${query}&reference=later`);
      actual[query] = { digest: digestOf(body), about: about(body), results: lines(body) };
    }
    same("other ways of asking", actual);
  }, 60_000);

  it("fetches the snippets of the passages shown passage by passage, never by reading every passage the words match", () => {
    // The full-text index inside the list of passages, found by `rowid` and the words together (keyword.ts `EACH_PASSAGE`).
    const plan = eachPassagePlan(app.ctx.sqlite);
    expect(plan).toHaveLength(2);
    expect(plan[0]).toMatch(/^SCAN wanted VIRTUAL TABLE/);
    expect(plan[1]).toMatch(/^SCAN f VIRTUAL TABLE INDEX 0:=M\d+$/);
  });

  it("gives Answers the same passages, by words", async () => {
    const actual: Record<string, unknown> = {};
    for (const q of ["how do I make water safe to drink", "car battery flat", "what to do for a burn", "kid has the runs", "zzzz"]) {
      for (const limit of [4, 12]) {
        const { status, body } = await app.api("POST", "/api/retrieval/passages", { query: q, mode: "keyword", limit });
        expect(status, q).toBe(200);
        actual[`${q} (${limit})`] = canonical(body);
      }
    }
    same("passages for Answers, by words", actual);
  }, 60_000);

  it("gives the same results with the reference collections' articles among them", async () => {
    const actual: Record<string, unknown> = {};
    for (const q of WITH_REFERENCE) {
      const body = await search(`q=${encodeURIComponent(q)}&limit=20`);
      actual[q] = { about: about(body), results: lines(body) };
    }
    same("with reference collections", actual);
    const articles = Object.values(actual).flatMap((entry) =>
      (entry as { results: string[] }).results.filter((line) => line.includes("reference:")),
    );
    expect(articles.length).toBeGreaterThan(20);
  }, 120_000);

  modelGate.describe("with search by meaning on", () => {
    // biome-ignore lint/suspicious/noDuplicateTestHooks: a hook of its own, with the time building the index takes
    beforeAll(async () => {
      await app.api("PATCH", "/api/settings", { "search.semantic.enabled": true });
      await app.ctx.services.semantic.settled();
      await app.ctx.jobs.whenIdle(150_000);
      const built = app.ctx.jobs.list({ types: ["semantic.index"] });
      expect(built.length).toBeGreaterThan(0);
      expect(built.filter((job) => job.state !== "succeeded").map((job) => `${job.state}: ${job.error ?? ""}`)).toEqual([]);
    }, 200_000);

    it("gives the same results in the same order with the same snippets, by words and meaning together and by meaning alone", async () => {
      const order: Record<string, unknown> = {};
      const scores: Record<string, number[]> = {};
      for (const query of [
        ...WITH_MEANING.map((q) => `q=${encodeURIComponent(q)}&limit=20`),
        ...WITH_MEANING.slice(0, 8).map((q) => `q=${encodeURIComponent(q)}&limit=10&mode=semantic`),
        "q=car%20won%27t%20start&limit=10&loose=1",
      ]) {
        const body = await search(`${query}&reference=later`);
        order[query] = { about: about(body), results: lines(body, false) };
        scores[query] = body.results.map((result) => result.score);
      }
      written["with search by meaning: scores"] = scores;
      same("with search by meaning", order);
      if (WRITE) return;
      const expected = golden["with search by meaning: scores"] as Record<string, number[]>;
      for (const [query, list] of Object.entries(scores)) {
        expect(list.length, query).toBe(expected[query]!.length);
        list.forEach((score, index) => {
          expect(Math.abs(score - expected[query]![index]!), `${query}: result ${index + 1}`).toBeLessThanOrEqual(0.005);
        });
      }
      const byMeaning = Object.values(order).flatMap((entry) =>
        (entry as { results: string[] }).results.filter((line) => line.includes("semantic")),
      );
      expect(byMeaning.length).toBeGreaterThan(20);
    }, 120_000);
  });
});
