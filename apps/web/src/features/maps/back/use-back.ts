/**
 * Back on Maps, for components (back-stack.ts says how it works). The Maps screen calls
 * `useBackStack(phone)` once; each thing that can be opened calls `useBackLayer(key, close)`
 * while it is open (a null key while it is not), with what its own way out does. There is one
 * history in a tab, so there is one stack; elsewhere, and on a wide screen, nothing is attached
 * and registering does nothing.
 */
import { useEffect, useRef } from "react";
import { BackStack, type HistoryLike } from "./back-stack";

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

/** Keeps the history in step with what is open on Maps, while `enabled` (a phone, or a tablet held as one). */
export function useBackStack(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const own = theStack();
    const page = window.location.pathname;
    own.attach(visitName());
    const onPop = (event: PopStateEvent) => {
      if (window.location.pathname === page) own.popped(event.state);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // Still on Maps (a phone turned into a wide screen): its entries are taken back. Gone to another screen: the
      // history has moved on already.
      own.detach(window.location.pathname === page);
    };
  }, [enabled]);
}

/** Registers a thing as open while `key` is not null; `close` is what its own way out (the close button, Done, the way back to Maps) does. */
export function useBackLayer(key: string | null, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (key === null) return;
    const own = theStack();
    const id = own.add(key, () => latest.current());
    return () => own.remove(id);
  }, [key]);
}
