/** HTTP for network shares. The password arrives in a request body and goes nowhere but the mount. */
import type {
  ConnectShareRequest,
  ListServerSharesRequest,
  MountedSharesResponse,
  NetworkSharesResponse,
  ReconnectShareRequest,
  ServerSharesResponse,
} from "@outpost/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../../../core/context.ts";
import type { Parsed } from "../../../core/contract.ts";
import { createSharesService } from "./service.ts";

/** How often to try again for a share whose server was not there at start-up (a NAS that boots slowly). */
const RETRY_INTERVAL_MS = 5 * 60 * 1000;
/** How long start-up waits for remembered shares before carrying on without them. */
const STARTUP_WAIT_MS = 8_000;

const confirm = z.object({ confirm: z.boolean().optional() }).optional();

/**
 * Whether to look again in a few minutes for shares that should be connected. Yes while
 * one could not be connected; and yes while any storage location is away, because a
 * share's mount can stay listed for a while after its server has gone, so that the share
 * looks connected when its location drops, and when the Mac lets go of the mount later
 * nothing announces it.
 */
export function keepLookingForShares(missing: boolean, locations: ReadonlyArray<{ status: string }>): boolean {
  return missing || locations.some((location) => location.status === "unavailable");
}

/**
 * Who is asking a server for something. The user name and password are checked by the
 * service, with its own words: a validation message must never repeat a password.
 */
const signIn = {
  server: z.string().trim().min(1).max(300),
  port: z.number().int().min(1).max(65535).nullish(),
  userName: z.string().max(100).optional(),
  password: z.string().optional(),
  guest: z.boolean().optional(),
};

const listBody = z.object(signIn);
const connectBody = z.object({ ...signIn, share: z.string().min(1).max(100), rememberPassword: z.boolean().default(false) });
const reconnectBody = z.object({ password: z.string().optional(), rememberPassword: z.boolean().optional() }).optional();

export async function registerShares(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const shares = createSharesService(ctx);
  ctx.services.shares = shares;

  app.get("/api/storage/shares", async (): Promise<NetworkSharesResponse> => {
    return { mode: shares.deps.mode, shares: await shares.list(), hints: shares.hints() };
  });

  app.get("/api/storage/shares/discover", async () => shares.discover());

  // The shared folders a server offers, so one can be picked instead of typed.
  app.post("/api/storage/shares/list", async (request): Promise<ServerSharesResponse> => {
    return shares.serverShares(listBody.parse(request.body) satisfies Parsed<typeof listBody, ListServerSharesRequest>);
  });

  // Network volumes connected on this Mac already, by Outpost or from the Finder.
  app.get("/api/storage/shares/mounted", async (): Promise<MountedSharesResponse> => ({ mounts: await shares.mounted() }));

  app.post("/api/storage/shares/adopt", async (request) => {
    const body = z.object({ mountPath: z.string().min(1).max(1000) }).parse(request.body);
    return shares.adopt(body.mountPath);
  });

  app.post("/api/storage/shares", async (request) => {
    const body: Parsed<typeof connectBody, ConnectShareRequest> = connectBody.parse(request.body);
    return shares.connect(body);
  });

  app.post<{ Params: { id: string } }>("/api/storage/shares/:id/reconnect", async (request) => {
    const body: Parsed<typeof reconnectBody, ReconnectShareRequest | undefined> = reconnectBody.parse(request.body ?? undefined);
    return shares.reconnect(request.params.id, body ?? {});
  });

  app.post<{ Params: { id: string } }>("/api/storage/shares/:id/disconnect", async (request) => {
    const body = confirm.parse(request.body ?? undefined);
    return shares.disconnect(request.params.id, { confirm: body?.confirm === true });
  });

  const forgetQuery = z.object({ confirm: z.string().max(10).optional() });
  app.delete<{ Params: { id: string } }>("/api/storage/shares/:id", async (request) => {
    const query = forgetQuery.parse(request.query);
    await shares.forget(request.params.id, { confirm: query.confirm === "true" });
    return { ok: true };
  });

  if (ctx.config.env === "test" || shares.deps.mode !== "macos") return;

  // Bring back the shares that were connected before, so the library on them is there
  // from the start. Start-up does not wait long for a server that is slow or away.
  // After that it is tried again every few minutes only while a share or a storage
  // location is still away, and at once when a location goes away or comes back (a share
  // dropping shows up there); with everything connected, nothing wakes.
  let retry: NodeJS.Timeout | undefined;
  let running = false;
  const reconnect = async (): Promise<void> => {
    if (running) return;
    running = true;
    clearTimeout(retry);
    retry = undefined;
    try {
      if (keepLookingForShares(await shares.reconnectRemembered(), ctx.services.storage.list())) {
        retry = setTimeout(() => void reconnect(), RETRY_INTERVAL_MS);
        retry.unref();
      }
    } catch (error) {
      ctx.log.error({ err: error }, "reconnecting network shares failed");
    } finally {
      running = false;
    }
  };
  let wait: NodeJS.Timeout | undefined;
  await Promise.race([
    reconnect(),
    new Promise<void>((resolve) => {
      wait = setTimeout(resolve, STARTUP_WAIT_MS);
    }),
  ]);
  clearTimeout(wait);
  const unsubscribe = ctx.events.subscribe((event) => {
    if (event.type === "storage.changed") void reconnect();
  });
  ctx.onClose.push(() => {
    clearTimeout(retry);
    unsubscribe();
  });
}
