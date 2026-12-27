/**
 * Builds the HTTP application. `buildApp` is used by the real entry point and by tests,
 * which pass a temporary data directory and get a fully working server back.
 */
import { setMaxListeners } from "node:events";
import fs from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest, LogController } from "fastify";
import { ZodError } from "zod";
import { type Config, ignoredStandInsNotice } from "./config.ts";
import { registerJsonCompression } from "./core/compress.ts";
import type { AppContext, Services } from "./core/context.ts";
import { AppError } from "./core/errors.ts";
import { EventBus } from "./core/events.ts";
import { removeOwnTemporaries } from "./core/fs-safe.ts";
import { registerRequestGuard } from "./core/guard.ts";
import { INSTANCE_FILE, type InstanceLock, takeInstanceLock } from "./core/instance-lock.ts";
import { JobQueue } from "./core/jobs.ts";
import { registerReaderLocale } from "./core/locale.ts";
import { isBundled } from "./core/paths.ts";
import { createPersonalRegistry } from "./core/personal.ts";
import { checkRegistrationOrder } from "./core/registration-check.ts";
import { watchSlowStatements, watchThreadHolds } from "./core/slow-statements.ts";
import { sqliteWorkersExited } from "./core/sqlite-worker.ts";
import { startCheckpointer } from "./core/wal-checkpoint.ts";
import { journalWarning, openDatabase } from "./db/client.ts";
import { registerAccess } from "./modules/access/index.ts";
import { applyPendingRestore } from "./modules/backup/index.ts";
import { modules } from "./modules/index.ts";
import { createSettingsService } from "./modules/settings/service.ts";
import { registerStorage } from "./modules/storage/index.ts";
import { registerSystem } from "./modules/system/index.ts";

/**
 * Policy for the app's own pages. Everything is same-origin: there is no CDN, no
 * analytics and no remote font, and `connect-src 'self'` makes the browser enforce it.
 */
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

/**
 * How long requests in flight get to finish once the server has been asked to stop.
 * Whatever is still open after that is cut: a stop must not wait on a browser tab, and
 * `docker stop` kills the process ten seconds after asking.
 */
export const DRAIN_LIMIT_MS = 3_000;

/**
 * How long a stop waits for worker threads that have the database open to exit. One told to
 * stop is gone in milliseconds; one in the middle of a long step of SQLite's (a check, a
 * rewrite) ends when that step does, which a stop does not wait for.
 */
export const WORKERS_LIMIT_MS = 2_000;

/**
 * How long a browser may keep the map's fonts and icons without asking again. The icons'
 * folder is named for their version (`sprites/v4/`), and a new version is a new folder, so
 * they are kept for good. The fonts are fetched at one pinned commit and change only when
 * that is changed on purpose (scripts/fetch-map-assets.mjs): a week, then asked again.
 */
export function mapAssetsCaching(relative: string): string | undefined {
  const parts = relative.split(path.sep);
  if (parts[0] !== "map-assets") return undefined;
  if (parts[1] === "sprites" && /^v\d+$/.test(parts[2] ?? "") && parts.length > 3) return "public, max-age=31536000, immutable";
  if (parts[1] === "fonts" && parts.length > 3) return "public, max-age=604800";
  return undefined;
}

/**
 * A request as the log writes it, at every level: its method and the route it reached
 * (`/api/maps/tiles/:z/:x/:file`), never the address as sent. The query holds what a
 * person searched for, and a path can hold the place a map tile shows or the name of one
 * of their files. A request that reached no route is logged by its path, without the query.
 */
export function serializeRequest(request: FastifyRequest): Record<string, unknown> {
  const route = request.routeOptions?.url;
  return {
    method: request.method,
    url: route ?? (request.url.split("?")[0] ?? "").slice(0, 200),
    remoteAddress: request.ip,
  };
}

/** A request that took this long is logged at the default level whatever it was for. */
const SLOW_REQUEST_MS = 1000;

/**
 * Whether a route is one asked many times over with nothing in it to tell one request from
 * the next: a map moved across the screen asks for dozens of tiles, and every open tab asks
 * after the server's health and holds the events stream open. At the default level these
 * were most of the log, and the log is written to an SD card.
 *
 * The web app's own files (the route "/*", the map's fonts among them) are not counted: a
 * browser keeps them, so they are asked for once, and a request there that finds no file is
 * handed on to another route before it is answered, so the two lines could not be told to
 * be of one kind.
 */
function quietRoute(route: string | undefined): boolean {
  // Map tiles of every kind end this way.
  return route === "/api/health" || route === "/api/events" || (route?.endsWith("/:z/:x/:file") ?? false);
}

/** Whether a finished request is logged only at `debug`: one to a quiet route that was answered, and in good time. */
export function quietRequest(route: string | undefined, statusCode: number, elapsedMs: number): boolean {
  return quietRoute(route) && statusCode < 400 && elapsedMs < SLOW_REQUEST_MS;
}

/**
 * What is logged of each request: Fastify's two lines, one when it arrives and one when it
 * is answered, except to a quiet route. There the arrival is logged at `debug`, and so is
 * the answer unless the request failed or was slow; that one is logged like any other, and
 * says what was asked as well, its arrival not having been.
 */
class RequestLog extends LogController {
  override incomingRequest(request: FastifyRequest, reply: FastifyReply): void {
    if (quietRoute(request.routeOptions?.url)) request.log.debug({ req: request }, "incoming request");
    else super.incomingRequest(request, reply);
  }

  override requestCompleted(error: Error | null | undefined, request: FastifyRequest, reply: FastifyReply): void {
    const route = request.routeOptions?.url;
    const fields = { req: request, res: reply, responseTime: reply.elapsedTime };
    if (!quietRoute(route)) super.requestCompleted(error, request, reply);
    else if (error) reply.log.error({ ...fields, err: error }, "request errored");
    else if (quietRequest(route, reply.statusCode, reply.elapsedTime)) reply.log.debug(fields, "request completed");
    else reply.log.info(fields, "request completed");
  }
}

export interface BuiltApp {
  app: FastifyInstance;
  ctx: AppContext;
  /** This server's hold on its data folder, let go of when it closes (core/instance-lock.ts). */
  instance: InstanceLock;
}

/** The small files Outpost writes with `writeOwnFile` in its data folder, by folder, whose interrupted writes are cleared at start. */
const OWN_STATE_FILES: ReadonlyArray<[string, string[]]> = [
  ["", [INSTANCE_FILE, "reader-token"]],
  ["update", ["last.json", "pending.json", "request"]],
  ["propagation", ["solar-cycle.json", "solar-cycle.info.json"]],
];

/** Throws `AlreadyRunning` (core/instance-lock.ts) when another Outpost has the data folder. */
export async function buildApp(config: Config): Promise<BuiltApp> {
  fs.mkdirSync(config.dataDir, { recursive: true });
  // Before anything reads or changes the folder: a restore that is waiting, migrations, the jobs left running.
  // The log is made with the app, after the lock: until then a warning goes to the console.
  let warn: (message: string) => void = (message) => console.warn(message);
  const instance = takeInstanceLock(config.dataDir, (message) => warn(message));
  try {
    const built = await assemble(config, instance);
    warn = (message) => built.app.log.warn(message);
    return built;
  } catch (error) {
    instance.release();
    throw error;
  }
}

async function assemble(config: Config, instance: InstanceLock): Promise<BuiltApp> {
  for (const root of config.storageRoots.slice(0, 1)) fs.mkdirSync(root, { recursive: true });

  const app = Fastify({
    logger:
      config.logLevel === "silent"
        ? false
        : {
            level: config.logLevel,
            serializers: { req: serializeRequest },
            // Pretty logs are a development convenience; the packaged app does not carry the formatter.
            ...(config.env === "development" && !config.portable && !isBundled
              ? { transport: { target: "pino-pretty", options: { translateTime: "HH:MM:ss", ignore: "pid,hostname" } } }
              : {}),
          },
    logController: new RequestLog(),
    bodyLimit: 20_000_000,
    // Behind a reverse proxy, client addresses come from X-Forwarded-For only when asked.
    trustProxy: false,
    routerOptions: { maxParamLength: 2000 },
  });

  // What a write of Outpost's own small files left half-done when the power went (core/fs-safe.ts).
  for (const [folder, names] of OWN_STATE_FILES) {
    for (const file of removeOwnTemporaries(path.join(config.dataDir, folder), names))
      app.log.info({ file }, "removed a file left by an interrupted write");
  }
  applyPendingRestore(config.dataDir, (message) => app.log.warn(message));
  const databaseFile = path.join(config.dataDir, "outpost.db");
  const { sqlite, db, journalMode } = openDatabase(databaseFile);
  // A statement that held this thread a second or more is named in the log, by its text alone (outpost-8d0m).
  watchSlowStatements(sqlite, 1000, (statement, ms) => app.log.warn({ statement, ms }, "a statement held the server's thread"));
  const stopWatchingHolds = watchThreadHolds(1000, (ms, workedMs) =>
    app.log.warn({ ms, workedMs }, "the server's thread answered nothing for a while"),
  );
  const journalWarned = journalWarning(databaseFile, journalMode);
  if (journalWarned) app.log.warn(journalWarned);
  // Once, as Outpost starts: the tests' stand-ins that were set and are not obeyed here (config.ts).
  const standInsIgnored = ignoredStandInsNotice(config);
  if (standInsIgnored) app.log.warn(standInsIgnored);
  const events = new EventBus();
  const stopping = new AbortController();
  // One listener for each open live-events stream; a house full of open tabs is not a leak.
  setMaxListeners(0, stopping.signal);
  // From source (development and tests) a service read before its module has registered fails
  // there and then; the packaged app keeps the plain object (core/registration-check.ts).
  const order = isBundled ? undefined : checkRegistrationOrder({} as Services);
  const ctx: AppContext = {
    config,
    db,
    sqlite,
    events,
    jobs: new JobQueue(db, events, app.log),
    log: app.log,
    services: order?.services ?? ({} as Services),
    personal: createPersonalRegistry(),
    instance,
    stopping: stopping.signal,
    onClose: [],
  };

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.status).send({ error: { code: error.code, message: error.message, details: error.details } });
    }
    if (error instanceof ZodError) {
      const first = error.issues[0];
      const where = first?.path.length ? `${first.path.join(".")}: ` : "";
      return reply.status(400).send({
        error: { code: "bad_request", message: `${where}${first?.message ?? "Invalid request."}`, details: { issues: error.issues } },
      });
    }
    // A write that met the database's lock (space being reclaimed, or another program
    // holding it) is refused with the reason, not reported as a fault.
    if (/^SQLITE_(BUSY|LOCKED)/.test(String((error as { code?: unknown }).code ?? ""))) {
      const message =
        ctx.services.database.busy() ?? "Outpost's database is busy with other work, and nothing could be changed. Try again in a moment.";
      return reply.status(409).send({ error: { code: "conflict", message } });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      const code = status === 413 ? "too_large" : status === 404 ? "not_found" : "bad_request";
      return reply.status(status).send({ error: { code, message: (error as Error).message } });
    }
    request.log.error({ err: error, req: request }, "unhandled error");
    return reply.status(500).send({ error: { code: "internal", message: "Something went wrong on the server. The log has the details." } });
  });

  ctx.services.settings = createSettingsService(ctx);
  registerJsonCompression(app);
  registerReaderLocale(app);
  await registerRequestGuard(app, ctx);
  // The household PIN, if one is set: its check follows the guard's, for every route.
  await registerAccess(app, ctx);
  await registerStorage(app, ctx);
  await registerSystem(app, ctx);
  for (const register of modules) await register(app, ctx);
  order?.done();

  // ── The web app ──
  const indexFile = path.join(config.webDir, "index.html");
  if (fs.existsSync(indexFile)) {
    await app.register(fastifyStatic, {
      root: config.webDir,
      // The build writes a gzip and a Brotli copy beside each file worth compressing
      // (apps/web/compress-plugin.ts); the one the browser accepts is sent as it is, so no
      // response is compressed on the fly.
      preCompressed: true,
      setHeaders(reply, served) {
        const file = served.replace(/\.(br|gz)$/, "");
        if (file.endsWith(".html")) {
          reply.header("Content-Security-Policy", APP_CSP);
          reply.header("Cache-Control", "no-cache");
        } else if (path.basename(file) === "sw.js" || file.endsWith(".webmanifest")) {
          // The service worker is how a phone learns of a new build: it must never be answered from a cache.
          // The policy on the script is the one its own requests are held to.
          reply.header("Cache-Control", "no-cache");
          if (file.endsWith(".js")) reply.header("Content-Security-Policy", "default-src 'self'; connect-src 'self'");
        } else if (file.includes(`${path.sep}assets${path.sep}`)) {
          // Vite fingerprints everything under assets/.
          reply.header("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          const kept = mapAssetsCaching(path.relative(config.webDir, file));
          if (kept) reply.header("Cache-Control", kept);
        }
      },
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const pathname = request.url.split("?")[0] ?? "";
    // An address with no file extension is a screen of the app. So is anything under the
    // reader, whose address carries the archive's own path ("…/index.html", "…/clip.mp4"):
    // without this, reloading a page of an archive, or opening a link to one, was a 404.
    const wantsPage =
      request.method === "GET" && !pathname.startsWith("/api/") && (!path.extname(pathname) || pathname.startsWith("/library/read/"));
    if (wantsPage && fs.existsSync(indexFile)) {
      return reply
        .header("Content-Security-Policy", APP_CSP)
        .header("Cache-Control", "no-cache")
        .type("text/html")
        .send(fs.createReadStream(indexFile));
    }
    if (wantsPage) {
      return reply
        .status(503)
        .type("text/plain")
        .send("The Outpost server is running, but the web app has not been built. Run `pnpm build`, or use `pnpm dev`.");
    }
    return reply.status(404).send({ error: { code: "not_found", message: "There is nothing at that address." } });
  });

  ctx.services.settings.onChange((settings) => {
    ctx.jobs.setConcurrency("download", settings["downloads.concurrency"]);
    ctx.jobs.setConcurrency("index", settings["indexing.concurrency"]);
  });
  ctx.jobs.setConcurrency("download", ctx.services.settings.get("downloads.concurrency"));
  ctx.jobs.setConcurrency("index", ctx.services.settings.get("indexing.concurrency"));

  // Once the modules have done their work at start (records of a set cut off by a stop removed, say, with SQLite's own
  // checkpoint as ever, the server answering nothing yet), the server's connection makes no checkpoint: a worker
  // copies the log into the database (core/wal-checkpoint.ts, outpost-g1h3). Stopped before the connection closes.
  let stopCheckpointer: (() => Promise<void>) | undefined;
  app.addHook("onReady", async () => {
    stopCheckpointer = startCheckpointer(sqlite, databaseFile, (message) => app.log.warn(message));
    ctx.jobs.start();
  });
  // Stopping, in order. Fastify stops accepting connections and answers anything new with
  // 503; then this hook runs, before it waits for the requests in flight. Streams that
  // would never end by themselves are told to (`ctx.stopping`), jobs are stopped the way
  // they expect (a download keeps its partial file and resumes on the next start), and
  // what is still open after the limit is cut. `onClose` below runs once no request is left.
  let jobsStopped: Promise<void> | undefined;
  let cut: NodeJS.Timeout | undefined;
  app.addHook("preClose", async () => {
    stopping.abort();
    jobsStopped = ctx.jobs.close();
    cut = setTimeout(() => {
      app.log.warn("requests were still in flight when the time to stop ran out; their connections are being closed");
      app.server.closeAllConnections();
    }, DRAIN_LIMIT_MS);
  });
  app.addHook("onClose", async () => {
    clearTimeout(cut);
    await (jobsStopped ?? ctx.jobs.close());
    for (const close of ctx.onClose.reverse()) await close();
    stopWatchingHolds();
    await stopCheckpointer?.();
    // Workers told to stop just now (a count, a measure) still have the database open on connections
    // of their own until they exit: closed after them, the server's is the last, and takes the -wal and -shm with it.
    // Not for long: a stop that hangs is worse than one that leaves those two files (core/stop.ts).
    let waited: NodeJS.Timeout | undefined;
    const ranOut = new Promise<"ran out">((resolve) => {
      waited = setTimeout(() => resolve("ran out"), WORKERS_LIMIT_MS);
    });
    if ((await Promise.race([sqliteWorkersExited(config.dataDir), ranOut])) === "ran out") {
      app.log.warn("a database worker was still running when the time to stop ran out; the server's connection is closed without it");
    }
    clearTimeout(waited);
    // What SQLite learnt about the queries asked of it is kept for the next start; closing
    // then copies the write-ahead log into the database and removes it.
    try {
      sqlite.pragma("optimize");
    } catch (error) {
      app.log.warn({ err: error }, "the database could not be tuned before closing");
    }
    try {
      sqlite.close();
    } finally {
      instance.release();
    }
  });

  return { app, ctx, instance };
}
