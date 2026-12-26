/**
 * The panel beside the map (wide screens), with Directions at its head and the Maps list under
 * it, and the sheet over the map's lower edge (phones), which holds the Maps list and the pages
 * it leads to (browse/maps-list.tsx). On an iPad held upright the sheet is at the leading edge.
 */
import { PanelLeftClose } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/misc";
import { markSettled } from "@/lib/settled-mark";
import { cn } from "@/lib/utils";

/** What a `?tab=` link names, and what was kept as the panel's tab before the Maps list (browse/sheet-page.ts). */
export const PANEL_TABS = ["places", "routes", "layers", "offline", "sun"] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

/**
 * After a press or a choice that takes away what had the keyboard (a row of a list, a search result, a button that hides
 * its own panel), the keyboard goes to what takes its place once that is drawn, found by `find`: otherwise it fell to the
 * page, and Tab started again at the top of the app (WCAG 2.4.3). Nothing is moved if something else has the keyboard
 * meanwhile (a dialog that asks first, a field that took it as it opened). What had it as this was called is waited out
 * while it is still drawn (a render that lands a frame or two late), and keeps the keyboard if it stays.
 */
export function focusWhenDrawn(find: () => HTMLElement | null, frames = 30): void {
  const from = document.activeElement;
  let left = frames;
  const step = () => {
    const held = document.activeElement;
    const waiting = held !== null && held === from && held !== document.body && held.isConnected;
    if (!waiting && held && held !== document.body && held.isConnected) return;
    const target = waiting ? null : find();
    if (target) return target.focus();
    left -= 1;
    if (left > 0) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** In the wide panel, the way back of what fills it (a saved place's form, a route's page): see `focusWhenDrawn`. */
export const panelBack = () => document.querySelector<HTMLElement>("[data-maps-panel] [data-panel-back]");

export function DesktopPanel({ onCollapse, children, ref }: { onCollapse: () => void; children: ReactNode; ref?: Ref<HTMLElement> }) {
  return (
    <aside
      ref={ref}
      data-maps-panel=""
      aria-label="Directions, places and routes"
      className="flex w-[22rem] shrink-0 flex-col border-r border-border bg-page"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 pr-2 pl-4">
        <h1 className="font-title text-heading text-ink">Maps</h1>
        {/* The screen under Maps, linked from its own content as every parent screen does. */}
        <Link
          to="/maps/data"
          className="ml-auto inline-flex min-h-8 items-center rounded-control px-1 text-small text-primary underline decoration-1 underline-offset-2 hover:decoration-2"
        >
          Offline maps
        </Link>
        <Tooltip label="Hide this panel" side="bottom">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Hide this panel"
            data-panel-toggle=""
            onClick={(event) => {
              onCollapse();
              // From the keyboard (a click with no pointer behind it): a press of the mouse leaves the keyboard where the
              // browser puts it, rather than opening the other button's tooltip under the pointer's nose.
              if (event.detail === 0) focusWhenDrawn(() => document.querySelector<HTMLElement>("[data-panel-toggle]"));
            }}
          >
            <PanelLeftClose />
          </Button>
        </Tooltip>
      </div>
      {/* Directions, then the Maps list: the two scroll as one where a route's steps are long. */}
      <div className="scroll-quiet flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
    </aside>
  );
}

export const DETENTS = ["peek", "half", "full"] as const;
export type Detent = (typeof DETENTS)[number];

/**
 * Height of the handle and the tab row at the usual text size: what stays on screen when
 * the sheet is lowered. The sheet measures the two itself (`usePeekHeight`), because with
 * larger text, or the row on two lines, they are taller than this.
 */
export const PEEK_HEIGHT = 82;

/** The sheet's height at each resting position, for a map area of the given height. `peek` is the lowered height when it has been measured. */
export function detentHeight(detent: Detent, areaHeight: number, peek = PEEK_HEIGHT): number {
  if (detent === "peek") return peek;
  if (detent === "half") return Math.max(peek, Math.round(areaHeight * 0.5));
  // Full leaves the search box showing, so the way back to the map is never hidden.
  return Math.max(peek, areaHeight - 68);
}

export function nearestDetent(height: number, areaHeight: number, peek = PEEK_HEIGHT): Detent {
  let best: Detent = "peek";
  for (const detent of DETENTS) {
    if (Math.abs(detentHeight(detent, areaHeight, peek) - height) < Math.abs(detentHeight(best, areaHeight, peek) - height)) best = detent;
  }
  return best;
}

/** Faster than this (px per ms), a finger let go of the handle is a flick: the sheet goes one height its way. */
export const FLICK_SPEED = 0.5;

/**
 * Where the sheet comes to rest when the handle is let go: the nearest height, unless the finger was flicked, which takes
 * it one height on from where the drag began, in the flick's direction (`speed` in px per ms, upwards positive). A short
 * quick flick up had sprung back down, as only where the finger stopped was looked at (outpost-du3e).
 */
export function releasedDetent(from: Detent, height: number, areaHeight: number, peek: number, speed: number): Detent {
  if (Math.abs(speed) < FLICK_SPEED) return nearestDetent(height, areaHeight, peek);
  const at = DETENTS.indexOf(from);
  return DETENTS[Math.max(0, Math.min(DETENTS.length - 1, at + (speed > 0 ? 1 : -1)))]!;
}

/**
 * What of the map area the browser is showing just now, where the phone's keyboard is up:
 * iOS leaves the page its full height and lays the keyboard over its foot, so a sheet held
 * to the foot of the map area had its fields under the keyboard. `inset` is how much of the
 * area's foot is covered; `height` how much of the area is still to be seen. With no
 * keyboard (or no `visualViewport`) the whole area.
 */
export function keyboardFit(
  area: { top: number; bottom: number },
  viewport: { offsetTop: number; height: number } | null,
): { inset: number; height: number } {
  const whole = { inset: 0, height: Math.max(0, area.bottom - area.top) };
  if (!viewport) return whole;
  const bottom = Math.min(area.bottom, viewport.offsetTop + viewport.height);
  const top = Math.max(area.top, viewport.offsetTop);
  const inset = Math.max(0, Math.round(area.bottom - bottom));
  // A pixel or two is the browser rounding, not a keyboard.
  if (inset < 2) return whole;
  return { inset, height: Math.max(0, Math.round(bottom - top)) };
}

/** Below this much room to show, a sheet being typed in takes all of it, over the search box too. */
export const SHORT_ROOM = 440;

/**
 * The sheet's height while a field in it is being typed in, or null for its height at rest. With the keyboard up the
 * sheet stands on it and takes what is left above (`keyboardFit`); where that is little (a phone's keyboard leaves
 * about 300 px), it takes all of it, the search box over the map too: the form's own first line leads back, and the
 * field and its suggestions are what is wanted. Lowered, it stays lowered.
 */
export function typingHeight(detent: Detent, typing: { inset: number; height: number } | null, peek = PEEK_HEIGHT): number | null {
  if (!typing || detent === "peek") return null;
  if (typing.height < SHORT_ROOM) return typing.height;
  return typing.inset > 0 ? detentHeight("full", typing.height, peek) : null;
}

/**
 * `keyboardFit` for the map area the sheet sits in, while a field in the sheet has focus (the keyboard up for the
 * search box over the map leaves the sheet as it is); followed as the keyboard comes and goes and the page is panned
 * under it.
 */
export function useTypingFit(sheet: RefObject<HTMLElement | null>): { inset: number; height: number } | null {
  const [fit, setFit] = useState<{ inset: number; height: number } | null>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const element = sheet.current;
        const box = element?.parentElement?.getBoundingClientRect();
        if (!element || !box) return;
        const field = document.activeElement;
        const typing =
          element.contains(field) &&
          (field instanceof HTMLTextAreaElement ||
            (field instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "range"].includes(field.type)));
        // The box is in the page's own coordinates, as the visual viewport's offset is.
        const next = keyboardFit(box, viewport ? { offsetTop: viewport.offsetTop, height: viewport.height } : null);
        setFit((current) => (!typing ? null : current?.inset === next.inset && current.height === next.height ? current : next));
      });
    };
    measure();
    viewport?.addEventListener("resize", measure);
    viewport?.addEventListener("scroll", measure);
    window.addEventListener("resize", measure);
    document.addEventListener("focusin", measure);
    document.addEventListener("focusout", measure);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", measure);
      viewport?.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      document.removeEventListener("focusin", measure);
      document.removeEventListener("focusout", measure);
    };
  }, [sheet]);
  return fit;
}

/**
 * How tall the lowered sheet has to be to show its handle and the whole row of tab names,
 * measured from the page: the names are the only way into the panel, so none of them may
 * end up below the edge of the sheet whatever size the text is.
 */
function usePeekHeight(sheet: RefObject<HTMLElement | null>, first: string): number {
  const [peek, setPeek] = useState(PEEK_HEIGHT);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `first` is here so that a new first line is found and measured
  useLayoutEffect(() => {
    const element = sheet.current;
    // The row of tab names, or the first line of a tool or form that has taken the sheet over (its title and its way
    // back): the first of them that is on show.
    const tabs = [...(element?.querySelectorAll<HTMLElement>('[data-sheet-peek], [role="tablist"]') ?? [])].find(
      (each) => each.getClientRects().length > 0,
    );
    if (!element || !tabs || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      // From the top of the sheet to the foot of the row, whatever height the sheet itself has just now.
      const needed = Math.ceil(tabs.getBoundingClientRect().bottom - element.getBoundingClientRect().top);
      if (needed > 0) setPeek(needed);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(tabs);
    return () => observer.disconnect();
  }, [sheet, first]);
  return peek;
}

/**
 * The phone layout's panel: a sheet with a handle that rests at three heights. It can
 * be dragged, tapped (which steps to the next height) or moved with the arrow keys.
 * Its height is published as `--sheet-height` on the map area, so what floats over the
 * map can stay clear of it.
 */
export function MobileSheet({
  detent,
  onDetentChange,
  onPeekHeight,
  first = "tabs",
  hidden = false,
  action,
  children,
}: {
  /** The one action of the lowered sheet, at the right of its handle under the thumb: Directions. */
  action?: ReactNode;
  detent: Detent;
  onDetentChange: (detent: Detent) => void;
  /** Told how tall the lowered sheet is, once that has been measured. */
  onPeekHeight?: (height: number) => void;
  /** What the sheet's first line is just now (the tabs, or a tool's name): when it changes, the lowered height is measured again. */
  first?: string;
  /** Out of sight while a card of what is in hand has its place (map-furniture.tsx); its height and state are kept for its return. */
  hidden?: boolean;
  children: ReactNode;
}) {
  const sheet = useRef<HTMLElement>(null);
  const peek = usePeekHeight(sheet, first);
  useEffect(() => onPeekHeight?.(peek), [peek, onPeekHeight]);
  const [areaHeight, setAreaHeight] = useState(600);
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  /** The drag in hand; `trail` is its last few points (y, time), for the speed it is let go at. */
  const drag = useRef<{ startY: number; startHeight: number; moved: boolean; trail: Array<{ y: number; t: number }> } | null>(null);

  useEffect(() => {
    const area = sheet.current?.parentElement;
    if (!area) return;
    const observer = new ResizeObserver(([entry]) => entry && setAreaHeight(entry.contentRect.height));
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  // Lowered, the sheet shows only its first line: what is below it is out of sight under the bottom bar, so it is
  // taken out of the Tab order and out of what a screen reader reads (WCAG 2.4.11), not left to be landed on unseen.
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = body.current;
    if (!root || detent !== "peek" || dragHeight !== null) return;
    // With an action beside the handle, that row is the first line (browsing on a phone: Nearest and Directions), and
    // the whole of what is under it is out of sight.
    if (action) {
      root.inert = true;
      return () => {
        root.inert = false;
      };
    }
    const line = [...root.querySelectorAll<HTMLElement>('[data-sheet-peek], [role="tablist"]')].find(
      (each) => each.getClientRects().length > 0,
    );
    if (!line) return;
    const put: HTMLElement[] = [];
    for (let node: HTMLElement = line; node !== root && node.parentElement; node = node.parentElement) {
      for (let next = node.nextElementSibling; next; next = next.nextElementSibling) {
        if (next instanceof HTMLElement && !next.inert) {
          next.inert = true;
          put.push(next);
        }
      }
    }
    return () => {
      for (const each of put) each.inert = false;
    };
  });

  // With the keyboard up for a field in the sheet, the sheet stands on the keyboard and takes what is left above it,
  // so the field being typed in is never under the keyboard (typingHeight).
  const typing = useTypingFit(sheet);
  const height = dragHeight ?? typingHeight(detent, typing, peek) ?? detentHeight(detent, areaHeight, peek);
  const lift = typing?.inset ?? 0;
  const keyboard = typing && typingHeight(detent, typing, peek) !== null ? typing : null;
  // Once the sheet has settled on the keyboard, the field being typed in is scrolled into what is left of it.
  useEffect(() => {
    if (!keyboard) return;
    const timer = window.setTimeout(() => {
      const field = document.activeElement;
      if (field instanceof HTMLElement && sheet.current?.contains(field)) field.scrollIntoView?.({ block: "nearest" });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [keyboard]);
  useLayoutEffect(() => {
    const area = sheet.current?.parentElement;
    area?.style.setProperty("--sheet-height", `${height}px`);
    // Messages (toasts) stand above the sheet rather than over its handle and first line.
    document.documentElement.style.setProperty("--sheet-toast-lift", `${hidden ? 0 : height + lift}px`);
    return () => {
      area?.style.removeProperty("--sheet-height");
      document.documentElement.style.removeProperty("--sheet-toast-lift");
    };
  }, [height, lift, hidden]);
  // `data-settled` once the slide to a new height has ended (lib/settled-mark.ts); never while a finger drags it.
  const dragging = dragHeight !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new height or showing again is what starts a slide to wait for
  useLayoutEffect(() => {
    const element = sheet.current;
    if (!element) return;
    if (dragging) {
      element.dataset.settled = "false";
      return;
    }
    return markSettled(element);
  }, [height, hidden, dragging]);

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      startY: event.clientY,
      startHeight: detentHeight(detent, areaHeight, peek),
      moved: false,
      trail: [{ y: event.clientY, t: performance.now() }],
    };
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const state = drag.current;
    if (!state) return;
    const delta = state.startY - event.clientY;
    if (Math.abs(delta) > 6) state.moved = true;
    const t = performance.now();
    // The last tenth of a second or so: the speed the finger had as it let go, not over the whole drag.
    state.trail = [...state.trail.filter((point) => t - point.t <= 120), { y: event.clientY, t }];
    if (state.moved) setDragHeight(Math.max(peek, Math.min(detentHeight("full", areaHeight, peek), state.startHeight + delta)));
  };
  const onPointerUp = () => {
    const state = drag.current;
    drag.current = null;
    if (!state) return;
    if (state.moved && dragHeight !== null) {
      const first = state.trail[0]!;
      const last = state.trail.at(-1)!;
      // Still for a moment before letting go is no flick.
      const speed = last.t > first.t && performance.now() - last.t < 100 ? (first.y - last.y) / (last.t - first.t) : 0;
      onDetentChange(releasedDetent(detent, dragHeight, areaHeight, peek, speed));
    }
    // A tap steps through the heights: up, up, then back down.
    else onDetentChange(DETENTS[(DETENTS.indexOf(detent) + 1) % DETENTS.length]!);
    setDragHeight(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = DETENTS.indexOf(detent);
    if (event.key === "ArrowUp" && index < DETENTS.length - 1) onDetentChange(DETENTS[index + 1]!);
    else if (event.key === "ArrowDown" && index > 0) onDetentChange(DETENTS[index - 1]!);
    else if (event.key === "Enter" || event.key === " ") onDetentChange(DETENTS[(index + 1) % DETENTS.length]!);
    else return;
    event.preventDefault();
  };

  return (
    <section
      ref={sheet}
      aria-label="Maps list"
      data-detent={detent}
      hidden={hidden}
      className={cn(
        "outpost-sheet absolute inset-x-0 bottom-0 z-20 flex flex-col rounded-t-[14px] border-t border-border bg-page shadow-float",
        dragHeight === null && "transition-[height] duration-(--duration-slow)",
      )}
      style={{ height, bottom: lift || undefined }}
    >
      {action ? (
        // Side by side, never one over the other: a finger meant for the handle cannot press the action. The action's
        // column gives way first: with large text its buttons go one under the other rather than past the screen's edge.
        <div data-sheet-peek className="grid shrink-0 grid-cols-[minmax(3rem,1fr)_minmax(0,auto)] items-start">
          <button
            type="button"
            aria-label={`Panel height: ${detent === "peek" ? "lowered" : detent === "half" ? "half" : "full"}. Drag, or press to change`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => {
              drag.current = null;
              setDragHeight(null);
            }}
            onKeyDown={onKeyDown}
            // 44 px to take hold of, 36 of them inside the sheet: the rest reaches up over the gap above it, so that
            // the handle and the first row of the sheet are never under the same finger.
            className={cn(
              "relative -mt-[8px] grid w-full shrink-0 touch-none rounded-t-[14px] pt-[8px] focus-visible:-outline-offset-4",
              // With an action beside it, the row is as tall as the action's 44 px; the handle takes the rest of the row and
              // its bar is drawn at the top of it, in the middle of the handle's own column: centred on the sheet, it was
              // under Nearest at 390 and 320 px, and the handle a blank area with nothing to say it was one (outpost-du3e).
              action ? "h-[56px] rounded-tr-none" : "h-[44px] place-content-center",
            )}
          >
            <span
              aria-hidden
              className={cn("h-1 w-10 rounded-full bg-border-strong", action && "absolute top-[14px] left-1/2 -translate-x-1/2")}
            />
          </button>
          <div className="flex min-w-0 justify-end pt-[4px] pr-3">{action}</div>
        </div>
      ) : (
        <button
          type="button"
          aria-label={`Panel height: ${detent === "peek" ? "lowered" : detent === "half" ? "half" : "full"}. Drag, or press to change`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            drag.current = null;
            setDragHeight(null);
          }}
          onKeyDown={onKeyDown}
          // 44 px to take hold of, 36 of them inside the sheet: the rest reaches up over the gap above it, so that
          // the handle and the first row of the sheet are never under the same finger.
          className={cn(
            "-mt-[8px] grid w-full shrink-0 touch-none rounded-t-[14px] pt-[8px] focus-visible:-outline-offset-4",
            // With an action beside it, the row is as tall as the action's 44 px; the handle takes the rest of the row and
            // its bar stays in the middle of the sheet, at the top.
            action ? "h-[56px] rounded-tr-none" : "h-[44px] place-content-center",
          )}
        >
          <span
            aria-hidden
            className={cn("h-1 w-10 rounded-full bg-border-strong", action && "absolute top-[6px] left-1/2 -translate-x-1/2")}
          />
        </button>
      )}
      <div ref={body} className="flex min-h-0 flex-1 flex-col">
        {children}
      </div>
    </section>
  );
}
