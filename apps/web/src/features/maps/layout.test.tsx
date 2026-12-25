/** Which model Maps has at a screen's size and pointer (hooks.ts), and where it keeps the map's centre (use-map-padding.ts). */
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isWideNow, useIsDesktop, useOnceTrue, useSheetAtSide } from "./hooks";
import { useCompactMap } from "./use-map-layout";
import { mapPadding } from "./use-map-padding";
import type { PanelState } from "./use-open-things";

const original = window.matchMedia;
afterEach(() => {
  window.matchMedia = original;
});

/** A stand-in for the browser's media queries: widths in rem at 16 px, and the primary pointer. */
function screen(width: number, pointer: "fine" | "coarse" | "none") {
  const feature = (part: string) => {
    const [name, value] = part
      .replace(/[()]/g, "")
      .split(":")
      .map((each) => each.trim());
    const rem = Number.parseFloat(value ?? "0") * 16;
    if (name === "min-width") return width >= rem;
    if (name === "max-width") return width <= rem;
    if (name === "pointer") return pointer === value;
    throw new Error(`Not understood: ${part}`);
  };
  window.matchMedia = ((query: string) => ({
    matches: query.split(",").some((alternative) => alternative.split(" and ").every((part) => feature(part.trim()))),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
}

describe("the model Maps has", () => {
  it.each([
    [390, "coarse", false, false],
    [820, "coarse", false, true],
    [1023, "coarse", false, true],
    [820, "fine", true, false],
    [800, "none", true, false],
    [1024, "coarse", true, false],
    [1440, "fine", true, false],
  ] as const)("at %i px with a %s pointer: wide %s, the sheet at the side %s", (width, pointer, wide, side) => {
    screen(width, pointer);
    expect(renderHook(() => useIsDesktop()).result.current).toBe(wide);
    expect(isWideNow()).toBe(wide);
    expect(renderHook(() => useSheetAtSide()).result.current).toBe(side);
  });
});

describe("where the map keeps its centre", () => {
  const base = {
    isDesktop: false,
    compact: false,
    side: false,
    detent: "peek" as const,
    peekHeight: 82,
    clear: { top: 66, bottom: 98, held: 98 },
    printing: false,
    inTask: false,
    taskHeight: 0,
    height: 800,
    width: 760,
    rem: 16,
  };

  it("on a phone keeps the lowered sheet and the readout at the foot, and the centre two fifths down", () => {
    const { padding, dockRoom } = mapPadding(base);
    expect(padding.left).toBe(0);
    expect(padding.bottom).toBeGreaterThan(82 + 98);
    expect(dockRoom).toBeGreaterThan(0);
  });

  it("beside the sheet at the leading edge keeps the panel's width on the left, and only the readout at the foot", () => {
    const { padding, spare, dockRoom } = mapPadding({ ...base, side: true, detent: "full" });
    expect(padding).toEqual({ top: 66, right: 0, bottom: 98, left: 384 });
    expect(spare).toBe(0);
    // A card in the sheet's place has the panel's whole height.
    expect(dockRoom).toBe(776);
  });

  it("beside the sheet, with the largest text, keeps no more than 55% of the map's width for it", () => {
    expect(mapPadding({ ...base, side: true, rem: 24, width: 664, detent: "full" }).padding.left).toBe(365);
  });

  it("beside the sheet lowered, or a task's low sheet, keeps only its height at the foot, not the panel's width", () => {
    const lowered = mapPadding({ ...base, side: true, detent: "peek" }).padding;
    expect(lowered.left).toBe(0);
    expect(lowered.bottom).toBe(98);
    const low = mapPadding({ ...base, side: true, inTask: true, taskHeight: 300 }).padding;
    expect(low.left).toBe(0);
    expect(low.bottom).toBe(300);
  });

  it("beside the sheet, a tall task's sheet does not move the centre up", () => {
    const { padding } = mapPadding({ ...base, side: true, inTask: true, taskHeight: 500 });
    expect(padding.bottom).toBe(98);
    expect(padding.left).toBe(384);
  });

  it("on a wide screen keeps the room of the column of named buttons on the right", () => {
    const { padding, dockRoom } = mapPadding({ ...base, isDesktop: true });
    expect(padding).toEqual({ top: 16, right: 108, bottom: 0, left: 0 });
    expect(dockRoom).toBeUndefined();
  });

  it("on a wide screen fits clear of the search box and of the readout and credits, though the centre stays the middle", () => {
    // As map-furniture.tsx measures them at 1440 by 900: the search box 44 px, the readout and credits 110 px.
    const { padding, fitEdges } = mapPadding({ ...base, isDesktop: true, clear: { top: 64, bottom: 128, held: 128 } });
    expect(padding.top).toBe(16);
    expect(padding.bottom).toBe(0);
    expect(fitEdges).toEqual({ top: 64, bottom: 128 });
    // A phone's camera keeps that room itself.
    expect(mapPadding(base).fitEdges).toEqual({ top: 0, bottom: 0 });
  });
});

describe("the map once it has started", () => {
  it("stays settled when what it waited for is asked for again (a household switched elsewhere, a reconnect)", () => {
    // The map is made once what is installed, the overview and the household are known; a refetch of any of them
    // (resetQueries makes each pending again) must not take it down and make it again from where Maps opened.
    const { result, rerender } = renderHook(({ ready }) => useOnceTrue(ready), { initialProps: { ready: false } });
    expect(result.current).toBe(false);
    rerender({ ready: true });
    expect(result.current).toBe(true);
    rerender({ ready: false });
    expect(result.current).toBe(true);
    rerender({ ready: true });
    expect(result.current).toBe(true);
  });
});

describe("a wide screen's map with larger text", () => {
  /** The map's element at a size, measured once and again each time `resize` is called. */
  function measured(width: number, height: number, root: number) {
    document.documentElement.style.fontSize = `${root}px`;
    const element = document.createElement("div");
    Object.defineProperty(element, "clientWidth", { get: () => width, configurable: true });
    Object.defineProperty(element, "clientHeight", { get: () => height, configurable: true });
    const callbacks: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          callbacks.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    let panel: PanelState = { open: true, tab: "maps" };
    const setPanel = vi.fn((next: PanelState | ((current: PanelState) => PanelState)) => {
      panel = typeof next === "function" ? next(panel) : next;
    });
    const setCompact = vi.fn();
    renderHook(() => useCompactMap({ area: { current: element }, isDesktop: true, sheet: { setCompact, setPanel } }));
    return {
      panel: () => panel,
      setPanel,
      setCompact,
      resize: () => {
        for (const callback of callbacks) callback();
      },
    };
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.style.fontSize = "";
  });

  it("at 200% folds the panel that left a 420 px map, once a visit (outpost-22bx)", () => {
    const map = measured(420, 900, 32);
    expect(map.setCompact).toHaveBeenLastCalledWith(true);
    expect(map.panel().open).toBe(false);
    // Opened again by the person, it stays open.
    map.setPanel(() => ({ open: true, tab: "maps" }));
    map.resize();
    expect(map.panel().open).toBe(true);
  });

  it("keeps the panel at the usual text size, however narrow the map", () => {
    const map = measured(416, 768, 16);
    expect(map.setCompact).toHaveBeenLastCalledWith(true);
    expect(map.panel().open).toBe(true);
  });
});
