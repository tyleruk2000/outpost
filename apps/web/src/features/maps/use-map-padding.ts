/**
 * Where the map keeps its centre: the camera's padding, worked out from what lies over the map. On a phone the
 * search bar or a task's bar is at the top and the sheet at the foot; on an iPad held upright the sheet is a panel
 * at the leading edge instead (`side`); on a wide screen little lies over the map but the column of named buttons.
 * Also how tall a card in the sheet's place may be (`dockRoom`), from the foot of the map to just below its centre.
 */
import { type RefObject, useEffect, useState } from "react";
import type { MapEngine } from "./map/engine";
import type { ClearSpace } from "./map-furniture";
import { type Detent, detentHeight } from "./side-panel";

/** The width of the sheet at the leading edge on an iPad held upright, in rem (maps.css, `[data-sheet-side]`). */
export const SIDE_SHEET_REM = 24;
/** The most of the map's width it takes, so that with the largest text the map keeps the rest. */
export const SIDE_SHEET_SHARE = 0.55;

export interface PaddingInput {
  engine: MapEngine | null;
  area: RefObject<HTMLDivElement | null>;
  isDesktop: boolean;
  compact: boolean;
  /** The sheet is a panel at the leading edge (an iPad held upright). */
  side: boolean;
  detent: Detent;
  peekHeight: number;
  clear: ClearSpace & { held: number };
  /** The page to print is laid out on a phone: no room is kept for a card. */
  printing: boolean;
  inTask: boolean;
  taskHeight: number;
}

/** The camera's padding and the room of a docked card for a map area `height` px tall (pure, for the tests). */
export function mapPadding(input: Omit<PaddingInput, "engine" | "area"> & { height: number; width: number; rem: number }) {
  const { isDesktop, compact, side, detent, peekHeight, clear, printing, inTask, taskHeight, height, width, rem } = input;
  const wide = isDesktop && !compact;
  // On a phone the search box is across the top; what it takes is measured, as larger text makes it taller.
  const top = wide ? 16 : clear.top;
  // A page being laid out on a phone has the sheet, not a card: no room is kept for a card to come up into, nor for
  // the coordinates that have stepped aside for it. The box then has all of the clear map, and the centre its middle.
  const cardless = !isDesktop && printing;
  const foot = cardless ? clear.bottom : clear.held;
  // At the leading edge the sheet lies beside the map's centre while it is tall: the camera keeps its width clear on the
  // left. Lowered, or a task's low sheet, it is only a corner at the foot: the camera keeps that height clear instead,
  // and the map has its whole width.
  const sideCover = inTask ? taskHeight : detentHeight(detent, height, peekHeight);
  const sideTall = side && sideCover >= height / 2;
  const under = isDesktop
    ? compact
      ? foot
      : 0
    : side
      ? sideTall
        ? clear.bottom
        : Math.max(clear.bottom, sideCover)
      : inTask
        ? taskHeight + clear.bottom
        : detentHeight(detent === "peek" ? "peek" : "half", height, peekHeight) + foot;
  // The centre is kept two fifths of the way down the clear part of the map, not half way: a card that comes up
  // from the foot of it (which may take three fifths, less a margin; see maps.css) then never covers the centre,
  // and the map does not have to move when a card appears or grows. Beside the sheet a card is in the sheet's place.
  const fifth = wide || cardless || inTask || side ? 0 : Math.max(0, height - top - under) * 0.2;
  const sheet = under + fifth;
  // Room kept at the foot that nothing lies over: the fifth for a card, and what is held while something is in hand.
  const spare = side ? 0 : fifth + (foot - clear.bottom);
  // A short screen (a phone on its side) keeps some map clear whatever lies over it.
  const bottom = Math.max(0, Math.min(sheet, height - top - 96));
  // A phone's and a compact wide screen's camera do not keep the room of the buttons on the right (the centre stays the
  // middle), but a fit does, so a route never ends under them.
  const left = sideTall ? Math.round(Math.min(SIDE_SHEET_REM * rem, width * SIDE_SHEET_SHARE)) : 0;
  // The column of named buttons on the right is 5.5rem wide, 12 px in from the edge (browse/map-buttons.tsx).
  const padding = { top, right: wide ? Math.round(5.5 * rem) + 20 : 0, bottom, left };
  // The cross that marks the centre is 20 px across: a card at the foot stops 12 px short of it. Beside the sheet a card
  // has the sheet's whole height.
  const centre = top + Math.max(0, height - top - bottom) / 2;
  const dockRoom = wide ? undefined : side ? Math.max(0, height - 24) : Math.max(0, Math.round(height - centre - 22));
  // On a wide screen the camera keeps the centre the middle of the map, but a fit stays clear of the search box over the
  // top of it and of the readout and credits over its foot (measured by map-furniture.tsx), or a route's end and name lay
  // under the readout (outpost-x0q9).
  const fitEdges = wide ? { top: clear.top, bottom: clear.bottom } : { top: 0, bottom: 0 };
  return { padding, steady: !isDesktop || compact, spare, fitRight: wide ? 0 : 56, fitEdges, dockRoom };
}

export function useMapPadding(input: PaddingInput): number | undefined {
  const { engine, area, isDesktop, compact, side, detent, peekHeight, clear, printing, inTask, taskHeight } = input;
  const [dockRoom, setDockRoom] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!engine) return;
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const height = area.current?.clientHeight ?? 0;
    const width = area.current?.clientWidth ?? 0;
    const next = mapPadding({ isDesktop, compact, side, detent, peekHeight, clear, printing, inTask, taskHeight, height, width, rem });
    engine.setPadding(next.padding, next.steady, next.spare, next.fitRight, next.fitEdges);
    setDockRoom(next.dockRoom);
  }, [engine, area, isDesktop, compact, side, detent, peekHeight, clear, printing, inTask, taskHeight]);
  return dockRoom;
}

/**
 * On a phone, the room a card in the sheet's place takes at the foot of the map, with the credits over it and a gap; or
 * undefined for a card that is not there (over a raised sheet, or on a wide screen). The camera keeps the lowered sheet
 * and the readout clear as well, which that card has put away: its height added to them, what was fitted (a range, a
 * reach) was squeezed into a strip at the top of a small phone's map (outpost-co2e).
 */
export function dockedCardRoom(inside: Element | null): number | undefined {
  const block = inside?.closest(".outpost-furniture-dock")?.parentElement?.getBoundingClientRect();
  const map = document.querySelector(".outpost-map")?.getBoundingClientRect();
  if (!block || !map) return undefined;
  return Math.max(0, Math.round(map.bottom - block.top + 8));
}
