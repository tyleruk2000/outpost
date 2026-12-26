import fs from "node:fs";
import { test as base, expect, type Page, type Request } from "@playwright/test";

export interface OfflineGuard {
  /** Requests the page tried to make to anything other than this Outpost. */
  external: string[];
}

/**
 * Every test runs with the internet cut off: any request that is not to the Outpost
 * under test is aborted and recorded. A test passes only if nothing was attempted, so
 * a stray CDN font or analytics call anywhere in the app fails the suite.
 */
export const test = base.extend<{ sealed: OfflineGuard }>({
  sealed: [
    async ({ page }, use) => {
      const guard: OfflineGuard = { external: [] };
      await page.route("**/*", (route, request: Request) => {
        const url = new URL(request.url());
        // outpost-lan.test is the test server under a name browsers do not treat as secure (playwright.config.ts).
        const local =
          ["localhost", "127.0.0.1", "outpost-lan.test"].includes(url.hostname) || ["data:", "blob:", "about:"].includes(url.protocol);
        if (local) return route.continue();
        guard.external.push(request.url());
        return route.abort("internetdisconnected");
      });
      await use(guard);
      expect(guard.external, "the app tried to reach the internet").toEqual([]);
      expect(ollamaAttempts(), "the server under test tried to reach the address a real Ollama listens on").toEqual([]);
      expect(outboundAttempts(), "the server under test tried to reach something other than this computer").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/**
 * Connections the servers under test tried to make to the port a real Ollama listens on,
 * since this was last asked. They were refused (see tools/no-ollama.mjs); none should be tried.
 */
export function ollamaAttempts(): string[] {
  const file = process.env.OUTPOST_E2E_OLLAMA_ATTEMPTS;
  if (!file || !fs.existsSync(file)) return [];
  const made = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  fs.rmSync(file, { force: true });
  return made;
}

/**
 * Hosts the servers under test tried to reach off this computer, since this was last asked. They were refused before
 * anything left (see tools/no-outbound.mjs); none should be tried.
 */
export function outboundAttempts(): string[] {
  const file = process.env.OUTPOST_E2E_OUTBOUND_ATTEMPTS;
  if (!file || !fs.existsSync(file)) return [];
  const made = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  fs.rmSync(file, { force: true });
  return made;
}

/**
 * What WebKit logs, as an error, for each request of the app's own that was still under way when the page was left
 * (a test opens Home and goes straight on to another screen): "Fetch API cannot load http://localhost:8471/api/… due
 * to access control checks." A request to the page's own origin is never refused that way, so on this address it
 * means only "cancelled"; one to anywhere else is still an error.
 */
const LEFT_BEHIND = /^Fetch API cannot load http:\s?\/{1,2}(localhost|127\.0\.0\.1):\d+\/\S* due to access control checks\.$/;

/** Fails the test on any uncaught error or console error in the page. */
export function watchForErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    // The same cancelled request, when it reaches WebKit as a page error rather than a line in the console.
    const text = String(error);
    if (LEFT_BEHIND.test(text) && sameOrigin(text, page.url())) return;
    errors.push(text);
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (LEFT_BEHIND.test(text) && sameOrigin(text, page.url())) return;
    errors.push(text);
  });
  return errors;
}

/** Whether the address in one of WebKit's messages is on the page's own host and port. */
function sameOrigin(text: string, pageUrl: string): boolean {
  const named = /(localhost|127\.0\.0\.1):(\d+)/.exec(text);
  try {
    const page = new URL(pageUrl);
    return named !== null && named[1] === page.hostname && named[2] === page.port;
  } catch {
    return false;
  }
}

/**
 * For a test that sets the page's clock (`page.clock.setFixedTime`): the server is said to agree with it, so that the
 * app's notice that the two clocks differ does not take the top of the screen. On a phone it takes its room from the
 * map, which is what a layout test measures.
 */
export async function agreeClocks(page: Page, now: Date): Promise<void> {
  await page.route("**/api/device/clock", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    // The app asks every so often, so a question may still be on its way as the test ends and its page is closed:
    // the answer fetched is then disposed of, and there is nobody left to give one to. Anything else is a failure.
    const gone = (error: unknown) => /has been disposed|has been closed|Test ended/i.test(String(error));
    try {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), now: now.getTime() } });
    } catch (error) {
      if (!gone(error)) throw error;
    }
  });
}

/** Calls the API the way the app does. */
// biome-ignore lint/suspicious/noExplicitAny: tests read response bodies loosely and assert on them
export async function api<T = any>(page: Page, method: string, url: string, body?: unknown): Promise<T> {
  const response = await page.request.fetch(url, {
    method,
    headers: { "X-Outpost-Request": "1", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    data: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(response.ok(), `${method} ${url} -> ${response.status()} ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

/**
 * Moves every page to the trash. Tests that drag pages about need a short tree: pages
 * left by earlier tests make it long enough to scroll under the pointer, which is not
 * what those tests are about.
 */
export async function clearPages(page: Page): Promise<void> {
  for (const note of (await api(page, "GET", "/api/notes/tree")).notes as Array<{ id: string; parentId: string | null }>) {
    if (note.parentId === null) await api(page, "DELETE", `/api/notes/${note.id}`);
  }
}
