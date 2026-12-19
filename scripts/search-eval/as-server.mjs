/**
 * A recorded search put in order as the server would put it with this checkout's rules for the kind of question
 * (intent.ts), search by meaning included.
 *
 * The offline rescoring of search-eval.mjs scores a result from the little it shows, and knows nothing of what search
 * by meaning found. This keeps to what the server itself worked out instead:
 *
 *  - **By words.** `mode=keyword` gives each result's score by its words, the priors of the server's build on it. The
 *    checkout that records works that prior out for each result and keeps it (`factor`), so the replay can take it
 *    off again and put this checkout's on: record with a checkout of the build the server runs.
 *  - **By meaning.** `mode=semantic` gives each result's score by meaning alone, which is its similarity on another
 *    scale (service.ts `meaningScore`): turned back, it is what the server blends with (`blendMeaning`, the server's
 *    own function, with its weights at 1 as they come).
 *
 * What it cannot know, and says so in the numbers it prints rather than guess:
 *
 *  - passages the server did not show. A rule that reads a passage (`saysWhatToDo`) is given the snippets recorded,
 *    which are about thirty words each of the three passages shown: it finds less than the server will;
 *  - a result meaning found but too far from the nearest to be listed on "By meaning" (`unlisted`): how similar it
 *    is is worked out from what meaning did to its score on the server's own list, to about 0.01;
 *  - what the reference collections would answer another time: they answer within a time limit, and the list by
 *    words (one request) can hold other articles than the server's own list did (another);
 *  - whether a word is in a title or heading, but from the reason the server gave ("In the title").
 */
import { saysWhatToDo } from "../../apps/server/src/modules/search/instructions.ts";
import { adjustFor, applied } from "../../apps/server/src/modules/search/intent.ts";
import { expandQuery, parseQuery } from "../../apps/server/src/modules/search/query.ts";
import {
  besideWordsFor,
  blendMeaning,
  intentFor,
  MEANING_CEILING,
  MEANING_LIFT,
  OWN_FIRST,
  onDeviceFirst,
  RANKED_AT_LEAST,
  resultKey,
  SIMILARITY_WINDOW,
  TO_DOWNLOAD,
} from "../../apps/server/src/modules/search/service.ts";
import { stem } from "../../apps/server/src/modules/search/stem.ts";
import { BUILT_IN_MODEL_ID } from "../../apps/server/src/modules/semantic/built-in-model.ts";

const passageText = (result) => (result.passages ?? []).map((passage) => passage.segments.map((segment) => segment.text).join(""));

/**
 * What the server tells intent.ts of a result: of its own items the title, collection and tags, and whether a passage
 * says what to do about what was asked; of an article what it shows too. The server reads whole passages for that, and
 * more of them than it shows: here it is what the server said when recorded ("says what to do" in its reason), or
 * what the snippets recorded say, which is less.
 */
export function sourceOf(result, intent) {
  const article = result.kind === "reference";
  const passages = passageText(result);
  // Only of a result holding everything the question is about, as the server reads it (keyword.ts): the reason names
  // the word a result lacks when it lacks one, and names none when it lacks more.
  const lacking = /^\d+ of \d+ words/.test(result.why ?? "");
  const named = [...(result.why ?? "").matchAll(/not “([^”]+)”/g)].flatMap((match) => match[1].toLowerCase().split(/[^\p{L}\p{N}]+/u));
  const lacksSubject = lacking && (named.length === 0 || named.some((word) => intent?.subject?.has(stem(word))));
  const says =
    !article &&
    Boolean(intent?.whatToDo) &&
    !lacksSubject &&
    (/says what to do/.test(result.why ?? "") || passages.some((text) => saysWhatToDo(text, intent.subject ?? new Set())));
  return {
    title: result.title,
    collection: result.collection,
    tags: result.tags ?? [],
    ...(article ? { text: passages.join(" … "), article } : { saysWhatToDo: says }),
  };
}

/** The question as the server reads it. */
export function intentOfQuestion(q) {
  return intentFor(expandQuery(parseQuery(q)).parsed);
}

/** The score `applied(score, { factor, bonus })` came from (intent.ts), as near as three places tell. */
export function unadjusted(value, factor, bonus = 0) {
  if (factor <= 1) return (factor > 0 ? value / factor : value) - bonus;
  const low = value / factor;
  return (low <= 1 / (factor + 1) ? low : 1 - (1 - value) * factor) - bonus;
}

/** Similarity from a score on "By meaning" (service.ts `meaningScore`, turned back). At the ceiling it is 0.7 or more. */
export const similarityOf = (score) => 0.2 + (Math.min(score, MEANING_CEILING) / MEANING_CEILING) * 0.5;

/**
 * What the server gives for `q` with nothing changed: its list (`asRanked`, already asked for), its results by words
 * alone with the prior this checkout works out for each, and its results by meaning alone.
 */
export async function recordLive(get, q, asRanked) {
  const intent = intentOfQuestion(q);
  const ask = async (mode, limit) => (await get(`/api/search?q=${encodeURIComponent(q)}&limit=${limit}&mode=${mode}`)).body;
  const words = await ask("keyword", 60);
  const meaning = await ask("semantic", RANKED_AT_LEAST);
  return {
    asRanked,
    byWords: words.results.map((result) => {
      const { factor, bonus } = adjustFor(intent, sourceOf(result, intent));
      return { ...result, factor, ...(bonus ? { bonus } : {}) };
    }),
    // Asked without search by meaning set up, a server answers "By meaning" with its keyword results.
    byMeaning: meaning.mode === "semantic" ? meaning.results : [],
  };
}

/**
 * The recorded search in the order the server would give with this checkout's intent.ts; or, with `asRecorded`, with
 * the priors it had when recorded, which should be the server's own list again: the check of this replay, and what a
 * change is compared with.
 */
export function asServer(q, live, { limit = 20, asRecorded = false } = {}) {
  const intent = intentOfQuestion(q);
  const window = Math.max(limit, RANKED_AT_LEAST);
  const held = { everyWord: new Set(), trusted: new Set(), otherSense: new Set() };
  const own = [];
  const articles = [];
  for (const result of live.byWords) {
    const article = result.kind === "reference";
    const beside = article ? OWN_FIRST : 1;
    const base = unadjusted(result.score / beside, result.factor, result.bonus ?? 0);
    const now = asRecorded
      ? {
          factor: result.factor,
          bonus: result.bonus,
          notes: (result.why ?? "").split("; ").slice(1),
          trusted: /favoured: (first aid|medical) source/.test(result.why ?? ""),
          otherSense: /another meaning of/.test(result.why ?? ""),
        }
      : adjustFor(intent, sourceOf(result, intent));
    const key = resultKey(result);
    const everyWord = !/^\d+ of \d+ words/.test(result.why ?? "");
    const reason = (result.why ?? "").split(";")[0];
    (article ? articles : own).push({
      ...result,
      score: Math.round(applied(base, now) * beside * 1000) / 1000,
      why: [reason, ...now.notes].filter(Boolean).join("; "),
      everyWord,
      key,
      trusted: Boolean(now.trusted) && /title|heading|tag/i.test(reason),
      otherSense: Boolean(now.otherSense),
    });
  }
  // The server's own items: what can be opened now first, those with every word before the rest, then by score; the
  // first `window` of them go on (service.ts `keywordSearch`).
  const part = (result) => Number(result.kind === TO_DOWNLOAD) * 4 + Number(!result.everyWord) * 2;
  own.sort((a, b) => part(a) - part(b) || b.score - a.score);
  const lexical = [...own.slice(0, window), ...articles].sort((a, b) => b.score - a.score);
  for (const result of lexical) {
    if (result.everyWord) held.everyWord.add(result.key);
    if (result.trusted && result.kind !== "reference") held.trusted.add(result.key);
    if (result.otherSense && result.kind !== "reference") held.otherSense.add(result.key);
  }
  // Similar in meaning, as the server found it. One the server marked as found by meaning that "By meaning" did not
  // list was more than `SIMILARITY_WINDOW` behind the nearest. How far is worked out from what meaning did to its
  // score on the server's own list: lifted from w to h, it was 2 × (1 − (1 − h) / (1 − w)) above the typical one
  // (`MEANING_LIFT`), and the typical one is known the same way from a listed result that was lifted. Not lifted, it
  // was at most the typical one, and is taken as that or just behind the list, whichever is less.
  const meaning = live.byMeaning.map((result) => ({ ...result, score: similarityOf(result.score), sources: ["semantic"] }));
  const listed = new Map(live.byMeaning.map((result) => [resultKey(result), result.score]));
  const nearest = Math.max(0, ...meaning.map((result) => result.score));
  const words = new Map(live.byWords.map((result) => [resultKey(result), result.score]));
  /** How far above the typical one a result of the server's list was, on the scale of `meaningScore`; null when not known. */
  const above = (result) => {
    const w = words.get(resultKey(result));
    if (w === undefined || w >= 1) return null;
    return Math.max(0, (1 - (1 - result.score) / (1 - w)) / MEANING_LIFT);
  };
  const lifted = live.asRanked
    .filter((result) => listed.has(resultKey(result)) && (above(result) ?? 0) > 0.004)
    .sort((a, b) => above(b) - above(a))[0];
  const typical = lifted ? listed.get(resultKey(lifted)) - above(lifted) : null;
  const behind = Math.max(0, nearest - SIMILARITY_WINDOW - 0.001);
  let unlisted = 0;
  for (const result of live.asRanked) {
    if (!(result.sources ?? []).includes("semantic") || listed.has(resultKey(result))) continue;
    unlisted += 1;
    const more = above(result);
    const score =
      typical === null || more === null ? behind : more > 0.004 ? similarityOf(typical + more) : Math.min(behind, similarityOf(typical));
    meaning.push({ ...result, score, sources: ["semantic"] });
  }
  const blended =
    meaning.length > 0
      ? blendMeaning(lexical, meaning, { keywordWeight: 1, semanticWeight: 1 }, held, besideWordsFor(BUILT_IN_MODEL_ID))
      : lexical;
  const results = onDeviceFirst(blended).slice(0, limit);
  results.unlisted = unlisted;
  return results;
}

/** True when two lists begin with the same results in the same order. */
export function sameOrder(a, b, depth = 10) {
  const keys = (list) => list.slice(0, depth).map(resultKey).join("\n");
  return keys(a) === keys(b);
}
