/**
 * The line drawn on the map for routes by road, held apart for its two owners: Directions' route, and a saved road
 * route's page or card. Each sets and clears its own; the map draws the saved route while one is open, else
 * Directions' route (or its ends while it has none), so that closing a saved route's page puts Directions' line back
 * as the panel still shows it, without anything planned again.
 */
import { useCallback, useMemo, useState } from "react";
import type { ShownRoute } from "../road-route/saved-route-page";
import type { RoutePointChoice } from "../road-route/words";

interface Shown {
  route: ShownRoute;
  selected: number | null;
}

export function useShownLines() {
  const [saved, setSaved] = useState<Shown | null>(null);
  const [planned, setPlanned] = useState<Shown | null>(null);
  const showSaved = useCallback((route: ShownRoute | null, selected: number | null) => setSaved(route ? { route, selected } : null), []);
  const showPlanned = useCallback(
    (route: ShownRoute | null, selected: number | null) => setPlanned(route ? { route, selected } : null),
    [],
  );
  return useMemo(() => ({ saved, planned, showSaved, showPlanned }), [saved, planned, showSaved, showPlanned]);
}

/** What to draw: a route with its leg picked out, Directions' ends, or nothing. */
export function roadLine({
  saved,
  planned,
  active,
  points,
}: {
  saved: Shown | null;
  planned: Shown | null;
  /** Directions is in hand. */
  active: boolean;
  points: ReadonlyArray<RoutePointChoice | null>;
}): Shown | { ends: ReadonlyArray<RoutePointChoice | null> } | null {
  if (saved) return saved;
  if (!active) return null;
  return planned ?? { ends: points };
}
