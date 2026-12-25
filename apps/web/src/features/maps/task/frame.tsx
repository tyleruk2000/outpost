/**
 * The frame every task on a phone is shown in (docs/development/maps-redesign.md, "The model"):
 * a bar of its own across the top in the spine's colour with the way out on its leading edge,
 * the map, and a sheet of its own at the foot. The Maps screen gives the frame two things: the
 * place at the top of the screen where a task's bar goes, and a way to be told how tall the
 * task's sheet is, so that the map keeps what it shows clear of it. A task's bar and sheet are
 * then drawn by the task itself, wherever it is mounted.
 */
import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { useTypingFit } from "../side-panel";

export interface TaskFrame {
  /** Where the bar of the task in hand goes: across the top of the screen. Null until the screen has laid it out. */
  bar: HTMLElement | null;
  /** Told the height of the task's sheet whenever it changes, and whether it has the whole room under the bar. */
  onHeight: (height: number, full: boolean) => void;
}

const TaskFrameContext = createContext<TaskFrame | null>(null);
export const TaskFrameProvider = TaskFrameContext.Provider;

/** The bar's header, put at the top of the screen; where there is no frame (a test of the bar alone), where it is. */
export function TaskBarShell({ children, className }: { children: ReactNode; className?: string }) {
  const frame = useContext(TaskFrameContext);
  const header = (
    <header
      data-task-bar=""
      className={cn(
        "shrink-0 bg-spine pr-[max(0.5rem,env(safe-area-inset-right))] pl-[max(0.25rem,env(safe-area-inset-left))] text-spine-ink",
        className,
      )}
    >
      {children}
    </header>
  );
  if (!frame) return header;
  return frame.bar ? createPortal(header, frame.bar) : null;
}

/**
 * The sheet of the task in hand, across the foot of the map: as tall as what it holds, up to seven tenths of the
 * map (`low`: under half, for a task that puts a point at the cross, which must stay in the clear), or
 * the whole room under the bar while `full`. Its height is told to the frame and published as `--sheet-height` on
 * the map's area, so that the map's buttons, the readout and messages stand above it.
 */
export function TaskSheet({
  label,
  full = false,
  low = false,
  raised,
  onRaise,
  onHeight,
  className,
  children,
}: {
  /** What the sheet is, for a screen reader moving between regions. */
  label: string;
  full?: boolean;
  /** Kept under half the map's height: the cross at the centre of what is left stays clear of the credits over it. */
  low?: boolean;
  /** A sheet that can be raised to the whole room by its handle, and lowered again: raised now. */
  raised?: boolean;
  onRaise?: (raised: boolean) => void;
  /** Told the height as well as the frame is: where the task fits something into what the sheet leaves clear. */
  onHeight?: (height: number) => void;
  className?: string;
  children: ReactNode;
}) {
  const sheet = useRef<HTMLElement>(null);
  const frame = useContext(TaskFrameContext);
  const whole = full || raised === true;
  const latest = useRef({ frame, onHeight, full: whole });
  latest.current = { frame, onHeight, full: whole };
  // With the keyboard up for a field in the sheet (Safari on an iPhone), the sheet stands on the keyboard and takes what
  // is left above it, as the Maps list does (side-panel.tsx), and the field is scrolled into that.
  const typing = useTypingFit(sheet);
  const keyboard = typing && typing.inset > 0 ? typing : null;
  useEffect(() => {
    if (!keyboard) return;
    const timer = window.setTimeout(() => {
      const field = document.activeElement;
      if (field instanceof HTMLElement && sheet.current?.contains(field)) field.scrollIntoView?.({ block: "nearest" });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [keyboard]);
  useLayoutEffect(() => {
    const element = sheet.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const area = element.parentElement;
    /** What floats over the map (its buttons, the readout, the credits) stands above the sheet, and messages above that. */
    let placed = -1;
    const place = () => {
      const height = Math.round(element.getBoundingClientRect().height);
      if (height !== placed) {
        placed = height;
        area?.style.setProperty("--sheet-height", `${height}px`);
        document.documentElement.style.setProperty("--sheet-toast-lift", `${height}px`);
      }
      return height;
    };
    const report = () => {
      const height = place();
      latest.current.frame?.onHeight(height, latest.current.full);
      latest.current.onHeight?.(height);
    };
    report();
    // Told on the next frame: what it moves (the map's buttons, the readout) is watched by observers of its own.
    let frameId = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(report);
    });
    observer.observe(element);
    // What the sheet holds changing (a route's name field opening under Rename) moves the furniture before the change is
    // drawn, not on the frame after: until then the credits and the readout lay over the sheet's first lines. Changes
    // are told before the page is laid out and drawn, so what this moves is measured with the rest, as it would be had
    // the sheet been that height all along.
    const changes = new MutationObserver(place);
    changes.observe(element, { childList: true, subtree: true, characterData: true, attributes: true });
    return () => {
      cancelAnimationFrame(frameId);
      changes.disconnect();
      observer.disconnect();
      latest.current.frame?.onHeight(0, false);
      area?.style.removeProperty("--sheet-height");
      document.documentElement.style.removeProperty("--sheet-toast-lift");
    };
  }, []);
  // Raised to the whole room or lowered again: told at once, as the map's furniture is put away under a full sheet.
  useLayoutEffect(() => {
    const element = sheet.current;
    if (element) latest.current.frame?.onHeight(Math.round(element.getBoundingClientRect().height), whole);
  }, [whole]);

  return (
    <section
      ref={sheet}
      aria-label={label}
      data-full={whole ? "" : undefined}
      data-task-sheet=""
      style={keyboard ? { bottom: keyboard.inset, top: "auto", maxHeight: keyboard.height } : undefined}
      className={cn(
        "absolute inset-x-0 bottom-0 z-20 flex flex-col border-t border-border bg-page",
        whole ? "top-0" : cn(low ? "max-h-[45%]" : "max-h-[70%]", "rounded-t-[14px] shadow-float"),
        // Under a handle, what follows starts at the handle's lower half, not 12 px further down: the sheet no taller for it.
        onRaise && "[&>button+*]:pt-0",
        className,
      )}
    >
      {onRaise ? (
        <button
          type="button"
          onClick={() => onRaise(!raised)}
          aria-label={`Panel height: ${raised ? "full" : "half"}. Press to ${raised ? "lower" : "raise"} it`}
          // A 44 px target (rule 5), standing over nothing the sheet holds: laid over the top of the form, it took the
          // presses meant for what scrolled under it.
          className="grid min-h-11 w-full shrink-0 place-items-center focus-visible:-outline-offset-2"
        >
          <span aria-hidden className="h-1 w-10 rounded-full bg-border-strong" />
        </button>
      ) : null}
      {children}
    </section>
  );
}

/** One of a task's actions in a row under what it says: 52 px tall, its icon over its word, the words kept at any width. */
export const taskAction = "h-auto min-h-13 flex-col gap-0.5 px-1 py-1.5 text-micro [&_svg]:size-5";

/** The room round what a task's sheet says, clear of the home indicator. */
export const sheetPad = "px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]";
