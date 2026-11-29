/**
 * The search evaluation set (scripts/search-eval) against its fixture library and the
 * recorded answers of 37 reference collections. Writes the tables to the file named by
 * SEARCH_EVAL_OUT: the whole search, the same with search by meaning on (when the built-in
 * model's files are here), and the reference collections on their own as the search screen
 * gets them. Fails if the measures fall below what they are.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error: a plain JavaScript module shared with scripts/search-eval.mjs
import { library } from "../../../scripts/search-eval/library.mjs";
// @ts-expect-error: as above
import * as metrics from "../../../scripts/search-eval/metrics.mjs";
// @ts-expect-error: as above
import { formatReference, measureReference, readReference, summariseReference } from "../../../scripts/search-eval/reference-stream.mjs";
import { builtInInstallation, defaultModelDir } from "../src/modules/semantic/built-in-model.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { type SlowKiwix, startSlowKiwix, uuidFor, writeArchives } from "./slow-kiwix.ts";

interface Query {
  q: string;
  grades: Record<string, number>;
  pi: string[];
  sets?: string[];
  nonsense?: boolean;
}
interface Row {
  q: string;
  grades: number[];
  ideal: number[];
  expects: boolean;
  count: number;
  ms: number;
  titles: string[];
  sets: string[];
  /** Results found by meaning alone ("Similar in meaning"). */
  byMeaningAlone: number;
  /** The grades of the fixture library's own items alone, in order, and their ideal: search without the reference collections. */
  own: { grades: number[]; ideal: number[] };
}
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

const recorded = JSON.parse(readFileSync(new URL("../../../scripts/search-eval/reference.json", import.meta.url), "utf8")) as Recorded;
const asResult = (hit: { title: string; snippet: string }) => ({ title: hit.title, passages: [{ segments: [{ text: hit.snippet }] }] });
/** Library items by their grades; reference articles by the patterns, since their ids are made on import. */
const grade = (query: Query, result: { kind: string }) =>
  result.kind === "reference" ? gradeByPattern(query, result) : gradeById(query, result);

const { formatSummary, formatTable, foundByWords, gradeById, gradeByPattern, loadQueries, summarise } = metrics;
/** The first household questions, and the everyday searches tried on a Raspberry Pi (queries.json `sets`). */
const household = (rows: Row[]) => rows.filter((row) => !row.sets.length || row.sets.includes("household"));
const everyday = (rows: Row[]) => rows.filter((row) => row.sets.includes("everyday"));
/** What five people asked in the persona tests of 24 November 2026, keyboard-mashing included. */
const persona = (rows: Row[]) => rows.filter((row) => row.sets.includes("persona"));
/**
 * The first held-out set, moved into queries.json on 28 November 2026 (set "held-out-28-nov"): reported on its own, and
 * left out of what the measures below were set on, the 104 questions before it.
 */
const firstHeldOut = (rows: Row[]) => rows.filter((row) => row.sets.includes("held-out-28-nov"));
/**
 * Eight questions of the blind held-out set, retired into queries.json on 28 November 2026 (set "retired-blind-28-nov")
 * because they were looked at one by one while working on outpost-0vri.18: reported on their own, and, as the first
 * held-out set, left out of what the measures below were set on.
 */
const retired = (rows: Row[]) => rows.filter((row) => row.sets.includes("retired-blind-28-nov"));
const NOT_TUNED = ["held-out-28-nov", "retired-blind-28-nov"];
const tuned = (rows: Row[]) => rows.filter((row) => !row.sets.some((set) => NOT_TUNED.includes(set)));
const blind = (rows: Row[], set: string) => rows.filter((row) => row.sets.includes(set));
/**
 * Development questions written on 29 November 2026 for the kinds of failure the owner's blind set showed (queries.json
 * set "dev-29-nov"), without seeing its questions: tuned on, and reported apart from the questions before them, so that
 * a gain on these alone shows. The measures asserted below were set on the questions before them.
 */
const DEV = "dev-29-nov";
const before29 = (rows: Row[]) => tuned(rows).filter((row) => !row.sets.includes(DEV));
const dev = (rows: Row[]) => rows.filter((row) => row.sets.includes(DEV));
/**
 * The library's own items alone, graded against their own grades: the reference collections were recorded for the
 * main set's questions, so beside other questions they hold little to find, and the gap between sets measured on
 * everything is partly theirs. Measured on these, a gap is the ranking's.
 */
const ownOnly = (rows: Row[]) =>
  rows.map((row) => ({
    ...row,
    grades: row.own.grades,
    ideal: row.own.ideal,
    expects: row.own.ideal.length > 0,
    count: row.own.grades.length,
  }));
const modelPresent = builtInInstallation(defaultModelDir()).installed;

describe("search quality on the household evaluation set", () => {
  let app: TestApp;
  let kiwix: SlowKiwix;
  const rows: Row[] = [];
  /** The same searches with search by meaning on, when the built-in model is here. */
  const meaningRows: Row[] = [];
  const keywordAgain: Row[] = [];
  /** scripts/search-eval/nonsense.json, with search by meaning on: 30 strings of nonsense, some of real words. */
  const nonsenseRows: Row[] = [];
  /** scripts/search-eval/held-out.json: questions nobody tuned on, to see whether tuning carries over. */
  const heldOutRows: Row[] = [];
  /** The same with search by meaning on, as a household with the built-in model has it: reported, never a target. */
  const heldOutMeaningRows: Row[] = [];
  /**
   * scripts/search-eval/owner-29-nov.json: the owner's own questions of 29 November 2026, typed as a person types them and
   * graded before any search was run for them. Reported on their own line, never asserted, never tuned against.
   */
  const ownerRows: Row[] = [];
  const ownerMeaningRows: Row[] = [];
  /** SEARCH_EVAL_EXTRA: a file of further questions (as held-out.json is laid out), reported on their own when given. */
  const extraRows: Row[] = [];
  // biome-ignore lint/suspicious/noExplicitAny: rows of a plain JavaScript module
  const referenceRows: any[] = [];
  let evaluate: (into: Row[], queries?: Query[]) => Promise<void>;
  /** Set once the first hook has finished: the passes with search by meaning build on what it set up. */
  let keywordDone = false;

  // Each pass over the questions is a hundred searches, each asking 37 reference collections: some 15 s on a
  // quiet machine, and several times that on one running every other test file too. The keyword passes are
  // set up here and the passes with search by meaning in a hook of their own (below), each with room for a
  // loaded machine: together, in one hook, they took 75 s of its 120 on a quiet one.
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
      // What the archive says it is, as a real library knows it: what reference collections are searched first is chosen by it.
      const about = recorded.collections[index]!;
      const row = collections.get(body.collection.id)!;
      collections.update(row.id, {
        description: about.description,
        category: about.category,
        meta: { ...row.meta, kiwix: { ...(row.meta.kiwix ?? {}), tags: about.tags ?? undefined, language: about.language ?? undefined } },
      });
    }
    for (const entity of library()) app.ctx.services.search.upsert(entity);
    const pool = recorded.collections.flatMap((collection) => collection.hits).map(asResult);
    evaluate = async (into: Row[], queries = loadQueries() as Query[]) => {
      for (const query of queries) {
        const started = performance.now();
        let { body } = await app.api("GET", `/api/search?q=${encodeURIComponent(query.q)}&limit=20`);
        const ms = performance.now() - started;
        // Nothing found by the words and a word offered in its place: a person would take the offer, so that is what is graded.
        const followed = !foundByWords(body.results) && body.didYouMean ? (body.didYouMean.query as string) : null;
        if (followed) ({ body } = await app.api("GET", `/api/search?q=${encodeURIComponent(followed)}&limit=20`));
        const results = body.results as Array<{ kind: string; entityId: string; title: string; sources: string[] }>;
        const ideal = [...Object.values(query.grades), ...pool.map((hit) => gradeByPattern(query, hit))].filter((value) => value > 0);
        into.push({
          q: followed ? `${query.q} → ${followed}` : query.q,
          grades: results.map((result) => grade(query, result)),
          ideal,
          expects: ideal.length > 0,
          count: results.length,
          ms,
          titles: results.map((result) => (result.kind === "reference" ? `[ref] ${result.title}` : result.title)),
          sets: query.sets ?? [],
          byMeaningAlone: results.filter((result) => result.sources.every((source) => source === "semantic")).length,
          own: {
            grades: results.filter((result) => result.kind !== "reference").map((result) => grade(query, result)),
            ideal: Object.values(query.grades).filter((value) => value > 0),
          },
        });
      }
    };
    await evaluate(rows);
    // The held-out questions, nobody tuned on: reported on their own, never a target.
    await evaluate(heldOutRows, loadQueries("held-out.json") as Query[]);
    await evaluate(ownerRows, loadQueries("owner-29-nov.json") as Query[]);
    if (process.env.SEARCH_EVAL_EXTRA) await evaluate(extraRows, JSON.parse(readFileSync(process.env.SEARCH_EVAL_EXTRA, "utf8")).queries);
    // The reference collections on their own, as the search screen asks for them, one search after another.
    const base = await app.app.listen({ port: 0, host: "127.0.0.1" });
    for (const query of loadQueries() as Query[]) {
      // The reference collections were recorded for the first 104 questions only.
      if (query.pi.length === 0 || query.sets?.some((set) => NOT_TUNED.includes(set) || set === DEV)) continue;
      referenceRows.push(measureReference(query, await readReference(base, query.q)));
    }
    keywordDone = true;
  }, 180_000);
  afterAll(async () => {
    // A file, not the console: the test runner keeps a passing test's output to itself.
    if (process.env.SEARCH_EVAL_OUT) {
      const withMeaning = meaningRows.length
        ? `${formatTable(meaningRows)}\n\n${formatSummary("fixture library, keyword again", summarise(tuned(keywordAgain)))}\n${formatSummary("fixture library, with search by meaning", summarise(tuned(meaningRows)))}\n${formatSummary("tuned questions before 29 November, with search by meaning", summarise(before29(meaningRows)))}\n${formatSummary("development questions of 29 November, with search by meaning", summarise(dev(meaningRows)))}\n${formatSummary("development questions of 29 November, with search by meaning, own items alone", summarise(ownOnly(dev(meaningRows))))}\n${formatSummary("fixture library, with search by meaning, household questions", summarise(household(meaningRows)))}\n${formatSummary("fixture library, with search by meaning, everyday searches", summarise(everyday(meaningRows)))}\n${formatSummary("fixture library, with search by meaning, persona questions", summarise(persona(meaningRows)))}\n${formatSummary("held-out questions, with search by meaning", summarise(heldOutMeaningRows))}\n${formatSummary("held-out, blind-b, with search by meaning", summarise(blind(heldOutMeaningRows, "blind-b")))}\n${formatSummary("held-out questions, with search by meaning, the library's own items alone", summarise(ownOnly(heldOutMeaningRows)))}\n${formatSummary("owner-29-nov, with search by meaning (not tuned on)", summarise(ownerMeaningRows))}\n${formatSummary("owner-29-nov, with search by meaning, the library's own items alone", summarise(ownOnly(ownerMeaningRows)))}\nFound by meaning alone for keyboard-mashing: ${persona(
            meaningRows,
          )
            .filter((row) => !row.expects)
            .map((row) => `${row.q} ${row.byMeaningAlone}`)
            .join(", ")}\n\n`
        : "";
      writeFileSync(
        process.env.SEARCH_EVAL_OUT,
        `${formatTable(rows)}\n\n${formatSummary("fixture library", summarise(tuned(rows)))}
${formatSummary("tuned questions before 29 November", summarise(before29(rows)))}
${formatSummary("development questions of 29 November", summarise(dev(rows)))}
${formatSummary("development questions of 29 November, the library's own items alone", summarise(ownOnly(dev(rows))))}
${formatSummary("first held-out set, moved to the main set", summarise(firstHeldOut(rows)))}\n${formatSummary("retired from the blind set on 28 November", summarise(retired(rows)))}\n${formatSummary("fixture library, household questions", summarise(household(rows)))}\n${formatSummary("fixture library, everyday searches", summarise(everyday(rows)))}\n${formatSummary("fixture library, persona questions", summarise(persona(rows)))}\n${formatSummary("held-out questions (not tuned on)", summarise(heldOutRows))}
${formatSummary("held-out, blind-a", summarise(blind(heldOutRows, "blind-a")))}
${formatSummary("held-out, blind-b", summarise(blind(heldOutRows, "blind-b")))}
${formatSummary("owner-29-nov (the owner's questions, not tuned on)", summarise(ownerRows))}
${formatSummary("owner-29-nov, the library's own items alone", summarise(ownOnly(ownerRows)))}\n${extraRows.length ? `${formatSummary("further questions (SEARCH_EVAL_EXTRA)", summarise(extraRows))}\n` : ""}${formatSummary("fixture library, its own items alone", summarise(ownOnly(tuned(rows))))}\n${formatSummary("held-out questions, the library's own items alone", summarise(ownOnly(heldOutRows)))}\n${extraRows.length ? `${formatSummary("further questions, the library's own items alone", summarise(ownOnly(extraRows)))}\n` : ""}\n${formatTable(heldOutRows)}\n\n${formatTable(ownerRows)}\n\n${ownerMeaningRows.length ? `${formatTable(ownerMeaningRows)}\n\n` : ""}${extraRows.length ? `${formatTable(extraRows)}\n\n` : ""}${withMeaning}${formatReference("recorded reference collections", referenceRows)}\n`,
      );
    }
    await app?.close();
    await kiwix?.close();
  });

  it("puts a useful answer in the first three for nearly every question, and finds something for every one", () => {
    const summary = summarise(before29(rows));
    expect(summary.success3).toBeGreaterThanOrEqual(0.95);
    expect(summary.zeroResultRate).toBe(0);
    expect(summarise(household(rows)).ndcg5).toBeGreaterThanOrEqual(0.81);
    // Harder: graded against every article the Pi's 37 collections hold for them, most of which no list can show.
    expect(summarise(everyday(rows)).ndcg5).toBeGreaterThanOrEqual(0.72);
  });

  it("answers the everyday car searches with vehicle sources, not a radio manual that mentions a flat battery", () => {
    for (const q of ["car battery flat", "car battery dead", "car won't start"]) {
      const row = rows.find((candidate) => candidate.q === q)!;
      expect(
        row.grades.slice(0, 3).every((grade) => grade >= 2),
        `${q}: ${row.titles.slice(0, 3).join(" | ")}`,
      ).toBe(true);
      expect(row.titles.slice(0, 5)).not.toContain("Best practices");
    }
  });

  it("puts a useful reference article in the first three for nearly every question, with no list pages", () => {
    const summary = summariseReference(referenceRows);
    expect(summary.success3).toBeGreaterThanOrEqual(0.8);
    expect(
      referenceRows.flatMap((row) => row.titles).filter((title: string) => /questions\/tagged|Highest Voted|Main Page/.test(title)),
    ).toEqual([]);
  });

  it("answers the persona tests' medicine and first aid questions with pages about them", () => {
    const medicine = rows.find((row) => row.q === "can I take paracetamol and ibuprofen together")!;
    // The painkillers' own page and the encyclopaedia's article on the two together, before a page on another medicine.
    expect(medicine.grades.slice(0, 2), medicine.titles.join(" | ")).toEqual([3, 3]);
    const bleeding = rows.find((row) => row.q === "bleeding wont stop")!;
    expect(bleeding.titles.slice(0, 5).filter((title) => /brake|keg/i.test(title))).toEqual([]);
    expect(bleeding.titles.slice(0, 3)).toContain("First aid manual");
    // Low beside the others: "how to pick a lock" and "sunrise tomorrow" have no answer in the recorded collections.
    expect(summarise(persona(rows)).ndcg5).toBeGreaterThanOrEqual(0.6);
  });

  it("puts first aid before encyclopaedia articles named for the injury when asked what to do for a burn", () => {
    for (const q of ["what to do for a burn", "treat a burn"]) {
      const row = rows.find((candidate) => candidate.q === q)!;
      expect(["Burns and scalds", "First aid manual"], `${q}: ${row.titles.slice(0, 5).join(" | ")}`).toContain(row.titles[0]);
      expect(row.titles.slice(0, 3), q).toContain("First aid manual");
      expect(
        row.titles.slice(0, 5).filter((title) => /Ken Burns|Mr\. Burns/.test(title)),
        q,
      ).toEqual([]);
    }
  });

  it("answers the owner's question with the car battery page first", () => {
    const row = rows.find((candidate) => candidate.q === "How to change car battery")!;
    expect(row.titles[0]).toBe("Car maintenance manual");
  });

  // With the model that comes with Outpost, when its files are here: the index is built, then the same searches.
  describe.skipIf(!modelPresent)("with search by meaning on", () => {
    // biome-ignore lint/suspicious/noDuplicateTestHooks: a hook of its own on purpose, with its own time (see the first)
    beforeAll(async () => {
      if (!keywordDone) throw new Error("Not tried: the keyword passes before these did not finish (see the first hook's error).");
      // The keyword searches again first: a second pass differs a little from the first (reference collections
      // answer from what they have read since), and that, not the first, is what meaning is compared with.
      await evaluate(keywordAgain);
      await app.api("PATCH", "/api/settings", { "search.semantic.enabled": true });
      await app.ctx.services.semantic.settled();
      // Building the index is real work (some 15 s on a quiet machine). whenIdle gives up quietly after its
      // timeout, so the index is checked to be built rather than taken to be: graded on half an index, the
      // measures below would fail for a reason that is not search's.
      await app.ctx.jobs.whenIdle(150_000);
      const built = app.ctx.jobs.list({ types: ["semantic.index"] });
      expect(built.length).toBeGreaterThan(0);
      expect(built.filter((job) => job.state !== "succeeded").map((job) => `${job.state}: ${job.error ?? ""}`)).toEqual([]);
      await evaluate(meaningRows);
      await evaluate(heldOutMeaningRows, loadQueries("held-out.json") as Query[]);
      await evaluate(ownerMeaningRows, loadQueries("owner-29-nov.json") as Query[]);
      await evaluate(
        nonsenseRows,
        (loadQueries("nonsense.json") as string[]).map((q) => ({ q, grades: {}, pi: [], nonsense: true })),
      );
    }, 300_000);

    it("does at least as well with search by meaning on, and puts the first aid manual first for rescue breaths", () => {
      const summary = summarise(before29(meaningRows));
      expect(summary.success3).toBeGreaterThanOrEqual(0.95);
      expect(summary.zeroResultRate).toBe(0);
      expect(summarise(household(meaningRows)).ndcg5).toBeGreaterThanOrEqual(summarise(household(keywordAgain)).ndcg5);
      expect(meaningRows.find((row) => row.q === "rescue breaths for a child")!.titles[0]).toBe("First aid manual");
    });

    it("finds nothing by meaning alone for keyboard-mashing, with search by meaning on", () => {
      const mashing = persona(meaningRows).filter((row) => !row.expects);
      expect(mashing.length).toBeGreaterThanOrEqual(4);
      for (const row of [...mashing, ...nonsenseRows]) expect(row.byMeaningAlone, `${row.q}: ${row.titles.join(" | ")}`).toBe(0);
    });
  });
});
