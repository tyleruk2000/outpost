/**
 * Semantic search: optional vectors alongside the keyword index.
 *
 * Turning it on is one setting. The model that ships with Outpost is used unless a
 * person chose another provider (see providers.ts), and the index is built without
 * being asked for: switching on starts the build, and new passages are added to it as
 * they arrive. Building is a background job that embeds every passage that has no
 * vector yet for the current model; it can be stopped and resumed at any point because
 * it only ever looks for what is missing. Switching off pauses a build and keeps what
 * was built. Vectors can be exported and imported, so a fast machine can build the
 * index for a Raspberry Pi holding the same library.
 */
import { pipeline, Readable } from "node:stream";
import { createGzip } from "node:zlib";
import type { SemanticStatus } from "@outpost/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { contentDisposition } from "../../core/content-disposition.ts";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest } from "../../core/errors.ts";
import { createSemanticService, type SemanticService } from "./service.ts";
import { passagesExport, readVectorsExport, vectorsExport } from "./vectors-file.ts";

declare module "../../core/context.ts" {
  interface Services {
    semantic: SemanticService;
  }
}

export async function registerSemantic(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { jobs } = ctx;
  const { settings, search } = ctx.services;
  const semantic = createSemanticService(ctx);
  const { index, status, requestIndexing, currentProvider, chosenProvider, checkProvider } = semantic;
  // One built-in embedder for the server: it owns the worker thread the model runs in.
  ctx.onClose.push(() => semantic.closeBuiltIn());

  // ── Index build ──
  jobs.register("semantic.index", semantic.indexJob);

  // New or changed passages get vectors without anyone asking, a little after the
  // burst of indexing that produced them has settled.
  search.onChunksChanged(() => semantic.chunksChanged());
  // Passages given new numbers carry their vectors with them; the matrix in memory still has the old numbers.
  search.onChunksRenumbered((moves) => index.renumbered(moves));
  ctx.onClose.push(() => semantic.stopWaiting());

  // ── Search source ──
  search.addSource(semantic.source);

  ctx.services.semantic = semantic.service;

  // A change of settings that switches search by meaning on, or names another model while it is on, starts a build (service.ts).
  settings.onChange((all) => semantic.settingsChanged(all));

  // ── Routes ──
  app.get("/api/semantic/status", async (request): Promise<SemanticStatus> => {
    const query = z.object({ fresh: z.enum(["1"]).optional() }).parse(request.query);
    return status(query.fresh === "1");
  });

  app.post("/api/semantic/index", async (): Promise<SemanticStatus> => {
    const provider = currentProvider();
    if (!provider) throw new AppError("conflict", "Turn semantic search on and choose a model first.");
    const check = await checkProvider(provider, 0);
    if (!check.ok) throw new AppError("conflict", check.reason);
    requestIndexing();
    return status();
  });

  /**
   * The repair for a set-up that cannot work, in one request: search by meaning is
   * switched on with the model that ships with Outpost, whatever it was pointed at
   * before, and its index starts building. The address and model name of a server of
   * the person's own stay in the settings, so choosing it again loses nothing.
   */
  app.post("/api/semantic/use-built-in", async (): Promise<SemanticStatus> => {
    const found = semantic.builtIn().installation();
    if (!found.installed) throw new AppError("conflict", found.reason);
    const all = settings.all();
    if (all["search.semantic.enabled"] && all["search.semantic.provider"] === "built-in") {
      // Already so: carry on with the build if one is wanted.
      const provider = currentProvider();
      const check = provider ? await checkProvider(provider, 0) : undefined;
      if (check?.ok) requestIndexing();
    } else {
      settings.update({ "search.semantic.provider": "built-in", "search.semantic.enabled": true });
      await semantic.service.settled();
    }
    return status();
  });

  app.delete<{ Params: { modelId: string } }>("/api/semantic/models/:modelId", async (request) => {
    const removed = index.removeModel(request.params.modelId);
    ctx.events.publish({ type: "semantic.changed" });
    return { removed };
  });

  /**
   * Export: gzip-compressed JSON lines. The first line describes the file; every other
   * line is one vector keyed by the hash of the passage text it was made from. Because
   * the key is the text, the file fits any Outpost that holds the same passages,
   * whatever ids its database gave them.
   */
  app.get("/api/semantic/export", async (request, reply) => {
    const modelId = z.object({ model: z.string().max(300).optional() }).parse(request.query).model ?? currentProvider()?.modelId;
    if (!modelId) throw badRequest("Say which model to export with ?model=.");
    const { fileName, lines } = vectorsExport(ctx.sqlite, modelId);
    reply.header("Content-Type", "application/gzip").header("Content-Disposition", contentDisposition("attachment", fileName));
    // pipeline(), not pipe(): an error reading the index destroys the reply instead of
    // being emitted with no listener, which would end the process.
    return reply.send(pipeline(Readable.from(lines), createGzip(), () => undefined));
  });

  /**
   * The passages that have no vector yet for a model, as the model would read them, for a
   * faster computer to embed (scripts/build-vectors.mjs) and send back as an embeddings
   * export. Gzip-compressed JSON lines: a line describing the file, then one per passage
   * text, keyed by its hash as the export is. `?all=1` gives every passage.
   */
  app.get("/api/semantic/passages", async (request, reply) => {
    const query = z.object({ model: z.string().max(300).optional(), all: z.enum(["1"]).optional() }).parse(request.query);
    const modelId = query.model ?? currentProvider()?.modelId ?? chosenProvider()?.modelId;
    if (!modelId) throw badRequest("Say which model the vectors are for with ?model=.");
    const lines = passagesExport(ctx.sqlite, modelId, Boolean(query.all));
    reply
      .header("Content-Type", "application/gzip")
      .header("Content-Disposition", contentDisposition("attachment", "outpost-passages.jsonl.gz"));
    return reply.send(pipeline(Readable.from(lines), createGzip(), () => undefined));
  });

  const typeBeforeBody = async (request: import("fastify").FastifyRequest) => {
    // Checked before the body is read: a large upload is only accepted as one of the streamed types.
    if (!/^application\/(gzip|x-gzip|octet-stream)\b/i.test(request.headers["content-type"] ?? "")) {
      throw new AppError("unsupported", "Send the exported .jsonl.gz file with Content-Type application/gzip.");
    }
  };
  // In a context of its own, so that the raw-file body types are taken by this route and no other.
  await app.register(async (scoped) => {
    // Import accepts the exported file as the raw request body.
    scoped.addContentTypeParser(["application/gzip", "application/x-gzip", "application/octet-stream"], (_request, payload, done) =>
      done(null, payload),
    );
    scoped.post("/api/semantic/import", { bodyLimit: 8 * 1024 * 1024 * 1024, onRequest: typeBeforeBody }, importVectors);
  });
  async function importVectors(request: import("fastify").FastifyRequest) {
    const body = request.body as Readable | undefined;
    if (!body || typeof body.pipe !== "function") throw badRequest("Send the exported .jsonl.gz file as the request body.");
    const result = await readVectorsExport(ctx.sqlite, index, body);
    ctx.events.publish({ type: "semantic.changed" });
    return result;
  }

  app.post("/api/semantic/test", async (request) => {
    const body = z.object({ text: z.string().min(1).max(2000) }).parse(request.body);
    const provider = currentProvider();
    if (!provider) throw new AppError("conflict", "Turn semantic search on and choose a model first.");
    const started = performance.now();
    const [vector] = await provider.embed([body.text], "query");
    return { modelId: provider.modelId, dimensions: vector!.length, tookMs: Math.round(performance.now() - started) };
  });
}
