/**
 * The database itself, for the Storage screen: where the file is and how big, what is in
 * it, what state it is in, and two things that look after it.
 *
 * Everything Outpost keeps that is not a file is in one SQLite file in the data
 * directory. This module only looks at that file and, when asked, checks it or rewrites
 * it without its unused pages. It owns no table.
 *
 * Three rules shape it:
 *
 *  - Opening the screen is cheap. `GET /api/database` reads the file's size, a few
 *    numbers from its header and some small tables. What needs every page read (the
 *    counts and where the bytes go) is worked out in a worker thread on a connection of
 *    its own, kept with the time it was worked out, and only worked out again when asked.
 *  - Checking is harmless: it reads, in a worker, as a job, and anyone may start one.
 *  - Reclaiming space (VACUUM) holds the database's write lock until it has finished.
 *    It is refused while any work is running, and while it runs other work waits, a
 *    backup cannot take its copy, and every request that would change something is
 *    refused with a message saying why. It cuts across what everyone else on the network
 *    is doing, so it follows the rule restarting Outpost follows: accepted from the
 *    computer Outpost runs on, or from anywhere with OUTPOST_ALLOW_REMOTE_ERASE.
 */
import type { DatabaseStatus } from "@outpost/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../core/context.ts";
import { AppError, conflict } from "../../core/errors.ts";
import { toJobDto } from "../../core/jobs.ts";
import { CHECK_JOB, createDatabaseService, type DatabaseService, ERASE_JOB, REBUILD_SEARCH_JOB, SUBJECT, VACUUM_JOB } from "./service.ts";

declare module "../../core/context.ts" {
  interface Services {
    database: DatabaseService;
  }
}

/**
 * Methods that only read, on every path: WebDAV's PROPFIND and REPORT (the address book
 * for phones under /dav/) read as GET does.
 */
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS", "PROPFIND", "REPORT"]);

export async function registerDatabase(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const database = createDatabaseService(ctx);
  const { status, activeJob, waitingFor } = database;

  // ── Jobs ──

  ctx.jobs.register(CHECK_JOB, database.jobs.check);
  ctx.jobs.register(REBUILD_SEARCH_JOB, database.jobs.rebuildSearch);
  ctx.jobs.register(VACUUM_JOB, database.jobs.vacuum);

  // While space is being reclaimed, a request that would change something is refused (service.ts).
  app.addHook("onRequest", async (request, reply) => {
    if (READ_METHODS.has(request.method)) return;
    database.admitChange(request, reply);
  });
  app.addHook("onResponse", async (request) => {
    database.changeDone(request);
  });

  ctx.onClose.push(() => database.close());

  ctx.services.database = database.service;

  ctx.jobs.register(ERASE_JOB, database.jobs.erase);

  database.carryOnErasing();

  // ── Routes ──

  app.get("/api/database", async (request): Promise<DatabaseStatus> => {
    // Worked out once after the server starts, the first time anyone looks; after that only when asked.
    if (!database.measuredOrMeasuring()) void database.measure();
    return status(request);
  });

  app.post("/api/database/contents", async (request): Promise<DatabaseStatus> => {
    void database.measure();
    return status(request);
  });

  const checkBody = z.object({ kind: z.enum(["quick", "full"]).default("quick") }).strict();
  app.post("/api/database/check", async (request) => {
    const { kind } = checkBody.parse(request.body ?? {});
    if (activeJob()) throw conflict("The database is already being checked or tidied. Wait for that to finish.");
    const job = ctx.jobs.enqueue(
      CHECK_JOB,
      { kind },
      { title: kind === "quick" ? "Check the database" : "Check the database fully", subject: SUBJECT },
    );
    return { job: toJobDto(job) };
  });

  app.post("/api/database/rebuild-search-index", async () => {
    if (activeJob()) throw conflict("The database is already being checked or tidied. Wait for that to finish.");
    const job = ctx.jobs.enqueue(REBUILD_SEARCH_JOB, {}, { title: "Build the search index again", subject: SUBJECT });
    return { job: toJobDto(job) };
  });

  app.post("/api/database/reclaim", async (request) => {
    ctx.jobs.assertMay(VACUUM_JOB, {}, request);
    if (activeJob()) throw conflict("The database is already being checked or tidied. Wait for that to finish.");
    const now = await status(request);
    if (now.file.unusedPages === 0) throw conflict("There is no unused space in the database to reclaim.");
    if (!now.reclaim.enoughRoom) {
      throw new AppError(
        "insufficient_space",
        "The drive the database is on does not have room to rewrite it. Free some space there first; the Storage screen says how much is needed.",
        { requiredBytes: now.reclaim.neededBytes, freeBytes: now.disk.freeBytes },
      );
    }
    const waiting = waitingFor(undefined, request);
    if (waiting.length > 0) {
      throw conflict(`Space can be reclaimed once this has finished, or been paused: ${waiting.join("; ")}.`, {
        waitingFor: waiting,
      });
    }
    const job = ctx.jobs.enqueue(VACUUM_JOB, {}, { title: "Reclaim unused space in the database", subject: SUBJECT });
    return { job: toJobDto(job) };
  });
}
