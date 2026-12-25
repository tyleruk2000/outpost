/**
 * The reference collections as one source of the search box: which archives are asked first (routing.ts), the
 * queues that keep kiwix-serve from being asked too much at once, what was learned about which archives answer
 * which words (kept per household), and which archives can be searched by their titles only (search-health.ts).
 */
import type { AppContext } from "../../core/context.ts";
import type { CollectionRow } from "../collections/service.ts";
import { titleWords } from "../search/query.ts";
import { gatherParts, referenceBudgets, referenceClock } from "../search/reference-parts.ts";
import type { SearchResult, SearchSource } from "../search/service.ts";
import { NOT_ANSWERING } from "../storage/service.ts";
import { type BookSearch, type Hit, mergeHits, Refused, readerUrl } from "./book-search.ts";
import { isJunkHit } from "./junk.ts";
import { type ArchiveProfile, createRouteMemory, routeArchives, routeWords, TITLE_ANSWER_PRIOR } from "./routing.ts";
import { createSearchHealth } from "./search-health.ts";
import { type Asked, createPlaces, createSearchQueue } from "./search-queue.ts";
import type { KiwixConnection } from "./server.ts";
import { type KiwixState, kiwixOf, zimOf } from "./state.ts";
import { GOOD_SCORE, referenceShape, referenceTimings, resultsFromEach } from "./tuning.ts";

/** The key in `library_meta` that keeps which archives answered well for which words (routing.ts `RouteMemory`). */
export const ROUTES_KEY = "search.routes";
/** How soon after a search what it taught is written down. */
const ROUTES_SAVE_MS = 10_000;

/** One archive's answer to a search of its full text, as the queue keeps it. */
type BookAnswer = { refused: false; total: number; hits: Hit[] } | { refused: true; status: number; body: string };

export interface ReferenceSearchOptions {
  connection: KiwixConnection;
  state: KiwixState;
  zimCollections: () => CollectionRow[];
  servable: (row: CollectionRow) => boolean;
  books: BookSearch;
}

export interface ReferenceSearch {
  source: SearchSource;
  /** Searches of archives at kiwix-serve now, and searches waiting their turn. */
  load(): { running: number; waiting: number };
  /** An archive went: nothing more is remembered about it. */
  forget(archiveId: string): void;
  /** Writes down what was learned a little later. */
  saveRoutesSoon(): void;
  /** Forgets which archives answered well for which words, here and in the database. */
  forgetSearches(): void;
}

export function createReferenceSearch(ctx: AppContext, options: ReferenceSearchOptions): ReferenceSearch {
  const { log } = ctx;
  const { collections, settings } = ctx.services;
  const { connection, state, zimCollections, servable } = options;
  const { searchBook, suggestBook } = options.books;

  // Titles join the shared places first, so that a place given back goes to a title search before the full text.
  const places = createPlaces(referenceTimings.placesAtOnce);
  const titleQueue = createSearchQueue<Hit[]>({
    concurrency: referenceTimings.placesAtOnce,
    places,
    onError: (error) => log.warn({ err: error }, "a title search could not tell whoever asked"),
    limitMs: referenceTimings.titleLimitMs,
    ceilingMs: referenceTimings.archiveCeilingMs,
    remember: 600,
    rememberMs: 5 * 60_000,
  });
  ctx.onClose.push(() => titleQueue.close());
  const queue = createSearchQueue<BookAnswer>({
    concurrency: referenceTimings.atOnce,
    places,
    onError: (error) => log.warn({ err: error }, "a search of an archive could not tell whoever asked"),
    limitMs: referenceTimings.archiveLimitMs,
    ceilingMs: referenceTimings.archiveCeilingMs,
    remember: 600,
    rememberMs: 5 * 60_000,
  });
  ctx.onClose.push(() => queue.close());

  // Which archives answered well for which words lately, and which cannot be searched by their full text.
  // Kept in the database, so that what was learned outlives a restart: written a little after a search teaches it
  // something, and when the server stops.
  const readRoutes = () => {
    const row = ctx.sqlite.prepare("SELECT value FROM library_meta WHERE key = ?").get(ROUTES_KEY) as { value: string } | undefined;
    try {
      return row ? JSON.parse(row.value) : undefined;
    } catch {
      return undefined;
    }
  };
  // Kept per household: which archives answered which words says what was searched for, and one household's searches
  // change nothing in which archives another's are asked of first. Saved as { version: 2, households: { id: memory } };
  // what was saved before (version 1, learned from every household's searches together) is kept only where there has
  // only ever been one household to learn it from.
  const routesSaved = readRoutes() as { version?: number; households?: Record<string, unknown> } | undefined;
  const memories = new Map<string, ReturnType<typeof createRouteMemory>>();
  for (const [id, saved] of Object.entries(routesSaved?.version === 2 ? (routesSaved.households ?? {}) : {})) {
    memories.set(id, createRouteMemory(2000, saved));
  }
  let legacyRoutes = routesSaved && routesSaved.version !== 2 ? routesSaved : undefined;
  const memoryHere = () => {
    const id = ctx.services.households.currentId();
    let memory = memories.get(id);
    if (!memory) {
      const onlyOne = ctx.services.households.list().length === 1;
      memory = createRouteMemory(2000, onlyOne ? legacyRoutes : undefined);
      legacyRoutes = undefined;
      memories.set(id, memory);
    }
    return memory;
  };
  const memory = {
    forget: (archiveId: string) => {
      for (const each of memories.values()) each.forget(archiveId);
    },
    clear: () => {
      memories.clear();
      legacyRoutes = undefined;
    },
    saved: () => ({ version: 2, households: Object.fromEntries([...memories].map(([id, each]) => [id, each.saved()])) }),
  };
  let routesTimer: NodeJS.Timeout | undefined;
  const saveRoutes = () => {
    clearTimeout(routesTimer);
    routesTimer = undefined;
    ctx.sqlite
      .prepare("INSERT INTO library_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(ROUTES_KEY, JSON.stringify(memory.saved()));
  };
  const saveRoutesSoon = () => {
    if (routesTimer) return;
    routesTimer = setTimeout(() => {
      try {
        saveRoutes();
      } catch (error) {
        log.warn({ err: error }, "what reference search learned could not be kept");
      }
    }, ROUTES_SAVE_MS);
    routesTimer.unref();
  };
  ctx.onClose.push(() => {
    if (routesTimer) saveRoutes();
  });
  const health = createSearchHealth({
    read: (id) => {
      const row = collections.get(id);
      return row ? kiwixOf(row).search : undefined;
    },
    write: (id, mark) => {
      const row = collections.get(id);
      if (!row) return;
      const { search: _gone, ...rest } = kiwixOf(row);
      collections.update(id, { meta: { ...row.meta, kiwix: mark ? { ...rest, search: mark } : rest } });
      if (mark) log.info({ collection: row.title, mark: mark.fullText }, "reference collection searched by its titles only from now");
    },
  });

  // An archive kiwix-serve is given to serve, whether or not its storage location is there just now (`servable`).
  const installed = (row: CollectionRow) => row.status === "installed" && Boolean(zimOf(row)?.uuid);
  /** Why no reference collection could be searched: the storage locations holding them are away. */
  const awayMessage = (away: CollectionRow[]) => {
    const locations = [...new Set(away.map((row) => row.locationId))].map((id) => {
      try {
        return ctx.services.storage.get(id);
      } catch {
        return undefined;
      }
    });
    const named = locations.filter((row) => row !== undefined);
    if (named.length === 0) return "Reference collections could not be read just now, so their articles are missing from these results.";
    const names = named.map((row) => `“${row.name}”`).join(" and ");
    const notAnswering = named.every((row) => row.statusDetail === NOT_ANSWERING);
    return `${names}, where your reference collections are kept, ${named.length === 1 ? "is" : "are"} ${
      notAnswering ? "not answering just now" : "not connected"
    }, so their articles are missing from these results.`;
  };

  const profileOf = (row: CollectionRow): ArchiveProfile => ({
    id: row.id,
    title: row.title,
    description: row.description,
    category: row.category,
    tags: kiwixOf(row).tags,
    language: kiwixOf(row).language ?? row.language,
    sizeBytes: row.sizeBytes,
  });

  const source: SearchSource = {
    id: "reference",
    layer: "reference",
    // Available while any archive is installed, even one whose storage location is away just now: a search then says
    // that reference collections were not searched (`searchInParts`), rather than leaving them out without a word.
    isAvailable: () => Boolean(connection.baseUrl()) && zimCollections().some(installed),
    weight: () => settings.get("search.hybrid.keywordWeight"),
    async search({ q, signal }) {
      const { results, outcome } = await gatherParts(source, { q, signal, budgetMs: referenceBudgets.onePartMs });
      if (outcome.message) throw new Error(outcome.message);
      return results;
    },
    async searchInParts({ q, alternate, parsed, scope = "routed", rank, signal, budgetMs, onStart, onWiden, onPart, widen = true }) {
      if (!(await connection.isUp())) {
        onStart?.(0, 0);
        return {
          collections: 0,
          searched: 0,
          missing: [],
          message: connection.problem() ?? "Reference collections are not answering, so their articles are missing from these results.",
          more: 0,
        };
      }
      // Archives whose storage location is away (a network share that did not answer its check in time, a drive
      // unplugged) cannot be read by kiwix-serve. They used to be left out without a word, and with every archive
      // away the reference collections went from every answer until the location's next check (outpost-9wf1): now
      // they are named as missing, or, when none is left, the answer says why reference collections were not searched.
      const every = zimCollections().filter(installed);
      const books = every.filter(servable);
      const away = every.filter((row) => !servable(row));
      if (books.length === 0) {
        onStart?.(0, 0);
        return { collections: 0, searched: 0, missing: [], message: awayMessage(away), more: 0 };
      }
      const learned = memoryHere();
      const words = parsed ?? { required: q.split(/\s+/).filter(Boolean), excluded: [], prefixLast: false };
      const route = routeWords(words);
      const titleTerm = titleWords(words).join(" ");
      // A book that is a list of documents has no articles to search; its documents are found by their titles, at no cost.
      const listedOf = new Map(books.map((row) => [row.id, state.lists?.hits(row, q, referenceShape.firstEach) ?? []]));
      const always = new Set([...listedOf].filter(([, hits]) => hits.length > 0).map(([id]) => id));
      const plan = routeArchives(books.map(profileOf), route, {
        memory: learned,
        always,
        first: scope === "all" ? books.length : undefined,
      });
      const byId = new Map(books.map((row) => [row.id, row]));
      const first = plan.first.map((profile) => byId.get(profile.id)!);
      const rest = plan.rest.map((profile) => byId.get(profile.id)!);
      onStart?.(first.length, rest.length);

      const budget = referenceClock.budget(budgetMs);
      const waiting = signal ? AbortSignal.any([signal, budget]) : budget;
      const missing: Array<{ collectionId: string; title: string; reason: "slow" | "failed" }> = away.map((row) => ({
        collectionId: row.id,
        title: row.title,
        reason: "failed",
      }));
      let searched = 0;
      let good = 0;
      // A title that is the answer counts as one only where the collection fits the question (routing.ts).
      const fits = (row: CollectionRow) => (plan.priors.get(row.id)?.prior ?? 0) >= TITLE_ANSWER_PRIOR;
      const ranked = (row: CollectionRow, results: SearchResult[]) => (rank ? rank(results, { titleAnswers: fits(row) }) : results);

      const toResult = (row: CollectionRow, hit: { entityId: string; title: string; url: string; segments: Hit["segments"] }) => ({
        kind: "reference",
        entityId: hit.entityId,
        title: hit.title,
        titleSegments: [{ text: hit.title, hit: false }],
        subtitle: null,
        collection: row.title,
        url: hit.url,
        tags: [],
        score: 0,
        passages: hit.segments.length > 0 ? [{ chunkId: null, segments: hit.segments, page: null, heading: null }] : [],
        sources: ["reference"],
      });
      /** An archive's hits as results on the one scale, junk left out, best first, at most `each`. */
      function resultsOf(row: CollectionRow, hits: Hit[], each: number): SearchResult[] {
        const listed = (listedOf.get(row.id) ?? []).map((hit) =>
          toResult(row, {
            entityId: hit.entityId,
            title: hit.title,
            url: hit.url,
            segments: hit.description ? [{ text: hit.description, hit: false }] : [],
          }),
        );
        const seen = new Set<string>();
        const articles = hits
          .filter((hit) => !isJunkHit(hit) && !seen.has(hit.path) && seen.add(hit.path))
          .map((hit) =>
            toResult(row, {
              entityId: `${row.id}:${hit.path}`,
              title: hit.title,
              url: readerUrl(row.id, hit.path),
              segments: hit.segments,
            }),
          );
        const all = [...listed, ...articles];
        const scored = rank ? ranked(row, all) : all.map((result, index) => ({ ...result, score: 1 - index / Math.max(all.length, 1) }));
        return scored.slice(0, each);
      }

      async function searchSet(rows: CollectionRow[], each: number): Promise<void> {
        // The words as typed and, when they can be said another way ("tire" for "tyre"), once more that way:
        // never more than two requests to an archive for its full text.
        const patterns = alternate && alternate !== q ? [q, alternate] : [q];
        // The full text is asked first, so that it starts in its three places at once as before; the titles take the
        // fourth and, since they answer in a fraction of the time and put the first results on screen, every place
        // given back while titles are still waiting (`placesAtOnce`).
        const fullText = rows.map((row) =>
          health.fullTextNow(row.id)
            ? Promise.all(
                patterns.map((pattern) =>
                  queue.ask(
                    `${zimOf(row)!.uuid}\n${each}\n${pattern}`,
                    (running) =>
                      searchBook(row, pattern, 0, each, running, true).then(
                        (value): BookAnswer => ({ refused: false, ...value }),
                        (error: unknown) => {
                          if (error instanceof Refused) return { refused: true, status: error.status, body: error.body };
                          throw error;
                        },
                      ),
                    waiting,
                  ),
                ),
              )
            : null,
        );
        const titles = rows.map((row) =>
          titleTerm
            ? titleQueue.ask(
                `${zimOf(row)!.uuid}\n${titleTerm}`,
                (running) => suggestBook(row, titleTerm, referenceShape.titles, running),
                waiting,
              )
            : Promise.resolve<Asked<Hit[]>>({ status: "found", value: [] }),
        );
        await Promise.all(
          rows.map(async (row, index) => {
            const asked = fullText[index];
            const titled = await titles[index]!;
            const titleHits = titled.status === "found" ? titled.value : [];
            if (signal?.aborted) return;
            // A first look while the full text is still being searched.
            if (asked && titleHits.length > 0) {
              const preview = resultsOf(row, titleHits, each);
              if (preview.length > 0) onPart({ collectionId: row.id, title: row.title, results: preview, done: false });
            }
            const answers = asked ? await asked : [];
            if (signal?.aborted) return;
            const found: Hit[][] = [];
            let failure: "slow" | "failed" | null = null;
            for (const answer of answers) {
              if (answer.status === "found" && !answer.value.refused) found.push(answer.value.hits);
              else if (answer.status === "found" && answer.value.refused) health.refused(row.id, answer.value.status, answer.value.body);
              else if (answer.status === "failed") {
                failure = "failed";
                health.failed(row.id, answer.message);
              } else if (answer.status === "slow" && failure === null) failure = "slow";
            }
            if (found.length > 0) health.worked(row.id);
            // Searched by its titles alone (no full-text index, or failing lately): nothing is said about it in the results.
            const titlesOnly = !asked || !health.fullTextNow(row.id);
            const answered = found.length > 0 || (titlesOnly && titled.status === "found");
            const results = resultsOf(row, [...mergeHits(found, each), ...titleHits], each);
            if (answered) searched += 1;
            else missing.push({ collectionId: row.id, title: row.title, reason: failure === "failed" ? "failed" : "slow" });
            const goodHere = results.filter((result) => result.score >= GOOD_SCORE).length;
            good += goodHere;
            if (answered) {
              learned.record(route.words, row.id, goodHere > 0);
              saveRoutesSoon();
            }
            if (!answered && results.length === 0) return;
            onPart({ collectionId: row.id, title: row.title, results, done: true });
          }),
        );
      }

      await searchSet(first, referenceShape.firstEach);
      let more = rest.length;
      let collectionsAsked = first.length;
      // Too little found where it was most likely: the rest after all, while there is time. Not when the person's own
      // library already holds plenty with every word (`widen` false): on a Raspberry Pi the other thirty-one archives
      // took three to six seconds more, mostly asking their titles one at a time, for "cpr on a child" or "storm
      // warning" with seven and seventeen of the person's own. They wait behind "Search all reference collections".
      if (widen && more > 0 && good < referenceShape.enoughGood && !waiting.aborted) {
        onWiden?.(more);
        collectionsAsked += more;
        more = 0;
        await searchSet(rest, resultsFromEach(rest.length));
      }
      missing.sort((a, b) => a.title.localeCompare(b.title));
      return { collections: collectionsAsked, searched, missing, message: null, more };
    },
  };

  return {
    source,
    load: () => queue.load(),
    forget: (archiveId) => memory.forget(archiveId),
    saveRoutesSoon,
    forgetSearches() {
      memory.clear();
      clearTimeout(routesTimer);
      routesTimer = undefined;
      ctx.sqlite.prepare("DELETE FROM library_meta WHERE key = ?").run(ROUTES_KEY);
    },
  };
}
