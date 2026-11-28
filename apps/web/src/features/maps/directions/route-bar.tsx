/**
 * The bar at the top of the screen while Directions is in hand on a phone, in the spine's
 * colour where the app's top bar would be: what is being done, and the only place a point is
 * changed. The two ends (each opens the picker for that point), the swap, and the ways of
 * travelling where the streets service is installed. One line while the steps are read, and
 * a title of its own while a point is chosen on the map or the stops and options are open.
 */
import { ArrowUpDown, Circle, MapPin } from "lucide-react";
import { cn } from "@/lib/utils";
import { ROUTE_MODES } from "../road-route/street-words";
import { TaskBarShell } from "../task/frame";
import { BarClose, barAction, barButton, TaskBar as TitleBar } from "../task/task-bar";
import type { Directions } from "./use-directions";
import { endsTitle, pointLabel } from "./words";

const MODE_WORDS = { drive: "Drive", "drive-door": "Door to door", walk: "Walk", cycle: "Cycle" } as const;

export function DirectionsBar({ directions }: { directions: Directions }) {
  const { points, view, choosing } = directions;
  const count = points.length;

  if (choosing) {
    const role = choosing.adding ? "stop" : choosing.index === 0 ? "start" : choosing.index === count - 1 ? "end" : "stop";
    return (
      <TitleBar
        title={`Choose the ${role}`}
        detail="Move the map until the cross is on it"
        closeLabel="Stop choosing on the map"
        onClose={directions.stopChoosing}
      />
    );
  }

  if (view === "options") {
    return (
      <TitleBar
        title="Stops and options"
        closeLabel="Close stops and options"
        onClose={() => directions.setView("route")}
        end={
          <button type="button" onClick={() => directions.setView("route")} className={barAction}>
            Done
          </button>
        }
      />
    );
  }

  const swap = (
    <button type="button" aria-label="Swap the start and the end" onClick={directions.swap} className={barButton}>
      <ArrowUpDown aria-hidden className="size-5" strokeWidth={1.8} />
    </button>
  );

  if (view === "steps" || view === "print") {
    return (
      <TitleBar
        title={endsTitle(points)}
        detail={`${MODE_WORDS[directions.mode]} · ${directions.units === "miles" ? "miles" : "kilometres"}`}
        closeLabel="End directions"
        onClose={directions.close}
        end={swap}
      />
    );
  }

  const stops = count - 2;
  const pointRow = (index: number) => {
    const point = points[index];
    const label = pointLabel(index, count);
    return (
      <button
        type="button"
        onClick={() => directions.openPicker({ index, adding: false })}
        aria-label={`${label}: ${point ? point.name : "not chosen"}. Change`}
        className="flex min-h-11 w-full min-w-0 items-center gap-[8px] px-[10px] py-1 text-left hover:bg-spine-active focus-visible:-outline-offset-2 focus-visible:outline-spine-ink"
      >
        {index === 0 ? (
          <Circle aria-hidden className="size-3.5 shrink-0 text-spine-ink-muted" strokeWidth={2.4} />
        ) : (
          <MapPin aria-hidden className="size-4 shrink-0 text-spine-ink-muted" />
        )}
        {/* Two lines before an ellipsis: at large text a name is read, not cut to its first letters. */}
        <span
          className={cn(
            "line-clamp-2 min-w-0 flex-1 text-body hyphens-auto break-words",
            point ? "font-semibold text-spine-ink" : "text-spine-ink-muted",
          )}
        >
          {point ? point.name : index === 0 ? "Where from?" : "Where to?"}
        </span>
      </button>
    );
  };

  return (
    <TaskBarShell>
      <div className="flex items-center gap-[4px] pt-2 pb-1.5">
        <BarClose label="End directions" onClose={directions.close} />
        <div className="min-w-0 flex-1 divide-y divide-spine-border overflow-hidden rounded-control bg-spine-raised">
          {pointRow(0)}
          {stops > 0 ? (
            <button
              type="button"
              onClick={() => directions.setView("options")}
              className="flex min-h-11 w-full items-center gap-2.5 px-3 text-left text-small text-spine-ink-muted hover:bg-spine-active focus-visible:-outline-offset-2 focus-visible:outline-spine-ink"
            >
              <span aria-hidden className="size-4 shrink-0" />
              {stops === 1 ? `Via ${points[1]?.name ?? "a stop"}` : `${stops} stops`}
            </button>
          ) : null}
          {pointRow(count - 1)}
        </div>
        {swap}
      </div>
      {directions.streetsInstalled ? (
        // The ways of travelling scroll sideways inside the bar at large text, rather than taking a second row.
        <div role="radiogroup" aria-label="Way of travelling" className="scroll-quiet flex gap-1.5 overflow-x-auto px-2 pb-2">
          {ROUTE_MODES.map((option) => {
            const on = option.value === directions.mode;
            return (
              // biome-ignore lint/a11y/useSemanticElements: a row of chips, each a radio, as the bar's design asks
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => directions.setMode(option.value)}
                className={cn(
                  "min-h-11 shrink-0 rounded-full px-4 text-small font-medium whitespace-nowrap focus-visible:outline-spine-ink",
                  on ? "bg-spine-ink text-spine" : "border border-spine-border text-spine-ink hover:bg-spine-active",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </TaskBarShell>
  );
}
