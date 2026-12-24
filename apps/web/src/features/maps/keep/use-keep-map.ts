/**
 * "Keep a map of…", as a task on a phone: Add a place's first step, with its field in the bar.
 * Whether it is in hand, what is typed, and the place chosen, after which the sheet holds the
 * rest of Add a place's steps.
 */
import { useCallback, useState } from "react";
import type { LatLon } from "@/lib/map/geo";
import type { AddStart } from "../data-page/add-map-data";

export function useKeepMap() {
  const [active, setActive] = useState(false);
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<AddStart | null>(null);
  /** The middle of the map as the task was taken up: what "Where the map is now" means. */
  const [centre, setCentre] = useState<LatLon | null>(null);
  return {
    active,
    centre,
    text,
    setText,
    /** The place chosen (in the bar, or one of the sheet's choices): the steps after "Where?" have the sheet. */
    chosen,
    start: useCallback((at: LatLon | null = null) => {
      setCentre(at);
      setText("");
      setChosen(null);
      setActive(true);
    }, []),
    stop: useCallback(() => {
      setActive(false);
      setChosen(null);
      setText("");
    }, []),
    choose: setChosen,
    /** "Another place": back to the field in the bar and the choices in the sheet. */
    back: useCallback(() => setChosen(null), []),
  };
}

export type KeepMap = ReturnType<typeof useKeepMap>;
