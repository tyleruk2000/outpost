/**
 * Whether a part over the map that scrolls inside itself (the keys under the search box, the column of named buttons) has
 * more below what it shows, kept up to date as it scrolls and as what is in it changes size. maps.css fades its foot while
 * it has (`data-more-below`): a quiet scroll bar says nothing, and the ranges' key was cut at "Beside the" with no sign that
 * the rest was a scroll away (outpost-tsev).
 */
import { type RefObject, useEffect, useState } from "react";

export function useMoreBelow(region: RefObject<HTMLElement | null>, watch: unknown): boolean {
  const [more, setMore] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: looked at again when what is in the region changes
  useEffect(() => {
    const element = region.current;
    if (!element) {
      setMore(false);
      return;
    }
    const look = () => setMore(element.scrollTop + element.clientHeight < element.scrollHeight - 2);
    look();
    element.addEventListener("scroll", look, { passive: true });
    const sizes = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(look);
    const watchAll = () => {
      sizes?.disconnect();
      sizes?.observe(element);
      for (const child of element.children) sizes?.observe(child);
    };
    watchAll();
    // A key opened or closed, a notice come or gone: its parts are watched afresh.
    const parts = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(watchAll);
    parts?.observe(element, { childList: true });
    return () => {
      element.removeEventListener("scroll", look);
      sizes?.disconnect();
      parts?.disconnect();
    };
  }, [region, watch]);
  return more;
}
