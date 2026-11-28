/**
 * The state of browsing on a phone that the Maps screen did not have before part 2: which of the
 * two sheets over the map is open (Layers, at which page; Tools), which of the person's own things
 * has its card in the sheet's place, and an area being drawn to keep offline. The page of the
 * sheet itself is the panel's kept tab.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Detent } from "../side-panel";
import type { LayersAt } from "./sheet-page";

/** One of the person's own things, picked: a saved place, a saved route drawn or imported (a track), a saved road route. */
export interface Picked {
  kind: "place" | "track" | "road";
  id: string;
  /** Picked from something that has just gone (the search list): its card takes the keyboard. */
  focus?: boolean;
  /** How high the sheet was when it was picked from it (a page raised in full): closing the card puts it back. */
  back?: Detent;
}

export function useBrowse() {
  const [layersAt, setLayersAt] = useState<LayersAt | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [drawingArea, setDrawingArea] = useState(false);
  const unpick = useCallback(() => setPicked(null), []);
  return useMemo(
    () => ({ layersAt, setLayersAt, toolsOpen, setToolsOpen, picked, pick: setPicked, unpick, drawingArea, setDrawingArea }),
    [layersAt, toolsOpen, picked, unpick, drawingArea],
  );
}

export type Browse = ReturnType<typeof useBrowse>;

/**
 * A picked thing gives way to whatever is taken up next (`busy`: a tool, a found point, a place being moved or
 * changed, Directions); `onGiveWay` is told which. A saved road route is drawn on the map while its card is open:
 * when the card goes, `onRoadGone` is told, to take the route off the map unless something else has it now.
 */
export function usePickedGivesWay(
  browse: Browse,
  busy: boolean,
  onRoadGone: () => void,
  onGiveWay: (picked: Picked) => void = () => {},
): void {
  const { picked, unpick } = browse;
  const latest = useRef({ picked, onGiveWay });
  latest.current = { picked, onGiveWay };
  useEffect(() => {
    if (!busy) return;
    const was = latest.current.picked;
    unpick();
    if (was) latest.current.onGiveWay(was);
  }, [busy, unpick]);
  const roadGone = useRef(onRoadGone);
  roadGone.current = onRoadGone;
  const road = picked?.kind === "road" ? picked.id : null;
  const drew = useRef(false);
  useEffect(() => {
    if (road) drew.current = true;
    else if (drew.current) {
      drew.current = false;
      roadGone.current();
    }
  }, [road]);
}
