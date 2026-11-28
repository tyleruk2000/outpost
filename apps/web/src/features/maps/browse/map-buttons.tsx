/**
 * The buttons over the map on a phone while browsing: Layers at the end of the search bar, and
 * under the bar at the right Where I am, North up (only when the map is turned) and Tools, where
 * the column of icons and its More were. Each says what it is in words or has a tooltip.
 */
import { Layers, Wrench } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { type MapTool, ToolButton } from "../map-chrome";
import { ControlGroup, mapSurface, namedMapButton } from "../ui";

/**
 * Layers, at the trailing edge of the search bar and outside its field, as tall as the field: its icon and its name.
 * Below 360 px wide the word gives its room to the field; the name stays for a screen reader.
 */
export function LayersButton({ onPress, className }: { onPress: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onPress}
      className={cn(
        mapSurface,
        "pointer-events-auto flex h-[46px] min-w-[46px] shrink-0 items-center justify-center gap-1.5 px-3 text-small font-semibold text-ink max-[359.98px]:px-0",
        "hover:bg-surface-strong focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
        className,
      )}
    >
      <Layers aria-hidden className="size-5 shrink-0" />
      <span className="max-[359.98px]:sr-only">Layers</span>
    </button>
  );
}

/**
 * How the buttons under the search bar stand in the room there is: one under the other; in a row; in a row with Tools
 * as its icon alone (its name kept for a screen reader); and, where not even that fits, Tools alone, with Where I am
 * and North up stepped aside. Tools never steps aside: it is the only way to the tools.
 */
export type ButtonsFit = "column" | "row" | "compact" | "tools";

/**
 * The fit for `room` px of height, given the heights of the column and of the named Tools button. During a task (Tools
 * put away) Where I am and North up stay whatever the room, in a row: they are all that is left on the map.
 */
export function buttonsFit(room: number, column: number, named: number, task = false): ButtonsFit {
  if (room + 0.5 >= column) return "column";
  if (task || room + 0.5 >= Math.max(44, named)) return "row";
  if (room + 0.5 >= 44) return "compact";
  return "tools";
}

/**
 * Under the search bar at the right: Where I am, North up while the map is turned, and Tools with its name under its
 * icon. While a task is in hand (Directions) Tools goes: what is not the task is put away.
 */
export function PhoneMapButtons({ tools, onTools, task = false }: { tools: MapTool[]; onTools: () => void; task?: boolean }) {
  const view = ["locate", "north"].flatMap((id) => tools.filter((tool) => tool.id === id));
  const area = useRef<HTMLDivElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const toolsButton = useRef<HTMLButtonElement>(null);
  const [fit, setFit] = useState<ButtonsFit>("column");
  // The natural heights, measured while the buttons stand as a column with Tools named.
  const natural = useRef({ column: 0, named: 52 });
  const current = useRef(fit);
  current.current = fit;
  useLayoutEffect(() => {
    const element = area.current;
    const buttons = group.current;
    // Not laid out (a test without a browser): a column.
    if (!element || !buttons || element.offsetParent === null || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (current.current === "column") {
        natural.current.column = buttons.offsetHeight;
        if (toolsButton.current) natural.current.named = toolsButton.current.offsetHeight;
      }
      setFit(buttonsFit(element.clientHeight, natural.current.column, task ? 0 : natural.current.named, task));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(buttons);
    return () => observer.disconnect();
  }, [task]);
  const row = fit !== "column";
  return (
    <div ref={area} className="flex min-h-0 flex-1 flex-col items-end">
      <div ref={group} data-fit={fit} className={cn("flex shrink-0 gap-[8px]", row ? "flex-row items-start" : "flex-col items-end")}>
        {view.length > 0 && fit !== "tools" ? (
          <ControlGroup className={cn("pointer-events-auto shrink-0", row && "flex-row divide-x divide-y-0")}>
            {view.map((tool) => (
              <ToolButton key={tool.id} tool={tool} />
            ))}
          </ControlGroup>
        ) : null}
        {task ? null : (
          <button
            ref={toolsButton}
            type="button"
            // Where the keyboard goes back to when a task taken up from the Tools sheet is put away (task/use-task-focus.ts).
            data-map-tools=""
            onClick={onTools}
            className={cn(namedMapButton, (fit === "compact" || fit === "tools") && "min-h-[44px] size-[44px]")}
          >
            <Wrench aria-hidden className="size-5" />
            <span className={cn((fit === "compact" || fit === "tools") && "sr-only")}>Tools</span>
          </button>
        )}
      </div>
    </div>
  );
}
