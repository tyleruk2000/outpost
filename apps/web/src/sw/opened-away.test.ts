/**
 * Opening the app with the server's address never answering took about 8.4 s of blank screen: the worker waited 4 s
 * for a page before giving the kept app, the app waited 4 s more for `/api/health`, and a worker stopped and started
 * again had forgotten the server was out of reach (outpost-sywc).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installFakeCaches } from "@/features/kept/fake-caches";
import { OPENED_AWAY_FOR_MS, openedAway, recallDown, rememberDown } from "./opened-away";

describe("a page opened from the kept copy because the server gave none", () => {
  it("is given its first /api/health at once, and only its first, so the kept app's own checks reach the server", () => {
    let now = 1_000;
    const away = openedAway(() => now);
    away.served("window-1");
    now += 2_000;
    expect(away.answerAtOnce("/api/maps/sources", "window-1")).toBe(false);
    expect(away.answerAtOnce("/api/health", "window-2")).toBe(false);
    expect(away.answerAtOnce("/api/health", "window-1")).toBe(true);
    expect(away.answerAtOnce("/api/health", "window-1")).toBe(false);
  });

  it("is not answered at once when it asks long after it opened", () => {
    let now = 1_000;
    const away = openedAway(() => now);
    away.served("window-1");
    now += OPENED_AWAY_FOR_MS + 1;
    expect(away.answerAtOnce("/api/health", "window-1")).toBe(false);
  });

  it("does nothing for a request with no window", () => {
    const away = openedAway();
    away.served("");
    expect(away.answerAtOnce("/api/health", "")).toBe(false);
  });
});

describe("when the server was last found out of reach", () => {
  let restore: () => void;
  beforeEach(() => {
    ({ restore } = installFakeCaches());
  });
  afterEach(() => restore());

  it("is still known to a worker started again, and forgotten once the server answers", async () => {
    expect(await recallDown(caches)).toBe(0);
    await rememberDown(caches, 123_456);
    expect(await recallDown(caches)).toBe(123_456);
    await rememberDown(caches, 0);
    expect(await recallDown(caches)).toBe(0);
  });
});
