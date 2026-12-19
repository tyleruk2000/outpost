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
import { REFERENCE_BESIDE_OWN } from "@outpost/shared";
import { and, eq, sql } from "drizzle-orm";
import type { AppContext } from "../../core/context.ts";
import { AppError } from "../../core/errors.ts";
import { chunks, searchEntities } from "../../db/schema.ts";
import { emptyLog } from "../database/erase.ts";
import { BUILT_IN_MODEL_ID } from "../semantic/built-in-model.ts";
import { type AlsoIn, type CardSource, cardQuery, collapseSameTitles, firstCard, type SearchCard, waterCard } from "./cards.ts";
import { type ChunkOptions, chunkSections, type Section } from "./chunker.ts";
import { reciprocalRankFusion } from "./fusion.ts";
import { adjusted, adjustFor, applied, type Intent, intentOf, plainIntent, saysWhatItIs } from "./intent.ts";
import {
  countTerms,
  FEW,
  forgetPassageCount,
  markInstructions,
  markPassages,
  passageCount,
  type RankedItem,
  RELAXED_COVERAGE,
  rankKeyword,
  weighTerms,
} from "./keyword.ts";
import { belongsTo, createOwners, householdsOf } from "./owners.ts";
import {
  alternateQuery,
  expandQuery,
  groupExpression,
  type ParsedQuery,
  parseQuery,
  plainQuery,
  type Segment,
  STOP_WORDS,
  titleWords,
  toFtsQuery,
  toSegments,
} from "./query.ts";
import { holdsExcluded, reasonFor, type ScoringTerm, scoreFields, tokenize } from "./score.ts";
import { createSuggester, type Suggestion } from "./suggest.ts";

/** Bumped when chunking or indexing rules change in a way that needs a rebuild. */
export const INDEX_VERSION = 1;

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

export interface SearchResult {
  kind: string;
  entityId: string;
  title: string;
  titleSegments: Segment[];
  subtitle: string | null;
  collection: string | null;
  /** In-app route that opens the source, at the matching page when there is one. */
  url: string;
  tags: string[];
  /** 0–1 on one scale for every source (score.ts): not relative to the best result. */
  score: number;
  /** Why it is here, in a few words ("All 3 words, side by side"). */
  why?: string;
  passages: ResultPassage[];
  /** Which layers found this result. */
  sources: string[];
  /** Results further down with the same title (a collection, its document, its catalogue entry), shown under this one. */
  alsoIn?: AlsoIn[];
}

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

export interface SearchResponse {
  query: string;
  mode: "keyword" | "semantic" | "hybrid";
  /** True when too few results had every word, and results holding most of them were added after those that do. */
  relaxed: boolean;
  /** How many items hold every word that matters. */
  everyWord: number;
  /** Words typed that only shape the question ("how", "to"), left out of matching and ranking. */
  ignored: string[];
  /** Other spellings and ways of saying the words typed that were searched as well ("tire" for "tyre"). */
  alsoSearched: string[];
  /** A word typed is in no passage, or almost none, and a near word is common: the query with it in place. */
  didYouMean: Suggestion | null;
  total: number;
  results: SearchResult[];
  /** Places and repeaters whose names match, kept out of the results list. */
  places: SearchResult[];
  /** The query looks like one of their names, a callsign or a frequency: show them first. */
  placesFirst: boolean;
  /** The one place in Outpost that is plainly the answer (cards.ts), on the first page only. Null when none is. */
  card: SearchCard | null;
  /**
   * The current household's name, when there are several and the results hold what one
   * household keeps (its plans, its supplies): those are that household's only.
   */
  householdShown: string | null;
  facets: Record<string, number>;
  /** Sources that could not answer, with a reason a person can read. */
  warnings: Array<{ source: string; message: string }>;
  /**
   * Only when asked with `reference: "later"`: true when there are reference collections
   * to search for this, so asking `searchReference` is worth it.
   */
  referenceToCome?: boolean;
  tookMs: number;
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

/**
 * A passage found by meaning alone is kept only when it is at least this similar to the
 * question. The model that comes with Outpost scores unrelated text at about 0.1 to 0.3
 * and a passage on the subject at 0.4 and more, with exceptions both ways; this cuts the
 * clearly unrelated and no more.
 */
export const SIMILARITY_FLOOR = 0.3;

/**
 * A passage found by meaning alone is also dropped when it is this much less similar to
 * the question than the nearest passage is: when one passage is clearly the one, the
 * also-rans are left out, and a small model reads less that is beside the point.
 */
export const SIMILARITY_WINDOW = 0.2;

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
 * What ends a search of reference collections when its budget is spent. The seam a test
 * stands in for, to end it at a moment of its own choosing rather than by the machine's clock.
 */
export const referenceClock = { budget: (ms: number): AbortSignal => AbortSignal.timeout(ms) };

/** How long a search waits for reference collections altogether. Tests shorten these; nothing else changes them. */
export const referenceBudgets = {
  /** A search that answers in one part holds everything back while it waits, so it waits less. */
  onePartMs: 10_000,
  /** A search of reference collections on their own, which sends each collection's results as they come. */
  inPartsMs: 30_000,
};

/**
 * What a reference article whose title is the answer ("Bowline" for "how to tie a bowline": every
 * word of the title is a word of the question, and it holds every word a title would)
 * gains on top of its score. kiwix-serve's title search finds these; its full text often
 * ranks them below long pages that mention the words many times.
 */
export const TITLE_MATCH_BONUS = 0.15;

/**
 * Among results that are nearly as good, a person's own come first: where reference
 * articles and the library's own items are one list, an article's score counts this much
 * of itself. A reference article has to be clearly better to come above a page the person
 * chose to keep. The reference collections' own list is not changed.
 */
export const OWN_FIRST = REFERENCE_BESIDE_OWN;

/** True when a title is the answer by its words alone (see `TITLE_MATCH_BONUS`). */
export function titleIsAnswer(title: string, terms: ScoringTerm[], nouns: string[]): boolean {
  const words = tokenize(title).filter((token) => !STOP_WORDS.has(token.raw));
  if (words.length === 0 || nouns.length === 0) return false;
  const query = new Set(terms.flatMap((term) => term.forms.flatMap((form) => form.stems)));
  const inTitle = new Set(words.map((token) => token.stem));
  // Each noun, or another way of saying it ("tire" for "tyre"), in the title.
  const held = (noun: string) => {
    const stems = tokenize(noun).map((token) => token.stem);
    if (stems.every((one) => inTitle.has(one))) return true;
    const term = terms.find((candidate) => candidate.forms[0]?.stems.join(" ") === stems.join(" "));
    return Boolean(term?.forms.some((form) => form.stems.every((one) => inTitle.has(one))));
  };
  return words.every((token) => query.has(token.stem)) && nouns.every(held);
}

/** Each collection ranks its own articles; take them in turn so one large collection does not crowd out the rest. */
export function inTurn(parts: ReferencePart[]): SearchResult[] {
  const results: SearchResult[] = [];
  const depth = Math.max(0, ...parts.map((part) => part.results.length));
  for (let rank = 0; rank < depth; rank += 1) {
    for (const part of parts) {
      const hit = part.results[rank];
      if (hit) results.push(hit);
    }
  }
  return results;
}

/** Names the collections missing from a search, as a sentence. Null when none is. */
export function missingMessage(missing: ReferenceOutcome["missing"]): string | null {
  if (missing.length === 0) return null;
  const names = (reason: "slow" | "failed") =>
    missing
      .filter((item) => item.reason === reason)
      .map((item) => `“${item.title}”`)
      .join(", ");
  const slow = names("slow");
  const failed = names("failed");
  return [
    slow ? `Not searched in time, so missing from these results: ${slow}.` : "",
    failed ? `Could not be searched, so missing from these results: ${failed}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Runs a search in parts to its end and gives the whole of it, in a settled order. */
export async function gatherParts(
  source: SearchSource,
  params: Omit<ReferenceSearchParams, "onPart" | "onStart">,
): Promise<{ results: SearchResult[]; outcome: ReferenceOutcome }> {
  const parts: ReferencePart[] = [];
  const outcome = await source.searchInParts!({
    ...params,
    onPart: (part) => {
      if (part.done === false) return;
      const at = parts.findIndex((other) => other.collectionId === part.collectionId);
      if (at === -1) parts.push(part);
      else parts[at] = part;
    },
  });
  // The order collections answered in is chance; their names are not.
  parts.sort((a, b) => a.title.localeCompare(b.title) || a.collectionId.localeCompare(b.collectionId));
  return { results: inTurn(parts), outcome };
}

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

export interface SearchService {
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

/**
 * Kinds whose text can be replaced by an encrypted message: their passages are always taken
 * out of the index with erasing on, so that when one is encrypted no word it ever held is left
 * in the index's own tables (an ordinary delete leaves entries that hold the words it removed).
 */
export const ENCRYPTABLE_KINDS = new Set(["note", "medical", "plan", "supply"]);
/** Freed space an encrypting save writes over at once, on the server's thread; more goes to a job. */
const ERASE_INLINE_BYTES = 16 * 1024 * 1024;
/** How long apart the write-ahead log is tried again when a reader kept it from being emptied. */
const EMPTY_LOG_WAITS_MS = [250, 1000, 2000, 5000, 10_000, 30_000, 60_000, 120_000, 300_000];

declare module "../../core/context.ts" {
  interface Services {
    search: SearchService;
  }
}

const TAG_SEPARATOR = " , ";

/**
 * The one kind of result that is not on this device: an entry of the catalogue, which would have to be
 * downloaded first. However well it matches, it comes after everything that can be opened now, so that
 * with the internet down the top of the list is still of use. Each part keeps its own order.
 */
export const TO_DOWNLOAD = "catalog";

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

export const resultKey = (result: { kind: string; entityId: string }) => `${result.kind}:${result.entityId}`;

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

/** What kind of question it is (intent.ts), from the words that matter, their other ways of being said, and the small words. */
export function intentFor(parsed: ParsedQuery): Intent {
  return intentOf({
    words: parsed.required.flatMap((term, index) => [term, ...(parsed.alternatives?.[index] ?? [])]),
    ignored: parsed.ignored ?? [],
    practical: parsed.practical,
    typed: parsed.required,
  });
}

/** The reason for a result, and what the priors did to it: "All 3 words; favoured: first aid source". */
export function withNotes(why: string, notes: string[]): string {
  return [why, ...notes].filter(Boolean).join("; ");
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

/** Appends the page to a document URL so the viewer opens where the match is. */
function withPage(url: string, page: number | null): string {
  if (page === null) return url;
  return `${url}${url.includes("?") ? "&" : "?"}page=${page}`;
}

export function createSearchService(ctx: AppContext): SearchService {
  const { db, sqlite } = ctx;
  const sources: SearchSource[] = [];
  const cardSources: CardSource[] = [waterCard];
  /** What `syncKind` was last given, by kind and item, so that an unchanged item is not written again. */
  const synced = new Map<string, Map<string, string>>();
  const chunkListeners: Array<(entityRowId: number) => void> = [];
  const renumberListeners: Array<(moves: Array<[from: number, to: number]>) => void> = [];

  const chunkOptions = (): ChunkOptions => ({
    size: ctx.services.settings.get("indexing.chunkSize"),
    overlap: ctx.services.settings.get("indexing.chunkOverlap"),
  });

  const insertChunk = sqlite.prepare(
    `INSERT INTO chunks (entity_row_id, ordinal, title, tags, heading, text, page, char_start, char_end, content_hash, index_version)
     VALUES (@entityRowId, @ordinal, @title, @tags, @heading, @text, @page, @charStart, @charEnd, @contentHash, @indexVersion)`,
  );
  /** A passage again under a new number, with its vectors; then the old one taken out. */
  const renumberChunk = {
    copy: sqlite.prepare(
      `INSERT INTO chunks (entity_row_id, ordinal, title, tags, heading, text, page, char_start, char_end, content_hash, index_version)
       SELECT entity_row_id, ordinal, @title, @tags, heading, text, page, char_start, char_end, content_hash, index_version FROM chunks WHERE id = @id`,
    ),
    vectors: sqlite.prepare(
      `INSERT INTO embeddings (chunk_id, model_id, vector, content_hash, created_at)
       SELECT @to, model_id, vector, content_hash, created_at FROM embeddings WHERE chunk_id = @id`,
    ),
    remove: sqlite.prepare("DELETE FROM chunks WHERE id = ?"),
  };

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
  /** The passages `upsert` gave new numbers (old → new), for the listeners once it returns. */
  let renumbered: Array<[from: number, to: number]> = [];

  const upsert = sqlite.transaction((entity: IndexEntity) => {
    const now = Date.now();
    const tags = (entity.tags ?? []).join(TAG_SEPARATOR);
    const existing = db
      .select()
      .from(searchEntities)
      .where(and(eq(searchEntities.kind, entity.kind), eq(searchEntities.entityId, entity.entityId)))
      .get();

    const values = {
      kind: entity.kind,
      entityId: entity.entityId,
      title: entity.title,
      subtitle: entity.subtitle ?? null,
      collection: entity.collection ?? null,
      url: entity.url,
      sourcePath: entity.sourcePath ?? null,
      meta: {
        ...entity.meta,
        tags: entity.tags ?? [],
        ...(entity.household ? { household: entity.household } : entity.households ? { households: entity.households } : {}),
      },
      updatedAt: now,
    };
    let rowId: number;
    if (existing) {
      rowId = existing.id;
      db.update(searchEntities).set(values).where(eq(searchEntities.id, rowId)).run();
    } else {
      rowId = Number(db.insert(searchEntities).values(values).run().lastInsertRowid);
    }
    owners.noteItem(rowId, { kind: entity.kind, households: householdsOf(entity.household, entity.households) });

    let passages = chunkSections(entity.sections, chunkOptions());
    if (passages.length === 0) {
      // Keep the entity findable by title and tags even when it has no body text.
      passages = [{ ordinal: 0, text: "", heading: "", page: null, charStart: 0, charEnd: 0, contentHash: "" }];
    }

    const current = existing
      ? db
          .select({
            id: chunks.id,
            title: chunks.title,
            tags: chunks.tags,
            ordinal: chunks.ordinal,
            contentHash: chunks.contentHash,
            indexVersion: chunks.indexVersion,
            heading: chunks.heading,
            page: chunks.page,
          })
          .from(chunks)
          .where(eq(chunks.entityRowId, rowId))
          .orderBy(chunks.ordinal)
          .all()
      : [];
    const sameContent =
      current.length === passages.length &&
      current.every((row, index) => {
        const passage = passages[index]!;
        return (
          row.contentHash === passage.contentHash &&
          row.indexVersion === INDEX_VERSION &&
          row.heading === passage.heading &&
          row.page === passage.page
        );
      });

    if (sameContent) {
      // Text is unchanged, so the vectors made from it still hold. Only a new title or new
      // tags need the passages indexed again, and then each is put back under a new number
      // with its vectors, never updated in place: a passage taken out of the full-text index
      // and put back under the same number cannot later be erased from it safely (in SQLite
      // 3.54, erasing it with secure-delete on, as an encrypting save does, breaks the index).
      const stale = current.filter((row) => row.title !== entity.title || row.tags !== tags);
      for (const row of stale) {
        const to = Number(renumberChunk.copy.run({ id: row.id, title: entity.title, tags }).lastInsertRowid);
        renumberChunk.vectors.run({ id: row.id, to });
        renumberChunk.remove.run(row.id);
        owners.notePassage(to, rowId);
        renumbered.push([row.id, to]);
      }
      return { chunks: passages.length, changed: false, rowId };
    }

    db.delete(chunks).where(eq(chunks.entityRowId, rowId)).run();
    for (const passage of passages) {
      const inserted = insertChunk.run({
        entityRowId: rowId,
        ordinal: passage.ordinal,
        title: entity.title,
        tags,
        heading: passage.heading,
        text: passage.text,
        page: passage.page,
        charStart: passage.charStart,
        charEnd: passage.charEnd,
        contentHash: passage.contentHash,
        indexVersion: INDEX_VERSION,
      });
      owners.notePassage(Number(inserted.lastInsertRowid), rowId);
    }
    return { chunks: passages.length, changed: true, rowId };
  });

  /**
   * The passages the current household may not see (another household's plans, supplies and medical sheets), and how
   * many of them hold each word as written. Everything that tells what the library holds (how many passages hold a
   * word, the word list for "Did you mean", which items hold every word) leaves them out, or a search in one household
   * would say what another's sheets say. Read again whenever the database or the current household has changed: few
   * items are kept per household, so it is quick.
   */
  const privatePassages = sqlite.prepare(
    `SELECT c.id AS id, c.title AS title, c.heading AS heading, c.text AS text,
            json_extract(e.meta, '$.household') AS household, json_extract(e.meta, '$.households') AS households
     FROM search_entities e JOIN chunks c ON c.entity_row_id = e.id
     WHERE json_extract(e.meta, '$.household') IS NOT NULL OR json_extract(e.meta, '$.households') IS NOT NULL`,
  );
  const changesSoFar = sqlite.prepare("SELECT total_changes() AS n").pluck();
  let hiddenKept: { key: string; passages: ReadonlySet<number>; words: ReadonlyMap<string, number> } | null = null;
  function hiddenHere(): { passages: ReadonlySet<number>; words: ReadonlyMap<string, number> } {
    const household = ctx.services.households.currentId();
    const key = `${household} ${changesSoFar.get() as number}`;
    if (hiddenKept?.key === key) return hiddenKept;
    const passages = new Set<number>();
    const words = new Map<string, number>();
    for (const row of privatePassages.all() as Array<{
      id: number;
      title: string;
      heading: string;
      text: string;
      household: unknown;
      households: unknown;
    }>) {
      if (belongsTo({ kind: "", households: householdsOf(row.household, row.households) }, household)) continue;
      passages.add(row.id);
      // As the word list reads them (unicode61, diacritics removed): each word once per passage.
      const seen = new Set(
        `${row.title} ${row.heading} ${row.text}`
          .normalize("NFKD")
          .replace(/\p{M}/gu, "")
          .toLowerCase()
          .split(/[^\p{L}\p{N}]+/u)
          .filter(Boolean),
      );
      for (const word of seen) words.set(word, (words.get(word) ?? 0) + 1);
    }
    hiddenKept = { key, passages, words };
    return hiddenKept;
  }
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

  /**
   * The question as reference collections are asked it. A word typed that no passage of the
   * library holds, with a near word that some do ("purifiy" and "purify", as "Did you mean"
   * finds it), is asked for both ways: kiwix-serve knows nothing of typing slips, and a slip
   * finds nothing there either. The word as typed stays first and counts in full, so a
   * real word the library happens not to hold ("bowline") still finds its articles first.
   */
  function forReference(q: string, parsed: ParsedQuery): { parsed: ParsedQuery; instead: Suggestion | null } {
    if (parsed.required.length === 0) return { parsed, instead: null };
    const counts = countTerms(sqlite, parsed, unseen());
    if (!counts.some((count) => count === 0)) return { parsed, instead: null };
    const alternatives = parsed.required.map((_, index) => [...(parsed.alternatives?.[index] ?? [])]);
    let changed = false;
    parsed.required.forEach((term, index) => {
      if (counts[index] !== 0 || parsed.quoted?.[index] || parsed.joined?.[index] || term.includes(" ")) return;
      const word = suggester.nearest(term, 0, parsed.required);
      if (!word) return;
      alternatives[index] = [word, ...alternatives[index]!.filter((other) => other !== word)];
      changed = true;
    });
    if (!changed) return { parsed, instead: null };
    return { parsed: { ...parsed, alternatives }, instead: suggester.suggest(q, parsed, counts, false) };
  }

  /** What was typed, ready to search: the words that matter and, unless asked not to, other ways of saying them. */
  function understand(q: string, exact?: boolean): { parsed: ParsedQuery; also: string[] } {
    const parsed = parseQuery(q);
    return exact ? { parsed, also: [] } : expandQuery(parsed, (word) => suggester.holds(word));
  }

  /** How many of the person's own items hold every word, counted up to `FEW`: enough to know whether they have plenty. */
  function ownWithEveryWord(parsed: ParsedQuery): number {
    const all = toFtsQuery(parsed, "all", undefined, false);
    if (!all) return 0;
    const row = sqlite
      .prepare(
        `SELECT count(*) AS n FROM (SELECT DISTINCT c.entity_row_id FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid
          JOIN search_entities e ON e.id = c.entity_row_id
          WHERE chunks_fts MATCH ? AND e.kind <> ? AND c.id NOT IN (SELECT value FROM json_each(?)) LIMIT ${FEW})`,
      )
      .get(all, TO_DOWNLOAD, JSON.stringify([...unseen()])) as { n: number };
    return row.n;
  }

  function keywordSearch(
    params: SearchParams,
    parsed: ParsedQuery,
    window: number,
  ): {
    results: SearchResult[];
    relaxed: boolean;
    everyWord: number;
    facets: Record<string, number>;
    total: number;
    terms: ScoringTerm[];
    didYouMean: Suggestion | null;
    held: WordsHeld;
    notInLibrary?: string[];
    apart?: boolean;
  } {
    // Passages holding each word: for its weight, and to see whether a word is in the library at all.
    const counts = parsed.required.length > 1 ? countTerms(sqlite, parsed, unseen()) : undefined;
    const intent = intentFor(parsed);
    const ranking = rankKeyword(sqlite, parsed, {
      whatToDo: intent.whatToDo ? intent.subject : undefined,
      kinds: params.kinds,
      tag: params.tag,
      window,
      toDownload: TO_DOWNLOAD,
      counts,
      owners,
      household: ctx.services.households.currentId(),
      // A short word is a letter away from some word or other ("kid" from "kit"): that it has a neighbour says nothing.
      hidden: unseen(),
      misspelt: (index) => parsed.required[index]!.length >= 5 && suggester.nearest(parsed.required[index]!, 0, parsed.required) !== null,
    });
    const didYouMean =
      ranking.total < FEW && parsed.required.length > 0
        ? suggester.suggest(params.q, parsed, counts ?? countTerms(sqlite, parsed, unseen()), ranking.everyWord === 0)
        : counts?.some((count) => count === 0)
          ? suggester.suggest(params.q, parsed, counts, false)
          : null;
    if (ranking.items.length === 0) {
      return {
        results: [],
        relaxed: false,
        everyWord: 0,
        facets: ranking.facets,
        total: 0,
        terms: ranking.terms,
        didYouMean,
        held: { everyWord: new Set(), trusted: new Set() },
        notInLibrary: ranking.notInLibrary,
      };
    }

    // Every candidate's title, collection and tags: what kind of source it is decides the mild priors (intent.ts).
    const ids = ranking.items.map((item) => item.entityRowId);
    const entities = new Map(
      (
        sqlite
          .prepare(
            `SELECT e.id AS id, e.kind AS kind, e.entity_id AS entityId, e.title AS title, e.subtitle AS subtitle,
                    e.collection AS collection, e.url AS url,
                    (SELECT c.tags FROM chunks c WHERE c.entity_row_id = e.id LIMIT 1) AS tags
             FROM search_entities e WHERE e.id IN (${ids.map(() => "?").join(",")})`,
          )
          .all(...ids) as Array<{
          id: number;
          kind: string;
          entityId: string;
          title: string;
          subtitle: string | null;
          collection: string | null;
          url: string;
          tags: string | null;
        }>
      ).map((row) => [row.id, row]),
    );
    const adjustments = new Map(
      ranking.items.map((item) => {
        const entity = entities.get(item.entityRowId);
        const tags = entity?.tags ? entity.tags.split(TAG_SEPARATOR) : [];
        // Whether a passage of it says what to do, for a question that asks (keyword.ts `whatToDo`).
        const saysWhatToDo = item.passages.some((passage) => passage.does);
        return [
          item.entityRowId,
          entity ? adjustFor(intent, { title: entity.title, collection: entity.collection, tags, saysWhatToDo }) : { factor: 1, notes: [] },
        ];
      }),
    );
    const scoreOf = (item: RankedItem) => applied(item.parts.score, adjustments.get(item.entityRowId) ?? { factor: 1 });
    // The priors reorder within each part of the list only: what can be opened now before what must be downloaded,
    // items with every word before those with most, the word as typed before words it begins.
    const part = (item: RankedItem) =>
      Number(item.kind === TO_DOWNLOAD) * 4 + Number(!item.everyWord) * 2 + Number(Boolean(item.prefixOnly));
    const ordered = plainIntent(intent)
      ? ranking.items
      : ranking.items
          .map((item, index) => ({ item, index }))
          .sort((a, b) => part(a.item) - part(b.item) || scoreOf(b.item) - scoreOf(a.item) || a.index - b.index)
          .map(({ item }) => item);
    const page = ordered.slice(0, window);
    // Snippets only for what is shown: every word that matters is marked, whichever of them a passage holds.
    // The words as typed for most; the few that hold the last word only as a beginning are marked with
    // every word, so that the beginning is matched among passages holding the rest, not across the library.
    const shownOf = (items: RankedItem[]) => items.flatMap((item) => item.passages.slice(0, 3).map((passage) => passage.chunkId));
    const begun = page.filter((item) => item.prefixOnly);
    const marked = markPassages(sqlite, toFtsQuery(parsed, "any", undefined, false)!, shownOf(page.filter((item) => !item.prefixOnly)));
    if (begun.length > 0) {
      for (const [chunkId, mark] of markPassages(sqlite, toFtsQuery(parsed, "all", undefined, true)!, shownOf(begun)))
        marked.set(chunkId, mark);
    }
    // A passage that says what to do (for a question that asks) is shown from where it says so.
    const instructions = intent.whatToDo
      ? markInstructions(
          sqlite,
          toFtsQuery(parsed, "any", undefined, false)!,
          page.flatMap((item) =>
            item.passages
              .slice(0, 3)
              .filter((passage) => passage.does)
              .map((passage) => passage.chunkId),
          ),
          intent.subject ?? new Set(),
        )
      : new Map<number, string>();
    const held: WordsHeld = { everyWord: new Set(), trusted: new Set(), otherSense: new Set() };
    const results = page.flatMap((item): SearchResult[] => {
      const entity = entities.get(item.entityRowId);
      if (!entity) return [];
      const key = resultKey(entity);
      if (item.everyWord) held.everyWord.add(key);
      // Put first only when it is about the question: a word of it in the title, a heading or a tag. A whole nursing
      // book that mentions hypothermia on one page means the same as the question too, and is not what to open first.
      if (adjustments.get(item.entityRowId)?.trusted && item.parts.title > 0) held.trusted.add(key);
      if (adjustments.get(item.entityRowId)?.otherSense) held.otherSense?.add(key);
      const best = item.passages[0]!;
      const shown = item.passages.slice(0, 3).flatMap((passage) => {
        const snippet = instructions.get(passage.chunkId) ?? marked.get(passage.chunkId)?.snippet ?? "";
        return snippet.trim()
          ? [{ chunkId: passage.chunkId, segments: toSegments(snippet), page: passage.page, heading: passage.heading || null }]
          : [];
      });
      const titleMarked = marked.get(best.chunkId)?.titleMarked;
      return [
        {
          kind: entity.kind,
          entityId: entity.entityId,
          title: entity.title,
          titleSegments: titleMarked ? toSegments(titleMarked) : [{ text: entity.title, hit: false }],
          subtitle: entity.subtitle,
          collection: entity.collection,
          url: withPage(entity.url, best.page),
          tags: entity.tags ? entity.tags.split(TAG_SEPARATOR) : [],
          score: scoreOf(item),
          why: withNotes(reasonFor(item.parts), adjustments.get(item.entityRowId)?.notes ?? []),
          passages: shown,
          sources: ["keyword"],
        },
      ];
    });
    return {
      results,
      relaxed: ranking.relaxed,
      notInLibrary: ranking.notInLibrary,
      apart: ranking.apart,
      everyWord: ranking.everyWord,
      facets: ranking.facets,
      total: ranking.total,
      terms: ranking.terms,
      didYouMean,
      held,
    };
  }

  /**
   * Results another engine found (kiwix-serve, a module's table), scored again on the
   * shared scale from what they show. One that shows a word that was excluded is dropped,
   * and so is one showing less than `RELAXED_COVERAGE` of what the query is about: the
   * same rule as for Outpost's own items that lack a word.
   */
  function rescore(
    results: SearchResult[],
    terms: ScoringTerm[],
    excluded: string[],
    nouns?: string[],
    intent?: Intent,
    /** Filled with the results that hold every word. */
    everyWord?: Set<string>,
  ): SearchResult[] {
    /** The mild priors of intent.ts: a reference article's kind of source is its collection. */
    const prior = (result: SearchResult, text: string): SearchResult => {
      if (!intent || plainIntent(intent)) return result;
      const { factor, notes } = adjustFor(intent, {
        title: result.title,
        collection: result.collection,
        tags: result.tags,
        text,
        article: result.kind === "reference",
      });
      return { ...result, score: adjusted(result.score, factor), why: withNotes(result.why ?? "", notes) };
    };
    return results
      .flatMap((result) => {
        const fields = {
          title: result.title,
          heading: result.subtitle,
          tags: result.tags.join(" "),
          text: result.passages.map((passage) => passage.segments.map((segment) => segment.text).join("")).join(" … "),
        };
        if (holdsExcluded(excluded, fields)) return [];
        const parts = scoreFields(terms, fields);
        if (parts.found === 0 || parts.coverage < RELAXED_COVERAGE) return [];
        if (parts.found === parts.of) everyWord?.add(resultKey(result));
        const answers =
          nouns && !(intent?.medical && saysWhatItIs(intent, { collection: result.collection, article: result.kind === "reference" }));
        if (answers && titleIsAnswer(result.title, terms, nouns)) {
          // The words it lacks only say what to do ("treat"): scored on the words a title would hold, it holds them all.
          const held = new Set(nouns.map((noun) => noun.toLowerCase()));
          const titled = terms.filter((term) => term.term.split(" ").every((word) => held.has(word.toLowerCase())));
          const asTitle = titled.length > 0 && titled.length < terms.length ? scoreFields(titled, fields).score : 0;
          const score = Math.min(1, Math.round(Math.max(parts.score + TITLE_MATCH_BONUS, asTitle) * 1000) / 1000);
          // "All 3 words in the title" says more, when it is so.
          const why = parts.inTitle === parts.of ? reasonFor(parts) : "The title is what was asked";
          return [prior({ ...result, score, why }, fields.text)];
        }
        return [prior({ ...result, score: parts.score, why: reasonFor(parts) }, fields.text)];
      })
      .sort((a, b) => b.score - a.score);
  }

  /** The passages whose words match, best first, with the share of the question's words each holds. */
  function keywordPassages(
    params: PassageSearchParams,
    pool: number,
    /** With this many passages holding every word, no others are looked for. */
    enough: number,
  ): { rows: Array<{ chunkId: number; entityRowId: number; contentHash: string; coverage: number }>; relaxed: boolean } {
    const { parsed } = understand(params.q);
    const all = toFtsQuery(parsed, "all");
    if (!all) return { rows: [], relaxed: false };
    const kinds = params.kinds?.length ? params.kinds : undefined;
    // Another household's passages are not candidates at all: they would take the places of this one's.
    const hidden = unseen();
    const hiddenIds = JSON.stringify([...hidden]);
    const filters = [
      kinds ? `AND e.kind IN (${kinds.map(() => "?").join(",")})` : "",
      params.within ? "AND e.kind = ? AND e.entity_id = ?" : "",
      "AND c.id NOT IN (SELECT value FROM json_each(?))",
    ].join(" ");
    const bound = [...(kinds ?? []), ...(params.within ? [params.within.kind, params.within.entityId] : []), hiddenIds];
    const statement = sqlite.prepare(
      `SELECT c.id AS chunkId, c.entity_row_id AS entityRowId, c.content_hash AS contentHash
       FROM chunks_fts
       JOIN chunks c ON c.id = chunks_fts.rowid
       JOIN search_entities e ON e.id = c.entity_row_id
       WHERE chunks_fts MATCH ? AND c.text <> '' ${filters}
       ORDER BY bm25(chunks_fts, 8.0, 3.0, 1.0, 4.0)
       LIMIT ?`,
    );
    type Row = { chunkId: number; entityRowId: number; contentHash: string };
    const strict = (statement.all(all, ...bound, pool) as Row[]).map((row) => ({ ...row, coverage: 1 }));
    if (strict.length >= enough || parsed.required.length < 2) return { rows: strict, relaxed: false };

    // Too few passages hold every word. Passages holding any of them are candidates, and each is
    // weighed: which of the words does it hold, and how much do those words say?
    const taken = new Set(strict.map((row) => row.chunkId));
    const candidates = (statement.all(toFtsQuery(parsed, "any")!, ...bound, pool) as Row[]).filter((row) => !taken.has(row.chunkId));
    if (candidates.length === 0) return { rows: strict, relaxed: false };
    const total = passageCount(sqlite, hidden);
    const ids = candidates.map((row) => row.chunkId);
    const held = new Map<number, number>(ids.map((id) => [id, 0]));
    let whole = 0;
    parsed.required.forEach((_, index) => {
      const single = groupExpression(parsed, index, parsed.prefixLast && index === parsed.required.length - 1);
      const containing =
        (sqlite.prepare("SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH ?").get(single) as { n: number }).n -
        (
          sqlite
            .prepare("SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH ? AND rowid IN (SELECT value FROM json_each(?))")
            .get(single, hiddenIds) as { n: number }
        ).n;
      // The index's own measure of how much a word says: a word in few passages says a lot. A word the
      // library does not hold at all counts as one found in a single passage: as much as a word can say,
      // though no passage can earn it. (Counted by the formula alone it would outweigh everything in a
      // library of a few pages, and a question with one unknown word in it would find nothing.)
      const weight = Math.max(0.05, Math.log((total - Math.max(containing, 1) + 0.5) / (Math.max(containing, 1) + 0.5)));
      whole += weight;
      if (containing === 0) return;
      const with_ = sqlite
        .prepare(`SELECT rowid AS id FROM chunks_fts WHERE chunks_fts MATCH ? AND rowid IN (${ids.map(() => "?").join(",")})`)
        .all(single, ...ids) as Array<{ id: number }>;
      for (const { id } of with_) held.set(id, (held.get(id) ?? 0) + weight);
    });
    const partial = candidates
      .map((row) => ({ ...row, coverage: whole > 0 ? (held.get(row.chunkId) ?? 0) / whole : 0 }))
      .filter((row) => row.coverage >= RELAXED_COVERAGE);
    // Those that hold every word first, in the index's order; then the others, in theirs.
    return { rows: [...strict, ...partial], relaxed: strict.length === 0 && partial.length > 0 };
  }

  async function searchPassages(params: PassageSearchParams): Promise<PassageSearchResponse> {
    const limit = Math.min(Math.max(params.limit ?? 8, 1), 100);
    const q = params.q.trim();
    const semantic = sources.find((source) => source.layer === "semantic" && source.searchPassages && source.isAvailable());
    let mode = params.mode ?? (semantic ? "hybrid" : "keyword");
    if (mode !== "keyword" && !semantic) mode = "keyword";
    if (!q) return { mode, relaxed: false, hits: [] };
    // More than is wanted is fetched from each side: fusion, the limit on passages from one item and
    // the removal of repeated text all take some away.
    const pool = Math.max(limit * 4, 24);

    // Passages holding every word are topped up, to `limit`, with ones that hold most of them.
    const keyword = mode === "semantic" ? { rows: [], relaxed: false } : keywordPassages({ ...params, q }, pool, limit);
    const byWords = new Set(keyword.rows.map((row) => row.chunkId));
    const strict = keyword.rows.filter((row) => row.coverage === 1);
    const partial = keyword.rows.filter((row) => row.coverage < 1);
    const nearest =
      mode === "keyword" || !semantic
        ? []
        : await semantic.searchPassages!({
            q,
            kinds: params.kinds,
            limit: pool,
            within: params.within,
            exclude: unseen(),
            signal: params.signal,
          });
    const closest = nearest[0]?.similarity ?? 0;
    // A passage found by meaning alone must be on the subject, and not far behind the nearest one.
    const near = nearest.filter(
      (hit) => byWords.has(hit.chunkId) || (hit.similarity >= SIMILARITY_FLOOR && hit.similarity >= closest - SIMILARITY_WINDOW),
    );

    const coverage = new Map(keyword.rows.map((row) => [row.chunkId, row.coverage]));
    const similarity = new Map(near.map((hit) => [hit.chunkId, hit.similarity]));
    // Fused passage by passage: those holding every word, and those near in meaning. A passage holding
    // only some of the words is weak evidence, so it does not count as found by words here; it stays in
    // only if meaning found it too, and such passages are otherwise used when there is nothing better.
    const useMeaning = mode !== "keyword" && Boolean(semantic);
    let fused = reciprocalRankFusion(
      [
        {
          weight: ctx.services.settings.get("search.hybrid.keywordWeight"),
          items: (useMeaning ? strict : keyword.rows).map((row) => row.chunkId),
        },
        { weight: useMeaning ? semantic!.weight() : 0, items: near.map((hit) => hit.chunkId) },
      ],
      (chunkId) => String(chunkId),
      ctx.services.settings.get("search.hybrid.rrfK"),
    );
    if (useMeaning && fused.length === 0 && partial.length > 0) {
      fused = reciprocalRankFusion(
        [
          { weight: 1, items: partial.map((row) => row.chunkId) },
          { weight: 0, items: [] },
        ],
        String,
      );
    }

    // Which item each passage belongs to, and the fingerprint of its text.
    const owner = new Map<number, { entityRowId: number; contentHash: string }>();
    const ids = fused.map((entry) => entry.item);
    if (ids.length > 0) {
      const rows = sqlite
        .prepare(
          `SELECT id AS chunkId, entity_row_id AS entityRowId, content_hash AS contentHash FROM chunks WHERE id IN (${ids.map(() => "?").join(",")})`,
        )
        .all(...ids) as Array<{ chunkId: number; entityRowId: number; contentHash: string }>;
      for (const row of rows) owner.set(row.chunkId, row);
    }

    const perItem = params.within || !params.perItem ? Number.POSITIVE_INFINITY : Math.max(1, params.perItem);
    const fromItem = new Map<number, number>();
    const seenText = new Set<string>();
    const top = fused[0]?.score ?? 1;
    const hits: PassageHit[] = [];
    for (const entry of fused) {
      if (hits.length >= limit) break;
      const row = owner.get(entry.item);
      if (!row || !ownedHere(row.entityRowId)) continue;
      // The same text twice (a file kept in two places) tells a model nothing the first copy did not.
      if (row.contentHash && seenText.has(row.contentHash)) continue;
      const taken = fromItem.get(row.entityRowId) ?? 0;
      if (taken >= perItem) continue;
      fromItem.set(row.entityRowId, taken + 1);
      if (row.contentHash) seenText.add(row.contentHash);
      const [keywordRank, semanticRank] = entry.ranks as [number | null, number | null];
      hits.push({
        chunkId: entry.item,
        keywordRank,
        semanticRank,
        similarity: similarity.get(entry.item) ?? null,
        coverage: coverage.get(entry.item) ?? null,
        score: top > 0 ? entry.score / top : 0,
      });
    }
    return { mode, relaxed: keyword.relaxed, hits };
  }

  let eraseInlineBytes = ERASE_INLINE_BYTES;

  /**
   * Writes zeros over every page on the database's free list, when there is little of it
   * (`eraseInlineBytes`). SQLite has no command for it, so the pages are taken into use by a
   * blob of zeros, which SQLite writes into them, and freed again. More than that is left to a
   * `database.erase` job, which does the same in the worker a step at a time (database/erase.ts).
   */
  function eraseFreePages(): void {
    const free = () => Number(sqlite.pragma("freelist_count", { simple: true }));
    if (free() === 0) return;
    const pageSize = Number(sqlite.pragma("page_size", { simple: true }));
    if (free() * pageSize <= eraseInlineBytes) {
      try {
        sqlite.transaction(() => {
          sqlite.exec("DROP TABLE IF EXISTS outpost_erasing_now; CREATE TABLE outpost_erasing_now (zeros BLOB)");
          const fill = sqlite.prepare("INSERT INTO outpost_erasing_now (zeros) VALUES (zeroblob(?))");
          for (let left = free(), rounds = 0; left > 0 && rounds < 1000; left = free(), rounds += 1) fill.run(left * pageSize);
          sqlite.exec("DROP TABLE outpost_erasing_now");
        })();
        return;
      } catch (error) {
        // The zeros did not fit (the disk full): undone, and left to the job, which takes the pages a step at a time
        // and is tried again until it has finished. What was saved stays saved.
        ctx.log.warn({ err: error }, "freed space could not be erased at once; it is left to a task");
      }
    }
    try {
      ctx.services.database.erase({ mergeIndex: false });
    } catch (error) {
      ctx.log.warn({ err: error }, "erasing freed space could not be queued; it is tried at the next start");
    }
  }

  /** Whether the log could not be emptied after the last erasing save, and is being tried again. */
  let logPending = false;
  let logTimer: NodeJS.Timeout | undefined;
  let logClosed = false;
  ctx.onClose.push(() => {
    logClosed = true;
    if (logTimer) clearTimeout(logTimer);
  });
  /**
   * Empties the log once, if nothing keeps it from that. Never waits holding the write lock for a reader (which
   * would hold up this thread and every other writer for the busy timeout): kept busy, it says so and is tried later.
   */
  function emptyLogNow(): boolean {
    try {
      return emptyLog(sqlite, [0]);
    } catch {
      return false;
    }
  }
  function emptyLogSoon(): void {
    if (emptyLogNow()) {
      logPending = false;
      return;
    }
    logPending = true;
    if (logTimer) return;
    let attempt = 0;
    const next = () => {
      if (logClosed) return;
      const wait = EMPTY_LOG_WAITS_MS[attempt];
      if (wait === undefined) {
        logTimer = undefined;
        ctx.log.warn(
          "Something kept reading the database for over eight minutes, so the write-ahead log still holds what an encrypting save removed. It is folded in and emptied at the next erasing save or restart.",
        );
        return;
      }
      attempt += 1;
      logTimer = setTimeout(() => {
        if (logClosed) return;
        if (emptyLogNow()) {
          logPending = false;
          logTimer = undefined;
          return;
        }
        next();
      }, wait);
      logTimer.unref();
    };
    ctx.log.warn("Something was reading the database, so the write-ahead log is emptied once it has finished.");
    next();
  }

  /** How many saves are erasing as they go: the settings are turned on by the first and back by the last. */
  let erasingDepth = 0;
  const indexSecureDelete = (on: boolean) => {
    // Written out, not bound: the index only takes this setting as a whole number, and a bound number arrives as a real.
    // Both indexes: the keyword index, and the words as written that "Did you mean" chooses from.
    for (const index of ["chunks_fts", "chunks_words"]) {
      sqlite.exec(`INSERT INTO ${index}(${index}, rank) VALUES('secure-delete', ${on ? 1 : 0})`);
    }
  };
  /** Runs `work` with whatever it deletes erased: freed pages zeroed, passages taken out of the index rather than marked gone. */
  function erasing<T>(work: () => T): T {
    if (erasingDepth > 0) return work();
    const secureDeleteWas = Number(sqlite.pragma("secure_delete", { simple: true }));
    sqlite.pragma("secure_delete = ON");
    indexSecureDelete(true);
    erasingDepth += 1;
    try {
      return work();
    } finally {
      erasingDepth -= 1;
      // Put back: erasing costs more than unlinking, and what cannot be encrypted does not need it.
      try {
        indexSecureDelete(false);
      } catch (error) {
        ctx.log.error({ err: error }, "the search index's erasing could not be turned off again");
      }
      sqlite.pragma(`secure_delete = ${secureDeleteWas === 1 ? "ON" : secureDeleteWas === 2 ? "FAST" : "OFF"}`);
    }
  }

  const service: SearchService = {
    searchPassages,

    upsert(entity) {
      renumbered = [];
      const write = () => upsert(entity);
      const { rowId, ...outcome } = ENCRYPTABLE_KINDS.has(entity.kind) ? erasing(write) : write();
      if (outcome.changed) forgetPassageCount(sqlite);
      if (outcome.changed) for (const listener of chunkListeners) listener(rowId);
      if (renumbered.length > 0) for (const listener of renumberListeners) listener(renumbered);
      return outcome;
    },

    syncKind(kind, entities) {
      const given = synced.get(kind) ?? new Map<string, string>();
      synced.set(kind, given);
      const seen = new Set<string>();
      for (const entity of entities) {
        seen.add(entity.entityId);
        const fingerprint = JSON.stringify(entity);
        if (given.get(entity.entityId) === fingerprint) continue;
        service.upsert(entity);
        given.set(entity.entityId, fingerprint);
      }
      const held = sqlite.prepare("SELECT entity_id FROM search_entities WHERE kind = ?").pluck().all(kind) as string[];
      for (const entityId of held) {
        if (seen.has(entityId)) continue;
        service.remove(kind, entityId);
        given.delete(entityId);
      }
    },

    remove(kind, entityId) {
      synced.get(kind)?.delete(entityId);
      const write = () =>
        db
          .delete(searchEntities)
          .where(and(eq(searchEntities.kind, kind), eq(searchEntities.entityId, entityId)))
          .run();
      if (ENCRYPTABLE_KINDS.has(kind)) erasing(write);
      else write();
      forgetPassageCount(sqlite);
    },

    scrubbing(work) {
      try {
        return erasing(() => {
          const result = work();
          eraseFreePages();
          return result;
        });
      } finally {
        // The log still holds the old pages until it is folded in and emptied; a reader can keep it from that for a while.
        emptyLogSoon();
      }
    },

    erasePending: () => logPending || ctx.services.database.erasing(),
    emptyLogSoon,
    setEraseInlineBytes(bytes) {
      eraseInlineBytes = bytes ?? ERASE_INLINE_BYTES;
    },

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

    onChunksChanged(listener) {
      chunkListeners.push(listener);
    },

    onChunksRenumbered(listener) {
      renumberListeners.push(listener);
    },
  };

  return service;
}
