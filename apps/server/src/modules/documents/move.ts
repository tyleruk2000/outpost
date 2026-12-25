/**
 * Moving documents to another storage location.
 *
 * Each original is copied (in whole blocks to a network share, and flushed to the disk), the
 * copy is read back from the drive or share it is on and checked against the checksum
 * recorded when the document was added, the record is pointed at the copy, and only then is
 * the old file removed. Reading the copy back doubles the reading a move does: accepted,
 * because the original is deleted on the strength of it. A document keeps its id throughout, so links, tags and search results are
 * unaffected. Anything that cannot be moved is left exactly where it was and reported.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { and, eq, inArray, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { AppError, conflict } from "../../core/errors.ts";
import { entryExists, openRegularFile, placeWithoutReplacing, syncFolder } from "../../core/fs-safe.ts";
import { sha256File } from "../../core/hashing.ts";
import { type JobRow, toJobDto } from "../../core/jobs.ts";
import { storageWriteStream } from "../../core/synced-write.ts";
import { documents } from "../../db/schema.ts";

/**
 * The copy a move is putting in place, noted in the job's record just before it takes its name and cleared once
 * the document's record points at it. A move resumed after a power cut in between finds the copy by it: when the
 * file at that name is still a whole copy of the document as its storage holds it, the move takes it up and
 * finishes, rather than calling Outpost's own copy a file of the person's in the way.
 */
interface Placing extends Record<string, unknown> {
  id: string;
  relPath: string;
  sha256: string;
}

interface MovePayload extends Record<string, unknown> {
  locationId: string;
  /** Only these documents; every document that is elsewhere when omitted. */
  ids?: string[];
  placing?: Placing;
}

type DocumentRow = typeof documents.$inferSelect;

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
    async run({ job, payload, signal, progress, log }) {
      const target = storage.get(payload.locationId);
      const rows = elsewhere(target.id, payload.ids);
      const total = rows.reduce((sum, row) => sum + row.sizeBytes, 0);
      let done = 0;
      const moved: string[] = [];
      const left: Array<{ title: string; reason: string }> = [];

      // A copy this job put in place and had not yet recorded when Outpost stopped (a power cut): see `placing`.
      let placing = payload.placing;
      const note = (next: Placing | undefined) => {
        placing = next;
        const { placing: _was, ...rest } = payload;
        jobs.annotate(job.id, next ? { ...rest, placing: next } : rest);
      };
      /** Whether a file is a whole copy of the document as its storage holds it: its size, and its checksum read back from there. */
      const isCopyOf = async (file: string, row: DocumentRow) => {
        const stat = await fs.promises.lstat(file).catch(() => undefined);
        if (!stat?.isFile() || stat.size !== row.sizeBytes) return false;
        return (await sha256File(file, { signal, fromStorage: true })) === row.sha256;
      };
      /** Where the record of a document now points. */
      const locationOf = (id: string) =>
        db.select({ locationId: documents.locationId }).from(documents).where(eq(documents.id, id)).get()?.locationId;
      /** Points the record at the copy. Should only refreshing its search entry fail, the record has still moved. */
      const relocateTo = async (id: string, relPath: string) => {
        try {
          await ctx.services.documents.relocate(id, target.id, relPath);
        } catch (error) {
          if (locationOf(id) !== target.id) throw error;
          log.warn({ err: error, document: id }, "a moved document's search entry was not refreshed");
        }
      };
      const removeOriginal = async (source: string) => {
        await fs.promises.rm(source, { force: true });
        await fs.promises.rmdir(path.dirname(source)).catch(() => {});
      };

      /** Takes away the folders from `folder` up to and including `outermost`, each only while it is empty. */
      const removeEmptyFolders = async (folder: string, outermost: string) => {
        for (let at = folder; ; at = path.dirname(at)) {
          const removed = await fs.promises.rmdir(at).then(
            () => true,
            () => false,
          );
          if (!removed) return;
          if (at === outermost || path.dirname(at) === at) return;
        }
      };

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
        // The copy this move put at the destination, by its identity, until the record points at it.
        let placed: { dev: bigint; ino: bigint } | undefined;
        // The outermost folder this move made on the way to the copy, if any: taken away again, while empty, when the copy is.
        let madeFolder: string | undefined;
        try {
          if (await entryExists(destination)) {
            const ours = placing?.id === row.id && placing.relPath === row.relPath && placing.sha256 === row.sha256;
            if (ours && (await isCopyOf(destination, row))) {
              // This move put it there and stopped before recording it: it is the document, checked again as stored.
              await syncFolder(path.dirname(destination));
              await relocateTo(row.id, row.relPath);
              note(undefined);
              done += row.sizeBytes;
              await removeOriginal(source);
              moved.push(row.id);
              continue;
            }
            if (await isCopyOf(destination, row)) {
              throw new AppError(
                "conflict",
                `"${target.name}" already has a file at ${row.relPath} with the same contents as this document, perhaps a copy an earlier move left when Outpost stopped. Outpost neither uses nor removes a file it did not just make, so this document was left where it is. If that file is not one you keep, delete it and move the document again.`,
              );
            }
            throw new AppError("conflict", inTheWay(row.relPath));
          }
          // By its own name, not through a link put in its place.
          const original = (await openRegularFile(source)).handle;
          let fd: number;
          try {
            madeFolder = await fs.promises.mkdir(path.dirname(destination), { recursive: true });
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
            // In whole blocks to a network share, and on the disk (fsync) before the file is closed.
            storageWriteStream(partial, target, { fd, flush: true }),
            { signal },
          );
          if (hash.digest("hex") !== row.sha256) {
            throw new AppError(
              "conflict",
              "The file no longer matches the checksum recorded when it was added, so it was left where it is.",
            );
          }
          // What the drive or share holds, read back from it and not from what this device remembers writing.
          progress({ current: done, total, message: `Checking the copy of ${row.title}` });
          if ((await sha256File(partial, { signal, fromStorage: true })) !== row.sha256) {
            throw new AppError(
              "conflict",
              `The copy on "${target.name}" did not read back the same as the original, so the copy was deleted and the original was left where it is. "${target.name}" may not be keeping what is written to it: check the drive or share, or move to another location.`,
            );
          }
          const made = await fs.promises.lstat(partial, { bigint: true });
          // Noted before it takes the name: after a power cut the move that is resumed knows the copy for its own.
          note({ id: row.id, relPath: row.relPath, sha256: row.sha256 });
          try {
            await placeWithoutReplacing(partial, destination);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new AppError("conflict", inTheWay(row.relPath));
            throw error;
          }
          madePartial = false;
          placed = { dev: made.dev, ino: made.ino };
          // Its name on the disk before the record points at it and the original goes.
          await syncFolder(path.dirname(destination));
          await relocateTo(row.id, row.relPath);
          placed = undefined;
          note(undefined);
          // The record now points at the copy; the original can go, and its folder if that emptied it.
          await removeOriginal(source);
          moved.push(row.id);
        } catch (error) {
          if (madePartial) await fs.promises.rm(partial, { force: true });
          if (placed) {
            // Put in place a moment ago and never recorded: removed only while it is still that very file.
            const now = await fs.promises.lstat(destination, { bigint: true }).catch(() => undefined);
            if (now && now.dev === placed.dev && now.ino === placed.ino) await fs.promises.rm(destination, { force: true });
          }
          if (madeFolder) await removeEmptyFolders(path.dirname(destination), madeFolder);
          if (placing?.id === row.id) note(undefined);
          if (signal.aborted) throw error;
          done = before + row.sizeBytes;
          const code = (error as NodeJS.ErrnoException).code;
          if (locationOf(row.id) === undefined) {
            // Deleted from the library while it was being moved (outpost-hxty): nothing is left to move.
            left.push({ title: row.title, reason: "It was deleted while it was being moved." });
            continue;
          }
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
