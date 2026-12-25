/** The range's shading on paper is painted again in the page's colours (outpost-1her). */
import type { SightRange } from "@outpost/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShadePicture } from "../map/shades";

vi.mock("../map/shades", async (original) => ({ ...(await original<typeof import("../map/shades")>()), canShade: () => true }));

const { paperShades } = await import("./range-paper");

const picture = (colour: string): ShadePicture => ({
  width: 2,
  height: 2,
  pixels: new Uint8ClampedArray(16),
  coordinates: [
    [-3, 55],
    [-2, 55],
    [-2, 54],
    [-3, 54],
  ],
  // Which colour it was painted in, for the test to see.
  ...({ colour } as object),
});

describe("the range on paper", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ImageData",
      class {
        data: Uint8ClampedArray;
        constructor(data: Uint8ClampedArray) {
          this.data = data;
        }
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ putImageData: () => {} } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,iVBORw0K");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("paints each range in the colour asked for, once for each colour", () => {
    const range = { at: { lat: 54.5, lon: -2.5 } } as SightRange;
    const paint = vi.fn((_range: SightRange, colour: string) => picture(colour));
    const first = paperShades([{ range }], "#13905a", null, paint);
    expect(first).toHaveLength(1);
    expect(first[0]!.url).toMatch(/^outpost-shade:\/\//);
    expect(first[0]!.opacity).toBe(0.8);
    expect(paint).toHaveBeenCalledWith(range, "#13905a", 1536, null);
    // Ticking another box asks again: the same picture, not painted again.
    expect(paperShades([{ range }], "#13905a", null, paint)[0]!.url).toBe(first[0]!.url);
    expect(paint).toHaveBeenCalledTimes(1);
    // Another colour is painted afresh.
    const other = paperShades([{ range }], "#0b7a49", null, paint);
    expect(other[0]!.url).not.toBe(first[0]!.url);
    expect(paint).toHaveBeenCalledTimes(2);
  });

  it("paints a radio's reach along the ramp asked for, again when the ramp is another", () => {
    const range = { at: { lat: 54.5, lon: -2.5 } } as SightRange;
    const paint = vi.fn((_range: SightRange, colour: string) => picture(colour));
    const ramp = ["#7328ae", "#2d74d9", "#00a4c0", "#1eab53", "#e1b000", "#ee7400", "#d72828"];
    const first = paperShades([{ range }], "#13905a", ramp, paint);
    expect(paint).toHaveBeenCalledWith(range, "#13905a", 1536, ramp);
    expect(paperShades([{ range }], "#13905a", [...ramp], paint)[0]!.url).toBe(first[0]!.url);
    expect(paint).toHaveBeenCalledTimes(1);
    expect(paperShades([{ range }], "#13905a", ramp.slice().reverse(), paint)[0]!.url).not.toBe(first[0]!.url);
    expect(paint).toHaveBeenCalledTimes(2);
  });

  it("with a point's range on the page, paints only it, as the map does", () => {
    const repeater = { at: { lat: 54.5, lon: -2.5 } } as SightRange;
    const point = { at: { lat: 54.6, lon: -2.5 } } as SightRange;
    const paint = vi.fn((_range: SightRange, colour: string) => picture(colour));
    const shades = paperShades([{ range: repeater }, { range: point, point: true }], "#13905a", null, paint);
    expect(shades).toHaveLength(1);
    expect(paint).toHaveBeenCalledTimes(1);
    expect(paint).toHaveBeenCalledWith(point, "#13905a", 1536, null);
  });

  it("leaves out a range with nothing in sight", () => {
    expect(paperShades([{ range: {} as SightRange }], "#13905a", null, () => null)).toEqual([]);
  });
});
