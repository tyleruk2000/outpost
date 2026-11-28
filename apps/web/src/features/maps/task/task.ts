/**
 * Which task is in hand on a phone, if any. A task has the bar and the sheet (frame.tsx): the
 * search bar, the Tools and Layers buttons and the cards of other things are put away, the
 * app's bottom bar with them, and presses on the map belong to the task.
 */
import type { Tool } from "../map-chrome";

export type PhoneTask = "directions" | "measure" | "sight" | "print";

export function phoneTaskOf({ isDesktop, directions, tool }: { isDesktop: boolean; directions: boolean; tool: Tool }): PhoneTask | null {
  if (isDesktop) return null;
  if (directions) return "directions";
  if (tool === "measure" || tool === "sight" || tool === "print") return tool;
  return null;
}
