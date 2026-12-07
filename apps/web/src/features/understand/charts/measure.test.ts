import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("numberWidth", () => {
  it("measures a number as tabular numerals set it: every digit as wide as 0, though the font's own 1 is narrow", async () => {
    // A browser that can measure, with a font whose "1" is half the width of its other digits.
    vi.resetModules();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("a browser that measures");
    const widthOf = (text: string) => [...text].reduce((sum, glyph) => sum + (glyph === "1" ? 5 : glyph === "," ? 3 : 10), 0);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      font: "",
      measureText: (text: string) => ({ width: widthOf(text) }),
    } as unknown as CanvasRenderingContext2D);
    const { numberWidth, textWidth } = await import("./measure");

    // As written, "1,200" comes out narrower than the room its tabular numerals take.
    expect(textWidth("1,200", 22)).toBe(38);
    expect(numberWidth("1,200", 22)).toBe(43);
    expect(numberWidth("1,200", 22)).toBe(textWidth("0,000", 22));
    // Nothing but the digits is changed.
    expect(numberWidth("40 %", 22)).toBe(textWidth("00 %", 22));
  });
});
