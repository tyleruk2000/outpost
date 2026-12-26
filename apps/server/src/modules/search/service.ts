/**
 * The search index and unified search.
 *
 * Owning modules (documents, notes, collections, maps) describe what they hold with
 * `upsert` and `remove`; they do not know how search works. Search does not know their
 * tables either: a result carries a title, passages and the in-app URL that opens it.
 *
 * Three layers share this entry point:
 *  - keyword: SQLite FTS5 with BM25 ranking, always available;
 *  - additional sources (semantic similarity, reference collections served by Kiwix)
 *    plug in through `addSource`;
 *  - hybrid: every source's ranked list fused with reciprocal rank fusion.
 */
import { REFERENCE_BESIDE_OWN, type SearchCard, type SearchResponse, type SearchResult } from "@outpost/shared";
import { sql } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { AppError } from "../../core/errors.ts";
import { chunks } from "../../db/schema.ts";
import { BUILT_IN_MODEL_ID } from "../semantic/built-in-model.ts";
import { type CardSource, cardQuery, collapseSameTitles, firstCard, waterCard } from "./cards.ts";
import type { Section } from "./chunker.ts";
import { createErasing } from "./erasing.ts";
import { createSearchHeld, type SearchHeld } from "./held.ts";
import { createHiddenHere } from "./hidden.ts";
import { countTerms, FEW, RELAXED_COVERAGE, weighTerms } from "./keyword.ts";
import { belongsTo, createOwners, householdsOf, type Owners } from "./owners.ts";
import { createPassageSearch, SIMILARITY_FLOOR, SIMILARITY_WINDOW } from "./passages.ts";
import { alternateQuery, type ParsedQuery, plainQuery, type Segment, STOP_WORDS, titleWords } from "./query.ts";
import { gatherParts, missingMessage, referenceBudgets } from "./reference-parts.ts";
import { reasonFor, scoreFields } from "./score.ts";
import { createSuggester, type Suggestion } from "./suggest.ts";
import { createWordSearch, intentFor, resultKey, TO_DOWNLOAD } from "./words.ts";
import { createIndexWriting } from "./writing.ts";

// What moved to the parts' own files and is still read from here, by other modules and by tests.
export { SIMILARITY_FLOOR, SIMILARITY_WINDOW } from "./passages.ts";
export { intentFor, resultKey, TITLE_MATCH_BONUS, TO_DOWNLOAD, titleIsAnswer, withNotes } from "./words.ts";
export { ENCRYPTABLE_KINDS, INDEX_VERSION } from "./writing.ts";

export interface IndexEntity {
  kind: string;
  entityId: string;
  title: string;
  subtitle?: string | null;
  collection?: string | null;
  url: string;
  sourcePath?: string | null;
  tags?: string[];
  meta?: Record<string, unknown>;
  /**
   * For what one household keeps (its plans, its supplies): that household's id. Such an
   * item is found only while its household is the current one.
   */
  household?: string | null;
  /**
   * For what several households keep (a medical sheet, in each household its person is in):
   * their ids. Found only while one of them is the current one; none, never.
   */
  households?: string[] | null;
  sections: Section[];
}

export interface ResultPassage {
  chunkId: number | null;
  segments: Segment[];
  page: number | null;
  heading: string | null;
}

/** One result, and the answer of `GET /api/search`: the shapes the web app reads (packages/shared/src/search.ts). */
export type { SearchResponse, SearchResult };

export interface SearchParams {
  q: string;
  kinds?: string[];
  tag?: string;
  limit?: number;
  offset?: number;
  mode?: "keyword" | "semantic" | "hybrid";
  /**
   * "later" leaves reference collections out of the answer, for a caller that asks for
   * them separately (`searchReference`) so that nothing waits on them.
   */
  reference?: "include" | "later";
  /** Search only for what was typed: no other spellings or ways of saying it (synonyms.ts). */
  exact?: boolean;
  /** Results by meaning alone even when no word of the query is in any passage (`SearchResponse.looseHeld`). */
  loose?: boolean;
  signal?: AbortSignal;
}

/** One passage found for a question, with how it was found. See `searchPassages`. */
export interface PassageHit {
  chunkId: number;
  /** Place among the passages found by their words, best first from 1. Null when the words did not find it. */
  keywordRank: number | null;
  /** Place among the passages found by meaning. Null when meaning did not find it, or is not in use. */
  semanticRank: number | null;
  /** Cosine similarity to the question, when it was found by meaning. */
  similarity: number | null;
  /**
   * The share of the question's words this passage holds, each word counted by how rare
   * it is in the library, 0 to 1. Null when the passage was found by meaning alone.
   */
  coverage: number | null;
  /** 0–1, relative to the best passage of this search. */
  score: number;
}

export interface PassageSearchParams {
  q: string;
  kinds?: string[];
  mode?: "keyword" | "semantic" | "hybrid";
  /** Most passages to return. */
  limit?: number;
  /** Only passages of this one item. */
  within?: { kind: string; entityId: string };
  /** Most passages taken from any one item. No limit unless given, and none when `within` is. */
  perItem?: number;
  signal?: AbortSignal;
}

export interface PassageSearchResponse {
  mode: "keyword" | "semantic" | "hybrid";
  /** True when no passage held every word and the search fell back to passages holding enough of them. */
  relaxed: boolean;
  hits: PassageHit[];
}

/**
 * When too few passages or items hold every word of a question, one is kept only if it
 * holds at least this share of the words, each weighed by how rare it is in the library
 * (keyword.ts). A passage that shares one common word with the question ("code",
 * "water") is not about the question, and a model handed it will often answer from it
 * all the same.
 */
export { RELAXED_COVERAGE };

export interface SearchSource {
  id: string;
  /**
   * "semantic" sources run in semantic and hybrid modes; "reference" ones in keyword and
   * hybrid. A "local" source is a module's own table of one kind of thing, too many to
   * index as passages (repeaters); it runs in keyword and hybrid modes whenever a search
   * is not narrowed to other kinds or to a tag.
   */
  layer: "semantic" | "reference" | "local";
  /** For a local source: the kind of thing it finds, which is also its line among the facets. */
  kind?: string;
  isAvailable(): boolean;
  weight(): number;
  /** For a semantic source: the full id of the model it uses now, or null. */
  modelId?(): string | null;
  /**
   * For a semantic source whose index is being built, or was left part-built (a build paused, failed or cancelled): how
   * many passages it has read of how many, and whether a build is under way. Null once every passage is read.
   */
  reading?(): { done: number; total: number; underWay: boolean } | null;
  search(params: {
    q: string;
    kinds?: string[];
    limit: number;
    /** Passages never to be found: those the current household may not see. Only a semantic source reads it. */
    exclude?: ReadonlySet<number>;
    signal?: AbortSignal;
  }): Promise<SearchResult[]>;
  /**
   * For a semantic source: the passages nearest the question, best first, each with its
   * similarity. Used where passages matter and not the items they belong to.
   */
  searchPassages?(params: {
    q: string;
    kinds?: string[];
    limit: number;
    within?: { kind: string; entityId: string };
    /** Passages never to be found: those the current household may not see. */
    exclude?: ReadonlySet<number>;
    signal?: AbortSignal;
  }): Promise<Array<{ chunkId: number; similarity: number }>>;
  /**
   * For a source made of collections that answer at different times: the same search,
   * handing over each collection's results as soon as that collection has answered.
   */
  searchInParts?(params: ReferenceSearchParams): Promise<ReferenceOutcome>;
}

/** What one reference collection found. */
export interface ReferencePart {
  collectionId: string;
  title: string;
  /** Its best matches, best first. Empty when it has none. */
  results: SearchResult[];
  /**
   * False for a first look (its titles, which answer quickly) while its full text is still
   * being searched; a later part for the same collection takes its place. Absent or true
   * for a collection's last word.
   */
  done?: boolean;
}

export interface RankOptions {
  /**
   * Whether a title that is the answer counts as one (`TITLE_MATCH_BONUS`): true for a
   * collection about what was asked or a general encyclopaedia; false for one that is not,
   * where "Burn" is a dictionary's word or a book of quotations' heading, not the answer.
   */
  titleAnswers?: boolean;
}

export interface ReferenceSearchParams {
  q: string;
  /** The question as understood (query.ts): for choosing which collections to search, and for searching titles. */
  parsed?: ParsedQuery;
  /**
   * "routed", the default: the collections most likely to hold the answer first, and the
   * rest only when those find too little. "all": every collection.
   */
  scope?: "routed" | "all";
  /** Puts a collection's results on the one scale every result has, best first, leaving out those that fall short. */
  rank?(results: SearchResult[], options?: RankOptions): SearchResult[];
  /** Called when the rest of the collections are searched after all, because the first found too little. */
  onWiden?(collections: number): void;
  /**
   * False when the person's own library already holds plenty with every word: then the first
   * collections' answer is enough even when it is thin, and the rest wait for "Search all".
   */
  widen?: boolean;
  /**
   * The same question said another way ("tire pressure" for "tyre pressure"), asked of
   * each collection as well when given. Null or absent when there is none.
   */
  alternate?: string | null;
  /** Fires when whoever asked has gone: nothing more is wanted. */
  signal?: AbortSignal;
  /** How long to go on waiting for collections. Those that have not answered by then are reported as missing. */
  budgetMs: number;
  /** Called once, first, with the number of collections that will be searched, and of those left for later. */
  onStart?(collections: number, more?: number): void;
  /** Called once for each collection that answers, in the order they answer. */
  onPart(part: ReferencePart): void;
}

export interface ReferenceOutcome {
  /** How many collections there were to search. */
  collections: number;
  /** How many answered. */
  searched: number;
  /** The ones that did not, by name. */
  missing: Array<{ collectionId: string; title: string; reason: "slow" | "failed" }>;
  /** Why none could be searched at all, in words for a person; null when they could. */
  message: string | null;
  /** Collections left unsearched because the first found enough; "Search all reference collections" asks them. */
  more?: number;
}

/**
 * Among results that are nearly as good, a person's own come first: where reference
 * articles and the library's own items are one list, an article's score counts this much
 * of itself. A reference article has to be clearly better to come above a page the person
 * chose to keep. The reference collections' own list is not changed.
 */
export const OWN_FIRST = REFERENCE_BESIDE_OWN;

export interface ChunkRecord {
  chunkId: number;
  kind: string;
  entityId: string;
  title: string;
  url: string;
  sourcePath: string | null;
  collection: string | null;
  ordinal: number;
  heading: string;
  text: string;
  page: number | null;
  charStart: number | null;
  charEnd: number | null;
  contentHash: string;
  indexVersion: number;
}

export interface SearchService extends SearchHeld<ChunkRecord> {
  upsert(entity: IndexEntity): { chunks: number; changed: boolean };
  remove(kind: string, entityId: string): void;
  /**
   * Makes the index hold exactly `entities` of one kind: each that changed since it was last
   * given is written, and any other item of the kind is removed. For a module that indexes a
   * small table whole whenever it changes (emergency plans, supplies).
   */
  syncKind(kind: string, entities: IndexEntity[]): void;
  search(params: SearchParams): Promise<SearchResponse>;
  /**
   * The passages that best match a question, whichever items they belong to. `search`
   * ranks items and shows a few passages of each; this ranks the passages themselves,
   * which is what a language model is given. Words and meaning are fused passage by
   * passage, so a passage both found ranks above one only either found.
   */
  searchPassages(params: PassageSearchParams): Promise<PassageSearchResponse>;
  /**
   * Searches reference collections on their own, a collection at a time. This is the
   * second part of a search asked with `reference: "later"`.
   */
  searchReference(
    params: Omit<ReferenceSearchParams, "budgetMs" | "alternate"> & {
      exact?: boolean;
      /**
       * Called before anything is asked when a word typed is in no passage of the library and a near
       * word is ("purifiy": "purify"): the collections are asked for that word as well.
       */
      onInstead?(suggestion: Suggestion): void;
    },
  ): Promise<ReferenceOutcome>;
  addSource(source: SearchSource): void;
  /** Offers answer cards (cards.ts): a module's own place that is plainly the answer to some questions. */
  addCards(source: CardSource): void;
  getChunks(chunkIds: number[]): ChunkRecord[];
  stats(): { entities: Record<string, number>; chunks: number };
  /** Called after an entity's passages change, so vectors can follow. */
  onChunksChanged(listener: (entityRowId: number) => void): void;
  /** Called after passages are given new numbers with their text and vectors unchanged, so copies held in memory can be read again. */
  onChunksRenumbered(listener: (moves: Array<[from: number, to: number]>) => void): void;
  /**
   * Runs `work` so that whatever it deletes or replaces is erased rather than only
   * unlinked: freed database pages are overwritten with zeros, deleted passages are
   * taken out of the full-text index instead of being marked as gone, and afterwards the
   * write-ahead log, which still holds the old pages, is folded into the database and
   * emptied. For the save that replaces a page's text with an encrypted copy.
   *
   * It reaches what `work` itself removes, and the pages earlier changes freed: up to
   * `ERASE_INLINE_BYTES` of them are written over with zeros at once; more than that is
   * left to a `database.erase` job in the worker, which keeps the server answering, and
   * `erasePending()` says so until it is done. Space freed inside pages still in use is
   * zeroed as it is freed (`secure_delete = FAST`, db/client.ts). What could be encrypted
   * (`ENCRYPTABLE_KINDS`) is taken out of the index with erasing on at every save, so no
   * earlier wording is left there either. The disk underneath is not touched at all.
   */
  scrubbing<T>(work: () => T): T;
  /** True while what an encrypting save removed is still being erased (a job, or a log not yet emptied). */
  erasePending(): boolean;
  /** Empties the write-ahead log once whatever is reading lets it, trying again for a while. */
  emptyLogSoon(): void;
  /** Tests lower how much freed space an encrypting save erases at once. */
  setEraseInlineBytes(bytes: number | undefined): void;
}

declare module "../../core/context.ts" {
  interface Services {
    search: SearchService;
  }
}

/** `results` with what is on this device first, each part in the order it had. */
export function onDeviceFirst<T extends { kind: string }>(results: T[]): T[] {
  return [...results.filter((result) => result.kind !== TO_DOWNLOAD), ...results.filter((result) => result.kind === TO_DOWNLOAD)];
}

/** Kinds of result that one household keeps: found only while it is the current one. */
export const PER_HOUSEHOLD: ReadonlySet<string> = new Set(["plan", "supply", "medical"]);

/** Places and repeaters shown in their strip beside the results. */
export const PLACES_SHOWN = 5;

/**
 * True when the query looks like the name of one of the places or repeaters found, or
 * like a callsign or a frequency: then their strip comes before the results.
 */
export function looksLikeAName(q: string, places: SearchResult[]): boolean {
  const typed = q.trim().toLowerCase();
  if (/^[a-z]{1,2}\d[a-z]{1,4}$/i.test(typed) || /^\d{2,4}([.,]\d+)?\s*(mhz|khz)?$/i.test(typed)) return places.length > 0;
  return (
    typed.length >= 3 && places.some((place) => place.title.toLowerCase() === typed || place.title.toLowerCase().startsWith(`${typed} `))
  );
}

/**
 * Similarity to the question (cosine, from the embedding model) as a score on the
 * shared scale. The built-in model scores unrelated text about 0.1 to 0.3 and text on
 * the subject 0.4 and more, so 0.2 maps to nothing and 0.7 to the most meaning alone
 * can earn, `MEANING_CEILING`.
 */
export const MEANING_CEILING = 0.6;
export function meaningScore(similarity: number): number {
  return MEANING_CEILING * Math.min(1, Math.max(0, (similarity - 0.2) / 0.5));
}

/**
 * For a question about first aid or medicine, a first aid or medical source that holds every
 * word, and whose passage is at least this similar to the question, comes before the results
 * that are not both: a forum post whose title is the question does not come before the first
 * aid manual's page on it. Both are needed. The source alone would lift any medical book that
 * happens to hold the words; the meaning confirms its passage is about what was asked.
 */
export const SAME_MEANING = 0.6;

/**
 * How much meaning lifts a result the words found: half of how much its meaning score is above the typical one
 * (`typicalMeaning`). At full weight, the library's own items, which have vectors, rose above better reference
 * articles, which have none (fixture, with reference collections: nDCG@5 0.826 at full weight, 0.838 at half,
 * against 0.836 by words alone); among the library's own results half and full did the same.
 */
export const MEANING_LIFT = 0.5;

/**
 * The fewest results a search ranks, whatever page is asked for: the words' and meaning's candidates and what meaning
 * lifts from (`typicalMeaning`) are then the same for the first page of five and the second, and the pages follow on
 * from each other as the list of ten does. Ranked from the page alone, the second page had another typical result,
 * so the order of the first changed with it, and a result could be on two pages or on none.
 */
export const RANKED_AT_LEAST = 20;

/**
 * What meaning lifts from: the median meaning score of the results the words found that meaning found too, among the
 * first `RANKED_AT_LEAST` results by their words. Only the
 * library's own items have vectors; a reference article never does, so lifted by its whole meaning score every own
 * item rose against every article, the near and the barely near alike ("Generator manual" above the articles on power
 * cuts, "Kit list" above those on boiling water: the household questions with meaning 0.838 against 0.840 by words
 * alone, outpost-0vri.17). Lifted by how much nearer it is than the typical one, an item rises only past the others
 * meaning can see, and the list as a whole keeps the place the words gave it beside what meaning cannot see, on the
 * Search screen too, where the reference articles are merged in after. A result less near than the typical one keeps
 * its words' score: it is never lowered. With a single result found both ways, that one is the typical one.
 */
export function typicalMeaning(scores: number[]): number {
  if (scores.length === 0) return 0;
  const sorted = [...scores].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * The least similarity a result found by meaning alone needs beside results found by words, the same as a passage
 * given to an answer (`SIMILARITY_FLOOR`). On the Raspberry Pi's library (59,000 passages, 24 November 2026), of the
 * 286 useful results (grade 2 or 3) the model found for the 95 questions of the evaluation set, one was less similar
 * (0.29); a floor at the 5th of 100 of them, 0.36, cut "skibidi" (0.36) and a script tag (0.35) but also the note
 * that answers "dog paws snow ice". No floor tells all nonsense from a question ("asdfghjkl" came within 0.45 of a
 * two-letter note, the pizza emoji within 0.58 of another): no word of those is in the library, and `looseHeld`
 * does that part. "By meaning", chosen by the person, has no floor.
 */
export const MEANING_FLOOR = SIMILARITY_FLOOR;

/** How results found by meaning alone are let in: beside words, or on "By meaning", where they are all there is. */
export interface MeaningAlone {
  floor: number;
  /** The least similarity when no result holding every word is itself near in meaning (`UNANCHORED_FLOOR`). */
  unanchored: number;
  most: number;
  never: ReadonlySet<string>;
}

/**
 * The most results found by meaning alone in one list. They fill a list when the words find little, and in a
 * household's library most of them are its own notes: twenty of them for a word mistyped was a tour of everyone's
 * pages, not an answer.
 */
export const MEANING_ONLY_MOST = 8;

/**
 * When no word of a query is in the library, results by meaning alone are held back (`looseHeld`) unless one is at
 * least this similar. On the Pi the nearest passages to keyboard-mashing were 0.35 to 0.58 similar ("asdfghjkl"
 * 0.45, the pizza emoji 0.58), and to "bowline", which no page there holds, 0.32: none of them about it.
 */
export const LOOSE_BELOW = 0.6;

/**
 * Kinds never shown found by meaning alone. A contact's passage is a name and a number, near in meaning to any short
 * nonsense ("Bpjk" for "asdfghjkl", "Goldern Bowl" for "bowline"); its words find it.
 */
const NEVER_BY_MEANING_ALONE: ReadonlySet<string> = new Set(["contact"]);

/**
 * The least similarity a result found by meaning alone needs when nothing the words found backs it: no result holding
 * every word is itself near in meaning (within `SIMILARITY_WINDOW` of the nearest and above `MEANING_FLOOR`). A real
 * question's words find its subject, and meaning agrees with them; nonsense with a real word in it ("skibidi toilet",
 * "purple monkey dishwasher", "lorem ipsum dolor sit amet") has no result holding every word, and what is nearest to
 * it in meaning is only a little less far than to anything else. Measured on 10,600 passages (the fixture library and
 * the recorded reference collections' snippets) on 28 November 2026: the nearest result to 30 strings of nonsense
 * written beforehand, and the evaluation's own four, was at most 0.43 similar, while results useful by meaning alone
 * to a question whose words backed nothing ("purifiy water") were 0.57 and more. Anywhere from 0.44 to 0.55 let in
 * nothing for nonsense and kept every useful result of the evaluation set. But "purify stream water", beside a page
 * that says to boil, filter and treat it (test/semantic-built-in.test.ts), is 0.4998 similar: so 0.46, between the
 * nearest nonsense (0.43) and that. The margin is thin both ways; a larger set of each would place it better. Results
 * the words back keep the usual floor.
 */
export const UNANCHORED_FLOOR = 0.46;

/**
 * `UNANCHORED_FLOOR` is a similarity, and similarities are a model's own: measured for the model that comes with
 * Outpost, it means nothing for another. Each model it was measured for, by its full id; any other model gets none
 * (meaning alone is let in as before it), and the log says so once.
 */
export const UNANCHORED_FLOORS: ReadonlyMap<string, number> = new Map([[BUILT_IN_MODEL_ID, UNANCHORED_FLOOR]]);

export const BESIDE_WORDS: MeaningAlone = {
  floor: MEANING_FLOOR,
  unanchored: UNANCHORED_FLOOR,
  most: MEANING_ONLY_MOST,
  never: NEVER_BY_MEANING_ALONE,
};

/** `BESIDE_WORDS` for the model in use: its own floor for meaning the words do not back, or none. */
export function besideWordsFor(modelId: string | null, unmeasured: (modelId: string) => void = () => {}): MeaningAlone {
  const unanchored = modelId === null ? undefined : UNANCHORED_FLOORS.get(modelId);
  if (unanchored === undefined && modelId !== null) unmeasured(modelId);
  return { ...BESIDE_WORDS, unanchored: unanchored ?? 0 };
}
export const MEANING_ONLY: MeaningAlone = { floor: 0, unanchored: 0, most: Number.POSITIVE_INFINITY, never: new Set() };

/** Which results hold every word that matters, and which are trusted sources for the question (intent.ts). */
export interface WordsHeld {
  everyWord: Set<string>;
  trusted: Set<string>;
  /**
   * Results plainly in another sense of an ambiguous word of the question (intent.ts): meaning does not lift them.
   * The model reads "use a signal generator safely" as near "use a generator safely"; the words were right to put it down.
   */
  otherSense?: Set<string>;
}

/**
 * Words and meaning on one scale. A result found both ways scores 1 - (1 - words)(1 - (meaning - typical)
 * × `MEANING_LIFT`), typical being `typicalMeaning` and the difference never below 0: never less than by words alone,
 * never above 1. Found by meaning alone ("Similar in meaning"), it
 * scores its meaning, always less than every result holding every word, and is left out when
 * it is more than `SIMILARITY_WINDOW` behind the nearest or less similar than `MEANING_FLOOR`.
 * No floor tells all nonsense from a real question: in a library of 59,000 passages "zzqx flurble"
 * comes within 0.45 of one. So when the words find plenty, results by meaning alone wait below
 * them; when they find little, at most `MEANING_ONLY_MOST` of these follow; and when no word of
 * the query is in the library at all, they are held back unless asked for (`looseHeld`).
 */
export function blendMeaning(
  byWords: SearchResult[],
  byMeaning: SearchResult[],
  weights: { keywordWeight: number; semanticWeight: number },
  held: WordsHeld = { everyWord: new Set(), trusted: new Set() },
  alone: MeaningAlone = BESIDE_WORDS,
): SearchResult[] {
  const meaning = new Map(byMeaning.map((result) => [resultKey(result), result]));
  const nearest = Math.max(0, ...byMeaning.map((result) => result.score));
  const nearEnough = (similarity: number) => similarity >= nearest - SIMILARITY_WINDOW && similarity >= alone.floor;
  // Whether the words back what meaning finds: a result holding every word is itself near in meaning (`UNANCHORED_FLOOR`).
  const backed = byWords.some((result) => {
    const key = resultKey(result);
    const near = meaning.get(key);
    return held.everyWord.has(key) && near !== undefined && nearEnough(near.score);
  });
  const floor = backed ? alone.floor : Math.max(alone.floor, alone.unanchored);
  const typical = typicalMeaning(
    byWords
      .slice(0, RANKED_AT_LEAST)
      .map((result) => meaning.get(resultKey(result)))
      .filter((near): near is SearchResult => near !== undefined)
      .map((near) => meaningScore(near.score)),
  );
  const confirmed = new Set<string>();
  const blended = byWords.map((result) => {
    const key = resultKey(result);
    const near = meaning.get(key);
    if (!near) return result;
    meaning.delete(key);
    if (held.otherSense?.has(key)) return { ...result, sources: [...new Set([...result.sources, ...near.sources])] };
    const words = Math.min(1, result.score * weights.keywordWeight);
    const sense = Math.min(1, Math.max(0, meaningScore(near.score) - typical) * weights.semanticWeight * MEANING_LIFT);
    const same = held.trusted.has(key) && held.everyWord.has(key) && near.score >= SAME_MEANING;
    if (same) confirmed.add(key);
    return {
      ...result,
      score: Math.round((1 - (1 - words) * (1 - sense)) * 1000) / 1000,
      sources: [...new Set([...result.sources, ...near.sources])],
      why: result.why ? `${result.why}, and ${same ? "means the same" : "by meaning"}` : "Similar in meaning",
    };
  });
  const lowestWithEveryWord = Math.min(...blended.filter((result) => held.everyWord.has(resultKey(result))).map((result) => result.score));
  let shownAlone = 0;
  for (const near of meaning.values()) {
    if (near.score < nearest - SIMILARITY_WINDOW || near.score < floor || alone.never.has(near.kind)) continue;
    if (shownAlone >= alone.most) break;
    shownAlone += 1;
    const score = Math.min(meaningScore(near.score) * weights.semanticWeight, MEANING_CEILING, lowestWithEveryWord - 0.001);
    blended.push({ ...near, score: Math.max(0, Math.round(score * 1000) / 1000), why: "Similar in meaning" });
  }
  const tier = (result: SearchResult) => (confirmed.has(resultKey(result)) ? 0 : 1);
  return blended.sort((a, b) => tier(a) - tier(b) || b.score - a.score);
}

/**
 * A place on the map whose name is exactly what was typed, when it is the only one and
 * the library itself has almost nothing holding the words: then the map is the answer.
 */
export function placeCard(q: string, places: SearchResult[], everyWord: number): SearchCard | null {
  const typed = q.trim().toLowerCase();
  if (typed.replace(/[^\p{L}]/gu, "").length < 4 || everyWord >= FEW) return null;
  const named = places.filter((place) => place.kind !== "repeater" && place.title.trim().toLowerCase() === typed);
  if (named.length !== 1) return null;
  const place = named[0]!;
  return { kind: "place", title: place.title, about: place.subtitle ? `On the map: ${place.subtitle}` : "On the map", url: place.url };
}

/**
 * What the parts of the search service share (words.ts, passages.ts), made once by `createSearchService`: one object,
 * so that what they hold in common is written down. `sources` is the list `addSource` adds to.
 */
export interface SearchShared {
  ctx: AppContext;
  sources: SearchSource[];
  owners: Owners;
  /** True when an item is the current household's to find (`belongsTo`). */
  ownedHere(entityRowId: number): boolean;
  /** The passages the current household may not see (hidden.ts). */
  unseen(): ReadonlySet<number>;
  suggester: ReturnType<typeof createSuggester>;
}

export function createSearchService(ctx: AppContext): SearchService {
  const { db, sqlite } = ctx;
  const sources: SearchSource[] = [];
  const cardSources: CardSource[] = [waterCard];
  /** What `syncKind` was last given, by kind and item, so that an unchanged item is not written again. */
  const synced = new Map<string, Map<string, string>>();

  const owners = createOwners(sqlite);
  /** True when an item is the current household's to find (`belongsTo`): another's plans, supplies and sheets are not. */
  const ownedHere = (entityRowId: number) => {
    if (!owners.loaded()) owners.reload();
    return belongsTo(owners.item(entityRowId), ctx.services.households.currentId());
  };
  const rowIdOf = sqlite.prepare("SELECT id FROM search_entities WHERE kind = ? AND entity_id = ?").pluck();
  /** The same for a result found another way (by meaning), by its kind and id. */
  const foundHere = (result: { kind: string; entityId: string }) => {
    const id = rowIdOf.get(result.kind, result.entityId) as number | undefined;
    return id === undefined || ownedHere(id);
  };
  const hiddenHere = createHiddenHere(ctx);
  const unseen = () => hiddenHere().passages;
  const semanticSource = () => sources.find((source) => source.layer === "semantic");
  const unmeasuredNoted = new Set<string>();
  /** Said once per model: no floor was measured for it (`UNANCHORED_FLOORS`). */
  const noteUnmeasured = (modelId: string) => {
    if (unmeasuredNoted.has(modelId)) return;
    unmeasuredNoted.add(modelId);
    ctx.log.info({ modelId }, "search by meaning: no floor measured for this model, so results by meaning alone are let in without one");
  };

  const suggester = createSuggester(
    sqlite,
    (error) => ctx.log.error({ err: error }, "the word list of the search index could not be read: the index may need building again"),
    () => hiddenHere().words,
  );

  const shared: SearchShared = { ctx, sources, owners, ownedHere, unseen, suggester };
  const { forReference, understand, ownWithEveryWord, keywordSearch, rescore } = createWordSearch(shared);
  const searchPassages = createPassageSearch(shared, understand);
  const erase = createErasing(ctx);
  const writing = createIndexWriting(ctx, { owners, erasing: erase.erasing });

  const service: SearchService = {
    searchPassages,

    upsert(entity) {
      return writing.upsert(entity);
    },

    syncKind(kind, entities) {
      const given = synced.get(kind) ?? new Map<string, string>();
      synced.set(kind, given);
      // What the index holds now, not what it was last given: rows can go by other means (Erase everything's
      // `eraseAllBut`), and an item whose row went is written again even when it is unchanged.
      const held = new Set(sqlite.prepare("SELECT entity_id FROM search_entities WHERE kind = ?").pluck().all(kind) as string[]);
      const seen = new Set<string>();
      for (const entity of entities) {
        seen.add(entity.entityId);
        const fingerprint = JSON.stringify(entity);
        if (given.get(entity.entityId) === fingerprint && held.has(entity.entityId)) continue;
        service.upsert(entity);
        given.set(entity.entityId, fingerprint);
      }
      for (const entityId of held) {
        if (seen.has(entityId)) continue;
        service.remove(kind, entityId);
      }
      // And nothing is remembered of an item that is gone, however it went.
      for (const entityId of given.keys()) if (!seen.has(entityId)) given.delete(entityId);
    },

    remove(kind, entityId) {
      synced.get(kind)?.delete(entityId);
      writing.remove(kind, entityId);
    },

    scrubbing: erase.scrubbing,
    erasePending: erase.erasePending,
    emptyLogSoon: erase.emptyLogSoon,
    setEraseInlineBytes: erase.setEraseInlineBytes,

    async search(params) {
      const started = performance.now();
      const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);
      const offset = Math.max(params.offset ?? 0, 0);
      // Ranked from the same results whatever page is asked for (`RANKED_AT_LEAST`), so that pages follow on.
      const window = Math.max(limit + offset, RANKED_AT_LEAST);
      const q = params.q.trim();
      const warnings: SearchResponse["warnings"] = [];

      const semanticReady = sources.some((source) => source.layer === "semantic" && source.isAvailable());
      let mode = params.mode ?? (semanticReady ? "hybrid" : "keyword");
      if (mode !== "keyword" && !semanticReady) {
        warnings.push({
          source: "semantic",
          message: "Search by meaning is not set up, so this is a keyword search. It needs no internet once set up.",
        });
        mode = "keyword";
      }
      if (mode !== "keyword") {
        const count = (value: number) => value.toLocaleString("en-GB");
        // Asked for by meaning while the library is still being read: what is not read yet cannot be found that way.
        const reading = sources
          .filter((source) => source.layer === "semantic" && source.isAvailable())
          .map((source) => source.reading?.())
          .find((progress) => progress);
        if (reading && reading.done < reading.total) {
          warnings.push({
            source: "semantic-reading",
            message: reading.underWay
              ? `Search by meaning is still reading your library: ${count(reading.done)} of ${count(reading.total)} passages so far. Until it has finished, some things are not found by meaning.`
              : `Search by meaning has read ${count(reading.done)} of ${count(reading.total)} passages of your library and stopped there: the rest are not found by meaning. It carries on from Settings, under Search by meaning.`,
          });
        }
      }

      // Whatever kinds were asked for: the caller shows reference results beside any of them.
      const later =
        params.reference === "later"
          ? {
              referenceToCome:
                Boolean(q) &&
                mode !== "semantic" &&
                ctx.services.settings.get("search.includeReference") &&
                sources.some((source) => source.layer === "reference" && source.isAvailable()),
            }
          : {};

      if (!q) {
        return {
          query: q,
          mode,
          relaxed: false,
          everyWord: 0,
          ignored: [],
          alsoSearched: [],
          didYouMean: null,
          total: 0,
          results: [],
          places: [],
          placesFirst: false,
          card: null,
          householdShown: null,
          facets: {},
          warnings,
          ...later,
          tookMs: 0,
        };
      }

      const { parsed, also } = understand(q, params.exact);
      const intent = intentFor(parsed);
      const active = sources.filter((source) => {
        if (!source.isAvailable()) return false;
        if (source.layer === "semantic") return mode !== "keyword";
        // A module answering from its own table is one of Outpost's own results: it does not wait with the archives.
        // Asked on every tab, so that its count beside the tabs stays the same whichever is chosen (it is cheap: a table of names).
        if (source.layer === "local") return mode !== "semantic" && !params.tag;
        if (params.reference === "later") return false;
        if (params.kinds?.length && !params.kinds.includes("reference")) return false;
        return mode !== "semantic" && ctx.services.settings.get("search.includeReference");
      });
      // Meaning and the modules' own tables are asked first: the query's vector is worked out in another
      // thread while the words are searched here, instead of after.
      const early = new Map(
        active
          .filter((source) => !source.searchInParts)
          .map((source) => {
            // A table of names is asked for the words that matter: "how to" would match every name with "to" in it.
            const words =
              source.layer === "local"
                ? q
                    .split(/\s+/)
                    .filter((word) => !STOP_WORDS.has(word.toLowerCase()))
                    .join(" ") || q
                : q;
            // Another household's passages are left out where they are looked for, so that they take no places.
            const asked = source.search({ q: words, kinds: params.kinds, limit: window, exclude: unseen(), signal: params.signal });
            asked.catch(() => undefined);
            return [source, asked] as const;
          }),
      );
      const keyword =
        mode === "semantic"
          ? {
              results: [],
              relaxed: false,
              everyWord: 0,
              facets: {} as Record<string, number>,
              total: 0,
              terms: weighTerms(sqlite, parsed, undefined, unseen()),
              didYouMean: null,
              held: { everyWord: new Set<string>(), trusted: new Set<string>() },
            }
          : keywordSearch(params, parsed, window);
      const lexical: SearchResult[] = [...keyword.results];
      const places: SearchResult[] = [];
      let meaning: SearchResult[] = [];

      const answers = await Promise.allSettled(
        active.map(async (source) => {
          const asked = early.get(source);
          if (asked) return asked;
          // Every collection's best matches, however far down the list this page is, so
          // that the count and the pages do not change from one page to the next.
          const nouns = titleWords(parsed);
          const forCollections = forReference(q, parsed).parsed;
          const { results, outcome } = await gatherParts(source, {
            q: plainQuery(forCollections) || q,
            alternate: alternateQuery(forCollections),
            parsed: forCollections,
            widen: keyword.everyWord < FEW,
            rank: (found, options) =>
              rescore(
                found,
                keyword.terms,
                parsed.excluded,
                options?.titleAnswers === false ? undefined : nouns,
                intent,
                keyword.held.everyWord,
              ),
            signal: params.signal,
            budgetMs: referenceBudgets.onePartMs,
          });
          const problem = outcome.message ?? missingMessage(outcome.missing);
          if (problem) warnings.push({ source: source.id, message: problem });
          return results;
        }),
      );
      answers.forEach((answer, index) => {
        const source = active[index]!;
        if (answer.status === "fulfilled") {
          if (source.layer === "semantic") {
            // Found by meaning, an item kept per household is found only in its own, as by words.
            meaning = answer.value.filter(foundHere);
            return;
          }
          if (source.layer === "reference") {
            // Already on the one scale (`rank` above), best first; beside a person's own, a little behind (`OWN_FIRST`).
            const found = answer.value.map((result) => ({ ...result, score: Math.round(result.score * OWN_FIRST * 1000) / 1000 }));
            lexical.push(...found);
            if (found.length > 0) keyword.facets.reference = (keyword.facets.reference ?? 0) + found.length;
            return;
          }
          // Places and repeaters: scored from their names, never lower than half their own table's order says.
          const found = answer.value
            .map((result) => {
              const parts = scoreFields(keyword.terms, { title: result.title, heading: result.subtitle, text: "" });
              return { ...result, score: Math.max(parts.score, 0.5 * result.score), why: reasonFor(parts) || "Matches the name" };
            })
            .sort((a, b) => b.score - a.score);
          const sourceKind = source.kind ?? source.id;
          if (found.length > 0) keyword.facets[sourceKind] = found.length;
          // Asked for by kind, they are the results; on "Everything" they wait in their own strip, out of the main list;
          // on another kind's tab only their count is wanted.
          if (params.kinds?.includes(sourceKind)) lexical.push(...found);
          else if (!params.kinds?.length) places.push(...found);
        } else {
          // A message written for a person is passed on; anything else (a raw library error) is put in words.
          warnings.push({
            source: source.id,
            message:
              answer.reason instanceof AppError
                ? answer.reason.message
                : "One part of the search did not answer, so its results are left out. The rest are shown.",
          });
        }
      });

      // One scale: every result found by words was scored by the same rule, so they are simply put in order.
      let results = [...lexical].sort((a, b) => b.score - a.score);
      if (mode !== "keyword" && meaning.length > 0) {
        results = blendMeaning(
          results,
          meaning,
          {
            keywordWeight: ctx.services.settings.get("search.hybrid.keywordWeight"),
            semanticWeight: ctx.services.settings.get("search.hybrid.semanticWeight"),
          },
          keyword.held,
          mode === "semantic" ? MEANING_ONLY : besideWordsFor(semanticSource()?.modelId?.() ?? null, noteUnmeasured),
        );
      }
      // No word of the query is in any passage, and nothing is close in meaning: what is nearest to it is not about
      // it. Held back, and counted, so that the screen can say "Nothing matches" and offer them with a press. Not when
      // the person chose "By meaning", and not when a passage is plainly near ("purification" for a page on making
      // water safe).
      let looseHeld = 0;
      if (
        !params.loose &&
        mode === "hybrid" &&
        keyword.total === 0 &&
        parsed.required.length > 0 &&
        Math.max(0, ...meaning.map((result) => result.score)) < LOOSE_BELOW &&
        countTerms(sqlite, parsed, unseen()).every((count) => count === 0)
      ) {
        const kept = results.filter((result) => result.sources.some((source) => source !== "semantic"));
        looseHeld = results.length - kept.length;
        results = kept;
      }
      results = onDeviceFirst(results);
      // One title once: a collection, the document made from it and its catalogue entry are one row.
      const { results: once, collapsed } = collapseSameTitles(results);
      results = once;
      places.sort((a, b) => b.score - a.score);
      const firstPage = offset === 0 && !params.kinds?.length && !params.tag;
      const card = firstPage ? (firstCard(cardSources, cardQuery(q, parsed)) ?? placeCard(q, places, keyword.everyWord)) : null;
      const households = ctx.services.households;
      const householdShown =
        results.some((result) => PER_HOUSEHOLD.has(result.kind)) && households.list().length > 1 ? households.current().name : null;

      return {
        query: q,
        mode,
        relaxed: keyword.relaxed,
        notInLibrary: keyword.notInLibrary ?? [],
        apart: keyword.apart ?? false,
        everyWord: keyword.everyWord,
        ignored: parsed.ignored ?? [],
        alsoSearched: also,
        // Offered only while the words find little: a suggestion beside a full page would be noise. Results by
        // meaning alone do not count: for a word mistyped they are guesses, and the word put right finds the page.
        didYouMean:
          results.filter((result) => result.sources.some((source) => source !== "semantic")).length < FEW ? keyword.didYouMean : null,
        // Results found another way can only add to what the words found.
        total: Math.max(results.length, keyword.total - collapsed),
        looseHeld,
        results: results.slice(offset, offset + limit),
        places: places.slice(0, PLACES_SHOWN),
        placesFirst: looksLikeAName(q, places),
        card,
        householdShown,
        facets: keyword.facets,
        warnings,
        ...later,
        tookMs: Math.round(performance.now() - started),
      };
    },

    async searchReference(params) {
      const q = params.q.trim();
      const source = sources.find((candidate) => candidate.layer === "reference" && candidate.searchInParts && candidate.isAvailable());
      if (!q || !source || !ctx.services.settings.get("search.includeReference")) {
        params.onStart?.(0);
        return { collections: 0, searched: 0, missing: [], message: null };
      }
      // kiwix-serve is asked for the words that matter (and once more for them said another way), and what it
      // finds is put on the same scale as everything else.
      const { parsed, instead } = forReference(q, understand(q, params.exact).parsed);
      if (instead) params.onInstead?.(instead);
      const terms = weighTerms(sqlite, parsed, undefined, unseen());
      const nouns = titleWords(parsed);
      const intent = intentFor(parsed);
      const { onInstead: _onInstead, ...rest } = params;
      return source.searchInParts!({
        ...rest,
        widen: ownWithEveryWord(parsed) < FEW,
        q: plainQuery(parsed) || q,
        alternate: alternateQuery(parsed),
        parsed,
        rank: (results, options) => rescore(results, terms, parsed.excluded, options?.titleAnswers === false ? undefined : nouns, intent),
        budgetMs: referenceBudgets.inPartsMs,
      });
    },

    addSource(source) {
      sources.push(source);
    },

    addCards(source) {
      cardSources.push(source);
    },

    // What other modules ask of the index's own tables (held.ts).
    ...createSearchHeld(ctx, (chunkIds) => service.getChunks(chunkIds)),

    getChunks(chunkIds) {
      if (chunkIds.length === 0) return [];
      const rows = sqlite
        .prepare(
          `SELECT c.id AS chunkId, e.kind AS kind, e.entity_id AS entityId, e.title AS title, e.url AS url,
                  e.source_path AS sourcePath, e.collection AS collection, c.ordinal AS ordinal, c.heading AS heading,
                  c.text AS text, c.page AS page, c.char_start AS charStart, c.char_end AS charEnd,
                  c.content_hash AS contentHash, c.index_version AS indexVersion
           FROM chunks c JOIN search_entities e ON e.id = c.entity_row_id
           WHERE c.id IN (${chunkIds.map(() => "?").join(",")})`,
        )
        .all(...chunkIds) as ChunkRecord[];
      const order = new Map(chunkIds.map((id, index) => [id, index]));
      return rows.sort((a, b) => (order.get(a.chunkId) ?? 0) - (order.get(b.chunkId) ?? 0));
    },

    stats() {
      // Only what the current household may find: another household's plans, supplies and sheets are not counted.
      const household = ctx.services.households.currentId();
      const entities: Record<string, number> = {};
      for (const row of sqlite
        .prepare(
          `SELECT kind, json_extract(meta, '$.household') AS household, json_extract(meta, '$.households') AS households
           FROM search_entities`,
        )
        .all() as Array<{ kind: string; household: unknown; households: unknown }>) {
        if (!belongsTo({ kind: row.kind, households: householdsOf(row.household, row.households) }, household)) continue;
        entities[row.kind] = (entities[row.kind] ?? 0) + 1;
      }
      const total = db.select({ n: sql<number>`count(*)` }).from(chunks).get()?.n ?? 0;
      return { entities, chunks: total - unseen().size };
    },

    onChunksChanged: writing.onChunksChanged,
    onChunksRenumbered: writing.onChunksRenumbered,
  };

  return service;
}
