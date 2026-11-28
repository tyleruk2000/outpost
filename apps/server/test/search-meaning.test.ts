/** How meaning is put on the one scale of the results list (service.ts, `blendMeaning`). */
import { afterEach, describe, expect, it } from "vitest";
import {
  besideWordsFor,
  blendMeaning,
  MEANING_CEILING,
  MEANING_LIFT,
  meaningScore,
  resultKey,
  SAME_MEANING,
  type SearchResult,
} from "../src/modules/search/service.ts";
import { BUILT_IN_MODEL_ID } from "../src/modules/semantic/built-in-model.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const result = (entityId: string, score: number, sources = ["keyword"], why = "All 3 words"): SearchResult => ({
  kind: "note",
  entityId,
  title: entityId,
  titleSegments: [{ text: entityId, hit: false }],
  subtitle: null,
  collection: null,
  url: `/notes/${entityId}`,
  tags: [],
  score,
  why,
  passages: [],
  sources,
});
/** A result found by meaning: its score is the similarity of its nearest passage. */
const near = (entityId: string, similarity: number) => result(entityId, similarity, ["semantic"], "");
const weights = { keywordWeight: 1, semanticWeight: 1 };
const held = (everyWord: string[], trusted: string[] = []) => ({
  everyWord: new Set(everyWord.map((id) => resultKey({ kind: "note", entityId: id }))),
  trusted: new Set(trusted.map((id) => resultKey({ kind: "note", entityId: id }))),
});

describe("meaning in the list of results", () => {
  it("lifts a result the words found by half of how much nearer in meaning it is than the typical one found both ways", () => {
    const [both, less] = blendMeaning([result("a", 0.6), result("b", 0.5)], [near("a", 0.7), near("b", 0.4)], weights, held(["a", "b"]));
    const typical = (meaningScore(0.7) + meaningScore(0.4)) / 2;
    expect(both!.score).toBeCloseTo(1 - 0.4 * (1 - (MEANING_CEILING - typical) * MEANING_LIFT), 3);
    expect(both!.why).toBe("All 3 words, and by meaning");
    expect(both!.sources).toEqual(["keyword", "semantic"]);
    // Less near than the typical one: its words' score, never less.
    expect(less!.score).toBe(0.5);
  });

  // outpost-0vri.17: a reference article has no vector, so meaning can never lift it. Lifted by its meaning alone,
  // whatever it was, the library's own results rose above better reference articles ("Generator manual" above
  // articles on power cuts): meaning orders what it can see among itself, and leaves the rest where the words put them.
  it("does not lift the library's own results above reference articles for being found by meaning at all", () => {
    const article = { ...result("article", 0.62), kind: "reference" };
    const list = blendMeaning(
      [article, result("own", 0.6), result("other", 0.55)],
      [near("own", 0.5), near("other", 0.5)],
      weights,
      held(["own", "other"]),
    );
    expect(list.map((item) => item.entityId)).toEqual(["article", "own", "other"]);
    const [first] = blendMeaning([article, result("own", 0.6)], [near("own", 0.7)], weights, held(["own"]));
    expect(first!.entityId).toBe("article");
  });

  it("never puts a result found by meaning alone above one holding every word, and says what it is", () => {
    // Close in meaning (it would score 0.6) against a result holding every word that scores only 0.45.
    const list = blendMeaning(
      [result("words", 0.45), result("some", 0.3, ["keyword"], "2 of 3 words")],
      [near("meaning", 0.9)],
      weights,
      held(["words"]),
    );
    expect(list.map((item) => item.entityId)).toEqual(["words", "meaning", "some"]);
    expect(list[1]).toMatchObject({ why: "Similar in meaning" });
    expect(list[1]!.score).toBeLessThan(0.45);
  });

  it("fills the list by meaning when the words find nothing, but not with what is far behind the nearest", () => {
    const list = blendMeaning([], [near("close", 0.62), near("also", 0.5), near("far", 0.41)], weights);
    expect(list.map((item) => [item.entityId, item.score])).toEqual([
      ["close", Math.round(meaningScore(0.62) * 1000) / 1000],
      ["also", Math.round(meaningScore(0.5) * 1000) / 1000],
    ]);
  });

  it("asks more of meaning alone when the words back nothing it finds: nonsense with a real word in it finds nothing", () => {
    const alone = (list: SearchResult[]) => list.filter((item) => item.why === "Similar in meaning").map((item) => item.entityId);
    // "skibidi toilet": the words find a page holding "toilet", not every word; the nearest in meaning are only a little near.
    const toilet = result("toilet", 0.4, ["keyword"], "1 of 2 words");
    expect(alone(blendMeaning([toilet], [near("a", 0.43), near("b", 0.4), near("toilet", 0.38)], weights, held([])))).toEqual([]);
    // A word mistyped: nothing holds every word, and what is near in meaning is plainly near.
    expect(alone(blendMeaning([], [near("purify", 0.62), near("boil", 0.57), near("far", 0.45)], weights))).toEqual(["purify", "boil"]);
    // A result holding every word, near in meaning itself: the words back what meaning finds, and the usual floor holds.
    const backed = blendMeaning([result("words", 0.8)], [near("words", 0.6), near("other", 0.45)], weights, held(["words"]));
    expect(alone(backed)).toEqual(["other"]);
    // A result holding every word that meaning finds far: it backs nothing.
    const unbacked = blendMeaning([result("words", 0.8)], [near("x", 0.55), near("y", 0.45), near("words", 0.2)], weights, held(["words"]));
    expect(alone(unbacked)).toEqual(["x"]);
  });

  it("asks for the floor measured for the model in use, and for none from a model it was not measured for", () => {
    expect(besideWordsFor(BUILT_IN_MODEL_ID).unanchored).toBe(0.46);
    const unmeasured: string[] = [];
    expect(besideWordsFor("ollama:nomic-embed-text", (id) => unmeasured.push(id)).unanchored).toBe(0);
    expect(unmeasured).toEqual(["ollama:nomic-embed-text"]);
  });

  it("does not lift a result the words put down as another sense of the question's word", () => {
    // "How to use a generator safely": the signal generator's page is near in meaning, in the wrong sense.
    const manual = result("manual", 0.6);
    const signal = { ...result("signal", 0.55), why: "All 3 words; another meaning of “generator”" };
    const list = blendMeaning([manual, signal], [near("manual", 0.5), near("signal", 0.9)], weights, {
      ...held(["manual", "signal"]),
      otherSense: new Set([resultKey(signal)]),
    });
    expect(list.map((item) => item.entityId)).toEqual(["manual", "signal"]);
    expect(list[1]!.score).toBe(0.55);
  });

  it("puts a trusted source holding every word that means the same first, and only then", () => {
    // The forum post's title is the question; the first aid manual's page says the same thing.
    const forum = result("forum", 0.95, ["keyword"], "All 3 words in the title");
    const manual = result("manual", 0.75, ["keyword"], "All 3 words, close together; favoured: first aid source");
    const list = blendMeaning(
      [forum, manual],
      [near("forum", 0.75), near("manual", SAME_MEANING + 0.05)],
      weights,
      held(["forum", "manual"], ["manual"]),
    );
    expect(list.map((item) => item.entityId)).toEqual(["manual", "forum"]);
    expect(list[0]!.why).toBe("All 3 words, close together; favoured: first aid source, and means the same");
    // Not near enough in meaning, or not holding every word: the order is the scores'.
    const loose = blendMeaning(
      [forum, manual],
      [near("forum", 0.75), near("manual", SAME_MEANING - 0.05)],
      weights,
      held(["forum", "manual"], ["manual"]),
    );
    expect(loose.map((item) => item.entityId)).toEqual(["forum", "manual"]);
    const partly = blendMeaning([forum, manual], [near("forum", 0.75), near("manual", 0.7)], weights, held(["forum"], ["manual"]));
    expect(partly.map((item) => item.entityId)).toEqual(["forum", "manual"]);
  });
});

describe("meaning across pages of results", () => {
  let app: TestApp | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  // What meaning lifts from (`typicalMeaning`) is worked out from the same results whatever page is asked for: from
  // the page alone, the second page had another typical result, so the first page's order changed with it and a
  // result could be on two pages or on none.
  it("lists the same results in the same order, page by page or all at once", async () => {
    // Pages of a few words each, made the same way every time (a seeded generator), as did go wrong: with two pages
    // of five, two results changed places between the pages and the list of ten, and in another such library one
    // result of the ten was on neither page.
    for (const trial of [3, 14]) {
      let seed = trial * 7919;
      const next = (below: number) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return (seed >>> 8) % below;
      };
      const words = ["kettle", "stove", "boil", "water", "tea", "pan", "fire", "camp", "fuel", "cup", "lid", "handle", "shed", "gas"];
      app = await createTestApp();
      for (let index = 0; index < 16; index += 1) {
        const text = Array.from({ length: 3 + next(10) }, () => words[next(words.length)]).join(" ");
        const title = Array.from({ length: 1 + next(3) }, () => words[next(words.length)]).join(" ");
        app.ctx.services.search.upsert({
          kind: "note",
          entityId: `n${index}`,
          title,
          url: `/notes/n${index}`,
          sections: [{ text: `kettle ${text}` }],
        });
      }
      await app.api("PATCH", "/api/settings", { "search.semantic.enabled": true, "search.semantic.provider": "demo" });
      expect((await app.api("POST", "/api/semantic/index")).status).toBe(200);
      await app.ctx.jobs.whenIdle();
      const page = async (extra: string) => {
        const { body } = await app!.api("GET", `/api/search?q=kettle+stove+boil&reference=later${extra}`);
        expect(body.mode).toBe("hybrid");
        return (body.results as Array<{ entityId: string }>).map((result) => result.entityId);
      };
      const all = await page("&limit=10");
      expect(all.length, `trial ${trial}`).toBeGreaterThan(3);
      expect([...(await page("&limit=5")), ...(await page("&limit=5&offset=5"))], `trial ${trial}`).toEqual(all);
      expect(await page("&limit=3"), `trial ${trial}`).toEqual(all.slice(0, 3));
      await app.close();
      app = undefined;
    }
  });
});
