/**
 * Fits a label into a width by measuring it with the page's own font. SVG text cannot
 * use CSS ellipsis, so labels inside drawings are cut to length here. Where measuring
 * is not possible (in tests), an average glyph width is used instead.
 */
import { useEffect, useState } from "react";
import { fitText } from "../lib/scale";

let context: CanvasRenderingContext2D | null | undefined;
let family: string | undefined;

function measurer(): CanvasRenderingContext2D | null {
  if (context !== undefined) return context;
  context = null;
  if (typeof document === "undefined" || navigator.userAgent.includes("jsdom")) return context;
  try {
    context = document.createElement("canvas").getContext("2d");
    family = getComputedStyle(document.documentElement).fontFamily;
  } catch {
    context = null;
  }
  return context;
}

/**
 * What 1rem is now, in pixels: larger with the text size chosen under Appearance or the browser's own. A label drawn
 * in rem inside a drawing is measured at this size, not at its size at 100%, or at 200% text it runs past its room.
 */
export function remPx(): number {
  if (typeof document === "undefined") return 16;
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > 0 ? size : 16;
}

/**
 * `remPx()`, kept up to date for a drawing that measures its labels: it is read again when the text size changes
 * (Settings → Appearance sets the root's size; the browser's own setting fires a resize) and when the fonts have
 * loaded, which changes how wide every label measures.
 */
export function useRemPx(): number {
  const [state, setState] = useState(() => ({ rem: remPx(), fonts: 0 }));
  useEffect(() => {
    const again = () => setState((last) => ({ rem: remPx(), fonts: last.fonts + 1 }));
    const root = new MutationObserver(again);
    root.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-text-size"] });
    window.addEventListener("resize", again);
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    fonts?.addEventListener?.("loadingdone", again);
    let live = true;
    fonts?.ready?.then(() => live && again());
    return () => {
      live = false;
      root.disconnect();
      window.removeEventListener("resize", again);
      fonts?.removeEventListener?.("loadingdone", again);
    };
  }, []);
  return state.rem;
}

/** How wide `text` is in pixels at the given size and weight; where it cannot be measured (in tests), an average glyph width. */
export function textWidth(text: string, size: number, weight = 400): number {
  const canvas = measurer();
  if (!canvas) return text.length * size * 0.53;
  canvas.font = `${weight} ${size}px ${family}`;
  return canvas.measureText(text).width;
}

/**
 * How wide a number is as the drawings set it, in tabular numerals (the `tabular` class), where every digit takes
 * the room of the widest. The measurer knows only the font's own numerals, in which "1" is narrow: "1,200" measured
 * as written came out 3 px short at 200% text, and its label was cut. Measured with every digit as "0".
 */
export function numberWidth(text: string, size: number, weight = 400): number {
  return textWidth(text.replace(/\d/g, "0"), size, weight);
}

/** Whether `text` fits whole in `width` pixels at the given size and weight. */
export function textFits(text: string, width: number, size: number, weight = 400): boolean {
  return fitLabel(text, width, size, weight) === text;
}

/** `text`, shortened with an ellipsis if it is wider than `width` pixels at the given size and weight. */
export function fitLabel(text: string, width: number, size: number, weight = 400): string {
  const canvas = measurer();
  if (!canvas) return fitText(text, width, size * 0.53);
  canvas.font = `${weight} ${size}px ${family}`;
  if (canvas.measureText(text).width <= width) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (canvas.measureText(`${text.slice(0, middle).trimEnd()}…`).width <= width) low = middle;
    else high = middle - 1;
  }
  return low <= 0 ? "" : `${text.slice(0, low).trimEnd()}…`;
}
