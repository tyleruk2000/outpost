/**
 * On a wide screen the picker of a route's point lies over the panel beside the map, not over the whole screen: its
 * field is then where the From and To rows were, at the panel's head, with its rows under it (DESIGN.md, Motion).
 * This is the panel's box on the page, followed while the picker is open.
 */
import { type CSSProperties, useLayoutEffect, useState } from "react";

export function useBoxOf(element: HTMLElement | null, open: boolean): CSSProperties | undefined {
  const [box, setBox] = useState<CSSProperties | undefined>(undefined);
  useLayoutEffect(() => {
    if (!element || !open) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      setBox({ top: rect.top, left: rect.left, width: rect.width, height: rect.height });
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [element, open]);
  return element ? box : undefined;
}
