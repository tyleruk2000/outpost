/**
 * Which task is in hand on a phone, if any. A task has the bar and the sheet (frame.tsx): the
 * search bar, the Tools and Layers buttons and the cards of other things are put away, the
 * app's bottom bar with them, and presses on the map belong to the task.
 */
import type { Tool } from "../map-chrome";

export type PhoneTask = "directions" | "measure" | "sight" | "print" | "draw" | "place" | "find-layers" | "keep" | "find-route";

export function phoneTaskOf({
  isDesktop,
  directions,
  tool,
  place = false,
  findLayers = false,
  keep = false,
  findRoute = false,
}: {
  /** Find a route (online) is in hand. */
  findRoute?: boolean;
  /** "Keep a map of…" is in hand. */
  keep?: boolean;
  /** Find in layers is in hand. */
  findLayers?: boolean;
  isDesktop: boolean;
  directions: boolean;
  tool: Tool;
  /** A place is being saved, changed or moved. */
  place?: boolean;
}): PhoneTask | null {
  if (isDesktop) return null;
  if (directions) return "directions";
  if (findLayers) return "find-layers";
  if (keep) return "keep";
  if (findRoute) return "find-route";
  if (place || tool === "add-place") return "place";
  // A route being drawn or its shape changed: the tool is "draw" for as long as there is a route in hand.
  if (tool === "draw" || tool === "measure" || tool === "sight" || tool === "print") return tool;
  return null;
}
