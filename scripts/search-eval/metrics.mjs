/**
 * Measures for a set of searches, the standard ones of information retrieval:
 *
 * - nDCG@5: how good the first five are, graded 0 to 3, the first places counting most
 *   (gain 2^grade − 1, discounted by log2(position + 1)), as a share of the best order
 *   possible. With a fixture library the best order is known from the grades; on a real
 *   library it is the best order of what was retrieved, so it measures order, not recall.
 * - success@3: a useful result (grade 2 or 3) among the first three.
 * - zero-result rate: searches that should find something and found nothing.
 * - p95: the time 95 of 100 searches stay within.
 */
import { readFileSync } from "node:fs";

/** The evaluation set's questions; `held-out.json` for the questions nobody tunes on. */
export function loadQueries(file = "queries.json") {
  return JSON.parse(readFileSync(new URL(`./${file}`, import.meta.url), "utf8")).queries;
}

/** Everything a result shows, as one string. */
export function resultText(result) {
  const passages = (result.passages ?? []).map((passage) => passage.segments.map((segment) => segment.text).join("")).join(" ");
  return [result.title, result.subtitle ?? "", passages].join(" \n ");
}

/** A fixture result's grade: from the query's grades, by item. */
/**
 * Whether a search found anything by its words. When it did not, and offered "Did you mean",
 * a person takes the offer: results by meaning alone ("Similar in meaning") sit under it.
 */
export function foundByWords(results) {
  return results.some((result) => (result.sources ?? ["keyword"]).some((source) => source !== "semantic"));
}

export function gradeById(query, result) {
  return query.grades[result.entityId] ?? 0;
}

/** Small words a title is read without, when asking whether it is made of the question's words. */
const SMALL = new Set("a an the and or of to in on at by for from with how what when where why do does is are i my".split(" "));
const roughStem = (word) => word.toLowerCase().replace(/(ies|es|s)$/, "");
const titleWords = (text) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !SMALL.has(word));

/** True when a result shows nothing but its title: a title search's hit, no snippet. */
export function titleOnly(result) {
  return !(result.passages ?? []).some((passage) => passage.segments.some((segment) => segment.text.trim()));
}

/**
 * A real library's result: all patterns in the title 3, all anywhere 2, any in the title 1.
 * `not` (a title in another sense) grades 0; `titleNeeds` caps a title without it at 1: a page
 * about another medicine that mentions this one in passing is not the answer.
 *
 * A title-only hit (no snippet) has no text to hold the patterns its title does not: it could
 * never earn 2. So one whose title holds the first pattern (what the question is about) and
 * is made of nothing but the question's words ("Burn" for "what to do for a burn",
 * "Hypothermia" for "signs of hypothermia") is graded 2: that subject's own article, whose
 * text is not seen. "Ken Burns" or "Burn Away" hold words the question does not: still 1.
 *
 * A first aid document's section on the subject is graded as an article titled for it (`firstAidSection`).
 */
export function gradeByPattern(query, result) {
  const patterns = query.pi.map((source) => new RegExp(source, "i"));
  if (patterns.length === 0) return 0;
  const title = result.title ?? "";
  if (query.not && new RegExp(query.not, "i").test(title)) return 0;
  const cap = query.titleNeeds && !new RegExp(query.titleNeeds, "i").test(title) ? 1 : 3;
  if (patterns.every((pattern) => pattern.test(title))) return Math.min(cap, 3);
  if (firstAidSection(query, patterns, result)) return 3;
  const text = resultText(result);
  if (patterns.every((pattern) => pattern.test(text))) return Math.min(cap, 2);
  if (titleOnly(result) && patterns[0].test(title) && query.q) {
    const asked = new Set(titleWords(query.q).map(roughStem));
    const words = titleWords(title);
    if (words.length > 0 && words.every((word) => asked.has(roughStem(word)))) return Math.min(cap, 2);
  }
  return patterns.some((pattern) => pattern.test(title)) ? 1 : 0;
}

/** A first aid source, by its title or the collection it is in: "First aid manual", "St John Ambulance first aid". */
const FIRST_AID = /\bfirst[- ]aid\b/i;

/**
 * A first aid document's section on the question's subject is the answer, as an article titled for it is: a
 * first aid manual is titled "First aid manual" and its chapters "Severe bleeding" or "Burns", so its title holds
 * none of the patterns and it could never earn more than 2. A shown passage whose heading holds the first pattern
 * (what the question is about), and whose heading and text hold them all, makes it 3; `not` and `titleNeeds` are
 * read against the title and that heading together.
 */
function firstAidSection(query, patterns, result) {
  if (!FIRST_AID.test(`${result.title ?? ""} ${result.collection ?? ""}`)) return false;
  return (result.passages ?? []).some((passage) => {
    const heading = passage.heading ?? "";
    if (!heading || !patterns[0].test(heading)) return false;
    const titled = `${result.title ?? ""} ${heading}`;
    if (query.not && new RegExp(query.not, "i").test(heading)) return false;
    if (query.titleNeeds && !new RegExp(query.titleNeeds, "i").test(titled)) return false;
    const text = `${heading} ${passage.segments.map((segment) => segment.text).join("")}`;
    return patterns.every((pattern) => pattern.test(text));
  });
}

const gain = (grade) => 2 ** grade - 1;

export function dcg(grades, depth = 5) {
  return grades.slice(0, depth).reduce((sum, grade, index) => sum + gain(grade) / Math.log2(index + 2), 0);
}

/** nDCG@depth of `grades` against the best order of `ideal` (all grades there are to have). */
export function ndcg(grades, ideal, depth = 5) {
  const best = dcg(
    [...ideal].sort((a, b) => b - a),
    depth,
  );
  return best > 0 ? dcg(grades, depth) / best : null;
}

export function percentile(values, share) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)];
}

/**
 * One row per search: `grades` of the results in order, `ideal` the grades there are
 * to be had, `expects` whether anything should be found, `ms` how long it took.
 */
export function summarise(rows) {
  const scored = rows.filter((row) => row.expects);
  const values = scored.map((row) => ndcg(row.grades, row.ideal)).filter((value) => value !== null);
  return {
    searches: rows.length,
    ndcg5: values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0,
    success3: scored.length ? scored.filter((row) => row.grades.slice(0, 3).some((grade) => grade >= 2)).length / scored.length : 0,
    zeroResultRate: scored.length ? scored.filter((row) => row.count === 0).length / scored.length : 0,
    p95Ms: percentile(
      rows.map((row) => row.ms),
      0.95,
    ),
  };
}

export function formatSummary(label, summary) {
  return `${label}: nDCG@5 ${summary.ndcg5.toFixed(3)}, success@3 ${(summary.success3 * 100).toFixed(0)}%, zero results ${(summary.zeroResultRate * 100).toFixed(0)}%, p95 ${Math.round(summary.p95Ms)} ms (${summary.searches} searches)`;
}

/** A plain-text table: query, nDCG@5, and the first results with their grades. */
export function formatTable(rows, shown = Number(process.env.EVAL_SHOWN ?? 3)) {
  const lines = rows.map((row) => {
    const value = ndcg(row.grades, row.ideal);
    const top = row.titles
      .slice(0, shown)
      .map((title, index) => `${row.grades[index]}·${title.slice(0, 38)}`)
      .join(" | ");
    return `${row.q.padEnd(40).slice(0, 40)} ${value === null ? "  –  " : value.toFixed(2).padStart(5)}  ${top}`;
  });
  return [`${"query".padEnd(40)} nDCG5  first results (grade·title)`, ...lines].join("\n");
}
