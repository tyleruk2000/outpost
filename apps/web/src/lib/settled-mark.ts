/**
 * `data-settled` on an element that moves by CSS (a sheet sliding to a new height or rising into view): "false" while
 * a transition or animation of its own is under way, "true" once each has ended or been cancelled, and "true" at once
 * when none is running (reduced motion, or a change that moved nothing). The end-to-end tests wait for it in place of
 * a sleep. It is written on the element, not kept in React state, so it costs no render.
 */

/** Marks `element` as moving, then settled once what is running on it ends. The function returned stops the marking. */
export function markSettled(element: HTMLElement): () => void {
  let live = true;
  const check = () => {
    if (!live) return;
    // Asking for the element's animations brings its style up to date first, so a transition just begun is among them.
    const running =
      typeof element.getAnimations === "function"
        ? element
            .getAnimations()
            .filter((one) => one.playState === "running" && Number.isFinite(Number(one.effect?.getComputedTiming().endTime)))
        : [];
    if (running.length === 0) {
      element.dataset.settled = "true";
      return;
    }
    element.dataset.settled = "false";
    // One that is cancelled counts as over; one that took its place is waited for in turn.
    void Promise.allSettled(running.map((one) => one.finished)).then(check);
  };
  check();
  return () => {
    live = false;
  };
}
