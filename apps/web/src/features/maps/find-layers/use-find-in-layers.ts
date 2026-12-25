/**
 * Finding a record in the reference layers by name, as a task on a phone: whether it is in hand,
 * what is typed, and whether its rows are shown under the bar (they go once one is chosen, and
 * come back when its card is closed or the words are changed). Taken up from the Layers sheet, or from the search
 * bar's last row with what was typed there.
 */
import { useCallback, useState } from "react";
import type { LatLon } from "@/lib/map/geo";

export function useFindInLayers() {
  const [active, setActive] = useState(false);
  const [text, setTextState] = useState("");
  const [rowsOpen, setRowsOpen] = useState(true);
  /** Where the rows are measured from when there is no home: the middle of the map as the task was taken up. */
  const [from, setFrom] = useState<LatLon | null>(null);
  return {
    active,
    text,
    rowsOpen,
    from,
    start: useCallback((words = "", centre: LatLon | null = null) => {
      setTextState(words);
      setFrom(centre);
      setRowsOpen(true);
      setActive(true);
    }, []),
    stop: useCallback(() => {
      setActive(false);
      setTextState("");
    }, []),
    setText: useCallback((words: string) => {
      setTextState(words);
      setRowsOpen(true);
    }, []),
    /** A row was chosen: its record's card has the sheet, and the rows go. */
    chosen: useCallback(() => setRowsOpen(false), []),
    /** The chosen record's card was closed: the rows of the same words come back. */
    reopen: useCallback(() => setRowsOpen(true), []),
  };
}

export type FindInLayers = ReturnType<typeof useFindInLayers>;
