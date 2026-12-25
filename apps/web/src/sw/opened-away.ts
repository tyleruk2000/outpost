/**
 * Opening the app with the server out of reach, waited on once and not twice (outpost-sywc).
 *
 * A page is always asked of the server, and with an address that never answers that takes the worker's whole wait
 * before it gives the kept app. The app then asked `/api/health` with a wait of its own, and only then showed what
 * is kept: about 8.4 s of blank screen on every reload. Two things shorten it, both kept to the worker:
 *
 * - A page the worker served from the kept copy, because the server gave no page, is given its first `/api/health`
 *   as a failure at once: the worker has just waited on that server. Once only, so the kept app's own checks reach
 *   the server and it can come back.
 * - When the server was last found out of reach is kept in Cache Storage as well as in memory, so a worker that the
 *   browser stopped and started again still waits the short time for a page (`PAGE_TIMEOUT_WHEN_DOWN_MS`), not the
 *   long one, for as long as it believes the server out of reach.
 */

/** The cache, and the address in it, that hold when the server was last found out of reach. */
export const REACH_CACHE = "outpost-reach";
const REACH_KEY = "/__outpost/down-since";

/** How long a page served from the kept copy has to ask `/api/health` for its answer to be given at once. */
export const OPENED_AWAY_FOR_MS = 15_000;

/** Pages opened from the kept copy because the server gave none, by the id of the window they opened in. */
export function openedAway(now: () => number = Date.now) {
  const opened = new Map<string, number>();
  return {
    /** The kept copy of the app was given to the window with this id, because the server gave no page. */
    served(clientId: string): void {
      if (!clientId) return;
      opened.set(clientId, now());
      for (const [id, at] of opened) if (now() - at > OPENED_AWAY_FOR_MS) opened.delete(id);
    },
    /** True, once, for the first `/api/health` the window asks for soon after it was opened from the kept copy. */
    answerAtOnce(pathname: string, clientId: string): boolean {
      if (pathname !== "/api/health") return false;
      const at = opened.get(clientId);
      if (at === undefined) return false;
      opened.delete(clientId);
      return now() - at <= OPENED_AWAY_FOR_MS;
    },
  };
}

/** Keeps when the server was last found out of reach (0: it answered), for a worker started again later. */
export async function rememberDown(storage: CacheStorage, since: number): Promise<void> {
  const cache = await storage.open(REACH_CACHE);
  if (since === 0) await cache.delete(REACH_KEY);
  else await cache.put(REACH_KEY, new Response(String(since), { headers: { "Content-Type": "text/plain" } }));
}

/** When the server was last found out of reach, as kept by `rememberDown`; 0 when it is not known to be. */
export async function recallDown(storage: CacheStorage): Promise<number> {
  try {
    const kept = await (await storage.open(REACH_CACHE)).match(REACH_KEY);
    const since = Number(await kept?.text());
    return Number.isFinite(since) && since > 0 ? since : 0;
  } catch {
    return 0;
  }
}
