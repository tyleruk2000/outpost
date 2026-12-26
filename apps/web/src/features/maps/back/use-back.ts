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

/**
 * Where in the history Maps was when its page was put away (a reload, a Back the browser answers with a new page), and
 * when. Only the page straight after counts: one come back to from another site long after is a return to Maps.
 */
const LEFT_AT = "outpost-maps-left-at";
const LEFT_FOR_MS = 30_000;

/** Only the first visit of Maps in a page can be the one the page was loaded for. */
let firstVisit = true;

/** The parts of the Navigation API read here. */
interface NavigationLike {
  currentEntry?: { key: string; index: number } | null;
  activation?: { navigationType: string; entry: { key: string }; from: { key: string; index: number } | null } | null;
}
const navigationApi = () => (window as { navigation?: NavigationLike }).navigation;

/**
 * Where the history is: the browser's own index of the entry where it has one (the Navigation API), which a page loaded
 * without the router's state (`idx`) still has right; else the router's.
 */
function whereInHistory(): { key: string | null; nav: number | null; idx: number | null } {
  const entry = navigationApi()?.currentEntry;
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return {
    key: entry?.key ?? null,
    nav: entry && entry.index >= 0 ? entry.index : null,
    idx: typeof idx === "number" ? idx : null,
  };
}

/** How many entries are under this one, as far as is known. */
function entriesBelow(): number | null {
  const here = whereInHistory();
  return here.nav ?? here.idx;
}

/**
 * Whether this page was loaded by a Back from a page that was on Maps, further on in the history: the browser answered a
 * Back with a new page, not a popstate (back-stack.ts, `attach`). Asked once a page, for the visit on the address the page
 * was loaded at; what the page before left is read and forgotten.
 */
function arrivedByBack(page: string): boolean {
  if (!firstVisit) return false;
  firstVisit = false;
  let left: { key: string | null; nav: number | null; idx: number | null; at: number } | null = null;
  try {
    const kept = sessionStorage.getItem(LEFT_AT);
    sessionStorage.removeItem(LEFT_AT);
    left = kept ? JSON.parse(kept) : null;
  } catch {
    return false;
  }
  if (!left || typeof left.at !== "number" || Date.now() - left.at > LEFT_FOR_MS) return false;
  const navigation = navigationApi();
  const activation = navigation?.activation;
  if (activation) {
    // The page came from the very entry Maps was put away on, further on, and is still on the one it was loaded on.
    const from = activation.from;
    const current = navigation?.currentEntry;
    return (
      activation.navigationType === "traverse" &&
      activation.entry.key === current?.key &&
      from !== null &&
      from.key === left.key &&
      from.index > current.index
    );
  }
  // Without the Navigation API: the page's own load, and the router's index.
  const loaded = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (loaded?.type !== "back_forward" || new URL(loaded.name).pathname !== page) return false;
  const here = whereInHistory().idx;
  return typeof left.idx === "number" && here !== null && left.idx > here;
}

/** The page is put away while Maps is on it: where it was, for the page that comes next (`arrivedByBack`). */
function keepLeftAt(): void {
  try {
    sessionStorage.setItem(LEFT_AT, JSON.stringify({ ...whereInHistory(), at: Date.now() }));
  } catch {
    // Storage refused: a Back answered with a new page is then taken as a return to Maps, as it always was.
  }
}

/** A name for this visit of Maps: no `crypto.randomUUID` at a plain http address. */
const visitName = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Keeps the history in step with what is open on Maps, while `enabled`. */
export function useBackStack(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const own = theStack();
    const page = window.location.pathname;
    own.attach(visitName(), { back: arrivedByBack(page), below: entriesBelow() });
    const onPop = (event: PopStateEvent) => {
      if (window.location.pathname === page) own.popped(event.state);
    };
    // A press or a key, before what it does: an entry pushed from here on is the person's (back-stack.ts).
    const touched = () => own.activate();
    window.addEventListener("popstate", onPop);
    window.addEventListener("pagehide", keepLeftAt);
    window.addEventListener("pointerdown", touched, { capture: true, passive: true });
    window.addEventListener("keydown", touched, { capture: true, passive: true });
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("pagehide", keepLeftAt);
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
