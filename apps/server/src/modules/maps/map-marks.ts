/**
 * Outpost's own marks in the map files it writes (outpost-b77z): which route each line and waypoint is part of, each
 * route's name, description and colour, and what a saved place holds beyond a waypoint (colour, icon, favourite). GPX
 * keeps them in `<extensions>` (`OUTPOST_NS`), KML in `ExtendedData`, GeoJSON in an `outpost` member; other apps
 * pass them over. Reading them back gives the same routes and places. What is read is checked here, as anything
 * from a file is: a colour or icon Outpost does not know is none, a route number out of range is no route.
 *
 * `GPX_LIMITS` is read only inside these functions: `gpx-reader.ts` imports this module.
 */
import { MARKER_COLOR_HEX, MARKER_COLORS, MARKER_ICONS, type MarkerColor, type MarkerIcon } from "@outpost/shared";
import type { ParsedGpx, PlaceMark, RouteMark, TrackFeature } from "./gpx.ts";
import { GPX_LIMITS } from "./gpx-reader.ts";

/**
 * Where Outpost's own marks in a GPX file live: an XML namespace, a name and never an address, so nothing is ever
 * fetched from it. Other apps pass the elements over, as GPX's `<extensions>` are meant to be.
 */
export const OUTPOST_NS = "urn:outpost:map:1";

/** Text from a file Outpost wrote, kept as it was written, but no longer than any text may be. */
export const ownText = (value: string): string => value.trim().slice(0, GPX_LIMITS.textLength);

const HEX_COLORS = new Map(Object.entries(MARKER_COLOR_HEX).map(([name, hex]) => [hex.toLowerCase(), name as MarkerColor]));

/** One of Outpost's colours, by name or by the hex Outpost writes for it; anything else is no colour. */
export function markColor(value: unknown): MarkerColor | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim().toLowerCase();
  return (MARKER_COLORS as readonly string[]).includes(text) ? (text as MarkerColor) : HEX_COLORS.get(text);
}

/** What a file Outpost wrote says of a saved place, each part checked. */
export function placeMark(color: unknown, icon: unknown, favourite: unknown): PlaceMark {
  const mark: PlaceMark = {};
  const known = markColor(color);
  if (known) mark.color = known;
  if (typeof icon === "string" && (MARKER_ICONS as readonly string[]).includes(icon)) mark.icon = icon as MarkerIcon;
  if (favourite === true || favourite === "true" || favourite === "1") mark.favorite = true;
  return mark;
}

/** A route number from a file Outpost wrote, or undefined for anything that is not one. */
export function routeNumber(value: unknown): number | undefined {
  const number =
    typeof value === "number" ? value : typeof value === "string" && /^\d{1,5}$/.test(value.trim()) ? Number(value) : Number.NaN;
  return Number.isInteger(number) && number >= 0 && number < GPX_LIMITS.lines ? number : undefined;
}

/**
 * The routes of a file Outpost wrote, each with the lines, outlines and waypoints that say they are part of it, in
 * the order the file has them. A point that is on no route is a place (marked `_place`, if it was not already). A
 * line on no route that the file names joins a route of its own, named `fallback`. The marks are taken off.
 */
export function ownRoutes(features: TrackFeature[], marks: Array<RouteMark | undefined>, fallback: string): ParsedGpx["routes"] {
  const routes = marks.map((mark) => (mark ? { ...mark, features: [] as TrackFeature[] } : undefined));
  let stray: (RouteMark & { features: TrackFeature[] }) | undefined;
  for (const feature of features) {
    const number = feature.properties._route;
    delete feature.properties._route;
    const route = number === undefined ? undefined : routes[number];
    if (route && !feature.properties._place) route.features.push(feature);
    else if (feature.geometry.type === "Point") feature.properties._place ??= {};
    else {
      stray ??= { name: fallback, features: [] };
      stray.features.push(feature);
    }
  }
  return [...routes.filter((route) => route !== undefined), ...(stray ? [stray] : [])];
}
