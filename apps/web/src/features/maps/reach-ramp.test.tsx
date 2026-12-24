/**
 * A radio's reach is coloured along a ramp from violet (weakest) to red (strongest), as the owner asked (DESIGN.md,
 * 7 December 2026): the tokens in every theme, the fallback the map uses without them, one red in the night style, and
 * the printed page's light ramp.
 */
import fs from "node:fs";
import path from "node:path";
import type { SightRange } from "@outpost/shared";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { drawnRange, setRangesShown } from "@/features/repeaters/map/range";
import { rangeFixture } from "@/features/repeaters/map/range-fixture";
import { FALLBACK_THEME } from "@/lib/map/palette";
import { setNightShading, useReachRamp } from "./hooks";
import { oklchToHex, parseOklch } from "./lib/color";
import type { PrintContext, PrintDraft } from "./print/overlays";

const painted = vi.hoisted(() => ({ calls: [] as Array<{ colour: string; ramp: readonly string[] | null }> }));
vi.mock("./print/range-paper", () => ({
  paperShades: (_ranges: unknown, colour: string, ramp: readonly string[] | null) => {
    painted.calls.push({ colour, ramp });
    return [];
  },
}));

const { PRINT_OVERLAYS } = await import("./print/overlays");

const css = fs.readFileSync(path.resolve(import.meta.dirname, "../../styles/tokens.css"), "utf8");
const mapsCss = fs.readFileSync(path.resolve(import.meta.dirname, "maps.css"), "utf8");
const block = (text: string, selector: string) => {
  const start = text.indexOf(`${selector} {`);
  return text.slice(start, text.indexOf("\n}", start));
};
const token = (text: string, name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(text)?.[1]?.trim();

describe("the ramp a radio's reach is coloured by", () => {
  afterEach(() => setNightShading(false));

  it("is seven tokens in the light and dark themes, violet to red, the same as the map falls back to", () => {
    for (const [selector, flavour] of [
      [":root", "light"],
      [':root[data-theme="dark"]', "dark"],
    ] as const) {
      const theme = block(css, selector);
      const stops = Array.from({ length: 7 }, (_, index) => parseOklch(token(theme, `map-reach-${index + 1}`) ?? ""));
      expect(stops.every(Boolean), flavour).toBe(true);
      expect(
        stops.map((stop) => oklchToHex(stop!)),
        flavour,
      ).toEqual(FALLBACK_THEME[flavour].reach);
      // Weakest to strongest round the wheel: violet, blue, cyan, green, yellow, orange, red.
      const hues = stops.map((stop) => stop!.h);
      for (let index = 1; index < hues.length; index += 1) expect(hues[index]!, flavour).toBeLessThan(hues[index - 1]!);
      expect(hues[0]!).toBeGreaterThan(280);
      expect(hues[6]!).toBeLessThan(40);
    }
  });

  it("is one red graded by depth in the night style's key, and no ramp for the night style's picture", () => {
    const night = block(mapsCss, '[data-map-style="night"]');
    for (let index = 1; index <= 7; index += 1)
      expect(token(night, `map-reach-${index}`)).toMatch(/^color-mix\(in srgb, var\(--map-range-night\) (24|48|80)%, transparent\)$/);

    const ramp = renderHook(() => useReachRamp());
    expect(ramp.result.current).toEqual(FALLBACK_THEME.light.reach);
    act(() => setNightShading(true));
    expect(ramp.result.current).toBeNull();
    act(() => setNightShading(false));
    expect(ramp.result.current).toEqual(FALLBACK_THEME.light.reach);
  });

  it("is the light map's on a printed page, the page's own theme or the light fallback", () => {
    const answer = rangeFixture("terrain", {
      seen: (_bearing, meters) => meters <= 6_000,
      reach: { radio: "uhf", margin: (_bearing, meters) => 25 - meters / 1000 },
    });
    setRangesShown([{ range: drawnRange(answer) as SightRange, name: "Here" }]);
    const draft = (): PrintDraft => ({ hillshade: false, contours: false, names: true, data: {}, sources: {}, layers: [], notes: [] });
    const radio = PRINT_OVERLAYS.find((overlay) => overlay.id === "radio-range")!;
    try {
      const ownRamp = ["#000001", "#000002", "#000003", "#000004", "#000005", "#000006", "#000007"];
      radio.apply(draft(), { theme: { ...FALLBACK_THEME.light, reach: ownRamp } } as unknown as PrintContext, new Set());
      expect(painted.calls.at(-1)).toEqual({ colour: FALLBACK_THEME.light.range, ramp: ownRamp });
      const { reach: _reach, ...withoutRamp } = FALLBACK_THEME.light;
      radio.apply(draft(), { theme: withoutRamp } as unknown as PrintContext, new Set());
      expect(painted.calls.at(-1)!.ramp).toEqual(FALLBACK_THEME.light.reach);
    } finally {
      setRangesShown([]);
    }
  });
});
