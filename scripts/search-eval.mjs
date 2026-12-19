#!/usr/bin/env node
/**
 * Runs the household evaluation set (scripts/search-eval/queries.json) against a
 * running Outpost and prints a table: each question, nDCG@5 and its first results, then
 * nDCG@5, success@3, the zero-result rate and p95 time over the set. Results are graded
 * by the patterns in the set, so any library can be measured. Only GET requests are sent.
 *
 *   node scripts/search-eval.mjs [base URL] [--rescore] [--json file] [--record file | --replay file] [--queries file]
 *
 * --rescore also takes the candidates the server returns for the words that matter
 * (and, when they can be said another way, for that too: "tire pressure" for "tyre
 * pressure") and puts them in order with the scorer of this checkout
 * (apps/server/src/modules/search/score.ts) and its mild priors for the kind of question
 * (intent.ts), offline: a way to see what a new ranking
 * would do to a library before it is installed. A server that offers "Did you mean" for
 * a search that found nothing is taken at its word, as a person would.
 * The fixture library and its numbers are in the server's tests (search-quality.test.ts).
 *
 * --record (with --rescore) also writes what the server gave for each question (its candidates and how many items
 * hold each word) to a file; --replay puts a file written so in order with this checkout's scorer and asks no server
 * at all: a change to the scorer is measured in a second instead of a quarter of an hour of a small server's time.
 * A change to how a question is read (query.ts) asks for other candidates, so needs recording again.
 *
 * That replay scores each candidate from the little it shows, and does not lift what search by meaning found as the
 * server does: on 19 December 2026 it said "nothing worse" of a change that, live, put three books' passages on the
 * depth of a burn first. So --record also keeps, for each question, the server's own list, its results by words alone
 * with their scores, and how similar in meaning each result is (two more GET requests a question: `mode=keyword` and
 * `mode=semantic`); and --replay then also prints the list **as the server would rank it** (scripts/search-eval/
 * as-server.mjs): the server's own word scores with the priors of the build recorded taken off and this checkout's put
 * on, blended with meaning by the server's own rule. Record with a checkout of the build the server runs, before
 * changing intent.ts: the priors taken off are worked out by the checkout that records. The replay says how many
 * questions it puts in the server's own order with nothing changed; trust it as far as that. It cannot know passages
 * the server did not show.
 *
 * --queries reads another file of questions (in scripts/search-eval/, or a path): `what-to-do.json` for the questions
 * about an injury or an emergency.
 *
 * --reference measures the reference collections instead, as the search screen gets them
 * (scripts/search-eval/reference-stream.mjs): when the first article and the first useful
 * one came, when the search ended, and how good the list shown is; and the time of
 * Outpost's own results asked without them. Searches run one after another, as a person's do.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { adjusted, adjustFor, intentOf } from "../apps/server/src/modules/search/intent.ts";
import { alternateQuery, expandQuery, parseQuery, plainQuery, titleWords } from "../apps/server/src/modules/search/query.ts";
import { inverseFrequency, reasonFor, scoreFields, scoringTerms } from "../apps/server/src/modules/search/score.ts";
import { asServer, recordLive, sameOrder } from "./search-eval/as-server.mjs";
import {
  formatSummary,
  formatTable,
  foundByWords,
  gradeByPattern,
  loadQueries,
  ndcg,
  percentile,
  resultText,
  summarise,
} from "./search-eval/metrics.mjs";
import { formatReference, measureReference, readReference } from "./search-eval/reference-stream.mjs";

const args = process.argv.slice(2);
const base = (args.find((arg) => /^https?:/.test(arg)) ?? "http://localhost:8080").replace(/\/$/, "");
const rescoreToo = args.includes("--rescore");
const jsonAt = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const recordAt = args.includes("--record") ? args[args.indexOf("--record") + 1] : null;
const replayAt = args.includes("--replay") ? args[args.indexOf("--replay") + 1] : null;
const queriesAt = args.includes("--queries") ? args[args.indexOf("--queries") + 1] : undefined;
/** What the server gave for each question, by question: written by --record, read by --replay. */
const recorded = replayAt ? JSON.parse(readFileSync(replayAt, "utf8")) : {};
const PLACES = new Set(["map-feature", "repeater"]);

async function get(path) {
  const started = performance.now();
  // A small server under load now and then drops a connection: asked once more, after a second.
  const ask = () => fetch(`${base}${path}`, { headers: { accept: "application/json" } });
  const response = await ask().catch(() => new Promise((resolve) => setTimeout(resolve, 1000)).then(ask));
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return { body: await response.json(), ms: performance.now() - started };
}

const search = (q, limit = 20) => get(`/api/search?q=${encodeURIComponent(q)}&limit=${limit}`);

/** Items holding a word, as the server counts them, for weighing words by rarity. */
const counted = new Map();
async function itemsHolding(term) {
  if (!counted.has(term)) {
    // Without reference collections, which do not count toward rarity and are slow to ask.
    counted.set(term, (await get(`/api/search?q=${encodeURIComponent(`"${term}"`)}&limit=1&reference=later`)).body.total);
  }
  return counted.get(term);
}

/** A question's candidates as the server gives them, how many items there are, and how many hold each word. */
async function candidatesFor(q, parsed) {
  if (replayAt) {
    const kept = recorded[q];
    if (!kept) throw new Error(`${replayAt} has nothing for “${q}”: record again`);
    return kept;
  }
  const { body, ms } = await search(plainQuery(parsed) || q, 60);
  // The same said the other way, and the words a title would hold as this checkout chooses them (what its title
  // search would ask the collections for): their candidates join the first, once each.
  const nouns = titleWords(parsed).join(" ");
  const titled = (result) => nouns.split(" ").every((noun) => result.title.toLowerCase().includes(noun.toLowerCase().slice(0, 5)));
  for (const [other, keep] of [
    [alternateQuery(parsed), () => true],
    // Only what a title search would give: titles holding every one of those words.
    [nouns !== plainQuery(parsed) ? nouns : null, titled],
  ]) {
    if (!other) continue;
    const seen = new Set(body.results.map((result) => `${result.kind}:${result.entityId}`));
    for (const result of (await search(other, 60)).body.results) {
      if (!seen.has(`${result.kind}:${result.entityId}`) && keep(result)) body.results.push(result);
    }
  }
  const stats = (await get("/api/search/stats")).body;
  const items = Object.values(stats.entities).reduce((sum, n) => sum + n, 0);
  const holding = {};
  for (const form of parsed.required.flatMap((term, index) => [term, ...(parsed.alternatives?.[index] ?? [])]))
    holding[form] = await itemsHolding(form);
  const kept = { results: body.results, ms, items, holding };
  if (recordAt) recorded[q] = kept;
  return kept;
}

async function rescore(q) {
  const { parsed } = expandQuery(parseQuery(q));
  const { results: candidates, ms, items, holding } = await candidatesFor(q, parsed);
  const held = (form) => {
    if (holding[form] === undefined) throw new Error(`nothing recorded for the word “${form}” of “${q}”: record again`);
    return holding[form];
  };
  // A term said several ways is as common as its commonest way.
  const weights = parsed.required.map((term, index) => Math.max(...[term, ...(parsed.alternatives?.[index] ?? [])].map(held)));
  const terms = scoringTerms(parsed, (_, index) => (parsed.required.length < 2 ? 1 : inverseFrequency(items, weights[index])));
  // As the server reads the question (service.ts `intentFor`).
  const intent = intentOf({
    words: parsed.required.flatMap((term, index) => [term, ...(parsed.alternatives?.[index] ?? [])]),
    ignored: parsed.ignored ?? [],
    practical: parsed.practical,
    typed: parsed.required,
  });
  const results = candidates
    .filter((result) => !PLACES.has(result.kind))
    .map((result) => {
      const text = resultText(result);
      const parts = scoreFields(terms, { title: result.title, heading: result.subtitle, text });
      const { factor } = adjustFor(intent, {
        title: result.title,
        collection: result.collection,
        tags: result.tags ?? [],
        text,
        article: result.kind === "reference",
      });
      return { ...result, score: adjusted(parts.score, factor), why: reasonFor(parts), coverage: parts.coverage };
    })
    .filter((result) => parsed.required.length < 2 || result.coverage >= 0.5)
    .sort((a, b) => b.score - a.score);
  return { results, ms };
}

const queries = loadQueries(queriesAt).filter((query) => query.pi.length > 0);

if (args.includes("--reference")) {
  const rows = [];
  const own = [];
  const ownServer = [];
  for (const query of queries) {
    const { body, ms } = await get(`/api/search?q=${encodeURIComponent(query.q)}&limit=20&reference=later`);
    own.push(ms);
    ownServer.push(body.tookMs);
    rows.push(measureReference(query, await readReference(base, query.q)));
    process.stderr.write(".");
  }
  process.stderr.write("\n");
  console.log(formatReference(`${base}, reference collections`, rows));
  console.log(
    `${base}, own results without reference collections: p95 ${Math.round(percentile(ownServer, 0.95))} ms at the server, ${Math.round(percentile(own, 0.95))} ms here`,
  );
  if (jsonAt) writeFileSync(jsonAt, JSON.stringify({ reference: rows, ownMs: own, ownServerMs: ownServer }, null, 1));
  process.exit(0);
}
if (replayAt) {
  // No server: the recorded candidates in this checkout's order, and nothing to compare them with but themselves.
  const runs = [];
  for (const query of queries) if (recorded[query.q]?.results) runs.push({ query, ...(await rescore(query.q)) });
  const replayed = rows(runs);
  if (runs.length > 0) {
    console.log(formatTable(replayed));
    console.log(`\n${formatSummary(`${replayAt}, recorded candidates in this checkout's order`, summarise(replayed))}`);
    console.log(bySet(`${replayAt}, this checkout's order`, replayed));
  }
  // As the server would rank them: its own word scores under this checkout's priors, blended with meaning as it does.
  const kept = queries.filter((query) => recorded[query.q]?.live);
  let asServerRows = null;
  if (kept.length > 0) {
    const live = kept.map((query) => ({ query, results: recorded[query.q].live.asRanked, ms: 0 }));
    const then = kept.map((query) => ({ query, results: asServer(query.q, recorded[query.q].live, { asRecorded: true }), ms: 0 }));
    const now = kept.map((query) => ({ query, results: asServer(query.q, recorded[query.q].live), ms: 0 }));
    const same = kept.filter((_, index) => sameOrder(live[index].results, then[index].results));
    const before = rows(then, now);
    asServerRows = rows(now, then);
    console.log(`\n${formatTable(asServerRows)}`);
    console.log(`\n${formatSummary(`${replayAt}, as the server ranked it when recorded`, summarise(rows(live)))}`);
    console.log(formatSummary(`${replayAt}, replayed with the priors recorded`, summarise(before)));
    console.log(bySet(`${replayAt}, with the priors recorded`, before));
    console.log(formatSummary(`${replayAt}, as the server would rank it with this checkout`, summarise(asServerRows)));
    console.log(bySet(`${replayAt}, with this checkout`, asServerRows));
    // The check of the replay itself: with the priors recorded it should give the server's own list again.
    console.log(
      `${same.length} of ${kept.length} questions replay in the order the server gave (first ten) with the priors recorded: that is how far this replay can be trusted.`,
    );
    const differ = kept.filter((query) => !same.includes(query)).map((query) => query.q);
    if (differ.length > 0) console.log(`Not replayed in the server's order: ${differ.join("; ")}`);
    // Each question the change moves, the worse ones first.
    const moved = before
      .map((row, index) => ({
        q: row.q,
        was: ndcg(row.grades, row.ideal) ?? 0,
        is: ndcg(asServerRows[index].grades, asServerRows[index].ideal) ?? 0,
      }))
      .filter((row) => Math.abs(row.is - row.was) >= 0.005)
      .sort((a, b) => a.is - a.was - (b.is - b.was));
    for (const row of moved)
      console.log(`${row.is < row.was ? "worse " : "better"} ${row.q}: ${row.was.toFixed(2)} → ${row.is.toFixed(2)}`);
    console.log(
      `${moved.filter((row) => row.is < row.was).length} questions worse, ${moved.filter((row) => row.is > row.was).length} better, by this replay.`,
    );
    if (jsonAt) writeFileSync(jsonAt, JSON.stringify({ before, after: asServerRows, rescored: replayed }, null, 1));
  } else if (jsonAt) writeFileSync(jsonAt, JSON.stringify({ before: null, after: replayed }, null, 1));
  process.exit(0);
}
const before = [];
const after = [];
for (const query of queries) {
  let { body, ms } = await search(query.q);
  if (!foundByWords(body.results) && body.didYouMean) ({ body } = await search(body.didYouMean.query));
  before.push({ query, results: body.results, ms });
  if (rescoreToo) after.push({ query, ...(await rescore(query.q)) });
  if (recordAt) recorded[query.q] = { ...recorded[query.q], live: await recordLive(get, query.q, body.results) };
  process.stderr.write(".");
}
process.stderr.write("\n");
if (recordAt) writeFileSync(recordAt, JSON.stringify(recorded));

/** The best grades to be had: all that either run found. */
function rows(runs, others = []) {
  return runs.map((run, index) => {
    // The same article can come back twice (two copies of an archive); it is graded once.
    const keys = new Set();
    run.results = run.results.filter((result) => {
      const key = `${result.kind}:${result.entityId}`;
      if (keys.has(key)) return false;
      keys.add(key);
      return true;
    });
    const grades = run.results.map((result) => gradeByPattern(run.query, result));
    const pool = [...run.results, ...(others[index]?.results ?? [])];
    // One grade per item, the best it earned: the two runs can show it with different snippets.
    const seen = new Map();
    for (const result of pool) {
      const key = `${result.kind}:${result.entityId}`;
      seen.set(key, Math.max(seen.get(key) ?? 0, gradeByPattern(run.query, result)));
    }
    const ideal = [...seen.values()].filter((grade) => grade > 0);
    return {
      q: run.query.q,
      grades,
      ideal,
      expects: true,
      sets: run.query.sets ?? [],
      count: run.results.length,
      ms: run.ms,
      titles: run.results.map((result) => (result.kind === "reference" ? `[ref] ${result.title}` : result.title)),
    };
  });
}

const now = rows(before, after);
console.log(formatTable(now));
console.log(`\n${formatSummary(`${base}, as it ranks`, summarise(now))}`);
/** The everyday searches and the first household questions (queries.json `sets`), apart. */
function bySet(label, list) {
  return [
    formatSummary(`${label}, everyday searches`, summarise(list.filter((row) => row.sets.includes("everyday")))),
    formatSummary(`${label}, household questions`, summarise(list.filter((row) => !row.sets.length || row.sets.includes("household")))),
    formatSummary(`${label}, persona questions`, summarise(list.filter((row) => row.sets.includes("persona")))),
  ].join("\n");
}
if (rescoreToo) {
  const next = rows(after, before);
  console.log(`\n${formatTable(next)}`);
  console.log(`\n${formatSummary(`${base}, its candidates in the new order (offline)`, summarise(next))}`);
  console.log(formatSummary(`${base}, as it ranks`, summarise(now)));
  console.log(bySet(`${base}, new order`, next));
}
console.log(bySet(`${base}, as it ranks`, now));
if (jsonAt) writeFileSync(jsonAt, JSON.stringify({ before: now, after: rescoreToo ? rows(after, before) : null }, null, 1));
