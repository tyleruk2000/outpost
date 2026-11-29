/**
 * Directions kept for the tab, as a route being drawn is (draw/use-draw.ts): its ends and stops, its way of
 * travelling and its sea crossing, so that closing it, Back, a reload or a link to another screen loses none of them.
 * In sessionStorage only: never on the device for good, never sent to the server. Opening Directions again in the
 * tab brings them back; its own Clear starts afresh. The recent ends (recent.ts) are another thing, kept on the device.
 */
import type { RoadCrossingChoice } from "@outpost/shared";
import { isRouteMode, type RouteMode } from "../road-route/street-words";
import type { RoutePointChoice } from "../road-route/words";

export const KEPT_KEY = "outpost.maps.directions.kept";

export interface KeptDirections {
  points: Array<RoutePointChoice | null>;
  mode: RouteMode;
  crossing: RoadCrossingChoice;
}

const FROM = new Set(["place", "search", "centre", "map"]);

const isPoint = (value: unknown): value is RoutePointChoice => {
  const point = value as RoutePointChoice;
  return (
    Boolean(point) &&
    typeof point.name === "string" &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lon) &&
    FROM.has(point.from as string)
  );
};

function isKept(value: unknown): value is KeptDirections {
  const kept = value as KeptDirections;
  return (
    Boolean(kept) &&
    Array.isArray(kept.points) &&
    kept.points.length >= 2 &&
    kept.points.every((point) => point === null || isPoint(point)) &&
    isRouteMode(kept.mode) &&
    typeof kept.crossing === "string"
  );
}

/** What was kept, if anything worth coming back to: an end or a stop chosen. */
export function readKept(): KeptDirections | null {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(KEPT_KEY) ?? "null");
    return isKept(stored) && stored.points.slice(1).some(Boolean) ? stored : null;
  } catch {
    return null;
  }
}

/**
 * Keeps them while an end or a stop is chosen (the start alone is what opening Directions gives anyway); null, or
 * nothing past the start, forgets them.
 */
export function keepDirections(kept: KeptDirections | null): void {
  try {
    if (!kept || !kept.points.slice(1).some(Boolean)) sessionStorage.removeItem(KEPT_KEY);
    else sessionStorage.setItem(KEPT_KEY, JSON.stringify(kept));
  } catch {
    // Storage refused (a private window): Directions then lasts only while it is open.
  }
}
