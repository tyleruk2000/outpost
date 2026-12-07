/**
 * The household PIN: an optional lock on changing and deleting (docs/security.md).
 *
 * With no PIN, nothing here does anything and every device may change everything, as
 * before. With one, every device still reads; a request that would change something
 * (any method but GET, HEAD and OPTIONS, under /api/) is refused with `locked` unless it
 * comes from a device unlocked with the PIN, or is one of the few in READ_BY_POST.
 *
 * This is one check for every route, by method, held in one hook after the request guard
 * (core/guard.ts), so that a route added later is covered without a line of its own. It
 * is not a substitute for the guard's checks: those still apply to every device, unlocked
 * or not. The places that ask for this computer (`core/local.ts`, `core/setting-right.ts`)
 * ask as well, not instead. `/mcp` reads only, and `/dav/` changes nothing, so reading
 * stays open there too.
 */
import type { AccessResponse } from "@outpost/shared";
import { PIN_PATTERN } from "@outpost/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { limitKey } from "../../core/address-key.ts";
import type { AppContext } from "../../core/context.ts";
import { AppError, badRequest } from "../../core/errors.ts";
import { openHeldBackFile } from "../../core/held-back.ts";
import { type AccessService, createAccessService, createAttemptLimit, DEVICE_COOKIE, DEVICE_DAYS } from "./service.ts";

export type { AccessService } from "./service.ts";

declare module "../../core/context.ts" {
  interface Services {
    access: AccessService;
  }
}

/**
 * The requests a device that is not unlocked may still make although they are not GETs:
 * unlocking and locking, questions asked by POST because they carry a body (they work
 * something out and keep nothing), and the notes a screen makes that it was opened.
 * Anything added here must change nothing a person would miss.
 */
export const READ_BY_POST = new Set<string>([
  "/api/access/unlock",
  "/api/access/lock",
  "/api/answers",
  "/api/retrieval/context",
  "/api/retrieval/explain",
  "/api/retrieval/passages",
  "/api/retrieval/projection",
  "/api/maps/estimate",
  "/api/maps/imagery/estimate",
  "/api/reference/estimate",
  "/api/maps/route-search/preview",
  "/api/radio/propagation/predict",
  "/api/radio/propagation/listing",
  "/api/radio/propagation/compare",
  "/api/radio/propagation/second-model/compare",
  "/api/radio/observations/compare",
  "/api/manage/plan",
  "/api/portable/plan",
  "/api/learning/visits",
  "/api/emergency-plans/:id/opened",
  // Not "/api/household-binder/made": it replaces the record of what the binder was made from,
  // which decides what the household is told has changed since, so it is a change.
]);

/**
 * The few things read by GET that only an unlocked device may have while a PIN is set: a
 * backup file. It is the whole database in one file to take away, and it is what a restore
 * (which needs an unlocked device) brings back; nothing else read here is either.
 */
export const UNLOCKED_TO_READ = new Set<string>(["/api/backup/download", "/api/backup/stored/:name/download"]);

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** PINs waiting to be checked at most, and from one address or device; past this a PIN is refused unchecked, and not counted. */
const MOST_WAITING = 16;
const MOST_WAITING_EACH = 2;
const BUSY_SECONDS = 5;
/**
 * Wrong PINs for unlocking from all addresses together: thirty, then one a minute. However
 * many addresses take part, 10,000 four-digit PINs then still take about a week, as they
 * do from one address.
 */
const OVERALL_BURST = 30;
const OVERALL_PER_MINUTE = 1;
const OVERALL = "all";
/** An address that gave the right PIN within this long is not held to the network's ceiling. */
const RIGHT_LATELY_MS = 30 * 24 * 60 * 60 * 1000;
const RIGHT_LATELY_ADDRESSES = 200;

/** What is kept of the counts across a restart, in `<data>/held-back/pin.json` (`core/held-back.ts`). */
const counts = z.array(z.tuple([z.string().max(200), z.number(), z.number()])).max(2000);
const keptCounts = z.object({
  byAddress: counts,
  byDevice: counts,
  overall: counts,
  rightLately: z.array(z.tuple([z.string().max(200), z.number()])).max(2000),
});

const pin = z.string().regex(PIN_PATTERN, "A PIN is 4 to 12 digits.");
const setBody = z.object({ pin, current: z.string().max(64).optional() }).strict();
const unlockBody = z.object({ pin: z.string().max(64) }).strict();
const removeBody = z.object({ current: z.string().max(64) }).strict();

export const LOCKED_MESSAGE =
  "This device can read but not change anything: changing and deleting need the household PIN. Enter it to unlock this device.";

export const LOCKED_TO_READ_MESSAGE =
  "Downloading a backup needs the household PIN, because a backup is all of Outpost in one file. Enter it to unlock this device.";

function cookieOf(request: FastifyRequest): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === DEVICE_COOKIE) return part.slice(at + 1).trim() || undefined;
  }
  return undefined;
}

function setCookie(request: FastifyRequest, reply: FastifyReply, token: string | null): void {
  const secure = request.protocol === "https" ? "; Secure" : "";
  const value = token ?? "";
  const age = token ? DEVICE_DAYS * 24 * 60 * 60 : 0;
  reply.header("Set-Cookie", `${DEVICE_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`);
}

export async function registerAccess(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const access = createAccessService(ctx);
  ctx.services.access = access;
  // The rules are in docs/security.md. The counts are kept across a restart, written as they change.
  const kept = openHeldBackFile(ctx, "pin.json", keptCounts);
  let changed = () => {};
  const onChange = () => changed();
  const byAddress = createAttemptLimit({ restored: kept.restored?.byAddress, onChange });
  /** Changing or removing the PIN, by the unlocked device's token hash: at most a few hundred devices. */
  const byDeviceCount = createAttemptLimit({ restored: kept.restored?.byDevice, onChange });
  const overall = createAttemptLimit({
    burst: OVERALL_BURST,
    perMinute: OVERALL_PER_MINUTE,
    addresses: 1,
    restored: kept.restored?.overall,
    onChange,
  });

  // ── The one check, for every route ──

  app.addHook("onRequest", async (request) => {
    if (READ_METHODS.has(request.method)) {
      // Matched by route only: a route is decided after decoding, so an escaped path reaches the same one.
      const route = request.routeOptions?.url;
      if (!route || !UNLOCKED_TO_READ.has(route)) return;
      if (!access.pinOn() || access.deviceOf(cookieOf(request))) return;
      throw new AppError("locked", LOCKED_TO_READ_MESSAGE);
    }
    // As the request guard does: from the route that will handle it, so "/%61pi/…" is "/api/…".
    const route = request.routeOptions?.url;
    let pathname = request.url.split("?")[0] ?? "";
    try {
      pathname = decodeURIComponent(pathname);
    } catch {
      // The router will reject it.
    }
    if (!(route ? route.startsWith("/api/") : pathname.startsWith("/api/"))) return;
    if (route && READ_BY_POST.has(route)) return;
    if (!access.pinOn()) return;
    if (access.deviceOf(cookieOf(request))) return;
    throw new AppError("locked", LOCKED_MESSAGE);
  });

  // PINs are checked one at a time, and setting, changing or removing the PIN waits its
  // turn with them, so that no check runs against a PIN that is being replaced.
  let turn: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  /** PINs waiting, by the address or device they are counted for. */
  const waitingFor = new Map<string, number>();

  /**
   * Addresses (by `limitKey`) that gave the right PIN in the last 30 days, newest last,
   * the newest 200 only. Kept with the counts. Nobody is on it without having typed the PIN.
   * A time "later" than now (the clock was set back) counts from now.
   */
  const rightAt = new Map<string, number>();
  for (const [address, at] of (kept.restored?.rightLately ?? []).slice(-RIGHT_LATELY_ADDRESSES)) rightAt.set(address, at);
  const rightLately = (address: string, now = Date.now()) => {
    const at = rightAt.get(address);
    if (at !== undefined && at > now) rightAt.set(address, now);
    return at !== undefined && now - Math.min(at, now) < RIGHT_LATELY_MS;
  };
  function rememberRight(address: string, now = Date.now()): void {
    rightAt.delete(address);
    rightAt.set(address, now);
    while (rightAt.size > RIGHT_LATELY_ADDRESSES) rightAt.delete(rightAt.keys().next().value!);
    changed();
  }
  changed = kept.keep(() => {
    const now = Date.now();
    return {
      byAddress: byAddress.snapshot(now),
      byDevice: byDeviceCount.snapshot(now),
      overall: overall.snapshot(now),
      rightLately: [...rightAt].filter(([address]) => rightLately(address, now)),
    };
  });
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = turn.then(work);
    turn = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /**
   * Runs `work` once the PIN typed is found right, or `open` if by then there is no PIN.
   *
   * A try is taken before the PIN is checked and given back if it was right, so tries sent
   * at once count as tries sent one after another. Unlocking is counted by address and,
   * all addresses together, against the network's ceiling. Changing or removing the PIN
   * (`byDevice`), which only an unlocked device may do, is counted by that device instead,
   * so neither a shared count nor the ceiling stops a device that is already unlocked.
   */
  async function withPin<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    candidate: string,
    byDevice: boolean,
    work: () => T | Promise<T>,
    open: () => T | Promise<T>,
  ): Promise<T> {
    const refuse = (wait: number, message: string): never => {
      reply.header("Retry-After", String(wait));
      throw new AppError("too_many", message, { retryAfter: wait });
    };
    const inWords = (wait: number) => (wait < 90 ? `${wait} seconds` : `${Math.ceil(wait / 60)} minutes`);
    const fromDevice = (wait: number) => `Too many wrong PINs from this device. Try again in ${inWords(wait)}.`;
    const onNetwork = (wait: number) =>
      `Too many wrong PINs on this network. Try again in ${inWords(wait)}. A device that is already unlocked can still make changes.`;

    const giveBack: Array<() => void> = [];
    const address = limitKey(request.socket.remoteAddress ?? "");
    const device = byDevice ? access.deviceOf(cookieOf(request)) : null;
    let waitKey: string;
    if (device) {
      const taken = byDeviceCount.take(device.hash);
      if (taken.wait > 0) refuse(taken.wait, fromDevice(taken.wait));
      giveBack.push(() => byDeviceCount.refund(taken.key));
      waitKey = `device ${taken.key}`;
    } else {
      // An address that has given the right PIN lately is held to its own count only.
      const known = rightLately(address);
      const ceiling = known ? 0 : overall.wait(OVERALL);
      if (ceiling > 0) refuse(ceiling, onNetwork(ceiling));
      const taken = byAddress.take(address);
      if (taken.wait > 0) refuse(taken.wait, taken.shared ? onNetwork(taken.wait) : fromDevice(taken.wait));
      giveBack.push(() => byAddress.refund(taken.key));
      if (!known) {
        const all = overall.take(OVERALL);
        giveBack.push(() => overall.refund(all.key));
      }
      waitKey = `address ${taken.key}`;
    }
    const refund = () => {
      for (const back of giveBack) back();
    };

    const mine = waitingFor.get(waitKey) ?? 0;
    if (waiting >= MOST_WAITING || mine >= MOST_WAITING_EACH) {
      // Not checked, so not counted.
      refund();
      refuse(BUSY_SECONDS, "Outpost is busy checking PINs. Try again in a few seconds.");
    }
    waiting += 1;
    waitingFor.set(waitKey, mine + 1);
    try {
      return await inTurn(async () => {
        if (!access.pinOn()) {
          refund();
          return open();
        }
        if (!(await access.check(candidate))) throw new AppError("forbidden", "That is not the household PIN.", { wrongPin: true });
        refund();
        rememberRight(address);
        return work();
      });
    } finally {
      waiting -= 1;
      const left = (waitingFor.get(waitKey) ?? 1) - 1;
      if (left > 0) waitingFor.set(waitKey, left);
      else waitingFor.delete(waitKey);
    }
  }

  const answer = (request: FastifyRequest, token?: string | null): AccessResponse => ({
    access: access.state(token === undefined ? cookieOf(request) : (token ?? undefined)),
  });

  // ── Routes ──

  app.get("/api/access", async (request) => answer(request));

  app.post("/api/access/unlock", async (request, reply) => {
    const body = unlockBody.parse(request.body ?? {});
    if (!access.pinOn()) return answer(request);
    return withPin(
      request,
      reply,
      body.pin,
      false,
      () => {
        // A device unlocked again gets a new token; the old one goes.
        access.lock(cookieOf(request));
        const token = access.unlock();
        setCookie(request, reply, token);
        return answer(request, token);
      },
      () => answer(request),
    );
  });

  app.post("/api/access/lock", async (request, reply) => {
    access.lock(cookieOf(request));
    setCookie(request, reply, null);
    return answer(request, null);
  });

  /** Sets a PIN where there is none, or changes it on an unlocked device that knows the one in use. */
  app.post("/api/access/pin", async (request, reply) => {
    const body = setBody.parse(request.body ?? {});
    const set = async () => {
      await access.setPin(body.pin);
      // Every other device is locked by a new PIN; this one, whose person has just typed it, is not.
      const token = access.unlock();
      setCookie(request, reply, token);
      ctx.log.info("The household PIN was set; every other device is locked until it is entered there.");
      return answer(request, token);
    };
    if (!access.pinOn()) {
      // Set in turn, so that it does not replace a PIN set by another device meanwhile.
      const done = await inTurn(async () => (access.pinOn() ? null : await set()));
      if (done) {
        rememberRight(limitKey(request.socket.remoteAddress ?? ""));
        return done;
      }
    }
    if (body.current === undefined) throw badRequest("Enter the PIN in use now to change it.");
    return withPin(request, reply, body.current, true, set, set);
  });

  app.post("/api/access/remove", async (request, reply) => {
    const body = removeBody.parse(request.body ?? {});
    if (!access.pinOn()) return answer(request);
    return withPin(
      request,
      reply,
      body.current,
      true,
      () => {
        access.removePin();
        setCookie(request, reply, null);
        ctx.log.info("The household PIN was removed; every device may change things again.");
        return answer(request, null);
      },
      () => answer(request),
    );
  });

  app.post("/api/access/lock-others", async (request) => {
    const locked = access.lockOthers(cookieOf(request));
    return { ...answer(request), locked };
  });
}
