import type { DeleteCollectionRequest, DeleteCollectionResponse, MoveCollectionRequest } from "@outpost/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import type { Parsed } from "../../core/contract.ts";
import { badRequest, notFound } from "../../core/errors.ts";
import { toJobDto } from "../../core/jobs.ts";
import { createCollectionsService } from "./service.ts";

export type {
  CollectionFilter,
  CollectionPatch,
  CollectionRow,
  CollectionsService,
  CreateCollection,
  MovedFrom,
} from "./service.ts";

const kindSchema = z.enum(["zim", "map", "terrain", "places", "file", "model", "dataset", "extract"]);

const deleteMessage =
  "Say whether the file should be deleted too: deleteFiles=true deletes it, deleteFiles=false removes only Outpost's record and keeps the file.";

const deleteBody = z.object({ deleteFiles: z.boolean() });

/**
 * Deleting must state what happens to the file; there is no default, so that a
 * forgotten parameter can never delete a multi-gigabyte archive (or silently keep one).
 */
function readDeleteFiles(body: unknown, query: unknown): boolean {
  const fromBody = deleteBody.safeParse(body);
  if (fromBody.success) return (fromBody.data satisfies Parsed<typeof deleteBody, DeleteCollectionRequest>).deleteFiles;
  const fromQuery = z.object({ deleteFiles: z.enum(["true", "false"]) }).safeParse(query);
  if (fromQuery.success) return fromQuery.data.deleteFiles === "true";
  throw badRequest(deleteMessage);
}

export async function registerCollections(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const service = createCollectionsService(ctx);
  ctx.services.collections = service;

  // Keep the search index in step with the table, e.g. after a database restore.
  service.reindex();

  let closed = false;
  const reconcile = () => {
    if (closed) return;
    service.reconcile().catch((error) => {
      if (!closed) ctx.log.error({ err: error }, "checking collections against storage failed");
    });
  };
  await service.reconcile();
  const unsubscribe = ctx.events.subscribe((event) => {
    if (event.type === "storage.changed") reconcile();
  });
  ctx.onClose.push(() => {
    closed = true;
    unsubscribe();
  });

  const listQuery = z.object({ kind: kindSchema.or(z.literal("")).optional() });
  app.get("/api/collections", async (request) => {
    const kind = listQuery.parse(request.query).kind || undefined;
    return { collections: service.list({ kind }).map(service.toDto) };
  });

  app.get<{ Params: { id: string } }>("/api/collections/:id", async (request) => {
    const row = service.get(request.params.id);
    if (!row) throw notFound("Collection");
    return { collection: service.toDto(row) };
  });

  app.delete<{ Params: { id: string } }>("/api/collections/:id", async (request) => {
    const deleteFiles = readDeleteFiles(request.body, request.query);
    const { notes } = await service.remove(request.params.id, { deleteFiles });
    const reply: DeleteCollectionResponse = { ok: true, deletedFiles: deleteFiles, ...(notes.length > 0 ? { note: notes.join(" ") } : {}) };
    return reply;
  });

  app.post<{ Params: { id: string } }>("/api/collections/:id/verify", async (request) => {
    return { job: toJobDto(service.verify(request.params.id)) };
  });

  const moveBody = z.object({ locationId: z.string().min(1).max(100) });
  app.post<{ Params: { id: string } }>("/api/collections/:id/move", async (request) => {
    const body: Parsed<typeof moveBody, MoveCollectionRequest> = moveBody.parse(request.body);
    return { job: toJobDto(await service.move(request.params.id, body.locationId)) };
  });
}
