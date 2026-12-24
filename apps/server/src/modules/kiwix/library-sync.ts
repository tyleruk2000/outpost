/**
 * Keeping kiwix-serve's library file in step with the installed collections, and learning each archive's details
 * (title, language, counts) from the archive itself.
 */
import type { AppContext } from "../../core/context.ts";
import type { CollectionRow } from "../collections/service.ts";
import { bookNameOf, type LibraryBook, readZimUuid, writeLibrary } from "./library.ts";
import type { KiwixConnection } from "./server.ts";
import { type KiwixMeta, type KiwixState, kiwixOf, zimOf } from "./state.ts";

export interface LibrarySyncOptions {
  connection: KiwixConnection;
  state: KiwixState;
  upstream: (pathAndQuery: string, init?: RequestInit) => Promise<Response>;
  zimCollections: () => CollectionRow[];
  servable: (row: CollectionRow) => boolean;
  /** serving.ts: the library file changed. */
  libraryWritten: (check?: boolean) => void;
}

export interface LibrarySync {
  /** Rewrites the library file from the installed collections. One writer at a time. */
  sync(): Promise<void>;
  /** A collection as the library file lists it. */
  toLibraryBook(row: CollectionRow): LibraryBook;
  /** Fills in a book's details from the archive, in the background. */
  enrich(collectionId: string, attempt?: number): Promise<void>;
}

export function createLibrarySync(ctx: AppContext, options: LibrarySyncOptions): LibrarySync {
  const { config, log } = ctx;
  const { collections, storage } = ctx.services;
  const { connection, state, upstream, zimCollections, servable, libraryWritten } = options;

  /** Makes sure a collection has the two things the library file needs: UUID and book name. */
  async function identify(row: CollectionRow): Promise<CollectionRow> {
    // Once details have been read from the archive, its identity is settled.
    if (kiwixOf(row).enriched && zimOf(row)?.uuid && zimOf(row)?.bookName) return row;
    if (!storage.isAvailable(row.locationId)) return row;
    const file = collections.absolutePath(row.id);
    const uuid = await readZimUuid(file);
    if (!uuid) {
      log.warn({ collection: row.id, file }, "installed ZIM collection is not a ZIM archive");
      return row;
    }
    const bookName = bookNameOf(file);
    // The archive's own header is the authority, whatever a catalogue said about it.
    if (zimOf(row)?.uuid === uuid && zimOf(row)?.bookName === bookName) return row;
    return collections.update(row.id, { meta: { ...row.meta, zim: { ...zimOf(row), uuid, bookName } } });
  }

  function toLibraryBook(row: CollectionRow): LibraryBook {
    const zim = zimOf(row)!;
    const extra = kiwixOf(row);
    return {
      id: zim.uuid,
      path: collections.absolutePath(row.id),
      title: row.title,
      description: row.description ?? undefined,
      // A language is required for search to run; "eng" is the honest default for the
      // catalogue's English entries until the archive's own value has been read.
      language: extra.language ?? (row.language === "en" || !row.language ? "eng" : row.language),
      creator: extra.creator,
      publisher: extra.publisher ?? row.publisher ?? undefined,
      name: extra.name,
      flavour: zim.flavour,
      date: extra.date,
      tags: extra.tags,
      articleCount: zim.articleCount,
      mediaCount: extra.mediaCount,
      sizeKib: Math.round(row.sizeBytes / 1024),
    };
  }

  function sync(): Promise<void> {
    // One writer at a time; each run sees the latest state.
    state.syncing = state.syncing
      .then(async () => {
        const rows: CollectionRow[] = [];
        for (const row of zimCollections()) rows.push(await identify(row));
        const changed = await writeLibrary(config.kiwix.libraryPath, rows.filter(servable).map(toLibraryBook));
        if (changed) {
          log.info({ books: rows.filter(servable).length }, "kiwix library updated");
          libraryWritten();
          ctx.events.publish({ type: "collections.changed" });
        }
      })
      .catch((error) => log.error({ err: error }, "kiwix library sync failed"));
    return state.syncing;
  }

  /** Reads one metadata value from an archive through kiwix-serve. */
  async function readMeta(bookName: string, key: string): Promise<string | undefined> {
    const response = await upstream(`raw/${encodeURIComponent(bookName)}/meta/${key}`).catch(() => undefined);
    if (!response?.ok || response.headers.get("content-type")?.includes("text/html")) {
      await response?.body?.cancel();
      return undefined;
    }
    return (await response.text()).trim() || undefined;
  }

  /**
   * Fills in a book's details from the archive. kiwix-serve needs a moment to notice a
   * changed library file, so this is tried a few times before giving up until next start.
   */
  function enrich(collectionId: string, attempt = 0): Promise<void> {
    // Runs in the background, possibly after a retry delay; it must never outlive the
    // server or surface as an unhandled failure.
    if (state.closed) return Promise.resolve();
    return readDetails(collectionId, attempt).catch((error) => {
      if (!state.closed) log.warn({ err: error, collection: collectionId }, "could not read details from a ZIM archive");
    });
  }
  async function readDetails(collectionId: string, attempt: number): Promise<void> {
    const row = collections.get(collectionId);
    const zim = row && zimOf(row);
    if (!row || !zim?.bookName || kiwixOf(row).enriched || !servable(row)) return;
    const title = (await connection.isUp()) ? await readMeta(zim.bookName, "Title") : undefined;
    if (!title) {
      if (attempt < 6) setTimeout(() => void enrich(collectionId, attempt + 1), 2500 * (attempt + 1)).unref();
      return;
    }
    const [description, language, name, flavour, date, creator, publisher, counter, tags] = await Promise.all(
      ["Description", "Language", "Name", "Flavour", "Date", "Creator", "Publisher", "Counter", "Tags"].map((key) =>
        readMeta(zim.bookName, key),
      ),
    );
    // Counter looks like "image/png=3;text/html=599;…".
    const counts = new Map((counter ?? "").split(";").map((part) => part.split("=") as [string, string]));
    const articles = Number(counts.get("text/html")) || undefined;
    const media = [...counts]
      .filter(([type]) => type.startsWith("image/") || type.startsWith("video/") || type.startsWith("audio/"))
      .reduce((sum, [, n]) => sum + (Number(n) || 0), 0);
    if (state.closed) return;
    const fresh = collections.get(collectionId);
    if (!fresh) return;
    collections.update(collectionId, {
      // Catalogue wording, where there is some, was chosen by a person; keep it.
      title: fresh.catalogEntryId ? fresh.title : title,
      description: fresh.description ?? description ?? null,
      publisher: fresh.publisher ?? publisher ?? null,
      version: fresh.version ?? date ?? null,
      meta: {
        ...fresh.meta,
        zim: { ...zimOf(fresh)!, articleCount: articles ?? zimOf(fresh)!.articleCount, flavour: flavour ?? zimOf(fresh)!.flavour },
        kiwix: { name, language, creator, publisher, date, tags, mediaCount: media || undefined, enriched: true } satisfies KiwixMeta,
      },
    });
    await sync();
  }

  return { sync, toLibraryBook, enrich };
}
