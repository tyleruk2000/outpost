/**
 * What test-setup.ts puts back after each test, so that a test cannot pass or fail by what the one before it left:
 * the device's storage and whatever stood in for a global. The two tests here are the same test twice: each first
 * finds nothing left, then leaves something behind. Whichever runs second (in a shuffled run, either) checks what the
 * other left, so the pair proves the reset in any order.
 */
import { describe, expect, it, vi } from "vitest";

describe("what one test leaves for the next", () => {
  const realFetch = globalThis.fetch;

  it.each(["first", "second"])(
    "finds nothing left, then leaves things on the device, for the tab and in place of a global (%s)",
    (name) => {
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);
      expect(globalThis.fetch).toBe(realFetch);

      localStorage.setItem("outpost.test.left", name);
      sessionStorage.setItem("outpost.test.left", name);
      vi.stubGlobal("fetch", () => Promise.reject(new Error("a stand-in")));
      expect(globalThis.fetch).not.toBe(realFetch);
    },
  );
});
