/**
 * Back on Maps, for components (back-stack.ts says how it works). The Maps screen calls
 * `useBackStack(true)` once, on every size of screen; each thing that can be opened calls
 * `useBackLayer(key, close)` while it is open (a null key while it is not), with what its own way
 * out does. A close that asks a question first answers "refused"; the question's "keep" calls
 * `keepOpen()` inside its press. There is one history in a tab, so there is one stack; elsewhere
 * nothing is attached and registering does nothing.
 */
import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router";
import { BackStack, type CloseResult, type HistoryLike } from "./back-stack";

const soon = (run: () => void) => window.setTimeout(run, 0);

let stack: BackStack | null = null;
let stackHistory: HistoryLike | null = null;

/** The tab's one stack, made on first use (and again for a test's own window). */
function theStack(): BackStack {
  if (!stack || stackHistory !== window.history) {
    stackHistory = window.history;
    stack = new BackStack(window.history, soon);
  }
  return stack;
}

/** A name for this visit of Maps: no `crypto.randomUUID` at a plain http address. */
const visitName = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Keeps the history in step with what is open on Maps, while `enabled`. */
export function useBackStack(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const own = theStack();
    const page = window.location.pathname;
    own.attach(visitName());
    const onPop = (event: PopStateEvent) => {
      if (window.location.pathname === page) own.popped(event.state);
    };
    // A press or a key, before what it does: an entry pushed from here on is the person's (back-stack.ts).
    const touched = () => own.activate();
    window.addEventListener("popstate", onPop);
    window.addEventListener("pointerdown", touched, { capture: true, passive: true });
    window.addEventListener("keydown", touched, { capture: true, passive: true });
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("pointerdown", touched, { capture: true });
      window.removeEventListener("keydown", touched, { capture: true });
      // Still on Maps (no longer enabled): its entries are taken back. Gone to another screen: the history has moved on
      // already.
      own.detach(window.location.pathname === page);
    };
  }, [enabled]);
  // A link on Maps' own address (the bottom bar's Maps, the quick search): the router's entry, an ordinary one.
  const { key } = useLocation();
  // biome-ignore lint/correctness/useExhaustiveDependencies: for each new entry of the router
  useEffect(() => {
    if (enabled) theStack().adopt();
  }, [key]);
}

/** Registers a thing as open while `key` is not null; `close` is what its own way out does ("refused" if it asks first). */
export function useBackLayer(key: string | null, close: () => CloseResult, level = 1): void {
  const latest = useRef(close);
  latest.current = close;
  // In the commit that shows the thing, so that its entry is in the history before anything (a Back) can come after.
  useLayoutEffect(() => {
    if (key === null) return;
    const own = theStack();
    const id = own.add(key, () => latest.current(), level);
    return () => own.remove(id);
  }, [key, level]);
}

/** A question asked by a close was answered "keep" (Keep editing, Escape): call inside that press. */
export function keepOpen(): void {
  theStack().resume();
}
