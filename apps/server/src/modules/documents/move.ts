/**
 * Moving documents to another storage location.
 *
 * Each original is copied, the copy is checked against the checksum recorded when the
 * document was added, the record is pointed at the copy, and only then is the old file
 * removed. A document keeps its id throughout, so links, tags and search results are
 * unaffected. Anything that cannot be moved is left exactly where it was and reported.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { and, inArray, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { AppError, conflict } from "../../core/errors.ts";
import { entryExists, openRegularFile, placeWithoutReplacing } from "../../core/fs-safe.ts";
import { type JobRow, toJobDto } from "../../core/jobs.ts";
import { syncedWriteStream } from "../../core/synced-write.ts";
import { documents } from "../../db/schema.ts";

interface MovePayload extends Record<string, unknown> {
  locationId: string;
  /** Only these documents; every document that is elsewhere when omitted. */
  ids?: string[];
}

export interface DocumentMoves {
  /** Queues a job that moves documents to a location: the ones named, or every one that is elsewhere. */
  start(locationId: string, ids?: string[]): Promise<{ job: JobRow; documents: number }>;
}

declare module "../../core/context.ts" {
  interface Services {
    documentMoves: DocumentMoves;
  }
}

const openFile = promisify(fs.open);
/** What a copy being moved is called until it is checked: a name only a move makes, so that one left by a stop part way is known for Outpost's own. */
export const MOVE_PART = ".outpost-move.part";

/** SQLite takes a limited number of values in one statement; a selection can be larger. */
const ID_BATCH = 400;

export function registerDocumentMoves(app: FastifyInstance, ctx: AppContext): void {
  const { db, jobs } = ctx;
  const { storage } = ctx.services;

  function elsewhere(locationId: string, ids?: string[]) {
    if (!ids) return db.select().from(documents).where(ne(documents.locationId, locationId)).all();
    const rows: Array<typeof documents.$inferSelect> = [];
    for (let start = 0; start < ids.length; start += ID_BATCH) {
      rows.push(
        ...db
          .select()
          .from(documents)
          .where(and(ne(documents.locationId, locationId), inArray(documents.id, ids.slice(start, start + ID_BATCH))))
          .all(),
      );
    }
    return rows;
  }

  jobs.register<MovePayload>("documents.move", {
    queue: "transfer",
    access: "anyone",
    async run({ payload, signal, progress }) {
      const target = storage.get(payload.locationId);
      const rows = elsewhere(target.id, payload.ids);
      const total = rows.reduce((sum, row) => sum + row.sizeBytes, 0);
      let done = 0;
      const moved: string[] = [];
      const left: Array<{ title: string; reason: string }> = [];

      for (const row of rows) {
        signal.throwIfAborted();
        progress({ current: done, total, message: `Moving ${row.title}` });
        if (!storage.isAvailable(row.locationId)) {
          const from = storage.get(row.locationId);
          left.push({ title: row.title, reason: storage.unavailableMessage(from, `It is on "${from.name}", which is not connected.`) });
          done += row.sizeBytes;
          continue;
        }
        let source: string;
        let destination: string;
        try {
          source = await storage.resolveChecked(row.locationId, row.relPath);
          destination = await storage.resolveChecked(target.id, row.relPath);
        } catch (error) {
          // A link on the way or at the name that leads out, or a share that stopped answering: this one stays.
          if (!(error instanceof AppError)) throw error;
          left.push({ title: row.title, reason: `${error.message} This document was left where it is.` });
          done += row.sizeBytes;
          continue;
        }
        const partial = `${destination}${MOVE_PART}`;
        const inTheWay = (relPath: string) =>
          `"${target.name}" already has a file at ${relPath}. Outpost will not overwrite it, so this document was left where it is.`;
        const before = done;
        // Only a partial copy this move made is ever removed: a person's own file of that name is not.
        let madePartial = false;
        try {
          if (await entryExists(destination)) throw new AppError("conflict", inTheWay(row.relPath));
          // By its own name, not through a link put in its place.
          const original = (await openRegularFile(source)).handle;
          let fd: number;
          try {
            await fs.promises.mkdir(path.dirname(destination), { recursive: true });
            // Created afresh (O_EXCL): never written through an existing file or a link.
            fd = await openFile(partial, "wx").catch(async (error: NodeJS.ErrnoException) => {
              if (error.code !== "EEXIST") throw error;
              // A name only a move makes: a plain file there is what a move stopped part way (a power cut) left.
              const left = await fs.promises.lstat(partial);
              if (!left.isFile()) throw new AppError("conflict", inTheWay(`${row.relPath}${MOVE_PART}`));
              await fs.promises.unlink(partial);
              return openFile(partial, "wx");
            });
          } catch (error) {
            await original.close();
            if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new AppError("conflict", inTheWay(`${row.relPath}${MOVE_PART}`));
            throw error;
          }
          madePartial = true;
          const hash = createHash("sha256");
          await pipeline(
            original.createReadStream({ highWaterMark: 1024 * 1024 }),
            async function* (stream) {
              for await (const chunk of stream) {
                hash.update(chunk as Buffer);
                done += (chunk as Buffer).length;
                progress({ current: done, total, message: `Moving ${row.title}` });
                yield chunk;
              }
            },
            syncedWriteStream(partial, { fd }),
            { signal },
          );
          if (hash.digest("hex") !== row.sha256) {
            throw new AppError(
              "conflict",
              "The file no longer matches the checksum recorded when it was added, so it was left where it is.",
            );
          }
          try {
            await placeWithoutReplacing(partial, destination);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new AppError("conflict", inTheWay(row.relPath));
            throw error;
          }
          madePartial = false;
          await ctx.services.documents.relocate(row.id, target.id, row.relPath);
          // The record now points at the copy; the original can go, and its folder if that emptied it.
          await fs.promises.rm(source, { force: true });
          await fs.promises.rmdir(path.dirname(source)).catch(() => {});
          moved.push(row.id);
        } catch (error) {
          if (madePartial) await fs.promises.rm(partial, { force: true });
          if (signal.aborted) throw error;
          done = before + row.sizeBytes;
          const code = (error as NodeJS.ErrnoException).code;
          left.push({
            title: row.title,
            reason:
              code === "ENOSPC"
                ? "The destination is full."
                : code === "ENOENT"
                  ? "The original file is missing."
                  : error instanceof Error
                    ? error.message
                    : String(error),
          });
          if (code === "ENOSPC") break;
        }
      }
      ctx.events.publish({ type: "documents.changed" });
      ctx.events.publish({ type: "storage.changed" });
      return { moved: moved.length, left, locationId: target.id };
    },
  });

  async function start(locationId: string, ids?: string[]): Promise<{ job: JobRow; documents: number }> {
    const body = { locationId, ids };
    const target = storage.get(body.locationId);
    if (!storage.isAvailable(target.id)) {
      throw new AppError("storage_unavailable", storage.unavailableMessage(target, `"${target.name}" is not connected.`), {
        locationId: target.id,
      });
    }
    const rows = elsewhere(target.id, body.ids);
    if (rows.length === 0) {
      throw conflict(body.ids ? `Those documents are already on "${target.name}".` : `Every document is already on "${target.name}".`);
    }
    if (jobs.list({ states: ["queued", "running"], types: ["documents.move"], limit: 1 }).length > 0) {
      throw conflict("Documents are already being moved. Wait for that to finish, or cancel it on the Downloads and tasks screen.");
    }
    await storage.assertSpace(
      target.id,
      rows.reduce((sum, row) => sum + row.sizeBytes, 0),
    );
    const job = jobs.enqueue(
      "documents.move",
      { locationId: target.id, ...(body.ids ? { ids: rows.map((row) => row.id) } : {}) },
      {
        title: body.ids
          ? `Move ${rows.length} document${rows.length === 1 ? "" : "s"} to ${target.name}`
          : `Move documents to ${target.name}`,
        subject: `documents-move:${target.id}`,
      },
    );
    return { job, documents: rows.length };
  }
  ctx.services.documentMoves = { start };

  app.post("/api/documents/move", async (request) => {
    const body = z
      .object({ locationId: z.string().min(1), ids: z.array(z.string().min(1).max(100)).min(1).max(20_000).optional() })
      .parse(request.body);
    const started = await start(body.locationId, body.ids);
    return { job: toJobDto(started.job), documents: started.documents };
  });
}
