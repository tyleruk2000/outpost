// @vitest-environment node
/**
 * The service worker itself, loaded into a stand-in for a worker's global scope: its caches are maps in memory and
 * "the server" is whatever the test's fetch answers. What is checked is what a phone gets when the server is out of
 * reach behind a reverse proxy (outpost-zk09): the proxy answers 502, 503 or 504 at once, which is not the server.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keptCacheName, SHELL_PAGE } from "./rules";

const ORIGIN = "https://outpost.home";
type Handler = (event: unknown) => void;

/** A request as the worker reads it: a plain object, since a page load ("navigate") cannot be made with `new Request`. */
const request = (path: string, mode = "cors", destination = "") => ({
  method: "GET",
  url: `${ORIGIN}${path}`,
  mode,
  destination,
  signal: new AbortController().signal,
});

async function loadWorker(answer: (url: string) => Response | Promise<Response>) {
  vi.resetModules();
  const handlers = new Map<string, Handler>();
  const stores = new Map<string, Map<string, Response>>();
  const store = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name)!;
  };
  const caches = {
    keys: async () => [...stores.keys()],
    open: async (name: string) => {
      const kept = store(name);
      return {
        match: async (key: string | { url: string }) => {
          const path = typeof key === "string" ? key : new URL(key.url).pathname;
          return kept.get(path)?.clone();
        },
        addAll: async () => {},
      };
    },
    delete: async (name: string) => stores.delete(name),
  };
  vi.stubGlobal("caches", caches);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: { url: string }) => answer(input.url)),
  );
  vi.stubGlobal("self", {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
  });
  vi.stubGlobal("__OUTPOST_BUILD__", "index-test.js");
  vi.stubGlobal("__OUTPOST_SHELL_VERSION__", "1");
  vi.stubGlobal("__OUTPOST_SHELL_FILES__", ["/index.html"]);
  // Not a literal, so the app's type check does not take in the worker, which is checked with the worker's types
  // (tsconfig.sw.json).
  const worker: string = "./sw";
  await import(/* @vite-ignore */ worker);
  const shellName = (await caches.keys()).find((name) => name.startsWith("outpost-shell:")) ?? "outpost-shell:index-test.js:1";
  return {
    keep: (cache: string, path: string, response: Response) => store(cache).set(path, response),
    shell: (response: Response) => store(shellName).set(SHELL_PAGE, response),
    /** What the worker answers for a request. */
    async ask(req: ReturnType<typeof request>): Promise<Response | undefined> {
      let answered: Promise<Response> | undefined;
      handlers.get("fetch")!({ request: req, respondWith: (promise: Promise<Response>) => (answered = promise) });
      return answered;
    },
  };
}

const proxyPage = (status: number) =>
  new Response(`<html><body><h1>${status} Bad Gateway</h1>nginx</body></html>`, { status, headers: { "Content-Type": "text/html" } });

beforeEach(() => vi.useRealTimers());
afterEach(() => vi.unstubAllGlobals());

describe("the service worker behind a reverse proxy, with Outpost stopped (outpost-zk09)", () => {
  for (const status of [502, 503, 504]) {
    it(`opens the kept app, not the proxy's ${status} page`, async () => {
      const worker = await loadWorker(() => proxyPage(status));
      worker.shell(new Response("<!doctype html><title>Outpost</title>", { headers: { "Content-Type": "text/html" } }));
      const answer = await worker.ask(request("/maps", "navigate", "document"));
      expect(answer?.status).toBe(200);
      expect(await answer?.text()).toContain("<title>Outpost</title>");
    });
  }

  it("answers a tile of a kept area with the kept copy, not the proxy's 502", async () => {
    const worker = await loadWorker(() => proxyPage(502));
    worker.keep(keptCacheName("area", "a1"), "/api/maps/tiles/r1/10/500/300.mvt", new Response("kept tile", { status: 200 }));
    const answer = await worker.ask(request("/api/maps/tiles/r1/10/500/300.mvt?v=3"));
    expect(answer?.status).toBe(200);
    expect(await answer?.text()).toBe("kept tile");
  });

  it("answers a tile outside the kept areas with 'no tile here' once the proxy has said the server is gone", async () => {
    const worker = await loadWorker(() => proxyPage(504));
    worker.keep(keptCacheName("area", "a1"), "/api/maps/tiles/r1/10/500/300.mvt", new Response("kept tile", { status: 200 }));
    expect((await worker.ask(request("/api/maps/tiles/r1/10/500/300.mvt")))?.status).toBe(200);
    expect((await worker.ask(request("/api/maps/tiles/r1/10/9/9.mvt")))?.status).toBe(204);
  });

  it("passes on Outpost's own error, which is the server answering", async () => {
    const own = () =>
      new Response(JSON.stringify({ error: { code: "busy", message: "Outpost is busy" } }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    const worker = await loadWorker(own);
    worker.keep(keptCacheName("area", "a1"), "/api/maps/tiles/r1/10/500/300.mvt", new Response("kept tile", { status: 200 }));
    const answer = await worker.ask(request("/api/maps/tiles/r1/10/500/300.mvt"));
    expect(answer?.status).toBe(503);
  });
});
