/**
 * The state of browsing on a phone that the Maps screen did not have before part 2: which of the
 * two sheets over the map is open (Layers, at which page; Tools), and which of the person's own
 * things has its card in the sheet's place. The page of the sheet itself is the panel's kept tab.
 */
import { useCallback, useMemo, useState } from "react";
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
