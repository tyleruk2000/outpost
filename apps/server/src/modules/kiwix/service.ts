/**
 * Reference collections: ZIM archives (Wikipedia and the rest of the Kiwix library)
 * read through kiwix-serve.
 *
 * Outpost keeps kiwix-serve's library file in step with the installed collections
 * (library-sync.ts), holds kiwix-serve to it (serving.ts), searches inside the archives
 * (book-search.ts, reference-source.ts), and serves their pages to the browser through a
 * proxy (proxy.ts). What they share is in state.ts; this file puts them together; the
 * routes are in index.ts.
 */
import type { AppContext } from "../../core/context.ts";
import { AppError } from "../../core/errors.ts";
import type { CollectionRow } from "../collections/service.ts";
import { type BookSearch, createBookSearch, readerUrl } from "./book-search.ts";
import { writeLibrary } from "./library.ts";
import { createLibrarySync } from "./library-sync.ts";
import { createReferenceSearch } from "./reference-source.ts";
import { createKiwixConnection, type KiwixConnection } from "./server.ts";
import { createServing } from "./serving.ts";
import { type KiwixState, kiwixOf, zimOf } from "./state.ts";
import { isGeneralWikipedia } from "./wikipedia-selection.ts";

export interface BookDto {
  collectionId: string;
  bookName: string;
  title: string;
  description: string | null;
  language: string | null;
  articleCount: number | null;
  sizeBytes: number;
  /** Address of the book's pages, ending in "/". Append an article path. */
  contentBase: string;
  /**
   * The same pages at the address the reader frames them at: under this installation's
   * secret word, where a page may read its own archive's files. For the frame alone.
   */
  frameBase: string;
  iconUrl: string | null;
  /** False while kiwix-serve cannot serve it (drive disconnected, server down, still loading). */
  ready: boolean;
}
export interface KiwixService {
  connection: KiwixConnection;
  /** Rewrites the library file from the installed collections. */
  sync(): Promise<void>;
  books(token: string): Promise<BookDto[]>;
  /** Searches of archives at kiwix-serve now, and searches waiting their turn. */
  searchLoad(): { running: number; waiting: number };
  /** Forgets which archives answered well for which words: what people searched for. For erasing everything. */
  forgetSearches(): void;
  /**
   * The English Wikipedia copies, for other modules to look an article up in (Satellites: About this satellite):
   * general selections only (wikipedia-selection.ts), largest first.
   */
  wikipedia: WikipediaArchives;
}

export interface WikipediaArchiveRef {
  collectionId: string;
  title: string;
  /** The archive's own date ("2026-10-18"), or null. */
  date: string | null;
}

export interface WikipediaArchives {
  /** The English Wikipedia copies (WikiMed and partial ones included) that can be read now, largest first. */
  list(): WikipediaArchiveRef[];
  /** Titles holding these words, best first (kiwix-serve's suggestions). */
  suggest(collectionId: string, term: string, count: number): Promise<Array<{ title: string; path: string }>>;
  /** An article's HTML and the path it ended at after any redirect, or null. */
  article(collectionId: string, articlePath: string): Promise<{ html: string; path: string } | null>;
  /** Where the reader opens an article. */
  readerUrl(collectionId: string, articlePath: string): string;
}

declare module "../../core/context.ts" {
  interface Services {
    kiwix: KiwixService;
  }
}

/** What the routes (index.ts) are handed. */
export interface Kiwix {
  service: KiwixService;
  state: KiwixState;
  connection: KiwixConnection;
  upstream: (pathAndQuery: string, init?: RequestInit) => Promise<Response>;
  zimCollections: () => CollectionRow[];
  servable: (row: CollectionRow) => boolean;
  notServed: (up: boolean) => Promise<Set<string>>;
  restartAdvice: () => string;
  notServingProblem: (count: number) => string;
  bookDto: (row: CollectionRow, token: string, up: boolean, missing: Set<string>) => BookDto | undefined;
  searchBook: BookSearch["searchBook"];
}

/**
 * Starts the reference collections: the connection to kiwix-serve, the library file, the search source. The order
 * is the one things were always done in, and the order of `ctx.onClose` with it (it runs backwards).
 */
/** Told when a removed archive's file is deleted while a kiwix-serve Outpost cannot restart may still hold it open. */
export const KIWIX_HOLDS_SPACE =
  "Its space is freed once Kiwix lets go of the file, which it does when it restarts: with Docker Compose, docker compose restart kiwix. Until then the drive may show it as still used.";

export async function createKiwix(ctx: AppContext, secret: string): Promise<Kiwix> {
  const { config, log } = ctx;
  const { collections, storage, search } = ctx.services;
  const connection = createKiwixConnection({ url: config.kiwix.url, bin: config.kiwix.bin, libraryPath: config.kiwix.libraryPath, log });
  const state: KiwixState = { closed: false, syncing: Promise.resolve(), lists: undefined, files: undefined, adding: undefined };
  ctx.onClose.push(() => connection.close());

  const zimCollections = () => collections.list({ kind: "zim" });
  const servable = (row: CollectionRow) => row.status === "installed" && storage.isAvailable(row.locationId) && Boolean(zimOf(row)?.uuid);

  async function upstream(pathAndQuery: string, init: RequestInit = {}): Promise<Response> {
    const base = connection.baseUrl();
    if (!base) throw new AppError("upstream", connection.problem() ?? "Reference collections are not available.");
    try {
      const response = await fetch(`${base}/${pathAndQuery}`, { redirect: "manual", signal: AbortSignal.timeout(20_000), ...init });
      connection.heard();
      return response;
    } catch {
      throw new AppError("upstream", connection.problem() ?? "The Kiwix server is not answering.");
    }
  }

  const books = createBookSearch(upstream);
  const { suggestBook } = books;
  const serving = createServing(ctx, { connection, state, upstream, zimCollections, servable });
  const { notServed, libraryWritten } = serving;
  const { sync, toLibraryBook, enrich } = createLibrarySync(ctx, { connection, state, upstream, zimCollections, servable, libraryWritten });
  // A rewrite begun just before the server stops (a location going away) is let finish, not left to write afterwards.
  ctx.onClose.push(() => state.syncing);
  ctx.onClose.push(() => serving.stop());
  ctx.onClose.push(() => {
    state.closed = true;
  });

  // `state.lists`, `state.files` and `state.adding` are set further down, once the routes they need exist.
  collections.onInstalled(async (row) => {
    if (row.kind !== "zim") return;
    await sync();
    void enrich(row.id);
    const fresh = collections.get(row.id);
    if (fresh) state.lists?.warm(fresh);
  });
  collections.onRemoved(async (row, options) => {
    // Runs before the file is deleted, so kiwix-serve lets go of it first.
    if (row.kind !== "zim") return;
    // Documents already added from it are the library's own and stay; only the adding stops.
    state.adding?.cancel(row.id);
    state.files?.forget(row.id);
    state.lists?.forget(row.id);
    reference.forget(row.id);
    reference.saveRoutesSoon();
    const remaining = zimCollections().filter((other) => other.id !== row.id && servable(other));
    if (await writeLibrary(config.kiwix.libraryPath, remaining.map(toLibraryBook))) libraryWritten();
    if (!options.deleteFiles) return;
    // kiwix-serve 3.8 keeps an archive it has opened open once it has left the library, SIGHUP or not: on a Pi a
    // minute after removal it still held the deleted file, so none of its space was free. Only its ending lets go.
    if (await connection.restart()) {
      log.info({ collection: row.id }, "kiwix-serve restarted so that the removed archive's space is freed");
      return;
    }
    if (connection.mode === "external") return KIWIX_HOLDS_SPACE;
  });
  collections.onMoved(async (row) => {
    if (row.kind === "zim") await sync();
  });
  const stopListening = ctx.events.subscribe((event) => {
    if (event.type === "storage.changed") void sync();
  });
  ctx.onClose.push(stopListening);

  // The library file must exist before kiwix-serve starts, even when it is empty.
  await sync();
  // kiwix-serve may be starting too: held to the library once it has had time to load it.
  libraryWritten();
  for (const row of zimCollections()) if (!kiwixOf(row).enriched) void enrich(row.id);

  function bookDto(row: CollectionRow, token: string, up: boolean, missing: Set<string>): BookDto | undefined {
    const zim = zimOf(row);
    if (!zim?.bookName) return undefined;
    return {
      collectionId: row.id,
      bookName: zim.bookName,
      title: row.title,
      description: row.description,
      language: kiwixOf(row).language ?? row.language,
      articleCount: zim.articleCount ?? null,
      sizeBytes: row.sizeBytes,
      contentBase: `/kiwix/${token}/content/${encodeURIComponent(zim.bookName)}/`,
      frameBase: `/kiwix/${secret}/content/${encodeURIComponent(zim.bookName)}/`,
      iconUrl: `/kiwix/${token}/raw/${encodeURIComponent(zim.bookName)}/meta/Illustration_48x48@1`,
      ready: up && servable(row) && !missing.has(row.id),
    };
  }

  const service: KiwixService = {
    connection,
    sync,
    async books(token) {
      const up = await connection.isUp();
      const missing = await notServed(up);
      return zimCollections()
        .map((row) => bookDto(row, token, up, missing))
        .filter((book): book is BookDto => Boolean(book));
    },
    searchLoad: () => reference.load(),
    forgetSearches() {
      reference.forgetSearches();
    },
    wikipedia: {
      list() {
        return (
          zimCollections()
            .filter(servable)
            // General selections only: one on a single subject ("Knots by Wikipedia", WikiMed) is not a copy of Wikipedia.
            .filter((row) => {
              const extra = kiwixOf(row);
              return isGeneralWikipedia({ name: extra.name, bookName: zimOf(row)?.bookName, language: extra.language ?? row.language });
            })
            .sort((a, b) => (zimOf(b)?.articleCount ?? 0) - (zimOf(a)?.articleCount ?? 0))
            .map((row) => ({ collectionId: row.id, title: row.title, date: kiwixOf(row).date ?? null }))
        );
      },
      async suggest(collectionId, term, count) {
        const row = collections.get(collectionId);
        if (!row || !servable(row)) return [];
        return (await suggestBook(row, term, count)).map((hit) => ({ title: hit.title, path: hit.path }));
      },
      async article(collectionId, articlePath) {
        const row = collections.get(collectionId);
        const bookName = row && servable(row) ? zimOf(row)?.bookName : undefined;
        if (!bookName) return null;
        const prefix = `/content/${encodeURIComponent(bookName)}/`;
        const encoded = articlePath.split("/").map(encodeURIComponent).join("/");
        const response = await upstream(`content/${encodeURIComponent(bookName)}/${encoded}`, { redirect: "follow" });
        if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) {
          await response.body?.cancel();
          return null;
        }
        const html = await response.text();
        if (html.length > 4 * 1024 * 1024) return null;
        const ended = response.url ? new URL(response.url).pathname : "";
        const finalPath = ended.startsWith(prefix)
          ? ended
              .slice(prefix.length)
              .split("/")
              .map((part) => decodeURIComponent(part))
              .join("/")
          : articlePath;
        return { html, path: finalPath };
      },
      readerUrl: (collectionId, articlePath) => readerUrl(collectionId, articlePath),
    },
  };
  ctx.services.kiwix = service;
  // Which reference collections answered well for which words: the words are what was searched for, so they go with
  // "erase everything". Nothing is counted for them.
  ctx.personal.register({
    key: "kiwix.searches",
    eraseAll() {
      service.forgetSearches();
      return {};
    },
  });

  const reference = createReferenceSearch(ctx, { connection, state, zimCollections, servable, books });
  search.addSource(reference.source);

  return {
    service,
    state,
    connection,
    upstream,
    zimCollections,
    servable,
    notServed,
    restartAdvice: serving.restartAdvice,
    notServingProblem: serving.notServingProblem,
    bookDto,
    searchBook: books.searchBook,
  };
}
