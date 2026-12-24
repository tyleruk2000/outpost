/**
 * Searching the index by words: what was typed made ready to search, the person's own items ranked and shown with
 * their passages (`keywordSearch`), results another engine found put on the same scale (`rescore`), and the question
 * as reference collections are asked it.
 */
import type { SearchResult } from "@outpost/shared";
import { adjusted, adjustFor, applied, type Intent, intentOf, plainIntent, saysWhatItIs } from "./intent.ts";
import { countTerms, FEW, markInstructions, markPassages, prepared, type RankedItem, RELAXED_COVERAGE, rankKeyword } from "./keyword.ts";
import { expandQuery, type ParsedQuery, parseQuery, STOP_WORDS, toFtsQuery, toSegments } from "./query.ts";
import { holdsExcluded, reasonFor, type ScoringTerm, scoreFields, tokenize } from "./score.ts";
import type { SearchParams, SearchShared, WordsHeld } from "./service.ts";
import type { Suggestion } from "./suggest.ts";
import { TAG_SEPARATOR } from "./writing.ts";

/**
 * What a reference article whose title is the answer ("Bowline" for "how to tie a bowline": every
 * word of the title is a word of the question, and it holds every word a title would)
 * gains on top of its score. kiwix-serve's title search finds these; its full text often
 * ranks them below long pages that mention the words many times.
 */
export const TITLE_MATCH_BONUS = 0.15;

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

/**
 * The one kind of result that is not on this device: an entry of the catalogue, which would have to be
 * downloaded first. However well it matches, it comes after everything that can be opened now, so that
 * with the internet down the top of the list is still of use. Each part keeps its own order.
 */
export const TO_DOWNLOAD = "catalog";

export const resultKey = (result: { kind: string; entityId: string }) => `${result.kind}:${result.entityId}`;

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

/** Appends the page to a document URL so the viewer opens where the match is. */
function withPage(url: string, page: number | null): string {
  if (page === null) return url;
  return `${url}${url.includes("?") ? "&" : "?"}page=${page}`;
}

export function createWordSearch(shared: SearchShared) {
  const { ctx, owners, suggester, unseen } = shared;
  const { sqlite } = ctx;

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
    const row = prepared(
      sqlite,
      `SELECT count(*) AS n FROM (SELECT DISTINCT c.entity_row_id FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid
          JOIN search_entities e ON e.id = c.entity_row_id
          WHERE chunks_fts MATCH ? AND e.kind <> ? AND c.id NOT IN (SELECT value FROM json_each(?)) LIMIT ${FEW})`,
    ).get(all, TO_DOWNLOAD, JSON.stringify([...unseen()])) as { n: number };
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
        prepared(
          sqlite,
          `SELECT e.id AS id, e.kind AS kind, e.entity_id AS entityId, e.title AS title, e.subtitle AS subtitle,
                    e.collection AS collection, e.url AS url,
                    (SELECT c.tags FROM chunks c WHERE c.entity_row_id = e.id LIMIT 1) AS tags
             FROM search_entities e WHERE e.id IN (SELECT value FROM json_each(?))`,
        ).all(JSON.stringify(ids)) as Array<{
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

  return { forReference, understand, ownWithEveryWord, keywordSearch, rescore };
}

export type WordSearch = ReturnType<typeof createWordSearch>;
