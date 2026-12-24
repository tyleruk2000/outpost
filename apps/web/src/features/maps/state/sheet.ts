/**
 * The Maps screen's sheet and layout: the panel beside the map (or the phone's sheet) and what it shows, how high the
 * sheet stands, whether a wide screen's map is laid out as a phone's, the elements a task's bar and the wide panel are
 * put in, how tall a task's sheet is, the saved route open on a phone, and the map engine once it has started.
 *
 * Plain state and no effects (CQ-1), so that where it is called cannot change the order of the screen's effects. The
 * setters are React's own and the callbacks are memoised, so each stays the same from one render to the next.
 */
import { useCallback, useMemo, useState } from "react";
import { STORAGE_KEYS } from "@/lib/map/view";
import { useStoredState } from "../hooks";
import type { MapEngine } from "../map/engine";
import { type Detent, PANEL_TABS, PEEK_HEIGHT } from "../side-panel";
import type { PanelState } from "../use-open-things";

const isPanelState = (value: unknown): value is PanelState =>
  Boolean(value) &&
  typeof (value as PanelState).open === "boolean" &&
  ([...PANEL_TABS, "maps"] as readonly unknown[]).includes((value as PanelState).tab);

export function useSheetState() {
  const [panel, setPanel] = useStoredState<PanelState>(STORAGE_KEYS.panel, isPanelState, {
    open: true,
    tab: "maps",
  });
  const [detent, setDetent] = useState<Detent>("peek");
  /** How tall the lowered sheet is: its handle and the whole row of tab names, as the sheet measured them. */
  const [peekHeight, setPeekHeight] = useState(PEEK_HEIGHT);
  /**
   * On a wide screen whose map is too narrow (large text on a computer, the panel open on a small laptop) or too short
   * for the column of tools: the phone's layout over the map, with as many tools as fit and the rest under More, and the
   * card of what is in hand docked at the foot. Worked out from the map's measured size (use-map-layout.ts), not the window's.
   */
  const [compact, setCompact] = useState(false);
  const [engine, setEngine] = useState<MapEngine | null>(null);
  /** Where a task's bar goes, and how tall its sheet is, for the map to keep what the task shows clear of it. */
  const [taskBar, setTaskBar] = useState<HTMLElement | null>(null);
  /** The panel beside the map on a wide screen, which the picker of a route's point lies over. */
  const [panelBox, setPanelBox] = useState<HTMLElement | null>(null);
  const [{ height: taskHeight, full: taskFull }, setTaskSheet] = useState({ height: 0, full: false });
  const taskFrame = useMemo(
    () => ({ bar: taskBar, onHeight: (height: number, full: boolean) => setTaskSheet({ height, full }) }),
    [taskBar],
  );
  /** On a phone, a saved route opened from Routes: shown in the sheet, its Plan it again handed to Directions. */
  const [phoneSaved, setPhoneSaved] = useState<string | null>(null);

  const lowerSheet = useCallback(() => setDetent("peek"), []);
  const raiseSheet = useCallback(() => setDetent("full"), []);
  /** Opens the Sun tab: from the line under the readout on a phone, and from the Places tab. */
  const showSun = useCallback(() => {
    setPanel({ open: true, tab: "sun" });
    setDetent((current) => (current === "peek" ? "half" : current));
  }, [setPanel]);

  return {
    ...{ panel, setPanel, detent, setDetent, peekHeight, setPeekHeight, compact, setCompact, engine, setEngine },
    ...{ setTaskBar, panelBox, setPanelBox, taskHeight, taskFull, taskFrame, phoneSaved, setPhoneSaved },
    ...{ lowerSheet, raiseSheet, showSun },
  };
}

export type SheetState = ReturnType<typeof useSheetState>;
