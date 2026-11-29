/**
 * The ends last chosen in Directions (docs/development/maps-redesign.md, part 5), shown in the
 * picker before anything is typed. Kept in this browser only, never sent to the server, and
 * kept apart for each household: a device shared by two households (a family's tablet at a
 * friend's) does not show one the other's journeys. Outpost has no accounts, so the household
 * is the nearest thing to who is using the device.
 *
 * A saved place is kept by its id and shown as it is now: renamed, under its new name; moved, where
 * it is; deleted, not at all. Where the device was is not kept: the picker's Where I am stands for it.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useHome } from "@/features/households/home";
import type { RoutePointChoice } from "../road-route/words";
import { samePlace } from "./words";

export const MAX_RECENT = 8;

export const recentKey = (household: string) => `outpost.maps.directions.recent.${household}`;

/** Where the ends are kept before any household is set up. */
export const DEVICE = "none";

/** One end as kept: where, its name then, and the saved place it was, if it was one. */
export interface RecentEnd {
  key: string;
  name: string;
  lat: number;
  lon: number;
  from: RoutePointChoice["from"];
  markerId?: string;
  at: number;
}

function isRecentEnd(value: unknown): value is RecentEnd {
  if (!value || typeof value !== "object") return false;
  const end = value as Partial<RecentEnd>;
  return (
    typeof end.key === "string" &&
    typeof end.name === "string" &&
    typeof end.lat === "number" &&
    typeof end.lon === "number" &&
    typeof end.at === "number" &&
    (end.from === "place" || end.from === "search" || end.from === "centre" || end.from === "map") &&
    (end.markerId === undefined || typeof end.markerId === "string")
  );
}

/** The ends kept for a household, newest first; none for no household yet, or where storage cannot be read. */
export function readRecent(household: string | null): RecentEnd[] {
  if (!household) return [];
  try {
    const text = localStorage.getItem(recentKey(household));
    const value: unknown = text ? JSON.parse(text) : [];
    return Array.isArray(value) ? value.filter(isRecentEnd).slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function write(household: string, ends: RecentEnd[]): void {
  try {
    localStorage.setItem(recentKey(household), JSON.stringify(ends));
  } catch {
    // A private window may refuse storage: the ends are then not remembered, and nothing else changes.
  }
}

/** The same end: the same saved place, or within 50 m of it. */
const sameEnd = (a: Pick<RecentEnd, "lat" | "lon" | "markerId">, b: Pick<RecentEnd, "lat" | "lon" | "markerId">) =>
  (a.markerId !== undefined && a.markerId === b.markerId) || samePlace(a, b);

/** Keeps an end just chosen at the top, in place of the same end chosen before. */
export function rememberRecent(household: string | null, point: RoutePointChoice & { markerId?: string }, now = Date.now()): void {
  // Where the device was is the picker's Where I am, not a place to go back to.
  if (!household || point.from === "map") return;
  const end: RecentEnd = {
    key: `${now.toString(36)}-${point.lat.toFixed(5)},${point.lon.toFixed(5)}`,
    name: point.name,
    lat: point.lat,
    lon: point.lon,
    from: point.from,
    ...(point.markerId ? { markerId: point.markerId } : {}),
    at: now,
  };
  write(household, [end, ...readRecent(household).filter((kept) => !sameEnd(kept, end))].slice(0, MAX_RECENT));
}

export function forgetRecent(household: string | null, key: string): void {
  if (!household) return;
  write(
    household,
    readRecent(household).filter((end) => end.key !== key),
  );
}

/** Takes every end away, at the person's asking (Clear recent). */
export function clearRecent(household: string | null): void {
  if (!household) return;
  try {
    localStorage.removeItem(recentKey(household));
  } catch {
    // Nothing kept, or nothing that can be reached: either way there is nothing to clear.
  }
}

/**
 * The ends kept before any household was set up, taken into the first household there is (newest first, no two alike,
 * eight at most), so that they are not left where no household will read them.
 */
export function adoptDeviceRecent(household: string): void {
  const own = readRecent(DEVICE);
  if (own.length === 0) return;
  const merged: RecentEnd[] = [];
  for (const end of [...readRecent(household), ...own].sort((a, b) => b.at - a.at))
    if (!merged.some((kept) => sameEnd(kept, end))) merged.push(end);
  write(household, merged.slice(0, MAX_RECENT));
  clearRecent(DEVICE);
}

/**
 * The rows the picker shows: a saved place as it is now (deleted ones left out), and not the household's home, which has
 * a row of its own above.
 */
export function recentRows(
  ends: readonly RecentEnd[],
  now: { markers: ReadonlyArray<{ id: string; name: string; lat: number; lon: number }>; home: { lat: number; lon: number } | null },
): RecentEnd[] {
  const rows: RecentEnd[] = [];
  for (const end of ends) {
    let shown = end;
    if (end.markerId !== undefined) {
      const marker = now.markers.find((each) => each.id === end.markerId);
      if (!marker) continue;
      shown = { ...end, name: marker.name, lat: marker.lat, lon: marker.lon };
    }
    if (shown.markerId === undefined && now.home && samePlace(shown, now.home)) continue;
    if (rows.some((row) => sameEnd(row, shown))) continue;
    rows.push(shown);
  }
  return rows;
}

/** The current household's recent ends, and the ways to add to them and take one away. */
export function useRecentEnds() {
  const current = useHome();
  // Before any household is set up, the device's own ("none"); while the households are asked for, not known yet.
  const household = current.isPending ? null : (current.household?.id ?? DEVICE);
  const [ends, setEnds] = useState<RecentEnd[]>(() => readRecent(household));
  /** Ends chosen before the household was known: kept here, and written once it is. */
  const waiting = useRef<Array<RoutePointChoice & { markerId?: string; at: number }>>([]);
  // The household known (or another made current, here or on another device): its own ends, with the device's own
  // taken in the first time there is one, and what was chosen while it was being asked for.
  useEffect(() => {
    if (household === null) return;
    if (household !== DEVICE) adoptDeviceRecent(household);
    for (const point of waiting.current) rememberRecent(household, point, point.at);
    waiting.current = [];
    setEnds(readRecent(household));
  }, [household]);
  return {
    ends,
    remember: useCallback(
      (point: RoutePointChoice & { markerId?: string }) => {
        if (household === null) {
          waiting.current.push({ ...point, at: Date.now() });
          return;
        }
        rememberRecent(household, point);
        setEnds(readRecent(household));
      },
      [household],
    ),
    forget: useCallback(
      (key: string) => {
        forgetRecent(household, key);
        setEnds(readRecent(household));
      },
      [household],
    ),
    clear: useCallback(() => {
      clearRecent(household);
      setEnds([]);
    }, [household]),
  };
}
