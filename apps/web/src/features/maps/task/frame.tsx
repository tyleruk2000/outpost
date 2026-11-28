/**
 * The frame every task on a phone is shown in (docs/development/maps-redesign.md, "The model"):
 * a bar of its own across the top in the spine's colour with the way out on its leading edge,
 * the map, and a sheet of its own at the foot. The Maps screen gives the frame two things: the
 * place at the top of the screen where a task's bar goes, and a way to be told how tall the
 * task's sheet is, so that the map keeps what it shows clear of it. A task's bar and sheet are
 * then drawn by the task itself, wherever it is mounted.
 */
import { createContext, type ReactNode, useContext, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

export interface TaskFrame {
  /** Where the bar of the task in hand goes: across the top of the screen. Null until the screen has laid it out. */
  bar: HTMLElement | null;
  /** Told the height of the task's sheet whenever it changes. */
  onHeight: (height: number) => void;
}

const TaskFrameContext = createContext<TaskFrame | null>(null);
export const TaskFrameProvider = TaskFrameContext.Provider;

/** The bar's header, put at the top of the screen; where there is no frame (a test of the bar alone), where it is. */
export function TaskBarShell({ children }: { children: ReactNode }) {
  const frame = useContext(TaskFrameContext);
  const header = (
    <header
      data-task-bar=""
      className="shrink-0 bg-spine pr-[max(0.5rem,env(safe-area-inset-right))] pl-[max(0.25rem,env(safe-area-inset-left))] text-spine-ink"
    >
      {children}
    </header>
  );
  if (!frame) return header;
  return frame.bar ? createPortal(header, frame.bar) : null;
}

/**
 * The sheet of the task in hand, across the foot of the map: as tall as what it holds, up to `max-h-[70%]`, or
 * the whole room under the bar while `full`. Its height is told to the frame and published as `--sheet-height` on
 * the map's area, so that the map's buttons, the readout and messages stand above it.
 */
export function TaskSheet({
  label,
  full = false,
  onHeight,
  className,
  children,
}: {
  /** What the sheet is, for a screen reader moving between regions. */
  label: string;
  full?: boolean;
  /** Told the height as well as the frame is: where the task fits something into what the sheet leaves clear. */
  onHeight?: (height: number) => void;
  className?: string;
  children: ReactNode;
}) {
  const sheet = useRef<HTMLElement>(null);
  const frame = useContext(TaskFrameContext);
  const latest = useRef({ frame, onHeight });
  latest.current = { frame, onHeight };
  useLayoutEffect(() => {
    const element = sheet.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const area = element.parentElement;
    const report = () => {
      const height = Math.round(element.getBoundingClientRect().height);
      latest.current.frame?.onHeight(height);
      latest.current.onHeight?.(height);
      // What floats over the map (its buttons, the readout) stands above the sheet, and messages above that.
      area?.style.setProperty("--sheet-height", `${height}px`);
      document.documentElement.style.setProperty("--sheet-toast-lift", `${height}px`);
    };
    report();
    // Told on the next frame: what it moves (the map's buttons, the readout) is watched by observers of its own.
    let frameId = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(report);
    });
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frameId);
      observer.disconnect();
      latest.current.frame?.onHeight(0);
      area?.style.removeProperty("--sheet-height");
      document.documentElement.style.removeProperty("--sheet-toast-lift");
    };
  }, []);

  return (
    <section
      ref={sheet}
      aria-label={label}
      data-full={full ? "" : undefined}
      data-task-sheet=""
      className={cn(
        "absolute inset-x-0 bottom-0 z-20 flex flex-col border-t border-border bg-page",
        full ? "top-0" : "max-h-[70%] rounded-t-[14px] shadow-float",
        className,
      )}
    >
      {children}
    </section>
  );
}

/** The room round what a task's sheet says, clear of the home indicator. */
export const sheetPad = "px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]";
