/**
 * Where the keyboard is as a task on a phone comes and goes (WCAG 2.4.3). Taken up, it goes to
 * the task's bar: its field, else its heading, unless it is already in the task or on the map (a
 * route drawn from the keyboard aims with the arrow keys there). Put away, it goes back to what
 * last had it outside the task, where that is still on the screen, else to the Tools button:
 * never to the page itself.
 */
import { useEffect, useRef } from "react";

const IN_TASK = "[data-task-bar],[data-task-sheet]";

/** The bar's field, or its heading, made focusable from code. */
export function focusTaskBar(): boolean {
  const bar = document.querySelector<HTMLElement>("header[data-task-bar]");
  const field = bar?.querySelector<HTMLElement>("input");
  const heading = bar?.querySelector<HTMLElement>("h2");
  const target = field ?? heading;
  if (!target) return false;
  if (target === heading) target.tabIndex = -1;
  target.focus({ preventScroll: true });
  return true;
}

const somewhere = (element: Element | null) =>
  element instanceof HTMLElement && element !== document.body && element.isConnected && element.getClientRects().length > 0;

export function useTaskFocus(task: string | null) {
  const outside = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && !target.closest(IN_TASK)) outside.current = target;
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, []);

  const was = useRef(task);
  useEffect(() => {
    const before = was.current;
    was.current = task;
    if (task === before) return;
    // A frame on: the task's bar is drawn into its place at the top of the screen by then.
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (task) {
        if (active?.closest(IN_TASK) || active?.classList.contains("maplibregl-canvas")) return;
        focusTaskBar();
        return;
      }
      if (somewhere(active)) return;
      const back = outside.current;
      if (somewhere(back)) return back!.focus({ preventScroll: true });
      document.querySelector<HTMLElement>("[data-map-tools]")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [task]);
}
