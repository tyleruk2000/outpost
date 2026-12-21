import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isBoolean, isString, readStored, useStoredFlag, useStoredState, writeStored } from "./device-storage";

const isPace = (value: unknown): value is "slow" | "brisk" => value === "slow" || value === "brisk";

afterEach(() => vi.restoreAllMocks());

describe("what this device remembers", () => {
  it("is kept as JSON under the key as given, and read back", () => {
    writeStored("outpost.test.pace", "brisk");
    expect(localStorage.getItem("outpost.test.pace")).toBe('"brisk"');
    expect(readStored("outpost.test.pace", isPace, "slow")).toBe("brisk");

    writeStored("outpost.test.on", true);
    expect(localStorage.getItem("outpost.test.on")).toBe("true");
    expect(readStored("outpost.test.on", isBoolean, false)).toBe(true);

    writeStored("outpost.test.view", { lat: 54.5, lon: -3.1 });
    expect(localStorage.getItem("outpost.test.view")).toBe('{"lat":54.5,"lon":-3.1}');
  });

  it("gives the fallback for nothing kept, something malformed, and something the caller cannot use", () => {
    expect(readStored("outpost.test.none", isPace, "slow")).toBe("slow");
    localStorage.setItem("outpost.test.pace", "brisk"); // not JSON: written by hand, or by an older version
    expect(readStored("outpost.test.pace", isPace, "slow")).toBe("slow");
    localStorage.setItem("outpost.test.pace", '"sprint"');
    expect(readStored("outpost.test.pace", isPace, "slow")).toBe("slow");
    localStorage.setItem("outpost.test.on", '"true"'); // the word, not the value
    expect(readStored("outpost.test.on", isBoolean, false)).toBe(false);
    localStorage.setItem("outpost.test.on", "null");
    expect(readStored("outpost.test.on", isBoolean, true)).toBe(true);
  });

  it("works for the visit where the browser refuses storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("refused", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(readStored("outpost.test.pace", isPace, "slow")).toBe("slow");
    expect(() => writeStored("outpost.test.pace", "brisk")).not.toThrow();

    const { result } = renderHook(() => useStoredState("outpost.test.pace", isPace, "slow"));
    act(() => result.current[1]("brisk"));
    expect(result.current[0]).toBe("brisk");
  });

  it("guards say what they say and no more", () => {
    expect([true, false].every(isBoolean)).toBe(true);
    expect([0, 1, "true", null, undefined, {}].some(isBoolean)).toBe(false);
    expect(isString("")).toBe(true);
    expect([0, null, undefined, ["a"]].some(isString)).toBe(false);
  });
});

describe("state that is remembered", () => {
  it("starts from what was kept, and keeps each change, also one worked out from the last", () => {
    localStorage.setItem("outpost.test.count", "3");
    const isCount = (value: unknown): value is number => typeof value === "number";
    const { result } = renderHook(() => useStoredState("outpost.test.count", isCount, 0));
    expect(result.current[0]).toBe(3);

    act(() => result.current[1](10));
    expect(result.current[0]).toBe(10);
    expect(localStorage.getItem("outpost.test.count")).toBe("10");

    act(() => result.current[1]((current) => current + 1));
    expect(result.current[0]).toBe(11);
    expect(localStorage.getItem("outpost.test.count")).toBe("11");
  });

  it("writes nothing until something changes, so a fallback can change in a later version", () => {
    renderHook(() => useStoredState("outpost.test.pace", isPace, "slow"));
    expect(localStorage.getItem("outpost.test.pace")).toBeNull();
  });

  it("hands back the same setter while the key is the same", () => {
    const { result, rerender } = renderHook(() => useStoredState("outpost.test.pace", isPace, "slow"));
    const first = result.current[1];
    rerender();
    expect(result.current[1]).toBe(first);
  });

  it("a switch is off until turned on, or on where the caller says so, and is kept as true or false", () => {
    const off = renderHook(() => useStoredFlag("outpost.test.layer"));
    expect(off.result.current[0]).toBe(false);
    act(() => off.result.current[1](true));
    expect(off.result.current[0]).toBe(true);
    expect(localStorage.getItem("outpost.test.layer")).toBe("true");
    act(() => off.result.current[1]((shown) => !shown));
    expect(localStorage.getItem("outpost.test.layer")).toBe("false");

    const on = renderHook(() => useStoredFlag("outpost.test.hillshade", true));
    expect(on.result.current[0]).toBe(true);
    // A switch another tab, or an older version, left as a word is not taken for a choice.
    localStorage.setItem("outpost.test.words", '"on"');
    expect(renderHook(() => useStoredFlag("outpost.test.words")).result.current[0]).toBe(false);
  });
});
