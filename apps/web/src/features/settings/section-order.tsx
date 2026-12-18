/**
 * Settings is drawn from the top down. A section whose own content is still loading is drawn, with its skeleton, and
 * the sections below it wait out of sight until it has filled in; then the next, and so on to the last.
 *
 * Each section asks the server for its own state, and its skeleton is not the size of what replaces it (the tools
 * section goes from 235 px to 2,393 on a phone). Drawn all at once, as they used to be, the sections grew above
 * whatever a person had scrolled to: 4,164 px in all above Downloads on a new installation. A browser that does not
 * keep the reader's place when the page grows above it (scroll anchoring, which Safari long went without) then
 * showed something else. Drawn in order, nothing above a section that is on the page changes size while the screen
 * loads; the page only grows at its foot.
 *
 * A section knows it is loading from what is inside it: each `Skeleton` says so (`StillLoading` in
 * components/ui/misc.tsx), and so does anything marked with `useStillLoading` or the section's `loading`. A section
 * waits for those above it for a few seconds at most (`PATIENCE_MS`): a server that slow shows the rest of Settings
 * rather than nothing, and what comes late may then move what is below it.
 */
import { createContext, useCallback, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";

export interface SectionOrder {
  /** The sections drawn so far, by id. One that has been drawn stays drawn. */
  shown: ReadonlySet<string>;
  /** A section says whether it is still loading: when it is first drawn into the page, and whenever that changes. */
  report: (id: string, loading: boolean) => void;
  /** A section that is no longer part of the screen. */
  leave: (id: string) => void;
}

/** Provided by the Settings screen. Without it (a section drawn on its own, as in a test) every section is shown. */
export const SectionOrderContext = createContext<SectionOrder | null>(null);

/** How long a section that is still loading keeps the sections below it out of sight. */
export const PATIENCE_MS = 3000;

/** By where the sections are in the page, whatever order they were first drawn in. */
function inPageOrder(first: string, second: string): number {
  const a = document.getElementById(first);
  const b = document.getElementById(second);
  if (!a || !b) return 0;
  return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

/**
 * The order for one screen of sections: what to provide as `SectionOrderContext`, and whether any section is still
 * waiting to be drawn, for the skeleton that stands for them at the foot of the page.
 */
export function useSectionOrder(): { order: SectionOrder; waiting: boolean } {
  const loading = useRef(new Map<string, boolean>());
  const [, told] = useReducer((count: number) => count + 1, 0);
  const [drawn, setDrawn] = useState<{ shown: ReadonlySet<string>; waiting: boolean }>({ shown: new Set(), waiting: false });

  const report = useCallback((id: string, busy: boolean) => {
    if (loading.current.get(id) === busy) return;
    loading.current.set(id, busy);
    told();
  }, []);
  const leave = useCallback((id: string) => {
    if (loading.current.delete(id)) told();
  }, []);

  // Worked out here, after every section has spoken in the pass that has just been drawn, and before the browser
  // paints: a section that has filled in while something else inside it began to load has said both by now.
  useLayoutEffect(() => {
    setDrawn((before) => {
      const ids = [...loading.current.keys()].sort(inPageOrder);
      const shown = new Set(before.shown);
      for (const id of ids) {
        shown.add(id);
        if (loading.current.get(id)) break;
      }
      const waiting = ids.some((id) => !shown.has(id));
      return shown.size === before.shown.size && waiting === before.waiting ? before : { shown, waiting };
    });
  });

  const order = useMemo(() => ({ shown: drawn.shown, report, leave }), [drawn.shown, report, leave]);
  return { order, waiting: drawn.waiting };
}
