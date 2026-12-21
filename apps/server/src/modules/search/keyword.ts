/**
 * Keyword search of Outpost's own index, item by item.
 *
 * 1. **Find.** One pass over the full-text index finds every passage holding every word
 *    that matters (query.ts), with its BM25 rank. Passages are grouped into their items
 *    here, so every matching item is counted and can be paged to, however many passages
 *    a long book contributes. What the index answered is kept until anything in the
 *    database changes (`matchList`), so the next page or another tab does not read it again.
 * 2. **Choose candidates.** Items in BM25 order of their best passage; the first
 *    `RESCORE_POOL` (or more, for a later page) go on.
 * 3. **Score.** Each candidate's best few passages are scored again on the shared scale
 *    (score.ts) and the item takes its best. Snippets are made only for what is shown.
 *    The last word is looked for as typed; only when that finds fewer than `FEW` items
 *    are words it begins added ("batt" while "battery" is being typed), after them.
 * 4. **Relax.** When fewer than `FEW` items hold every word, items holding at least
 *    `RELAXED_COVERAGE` of what the query is about (rare words weighing more) are added
 *    after them, and the answer says so.
 */
import type Database from "better-sqlite3";
import { INSTRUCTION_MATCH, instructionsShown, saysWhatToDo } from "./instructions.ts";
import { belongsTo, type Owners } from "./owners.ts";
import { ACTION_WORDS, groupExpression, HIT_CLOSE, HIT_OPEN, PARTICLES, type ParsedQuery, toFtsQuery } from "./query.ts";
import { inverseFrequency, type ScoreParts, type ScoringTerm, scoreFields, scoringTerms } from "./score.ts";
import { stem } from "./stem.ts";

/** How many items, at least, are scored again: enough that BM25's order only decides what is looked at. */
export const RESCORE_POOL = 200;
/** Passages of one item scored again. */
const PASSAGES_SCORED = 4;
/** Candidates, at least, whose further passages are scored after their first (`score` in `rankKeyword`). */
const REFINED = 60;
/** Fewer items than this holding every word, and items holding most of them are added. */
export const FEW = 5;
/** The share of the query (weighed by rarity) an item must hold to be added when relaxing. */
export const RELAXED_COVERAGE = 0.5;
/**
 * When nothing holds every word nor `RELAXED_COVERAGE` of them, the share an item must hold to be offered as one of the
 * best partial matches ("No result has every word; showing results with some"): only while most of what the question
 * is about is in the library, and only items holding more than one of its words, something it is about among them.
 */
export const SOME_WORDS = 0.25;

export interface RankedPassage {
  chunkId: number;
  page: number | null;
  heading: string;
  parts: ScoreParts;
  /** It says what to do about what the question asks (instructions.ts), when the question asks that (`whatToDo`). */
  does?: boolean;
}

export interface RankedItem {
  entityRowId: number;
  kind: string;
  /**
   * The best passage first, then the others that matched, best first. For a question asking what to do about an
   * injury (`whatToDo`), those that say what to do come before those that do not: `parts` is still the best by words.
   */
  passages: RankedPassage[];
  parts: ScoreParts;
  /** Holds every word of the query. */
  everyWord: boolean;
  /** Holds the last word only as the start of a longer one ("battery" for "batt"). */
  prefixOnly?: boolean;
}

export interface KeywordRanking {
  items: RankedItem[];
  /** Items that hold every word, of the kinds asked for. */
  everyWord: number;
  relaxed: boolean;
  facets: Record<string, number>;
  total: number;
  terms: ScoringTerm[];
  /** Some items hold the last word only as the start of a longer one: their snippets must mark it so. */
  prefixUsed: boolean;
  /** Words typed that no passage the household may see holds (and no slip for one that does): what was searched without. */
  notInLibrary?: string[];
  /**
   * What holds the rest of the question holds only what to do ("treating" for "treating tetanus"), not what it is
   * about: offered apart, under the words the library lacks, never as the answer.
   */
  apart?: boolean;
}

interface Hit {
  chunkId: number;
  entityRowId: number;
  kind: string;
  rank: number;
}

const statements = new WeakMap<Database.Database, Map<string, Database.Statement>>();

/**
 * A statement whose text never changes, prepared once for each database and kept: preparing one again for every
 * search was a twentieth of a search's time (docs/audit/3-performance.md, PF-3). Only for text that is the same on
 * every call (a list of numbers goes in as one JSON value, read by `json_each`), so that what is kept stays a handful
 * of statements. SQLite prepares a kept statement again by itself when the tables change under it.
 */
export function prepared(sqlite: Database.Database, sql: string): Database.Statement {
  let kept = statements.get(sqlite);
  if (!kept) {
    kept = new Map();
    statements.set(sqlite, kept);
  }
  let statement = kept.get(sql);
  if (!statement) {
    statement = sqlite.prepare(sql);
    kept.set(sql, statement);
  }
  return statement;
}

/** Every passage the index finds for one match, in the order it gave them, with the rank (BM25) of each. */
interface MatchList {
  chunkIds: Int32Array;
  ranks: Float64Array;
}

/**
 * Passages, at most, in all the lists kept for one database: 12 bytes each, so 3 MB at the very most. The lists of a
 * word a third of a large library's passages hold are some 20,000 long; most are a few hundred.
 */
export const MATCH_ROWS_KEPT = 250_000;

interface MatchLists {
  /** What the database said of itself when these were read (`changeStamp`). */
  stamp: string;
  rows: number;
  /** By match, the one used longest ago first. */
  lists: Map<string, MatchList>;
  reused: number;
}

const matchLists = new WeakMap<Database.Database, MatchLists>();

/**
 * Changes whenever anything in the database may have: every row this connection has written, removed or changed (in any
 * table, by any statement, trigger or cascade, and by the index's own commands), every commit by another connection,
 * and every change of a table's definition. SQLite keeps all three; reading them takes a microsecond or two.
 */
function changeStamp(sqlite: Database.Database): string {
  const [own, others, schema] = prepared(
    sqlite,
    "SELECT total_changes(), (SELECT data_version FROM pragma_data_version), (SELECT schema_version FROM pragma_schema_version)",
  )
    .raw()
    .get() as [number, number, number];
  return `${own} ${others} ${schema}`;
}

/**
 * Every passage the index finds for `match`, with its rank: one pass over the full-text index, which is most of what a
 * search of a large library costs (three fifths at 10,000 pages: docs/audit/3-performance.md, PF-3), nearly all of it
 * SQLite working out each passage's BM25. So the answer is kept, and the same match asked again (the next page, another
 * tab, the same words from the search box and then the search screen) is not read again.
 *
 * What is kept is exactly what the index would say now, never an older answer: a rank depends on every passage of the
 * library (how many hold each word, how long they are), so all the lists are dropped as soon as anything at all in the
 * database has changed (`changeStamp`). While a transaction is open nothing is kept or used: what it wrote may yet be
 * undone, and undoing changes no count.
 */
function matchList(sqlite: Database.Database, match: string): MatchList {
  const read = (): MatchList => {
    // Passage numbers and ranks alone: which item each belongs to is known in memory (owners.ts).
    const rows = prepared(sqlite, "SELECT rowid, bm25(chunks_fts, 8.0, 3.0, 1.0, 4.0) FROM chunks_fts WHERE chunks_fts MATCH ?")
      .raw()
      .all(match) as Array<[number, number]>;
    const list = { chunkIds: new Int32Array(rows.length), ranks: new Float64Array(rows.length) };
    for (let index = 0; index < rows.length; index += 1) {
      list.chunkIds[index] = rows[index]![0];
      list.ranks[index] = rows[index]![1];
    }
    return list;
  };
  if (sqlite.inTransaction) return read();
  const stamp = changeStamp(sqlite);
  let kept = matchLists.get(sqlite);
  if (!kept || kept.stamp !== stamp) {
    kept = { stamp, rows: 0, lists: new Map(), reused: kept?.reused ?? 0 };
    matchLists.set(sqlite, kept);
  }
  const held = kept.lists.get(match);
  if (held) {
    // Used last: the last to be dropped.
    kept.lists.delete(match);
    kept.lists.set(match, held);
    kept.reused += 1;
    return held;
  }
  const list = read();
  kept.lists.set(match, list);
  kept.rows += list.chunkIds.length;
  for (const [other, { chunkIds }] of kept.lists) {
    if (kept.rows <= MATCH_ROWS_KEPT) break;
    kept.lists.delete(other);
    kept.rows -= chunkIds.length;
  }
  return list;
}

/** What is kept of the index's answers for this database (`matchList`), for the tests that hold it to its rules. */
export function matchListsKept(sqlite: Database.Database): { lists: number; rows: number; reused: number } {
  const kept = matchLists.get(sqlite);
  return { lists: kept?.lists.size ?? 0, rows: kept?.rows ?? 0, reused: kept?.reused ?? 0 };
}

/**
 * How many passages hold each term, as the index finds it: the word itself (or any of
 * its other ways of being said), and only when that finds nothing, a word it begins.
 */
export function countTerms(sqlite: Database.Database, parsed: ParsedQuery, hidden?: ReadonlySet<number>): number[] {
  const all = prepared(sqlite, "SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH ?");
  const among = prepared(
    sqlite,
    "SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH ? AND rowid IN (SELECT value FROM json_each(?))",
  );
  const ids = hidden?.size ? JSON.stringify([...hidden]) : null;
  // Passages the current household may not see (another's plans, supplies and sheets) are not counted: how many
  // passages hold a word must say nothing of words only they hold.
  const count = (match: string) => (all.get(match) as { n: number }).n - (ids ? (among.get(match, ids) as { n: number }).n : 0);
  return parsed.required.map((_, index) => {
    const exact = count(groupExpression(parsed, index, false));
    if (exact > 0 || !(parsed.prefixLast && index === parsed.required.length - 1)) return exact;
    return count(groupExpression(parsed, index, true));
  });
}

/** How long the number of passages is trusted without counting again, when nothing in this process changed them. */
const COUNT_TRUSTED_MS = 30_000;
const passageCounts = new WeakMap<Database.Database, { n: number; at: number }>();

/**
 * How many passages the index holds, for weighing words. Counting reads the whole index
 * (tens of milliseconds for 60,000 passages on a Raspberry Pi), so the number is kept:
 * until the search service changes passages (`forgetPassageCount`), or for half a
 * minute, for passages removed some other way. Weights move by a hair for a few
 * passages more or less.
 */
export function passageCount(sqlite: Database.Database, hidden?: ReadonlySet<number>): number {
  const kept = passageCounts.get(sqlite);
  if (kept && Date.now() - kept.at < COUNT_TRUSTED_MS) return Math.max(1, kept.n - (hidden?.size ?? 0));
  const n = (prepared(sqlite, "SELECT count(*) AS n FROM chunks").get() as { n: number }).n;
  passageCounts.set(sqlite, { n, at: Date.now() });
  return Math.max(1, n - (hidden?.size ?? 0));
}

export function forgetPassageCount(sqlite: Database.Database): void {
  passageCounts.delete(sqlite);
}

/**
 * What a term that only says what to do or how ("change", "keep", "put", "up", "went": query.ts `ACTION_WORDS` and
 * `PARTICLES`) weighs beside what the question is about, as a share of its rarity. A page on the coolant answers
 * "top up the coolant" though it never says "top up"; a page that says "top up" about oil does not.
 */
export const ACTION_SHARE = 0.75;
/** The share of its rarity a term weighs: `ACTION_SHARE` for one that only says what to do, else all of it. */
export const termShare = (term: string) =>
  term.split(" ").every((word) => ACTION_WORDS.has(word.toLowerCase()) || PARTICLES.has(word.toLowerCase())) ? ACTION_SHARE : 1;
/**
 * The share of each term of a question (`termShare`): all of it for every term when none is about anything else, since
 * then the words that say what to do are the subject ("keep going").
 */
export function termShares(required: readonly string[]): number[] {
  const shares = required.map(termShare);
  return shares.every((share) => share < 1) ? shares.map(() => 1) : shares;
}

/** The weight of each term: how rare it is in the index. `counts` when already known (`countTerms`). */
export function weighTerms(sqlite: Database.Database, parsed: ParsedQuery, counts?: number[], hidden?: ReadonlySet<number>): ScoringTerm[] {
  if (parsed.required.length < 2) return scoringTerms(parsed, () => 1);
  const rows = passageCount(sqlite, hidden);
  const held = counts ?? countTerms(sqlite, parsed, hidden);
  const shares = termShares(parsed.required);
  return scoringTerms(parsed, (_, index) => inverseFrequency(rows, held[index]!) * shares[index]!);
}

export function rankKeyword(
  sqlite: Database.Database,
  parsed: ParsedQuery,
  options: {
    kinds?: string[];
    tag?: string;
    window: number;
    toDownload: string;
    counts?: number[];
    owners: Owners;
    /** The current household: items kept per household are found only in their own. */
    household: string;
    /** Passages the current household may not see: left out of every count. */
    hidden?: ReadonlySet<number>;
    /** True for a term no passage holds that looks like a slip for a word some do ("purifiy"): it still counts in full. */
    misspelt?: (index: number) => boolean;
    /**
     * The question asks what to do about this (intent.ts `Intent.subject`, when `Intent.whatToDo`): each item's
     * passages that say what to do about it are looked for and put first.
     */
    whatToDo?: ReadonlySet<string>;
  },
): KeywordRanking {
  const counts = parsed.required.length > 1 ? (options.counts ?? countTerms(sqlite, parsed, options.hidden)) : undefined;
  const terms = weighTerms(sqlite, parsed, counts, options.hidden);
  // The last word as typed first; as the start of a longer word only when that finds too little.
  const strictMatch = toFtsQuery(parsed, "all", undefined, false);
  if (!strictMatch) return { items: [], everyWord: 0, relaxed: false, facets: {}, total: 0, terms, prefixUsed: false };
  const tagClause = options.tag ? ` AND {tags}: "${options.tag.replace(/"/g, '""')}"` : "";
  const wanted = (kind: string) => !options.kinds?.length || options.kinds.includes(kind);

  const { owners } = options;
  /** Every matching item, with its best passages first, and items in order of their best passage (on this device first). */
  const group = (match: string) => {
    if (!owners.loaded()) owners.reload();
    const { chunkIds, ranks } = matchList(sqlite, match);
    if (chunkIds.some((chunkId) => owners.ownerOf(chunkId) === 0)) owners.reload();
    const byItem = new Map<number, { entityRowId: number; kind: string; hits: Hit[] }>();
    for (let index = 0; index < chunkIds.length; index += 1) {
      const chunkId = chunkIds[index]!;
      const rank = ranks[index]!;
      const entityRowId = owners.ownerOf(chunkId);
      let item = byItem.get(entityRowId);
      if (!item) {
        const facts = owners.item(entityRowId);
        // Another household's plans, supplies and medical sheets are not this one's to find.
        if (!facts || !belongsTo(facts, options.household)) continue;
        item = { entityRowId, kind: facts.kind, hits: [] };
        byItem.set(entityRowId, item);
      }
      // Only the best few passages of an item are ever scored: keep those, best first.
      const hits = item.hits;
      if (hits.length === PASSAGES_SCORED && rank >= hits[hits.length - 1]!.rank) continue;
      let at = hits.length;
      while (at > 0 && hits[at - 1]!.rank > rank) at -= 1;
      hits.splice(at, 0, { chunkId, entityRowId, kind: item.kind, rank });
      if (hits.length > PASSAGES_SCORED) hits.pop();
    }
    const items = [...byItem.values()];
    items.sort(
      (a, b) => Number(a.kind === options.toDownload) - Number(b.kind === options.toDownload) || a.hits[0]!.rank - b.hits[0]!.rank,
    );
    return items;
  };

  // The passages' numbers as one JSON value: one statement serves any number of them, so it can be kept.
  const read = prepared(sqlite, "SELECT id, title, heading, tags, text, page FROM chunks WHERE id IN (SELECT value FROM json_each(?))");
  const passageText = (ids: number[]) => {
    const texts = new Map<number, { title: string; heading: string; tags: string; text: string; page: number | null }>();
    if (ids.length === 0) return texts;
    const rows = read.all(JSON.stringify(ids)) as Array<{
      id: number;
      title: string;
      heading: string;
      tags: string;
      text: string;
      page: number | null;
    }>;
    for (const row of rows) texts.set(row.id, row);
    return texts;
  };

  const scorePassages = (hits: Hit[]): RankedPassage[] => {
    const texts = passageText(hits.map((hit) => hit.chunkId));
    return hits.flatMap((hit) => {
      const row = texts.get(hit.chunkId);
      if (!row) return [];
      const parts = scoreFields(terms, row);
      // Only a passage holding everything the question is about: one that lacks such a word may be about another
      // injury ("dog bite" for a snake's). Lacking "stop", "someone" or "won't", it can still say what to do.
      const subject = options.whatToDo;
      const lacks = (term: string) => term.split(/[^\p{L}\p{N}]+/u).some((word) => subject?.has(stem(word.toLowerCase())));
      const does = subject ? { does: !(parts.missing ?? []).some(lacks) && saysWhatToDo(`${row.heading}. ${row.text}`, subject) } : {};
      return [{ chunkId: hit.chunkId, page: row.page, heading: row.heading, parts, ...does }];
    });
  };
  /**
   * Asked what to do, each item's passages most likely to say so: those holding every word and a word instructions are
   * given in, best first by the index. A long book's best passages by words are those that say the word most, and the
   * page that says what to do is seldom one of them. Only for what could be on the page asked for.
   */
  const told = new Map<number, Hit[]>();
  if (options.whatToDo?.size) {
    for (const item of group(`(${strictMatch}) AND ${INSTRUCTION_MATCH}${tagClause}`)) told.set(item.entityRowId, item.hits);
  }
  /**
   * Each candidate is scored by its best passage in BM25's order first; then those that
   * could be on the page asked for (`REFINED`, or more for a later page) have their next
   * few passages scored too, and take the best. Scoring a passage reads all its words,
   * and passages further down the list cannot reach the page.
   */
  const score = (candidates: Array<{ entityRowId: number; kind: string; hits: Hit[] }>, everyWord: boolean): RankedItem[] => {
    const first = new Map(scorePassages(candidates.map((item) => item.hits[0]!)).map((passage) => [passage.chunkId, passage]));
    const ranked = candidates.flatMap((item) => {
      const best = first.get(item.hits[0]!.chunkId);
      return best
        ? [{ entityRowId: item.entityRowId, kind: item.kind, passages: [best], parts: best.parts, everyWord, hits: item.hits }]
        : [];
    });
    ranked.sort((a, b) => b.parts.score - a.parts.score);
    const refined = ranked.slice(0, Math.max(REFINED, options.window + FEW));
    const more = new Map(
      scorePassages(refined.flatMap((item) => item.hits.slice(1, PASSAGES_SCORED))).map((passage) => [passage.chunkId, passage]),
    );
    // Passages that may say what to do, of those items: read as the others are, and never an item's score.
    const further = everyWord
      ? refined.flatMap((item) => {
          const scored = new Set(item.hits.slice(0, PASSAGES_SCORED).map((hit) => hit.chunkId));
          return (told.get(item.entityRowId) ?? []).filter((hit) => !scored.has(hit.chunkId));
        })
      : [];
    const instructing = new Map(scorePassages(further).map((passage) => [passage.chunkId, passage]));
    for (const item of refined) {
      for (const hit of item.hits.slice(1, PASSAGES_SCORED)) {
        const passage = more.get(hit.chunkId);
        if (passage) item.passages.push(passage);
      }
      item.passages.sort((a, b) => b.parts.score - a.parts.score);
      item.parts = item.passages[0]!.parts;
      if (!options.whatToDo?.size) continue;
      for (const hit of told.get(item.entityRowId) ?? []) {
        const passage = instructing.get(hit.chunkId);
        if (passage?.does) item.passages.push(passage);
      }
      // What says what to do first, each kind in its order by words; the sort keeps that order.
      item.passages.sort((a, b) => Number(b.does ?? false) - Number(a.does ?? false));
    }
    return ranked.map(({ hits: _hits, ...item }) => item);
  };
  /** Items that hold the last word only as the start of a longer one. */
  const begun = new Set<number>();
  const byScore = (a: RankedItem, b: RankedItem) =>
    Number(a.kind === options.toDownload) - Number(b.kind === options.toDownload) ||
    Number(begun.has(a.entityRowId)) - Number(begun.has(b.entityRowId)) ||
    b.parts.score - a.parts.score;

  // Whether to widen the search (a word only begun, results with most words) is decided on every kind, not on the
  // kinds asked for: so each kind's count is the same on every tab, and a tab lists as many as its count says.
  let strictAll = group(strictMatch + tagClause);
  if (parsed.prefixLast && strictAll.length < FEW) {
    // "batt" while it is being typed: items holding a word it begins follow those holding the word itself.
    const held = new Set(strictAll.map((item) => item.entityRowId));
    const more = group(toFtsQuery(parsed, "all", undefined, true)! + tagClause).filter((item) => !held.has(item.entityRowId));
    for (const item of more) begun.add(item.entityRowId);
    strictAll = [...strictAll, ...more];
  }
  const strict = strictAll.filter((item) => wanted(item.kind));
  // The pool grows with the page asked for, so that every match can be paged to.
  const items = score(strict.slice(0, Math.max(RESCORE_POOL, options.window)), true).sort(byScore);
  for (const item of items) if (begun.has(item.entityRowId)) item.prefixOnly = true;
  const facets: Record<string, number> = {};
  for (const item of strictAll) facets[item.kind] = (facets[item.kind] ?? 0) + 1;

  let relaxed = false;
  /** The best partial matches were offered, without the words no passage holds. */
  let leaveOutUsed = false;
  let added = 0;
  let notInLibrary: string[] = [];
  let apart = false;
  /** Terms that are about something, not only what to do ("treating", "store": query.ts `ACTION_WORDS`). */
  const about = parsed.required.map((term) => term.split(" ").some((word) => !ACTION_WORDS.has(word.toLowerCase())));
  if (strictAll.length < FEW && parsed.required.length > 1) {
    // Words as typed: any one of them matched as a beginning would read every passage of every word
    // it begins ("sand*" with "water": tens of thousands), for items that hold too little anyway.
    const anyMatch = toFtsQuery(parsed, "any", undefined, false)!;
    const held = new Set(strictAll.map((item) => item.entityRowId));
    const others = group(anyMatch + tagClause).filter((item) => !held.has(item.entityRowId));
    // Of what the library holds: a word no passage holds ("kid" in a library that says "child") can be held by
    // none of them, and counted at its full weight it left a question with one such word finding nothing. Only while
    // most of the question is in the library: "purify stream water" in a library holding neither "stream" nor
    // "water" is not answered by a page that says "treat".
    const lacking = terms.map((_, index) => counts?.[index] === 0 && !options.misspelt?.(index));
    const leaveOut = lacking.some(Boolean) && lacking.filter(Boolean).length * 2 <= terms.length;
    // What is left must still say what the question is about: "treating" alone does not (query.ts `ACTION_WORDS`).
    const aboutLeft = about.some((isAbout, index) => isAbout && !lacking[index]);
    const weight = (held: boolean, without: boolean) =>
      terms.reduce((sum, term, index) => sum + (held && without && lacking[index] ? 0 : term.weight), 0);
    const shareOf = (without: boolean) => (weight(true, without) > 0 ? weight(false, without) / weight(true, without) : 1);
    const share = shareOf(leaveOut);
    const scored = score(others.slice(0, RESCORE_POOL), false);
    let kept = scored.filter((item) => item.parts.coverage * share >= RELAXED_COVERAGE);
    // Nothing at all, of any kind: the best partial matches, said to be so, rather than nothing. Only while most of what
    // the question is about is in the library ("sharpen an axe" in a library holding neither is not answered by a page
    // that says "sharpen"), and only items that hold something it is about and more than one of its terms ("power cut" is one): one word
    // alone ("runs" for "kid has the runs") finds pages on anything.
    const aboutLacking = about.filter((isAbout, index) => isAbout && lacking[index]).length;
    const aboutCount = about.filter(Boolean).length;
    if (kept.length === 0 && strictAll.length === 0 && aboutCount > 0 && aboutLacking * 2 <= aboutCount) {
      const without = shareOf(true);
      kept = scored.filter(
        (item) =>
          item.parts.coverage * without >= SOME_WORDS &&
          parsed.required.filter((term) => !item.parts.missing?.includes(term)).length >= 2 &&
          parsed.required.some((term, index) => about[index] && !lacking[index] && !item.parts.missing?.includes(term)),
      );
      if (kept.length > 0) leaveOutUsed = lacking.some(Boolean);
    }
    for (const item of kept) facets[item.kind] = (facets[item.kind] ?? 0) + 1;
    const shown = kept.filter((item) => wanted(item.kind)).sort(byScore);
    if (shown.length > 0) {
      relaxed = true;
      added = shown.length;
      items.push(...shown);
      if (leaveOut || leaveOutUsed) {
        notInLibrary = parsed.required.filter((_, index) => lacking[index]);
        apart = !aboutLeft;
      }
    }
  }
  if (strictAll.length === 0 && !relaxed) {
    // Nothing found: the words no passage holds are said, so that the screen can say the library has nothing on them
    // rather than only that nothing matched. Not a slip for a word it holds: "Did you mean" says that.
    const held = counts ?? countTerms(sqlite, parsed, options.hidden);
    const lacking = parsed.required.filter((_, index) => held[index] === 0 && !options.misspelt?.(index));
    const lackingAbout = lacking.filter((term) => about[parsed.required.indexOf(term)]);
    notInLibrary = lackingAbout.length > 0 ? lackingAbout : lacking;
  }
  return {
    items,
    everyWord: strict.length,
    relaxed,
    facets,
    total: strict.length + added,
    terms,
    prefixUsed: begun.size > 0,
    notInLibrary,
    apart,
  };
}

/**
 * The passages whose numbers are in a JSON list (the first value bound), of those the words match (the second): all
 * in one statement, the full-text index asked for each passage in turn by its number.
 *
 * The order is fixed (`CROSS JOIN`: the list outside, the index inside) and each number is cast to an integer, and
 * both matter. Given `rowid IN (?, ?…)` or `rowid = ?` with the numbers bound as they come, or left to choose its own
 * order, the full-text index does not narrow its search to them: it answers with every passage the words match, each
 * with its snippet made, and SQLite keeps them all (250 ms for "water" in a library of 57,000 passages; the snippets
 * of the wrong passages were then simply not used). So asked, it goes straight to each passage
 * (test/search-golden.test.ts holds the plan to that).
 */
const EACH_PASSAGE =
  "FROM json_each(?) AS wanted CROSS JOIN chunks_fts AS f WHERE f.chunks_fts MATCH ? AND f.rowid = CAST(wanted.value AS INTEGER)";

/** How SQLite carries out `EACH_PASSAGE`, for the test that holds it to going passage by passage. */
export function eachPassagePlan(sqlite: Database.Database): string[] {
  return (sqlite.prepare(`EXPLAIN QUERY PLAN SELECT f.rowid ${EACH_PASSAGE}`).all("[]", "a") as Array<{ detail: string }>).map(
    (step) => step.detail,
  );
}

/** Snippets and the marked title for the passages that will be shown. */
export function markPassages(
  sqlite: Database.Database,
  match: string,
  chunkIds: number[],
): Map<number, { snippet: string; titleMarked: string }> {
  const marked = new Map<number, { snippet: string; titleMarked: string }>();
  if (chunkIds.length === 0) return marked;
  const wanted = new Set(chunkIds);
  const all = prepared(
    sqlite,
    `SELECT f.rowid AS chunkId, snippet(f.chunks_fts, 2, '${HIT_OPEN}', '${HIT_CLOSE}', '…', 32) AS snippet,
            highlight(f.chunks_fts, 0, '${HIT_OPEN}', '${HIT_CLOSE}') AS titleMarked
     ${EACH_PASSAGE}`,
  );
  for (const row of all.all(JSON.stringify([...wanted]), match) as Array<{ chunkId: number; snippet: string; titleMarked: string }>) {
    if (wanted.has(row.chunkId)) marked.set(row.chunkId, row);
  }
  return marked;
}

/**
 * What to show of passages that say what to do about `subject` (instructions.ts): each from where its instructions
 * begin, the question's words marked as in a snippet. A passage that turns out not to say so is left out, and keeps
 * the index's snippet.
 */
export function markInstructions(
  sqlite: Database.Database,
  match: string,
  chunkIds: number[],
  subject: ReadonlySet<string>,
): Map<number, string> {
  const shown = new Map<number, string>();
  if (chunkIds.length === 0) return shown;
  const all = prepared(
    sqlite,
    `SELECT f.rowid AS chunkId, highlight(f.chunks_fts, 2, '${HIT_OPEN}', '${HIT_CLOSE}') AS marked ${EACH_PASSAGE}`,
  );
  for (const row of all.all(JSON.stringify([...new Set(chunkIds)]), match) as Array<{ chunkId: number; marked: string }>) {
    const part = instructionsShown(row.marked, subject, HIT_OPEN, HIT_CLOSE);
    if (part) shown.set(row.chunkId, part);
  }
  return shown;
}
