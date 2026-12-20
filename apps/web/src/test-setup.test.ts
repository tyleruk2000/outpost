/**
 * What test-setup.ts puts back after each test, so that a test cannot pass or fail by what the one before it left:
 * the device's storage and whatever stood in for a global. The two tests here are a pair: the second checks what the
 * first left. Run the other way round (a shuffled run) both still pass, and prove nothing.
 */
import { describe, expect, it, vi } from "vitest";

describe("what one test leaves for the next", () => {
  const realFetch = globalThis.fetch;

  it("may keep things on the device, for the tab, and in place of a global while it runs", () => {
    localStorage.setItem("outpost.test.left", "behind");
    sessionStorage.setItem("outpost.test.left", "behind");
    vi.stubGlobal("fetch", () => Promise.reject(new Error("a stand-in")));
    expect(globalThis.fetch).not.toBe(realFetch);
  });

  it("is nothing: the storage is empty and the global is the real one again", () => {
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(globalThis.fetch).toBe(realFetch);
  });
});
