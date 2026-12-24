/**
 * Measuring a distance: the points set on the map, one after another, and the path through them
 * drawn on the map while the tool is in hand. Put down, the points are forgotten. A press on the
 * map adds one; so do Enter on the map and "Add the centre", at the cross.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EMPTY } from "@/lib/map/feature-collection";
import type { LatLon } from "@/lib/map/geo";
import { type Measurement, measure } from "../lib/measure";
import type { MapEngine } from "../map/engine";
import { measureData } from "../map/overlays";

export interface Measure {
  points: LatLon[];
  result: Measurement;
  add: (position: LatLon) => void;
  /** Adds the centre of the map, where the cross is: the way to measure without pointing at the map. */
  addCentre: (() => void) | undefined;
  undo: () => void;
  clear: () => void;
  /** Starts again from these points: from a point on the map's menu, or from what was heard. */
  begin: (points: LatLon[]) => void;
}

export function useMeasure({
  engine,
  active,
}: {
  engine: Pick<MapEngine, "getCenter" | "setOverlay" | "on"> | null;
  /** Whether the tool is in hand. */
  active: boolean;
}): Measure {
  const [points, setPoints] = useState<LatLon[]>([]);

  // Put down: forgotten, so that it starts empty next time.
  useEffect(() => {
    if (!active) setPoints([]);
  }, [active]);

  useEffect(() => {
    engine?.setOverlay("o-measure", active ? measureData(points) : EMPTY);
  }, [engine, active, points]);

  // A press on the map, wherever it is (on a saved place too), is the next point.
  const live = useRef(active);
  live.current = active;
  useEffect(() => {
    if (!engine) return;
    return engine.on("click", ({ position }) => {
      if (live.current) setPoints((current) => [...current, position]);
    });
  }, [engine]);

  const add = useCallback((position: LatLon) => setPoints((current) => [...current, position]), []);
  const result = useMemo(() => measure(points), [points]);
  return {
    points,
    result,
    add,
    addCentre: engine ? () => add(engine.getCenter()) : undefined,
    undo: useCallback(() => setPoints((current) => current.slice(0, -1)), []),
    clear: useCallback(() => setPoints([]), []),
    begin: setPoints,
  };
}
