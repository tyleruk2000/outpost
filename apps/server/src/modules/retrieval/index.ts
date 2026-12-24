/**
 * Retrieval and context assembly: the parts of a question-answering pipeline that do
 * not need a language model. `modules/answers` builds on them to have a model the
 * person runs write an answer; they are also exposed over HTTP, so that any other
 * program on the machine can be given cited context from the library.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { contextAssembler } from "./context.ts";
import { registerExplain } from "./explain.ts";
import type { ContextAssembler, ModelProvider, Reranker, RetrievedPassage, Retriever } from "./types.ts";

export interface RetrievalService {
  retriever: Retriever;
  assembler: ContextAssembler;
  /** Declared for a later release; nothing registers a reranker. */
  rerankers: Map<string, Reranker>;
  /** The model answers are written by, when one is set up in Settings (see `modules/answers`). Otherwise empty. */
  models: Map<string, ModelProvider>;
}

declare module "../../core/context.ts" {
  interface Services {
    retrieval: RetrievalService;
  }
}

export async function registerRetrieval(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { search } = ctx.services;

  const retriever: Retriever = {
    id: "outpost-hybrid",
    async retrieve({ query, limit = 8, kinds, mode, within, signal }) {
      // Reference articles served by Kiwix are not chunked in Outpost's index, so
      // retrieval covers documents, notes and other locally indexed text.
      const found = await search.searchPassages({ q: query, kinds: kinds ?? ["document", "note"], mode, limit, within, signal });
      const records = new Map(search.getChunks(found.hits.map((hit) => hit.chunkId)).map((record) => [record.chunkId, record]));
      const passages: RetrievedPassage[] = [];
      for (const hit of found.hits) {
        const record = records.get(hit.chunkId);
        if (!record?.text) continue;
        passages.push({
          chunkId: record.chunkId,
          kind: record.kind,
          entityId: record.entityId,
          title: record.title,
          collection: record.collection,
          sourcePath: record.sourcePath,
          url: record.page === null ? record.url : `${record.url}${record.url.includes("?") ? "&" : "?"}page=${record.page}`,
          page: record.page,
          heading: record.heading || null,
          charStart: record.charStart,
          charEnd: record.charEnd,
          text: record.text,
          contentHash: record.contentHash,
          indexVersion: record.indexVersion,
          score: hit.score,
          retrievedBy: [hit.keywordRank !== null ? "keyword" : null, hit.semanticRank !== null ? "semantic" : null].filter(
            (layer): layer is string => layer !== null,
          ),
        });
      }
      return passages;
    },
  };

  ctx.services.retrieval = { retriever, assembler: contextAssembler, rerankers: new Map(), models: new Map() };

  const body = z.object({
    query: z.string().trim().min(1).max(1000),
    limit: z.number().int().min(1).max(30).optional(),
    maxChars: z.number().int().min(200).max(60000).optional(),
    kinds: z.array(z.string().max(40)).max(10).optional(),
    mode: z.enum(["keyword", "semantic", "hybrid"]).optional(),
  });

  /** Passages for a question, with full provenance. */
  app.post("/api/retrieval/passages", async (request) => {
    const input = body.parse(request.body);
    return { query: input.query, passages: await retriever.retrieve(input) };
  });

  registerExplain(app, ctx);

  /** The same passages laid out as numbered, citable context for a language model. */
  app.post("/api/retrieval/context", async (request) => {
    const input = body.parse(request.body);
    const passages = await retriever.retrieve(input);
    return contextAssembler.assemble(input.query, passages, { maxChars: input.maxChars, maxPassages: input.limit });
  });
}
