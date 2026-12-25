/**
 * A button that takes its own row away (Cancel moves a download to History, Remove deletes it) goes with the row, and
 * the browser puts focus on the page itself: someone on a keyboard or a screen reader is sent back to the top. Called
 * as the button is pressed, this waits for the row to go and then puts focus where the person was: on the next row's
 * first control, or the one before, or else the heading of the part of the screen the row was in.
 */

const ACTION = 'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** How long the row may take to go (an answer from the server, then a redraw) before this gives up watching. */
const WATCH_MS = 10_000;
const EVERY_MS = 50;

function firstAction(row: Element | null | undefined): HTMLElement | null {
  if (!row?.isConnected) return null;
  return row.querySelector<HTMLElement>(ACTION);
}

function headingOf(part: Element | null): HTMLElement | null {
  const heading = part?.isConnected ? part.querySelector<HTMLElement>("h2, h3") : null;
  if (heading && !heading.hasAttribute("tabindex")) heading.tabIndex = -1;
  return heading;
}

/** Focus is lost when it is on nothing, or on the page itself. */
const lost = () => !document.activeElement || document.activeElement === document.body;

export function focusAfterRemoval(from: HTMLElement | null): void {
  if (!from) return;
  const row = from.closest("li");
  if (!row) return;
  const next = row.nextElementSibling;
  const previous = row.previousElementSibling;
  const part = row.closest("section");
  const started = Date.now();
  const watch = () => {
    if (from.isConnected) {
      if (Date.now() - started < WATCH_MS) window.setTimeout(watch, EVERY_MS);
      return;
    }
    // Gone. Moved somewhere already (a dialog gave it back elsewhere, or the person went on): left alone.
    if (!lost()) return;
    (firstAction(next) ?? firstAction(previous) ?? headingOf(part))?.focus();
  };
  window.setTimeout(watch, EVERY_MS);
}
