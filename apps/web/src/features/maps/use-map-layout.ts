/**
 * Two pieces of the Maps screen's layout: the room the search box and the readout take on a phone, which the camera
 * keeps clear, and whether a wide screen's map is too small for its own layout. (The padding itself is in
 * use-map-padding.ts.)
 */
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { ClearSpace } from "./map-furniture";
import type { SheetState } from "./state/sheet";

/** The room kept clear on a phone, as `MapFurniture` measures it, and whether something is in hand on the map. */
export function useClearSpace() {
  /** On a phone: how much of the map the search box and the readout take, as `MapFurniture` measured them. */
  const [clear, setClear] = useState<ClearSpace & { held: number }>({ top: 64, bottom: 98, held: 98 });
  /** Something is in hand on the map (a tool, a found point, a place being moved): set further down, read when a measurement arrives. */
  const inHand = useRef(false);
  const onClear = useCallback(
    (next: ClearSpace) =>
      setClear((current) => {
        // While something is in hand, the room the camera keeps at the foot may only grow, not shrink. What steps
        // aside for a tool (the line of sun times) would otherwise let the centre of the map slide down towards
        // the tool's card as it came up, and the map would move under the finger about to touch it.
        const held = inHand.current ? Math.max(next.bottom, current.held) : next.bottom;
        // A few pixels more or less (a credit that takes a second line) are not worth sliding the map for.
        const near = (a: number, b: number) => Math.abs(a - b) < 12;
        return near(current.top, next.top) && near(current.bottom, next.bottom) && near(current.held, held) ? current : { ...next, held };
      }),
    [],
  );
  return { clear, onClear, inHand };
}

/**
 * Sets whether the wide screen's map is compact. The answer is the screen's state, handed in, because the padding
 * (called earlier) reads it; this is called where the measuring effect stood.
 */
export function useCompactMap({
  area,
  isDesktop,
  sheet,
}: {
  /** The part of the screen the map has. */
  area: RefObject<HTMLDivElement | null>;
  isDesktop: boolean;
  /** Where the answer is kept, with the rest of the layout; and the panel beside the map, folded where it leaves too little. */
  sheet: Pick<SheetState, "setCompact" | "setPanel">;
}) {
  const { setCompact, setPanel } = sheet;
  /** The panel has been folded once on this visit for want of room: opened again, it stays open. */
  const folded = useRef(false);
  // Whether the wide screen's map is compact (see `compact`): narrower than 30rem, or shorter than its column of named
  // buttons (six, about 3.6rem each with the gaps) above the line of credits.
  useEffect(() => {
    const element = area.current;
    if (!isDesktop || !element || typeof ResizeObserver === "undefined") {
      setCompact(false);
      return;
    }
    const measure = () => {
      // Out of sight (the browser's own Print shows only the sheet being printed): nothing to measure, and a layout
      // changed now would put away the print dialog that is printing.
      if (element.clientWidth === 0 || element.clientHeight === 0) return;
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const narrow = element.clientWidth < 30 * rem;
      const short = element.clientHeight - 3 * rem < 6 * 3.6 * rem;
      setCompact(narrow || short);
      // With larger text (a root of 20 px or more) the panel, which grows with it, left a map of 420 px at 200% on a
      // 1440 px screen, its buttons and readout over one another (outpost-22bx). There the panel starts folded, once a
      // visit; "Show places, routes and offline maps" at the head of the search box opens it again.
      if (narrow && rem >= 20 && !folded.current) {
        folded.current = true;
        setPanel((current) => (current.open ? { ...current, open: false } : current));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [isDesktop, area, setCompact, setPanel]);
}
