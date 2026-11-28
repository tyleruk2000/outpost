/**
 * Which task is in hand on a phone, if any. A task has the bar and the sheet (frame.tsx): the
 * search bar, the Tools and Layers buttons and the cards of other things are put away, the
 * app's bottom bar with them, and presses on the map belong to the task.
 */
export type PhoneTask = "directions";

export function phoneTaskOf({ isDesktop, directions }: { isDesktop: boolean; directions: boolean }): PhoneTask | null {
  if (isDesktop) return null;
  if (directions) return "directions";
  return null;
}
