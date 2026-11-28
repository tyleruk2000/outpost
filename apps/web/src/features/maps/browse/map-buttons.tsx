/**
 * The buttons over the map on a phone while browsing: Layers at the end of the search bar, and
 * under the bar at the right Where I am, North up (only when the map is turned) and Tools, where
 * the column of icons and its More were. Each says what it is in words or has a tooltip.
 */
import { Layers, Wrench } from "lucide-react";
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
 * Under the search bar at the right: Where I am, North up while the map is turned, and Tools with its name under its
 * icon. While a task is in hand (Directions) Tools goes: what is not the task is put away.
 */
export function PhoneMapButtons({ tools, onTools, task = false }: { tools: MapTool[]; onTools: () => void; task?: boolean }) {
  const view = ["locate", "north"].flatMap((id) => tools.filter((tool) => tool.id === id));
  return (
    <div className="flex shrink-0 flex-col items-end gap-[8px]">
      {view.length > 0 ? (
        <ControlGroup className="pointer-events-auto shrink-0">
          {view.map((tool) => (
            <ToolButton key={tool.id} tool={tool} />
          ))}
        </ControlGroup>
      ) : null}
      {task ? null : (
        <button type="button" onClick={onTools} className={namedMapButton}>
          <Wrench aria-hidden className="size-5" />
          <span>Tools</span>
        </button>
      )}
    </div>
  );
}
