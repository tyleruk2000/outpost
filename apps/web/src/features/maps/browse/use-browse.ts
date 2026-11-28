/**
 * The state of browsing on a phone that the Maps screen did not have before part 2: which of the
 * two sheets over the map is open (Layers, at which page; Tools), and which of the person's own
 * things has its card in the sheet's place. The page of the sheet itself is the panel's kept tab.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LayersAt } from "./sheet-page";

/** One of the person's own things, picked: a saved place, a saved route drawn or imported (a track), a saved road route. */
export interface Picked {
  kind: "place" | "track" | "road";
  id: string;
  /** Picked from something that has just gone (the search list): its card takes the keyboard. */
  focus?: boolean;
}

export function useBrowse() {
  const [layersAt, setLayersAt] = useState<LayersAt | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const unpick = useCallback(() => setPicked(null), []);
  return useMemo(
    () => ({ layersAt, setLayersAt, toolsOpen, setToolsOpen, picked, pick: setPicked, unpick }),
    [layersAt, toolsOpen, picked, unpick],
  );
}

/**
 * A picked thing gives way to whatever is taken up next (`busy`: a tool, a found point, a place being moved or
 * changed, Directions). A saved road route is drawn on the map while its card is open: when the card goes,
 * `onRoadGone` is told, to take the route off the map unless something else has it now.
 */
export function usePickedGivesWay(browse: ReturnType<typeof useBrowse>, busy: boolean, onRoadGone: () => void): void {
  const { picked, unpick } = browse;
  useEffect(() => {
    if (busy) unpick();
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
