/**
 * HTTP routes of the document library. The rules live in `service.ts`; this file
 * validates input, checks who is asking, and shapes responses.
 */

import type fs from "node:fs";
import type { DocumentMarkdownResponse, DocumentOcrResponse, DocumentResponse, OcrStatus, TagListResponse } from "@outpost/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { contentDisposition } from "../../core/content-disposition.ts";
import type { AppContext } from "../../core/context.ts";
import { AppError } from "../../core/errors.ts";
import { openRegularFile, safeFileName } from "../../core/fs-safe.ts";
import { DOCUMENT_TYPES, formatForExt, servedAs } from "../../core/ingest/file-types.ts";
import { registerMultipart } from "../../core/multipart.ts";
import { readPicture } from "./embedded-pictures.ts";
import { registerEpubReader } from "./epub-reader.ts";
import { workerHeapLimitsHold } from "./extract-host.ts";
import { matchesEtag, parseRange } from "./http.ts";
import { type LinkResolver, readMarkdownDocument } from "./markdown-view.ts";
import { registerDocumentMoves } from "./move.ts";
import { createDocumentsService } from "./service.ts";
import { receiveUpload } from "./upload.ts";

/**
 * Sent with every original file. `sandbox` gives the response an origin of its own, so
 * even a file that a browser decides to render cannot read Outpost's cookies or call
 * its API; the rest stops it loading anything from anywhere.
 */
const FILE_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:";

const blankAsMissing = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => value || undefined);

const listQuery = z.object({
  q: blankAsMissing(200),
  category: blankAsMissing(100),
  tag: blankAsMissing(50),
  type: z.enum(DOCUMENT_TYPES).optional(),
  chapters: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === "true")),
  sort: z.enum(["added", "title", "size"]).default("added"),
  order: z.enum(["asc", "desc"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const optionalText = (max: number) => z.string().max(max).nullable().optional();

const patchBody = z
  .object({
    title: z.string().trim().min(1, "A document needs a title.").max(300).optional(),
    description: optionalText(5000),
    category: optionalText(100),
    author: optionalText(300),
    source: optionalText(1000),
    language: optionalText(35),
    tags: z.array(z.string().max(200)).max(200).optional(),
  })
  .strict();

const switchOn = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((value) => value === "true" || value === "1");

type IdParams = { Params: { id: string } };

export async function registerDocuments(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const service = createDocumentsService(ctx);
  ctx.services.documents = service;
  if (!workerHeapLimitsHold())
    ctx.log.warn(
      "--max-old-space-size is set for this process (on its command line or in NODE_OPTIONS), so the heap limits of the workers that read documents do not hold: a hostile file could take that much memory. Start Outpost without it.",
    );

  registerDocumentMoves(app, ctx);
  registerEpubReader(app, ctx, service);

  // The limits are the routes' own, given with each request (see core/multipart.ts).
  await registerMultipart(app);

  /**
   * Upload one or more files. Optional fields `category`, `tags` (comma separated),
   * `locationId` and `allowDuplicate` may be form fields or query parameters. The
   * answer has one result per file; a refused file does not fail the others.
   */
  app.post("/api/documents", async (request) => {
    return { results: await receiveUpload(request, ctx, service) };
  });

  app.get("/api/documents", async (request) => service.list(listQuery.parse(request.query)));

  app.get("/api/documents/facets", async () => service.facets());

  app.get<IdParams>("/api/documents/:id", async (request): Promise<DocumentResponse> => {
    const document = service.get(request.params.id);
    // A chapter of a book also says where it comes in the book and what is on either side.
    const chapter = document.book ? ctx.services.books.chapterOf(document.id) : undefined;
    return chapter ? { document, chapter } : { document };
  });

  app.patch<IdParams>("/api/documents/:id", async (request) => {
    return { document: await service.update(request.params.id, patchBody.parse(request.body)) };
  });

  app.delete<IdParams>("/api/documents/:id", async (request) => {
    const { forget } = z.object({ forget: switchOn }).parse(request.query);
    const { fileKept } = await service.remove(request.params.id, { forget });
    return { ok: true, fileKept };
  });

  app.post<IdParams>("/api/documents/:id/reextract", async (request) => {
    const { document, job } = service.reextract(request.params.id);
    return { document, jobId: job.id };
  });

  /** Whether this installation can read text from scans, and the languages it has. */
  app.get("/api/ocr", async (): Promise<OcrStatus> => service.ocrStatus());

  /**
   * Read the text of scanned pages, or of an image, by OCR. A background job: the
   * answer names it, and it is followed and cancelled like any other job. Pages OCR has
   * read before are skipped unless `redo` is set.
   */
  app.post<IdParams>("/api/documents/:id/ocr", async (request): Promise<DocumentOcrResponse> => {
    const options = z
      .object({ redo: z.boolean().optional() })
      .strict()
      .parse(request.body ?? {});
    const { document, job } = await service.ocr(request.params.id, options);
    return { document, jobId: job.id };
  });

  app.get<IdParams>("/api/documents/:id/text", async (request) => {
    const { page } = z.object({ page: z.coerce.number().int().min(1).optional() }).parse(request.query);
    return service.text(request.params.id, page);
  });

  /**
   * A Markdown file with its formatting, as plain values the web app draws itself.
   * The file is never sent as HTML; see `markdown-view.ts`.
   */
  app.get<IdParams>("/api/documents/:id/markdown", async (request): Promise<DocumentMarkdownResponse> => {
    const document = service.get(request.params.id);
    if (document.type !== "markdown") throw new AppError("unsupported", `"${document.title}" is not a Markdown file.`);
    // Links into Outpost's catalogue are looked up as the file is read, so they follow what is in the library now.
    const resolve: LinkResolver = (entryId, chapterKey) => ctx.services.catalog.linkTarget(entryId, chapterKey);
    return { documentId: document.id, ...(await readMarkdownDocument(await service.pathForReading(document.id), { resolve })) };
  });

  /**
   * One picture that a Markdown file carries (a saved web page keeps its pictures this
   * way; see `embedded-pictures.ts`). Only PNG, JPEG, GIF and WebP are ever sent, with
   * the type the bytes themselves show, and under the same policy as any original file.
   */
  app.get<{ Params: { id: string; number: string } }>("/api/documents/:id/pictures/:number", async (request, reply) => {
    const document = service.get(request.params.id);
    const { number } = z.object({ number: z.coerce.number().int().min(1).max(9999) }).parse(request.params);
    if (document.type !== "markdown") throw new AppError("not_found", "This document has no such picture.");
    const etag = `"${document.sha256}-${number}"`;
    reply
      .header("Content-Security-Policy", FILE_CSP)
      .header("X-Content-Type-Options", "nosniff")
      .header("ETag", etag)
      // A document's bytes never change, so its pictures do not either.
      .header("Cache-Control", "private, max-age=86400");
    if (matchesEtag(request.headers["if-none-match"], etag)) return reply.status(304).send();
    const picture = await readPicture(await service.pathForReading(document.id), number);
    return reply.type(picture.mime).header("Content-Length", picture.bytes.length).send(picture.bytes);
  });

  /**
   * The original file, with byte ranges so a PDF viewer can fetch only the pages it
   * shows. Only types that cannot run script are displayed in place; see `servedAs`.
   */
  app.get<IdParams>("/api/documents/:id/file", async (request, reply) => {
    const document = service.get(request.params.id);
    const file = await service.pathForReading(document.id);
    // Opened once, not through a link put at its name, and only if it is a file; everything sent is read through this handle.
    const { handle, stat } = await openRegularFile(file).catch((error: unknown) => {
      if (error instanceof AppError) throw error;
      throw new AppError(
        "not_found",
        `The file of "${document.title}" is missing from its storage location (${document.relPath}). It may have been moved or deleted outside Outpost.`,
      );
    });
    // The stream sent closes the handle; every other way out closes it here.
    let handedOver = false;
    try {
      return await sendFile(handle, stat, () => {
        handedOver = true;
      });
    } finally {
      if (!handedOver) await handle.close();
    }

    async function sendFile(handle: fs.promises.FileHandle, stat: fs.Stats, handOver: () => void) {
      const { download } = z.object({ download: switchOn }).parse(request.query);
      const served = servedAs(formatForExt(document.ext), download);
      const etag = `"${document.sha256}"`;
      reply
        .header("Content-Security-Policy", FILE_CSP)
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Disposition", contentDisposition(served.disposition, safeFileName(document.originalName)))
        .header("Accept-Ranges", "bytes")
        .header("ETag", etag)
        // The bytes behind an id never change, so a browser may keep them and revalidate.
        .header("Cache-Control", "private, no-cache")
        .header("Last-Modified", new Date(document.createdAt).toUTCString());

      if (matchesEtag(request.headers["if-none-match"], etag)) return reply.status(304).send();

      // A range is only honoured for the version the client already has part of.
      const ifRange = request.headers["if-range"];
      const current = ifRange === undefined || (typeof ifRange === "string" && matchesEtag(ifRange, etag));
      const range = current ? parseRange(request.headers.range, stat.size) : undefined;
      if (range === "unsatisfiable") {
        return reply
          .status(416)
          .header("Content-Range", `bytes */${stat.size}`)
          .send({ error: { code: "bad_request", message: "The requested part of the file does not exist." } });
      }

      reply.type(served.contentType);
      if (range) {
        reply
          .status(206)
          .header("Content-Range", `bytes ${range.start}-${range.end}/${stat.size}`)
          .header("Content-Length", range.end - range.start + 1);
        handOver();
        return reply.send(handle.createReadStream({ start: range.start, end: range.end }));
      }
      reply.header("Content-Length", stat.size);
      handOver();
      return reply.send(handle.createReadStream({ start: 0 }));
    }
  });

  app.get("/api/tags", async (): Promise<TagListResponse> => ({ tags: service.tags() }));
}
