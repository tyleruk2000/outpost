/**
 * Reference collections: ZIM archives (Wikipedia and the rest of the Kiwix library)
 * read through kiwix-serve. The routes and the wiring; what they use is in service.ts,
 * and the proxy that serves an archive's pages (the security boundary) in proxy.ts.
 */
import path from "node:path";
import type { ReferenceBooksResponse, ReferenceStatus } from "@outpost/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest, notFound } from "../../core/errors.ts";
import type { CollectionRow } from "../collections/service.ts";
import { registerArchiveAdding } from "./add-files.ts";
import { readerUrl } from "./book-search.ts";
import { registerDocumentLists } from "./document-lists.ts";
import { registerArchiveFiles } from "./files.ts";
import { bookNameOf, decodeEntities, readZimUuid } from "./library.ts";
import { CONTENT_TOKEN, readerSecret, registerProxy } from "./proxy.ts";
import { createKiwix } from "./service.ts";
import { zimOf } from "./state.ts";

export async function registerKiwix(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const secret = readerSecret(ctx.config.dataDir);
  const { collections, storage } = ctx.services;
  const {
    service,
    state,
    connection,
    upstream,
    zimCollections,
    servable,
    notServed,
    restartAdvice,
    notServingProblem,
    bookDto,
    searchBook,
  } = await createKiwix(ctx, secret);

  // ── API ──
  function requireBook(collectionId: string): CollectionRow {
    const row = collections.get(collectionId);
    if (row?.kind !== "zim" || !zimOf(row)?.bookName) throw notFound("Collection");
    return row;
  }

  app.get("/api/kiwix/status", async (): Promise<ReferenceStatus> => {
    const up = await connection.isUp();
    const missing = await notServed(up);
    return {
      mode: connection.mode,
      available: up,
      problem: !up ? (connection.problem() ?? null) : missing.size > 0 ? notServingProblem(missing.size) : null,
      books: zimCollections().filter(servable).length,
    };
  });

  app.get("/api/kiwix/books", async (): Promise<ReferenceBooksResponse> => ({ books: await service.books(CONTENT_TOKEN) }));

  app.get<{ Params: { collectionId: string } }>("/api/kiwix/books/:collectionId", async (request) => {
    const row = requireBook(request.params.collectionId);
    const up = await connection.isUp();
    const missing = await notServed(up);
    const book = bookDto(row, CONTENT_TOKEN, up, missing);
    if (!book) throw notFound("Collection");
    const reason = book.ready
      ? null
      : !up
        ? (connection.problem() ?? "The Kiwix server is not answering.")
        : !storage.isAvailable(row.locationId)
          ? storage.unavailableMessage(
              storage.get(row.locationId),
              `This collection is on "${storage.get(row.locationId).name}", which is not connected.`,
            )
          : missing.has(row.id)
            ? `Kiwix is running but is not serving this collection, although its file is installed. Outpost has asked Kiwix to load its library again, which usually takes under a minute. If this lasts, ${restartAdvice()}`
            : "This collection is not ready to read yet.";
    return { book, reason };
  });

  const suggestQuery = z.object({ q: z.string().optional() });
  app.get<{ Params: { collectionId: string } }>("/api/kiwix/books/:collectionId/suggest", async (request) => {
    const asked = suggestQuery.parse(request.query);
    const row = requireBook(request.params.collectionId);
    const q = (asked.q ?? "").trim().slice(0, 200);
    if (!q) return { suggestions: [] };
    const query = new URLSearchParams({ content: zimOf(row)!.bookName, term: q, count: "10" });
    const response = await upstream(`suggest?${query}`);
    if (!response.ok) return { suggestions: [] };
    const raw = (await response.json().catch(() => [])) as Array<{ value?: string; kind?: string; path?: string }>;
    return {
      suggestions: raw
        .filter((item) => item.kind === "path" && item.path && item.value)
        .map((item) => ({
          title: decodeEntities(item.value!),
          path: decodeEntities(item.path!),
          url: readerUrl(row.id, decodeEntities(item.path!)),
        })),
    };
  });

  const searchQuery = z.object({
    q: z.string().optional(),
    offset: z.string().max(20).optional(),
    limit: z.string().max(20).optional(),
  });
  app.get<{ Params: { collectionId: string } }>("/api/kiwix/books/:collectionId/search", async (request) => {
    const query = searchQuery.parse(request.query);
    const row = requireBook(request.params.collectionId);
    const q = (query.q ?? "").trim().slice(0, 300);
    if (!q) return { total: 0, results: [] };
    const offset = Math.max(0, Number(query.offset) || 0);
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 20));
    const { total, hits } = await searchBook(row, q, offset, limit);
    return { total, results: hits.map((hit) => ({ ...hit, url: readerUrl(row.id, hit.path) })) };
  });

  /** Registers a ZIM archive that is already on a storage location. Nothing is copied. */
  app.post("/api/kiwix/import", async (request) => {
    const body = z
      .object({ locationId: z.string(), relPath: z.string().min(1).max(500), title: z.string().trim().max(200).optional() })
      .parse(request.body);
    // Opened once and read through what was opened, so a link swapped in at its name is not followed.
    const opened = await storage.openFollowingLinks(body.locationId, body.relPath);
    const file = opened.path;
    let uuid: string | undefined;
    try {
      uuid = opened.stat.isFile() ? await readZimUuid(opened.readPath) : undefined;
    } finally {
      await opened.close();
    }
    if (!uuid) throw badRequest("That file is not a ZIM archive.");
    if (zimCollections().some((row) => zimOf(row)?.uuid === uuid))
      throw new AppError("conflict", "That archive is already in your library.");
    const { size } = opened.stat;
    const row = await collections.create({
      kind: "zim",
      title: body.title || path.basename(file, path.extname(file)),
      locationId: body.locationId,
      relPath: body.relPath,
      sizeBytes: size,
      meta: { zim: { uuid, bookName: bookNameOf(file) } },
    });
    return { collection: collections.toDto(row) };
  });

  const isReady = async (row: CollectionRow) => {
    if (!servable(row)) return false;
    const up = await connection.isUp();
    return up && !(await notServed(up)).has(row.id);
  };
  const archiveFiles = registerArchiveFiles(app, ctx, {
    upstream,
    requireBook,
    bookNameOf: (row) => zimOf(row)!.bookName,
    uuidOf: (row) => zimOf(row)?.uuid,
  });
  state.files = archiveFiles;
  const lists = registerDocumentLists(app, ctx, {
    upstream,
    requireBook,
    bookNameOf: (row) => zimOf(row)!.bookName,
    uuidOf: (row) => zimOf(row)?.uuid,
    isReady,
    savedDocuments: archiveFiles.savedDocuments,
    turnOf: archiveFiles.turnOf,
    problems: (row) => state.adding?.problems(row) ?? new Map(),
    readerUrl,
  });
  state.lists = lists;
  state.adding = registerArchiveAdding(app, ctx, { files: archiveFiles, lists, requireBook, isReady });
  // Read each archive's list once now, so that search finds its documents before anyone has opened it.
  for (const row of zimCollections()) if (servable(row) && zimOf(row)?.bookName) lists.warm(row);

  registerProxy(app, ctx, { secret, connection, upstream, zimCollections });
}
