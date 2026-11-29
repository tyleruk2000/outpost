/**
 * Line of sight, as a task on a phone: the two ends are rows in the bar, as Directions' are
 * (pressing one chooses it again on the map), with the swap beside them; the sheet is the answer
 * and the path from the side, then the distance, the antennas and the band. While an end is
 * chosen the sheet is low and says what a press does, with the point under the cross a press
 * away. A wide screen keeps its panel and card (sight-panel.tsx, sight-card.tsx).
 */
import { ArrowUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useBackLayer } from "../back/use-back";
import { pressWord } from "../lib/press";
import type { MapEngine } from "../map/engine";
import { sheetPad, TaskBarShell, TaskSheet } from "../task/frame";
import { BarClose, barButton } from "../task/task-bar";
import { locatorOf } from "./locator";
import { SightAnswer, SightDistance, SightSettingsFields } from "./sight-panel";
import type { Sight, SightEndName } from "./use-sight";

const LETTER: Record<SightEndName, "A" | "B"> = { from: "A", to: "B" };

export function SightBar({ sight, onClose }: { sight: Sight; onClose: () => void }) {
  useBackLayer("task:sight", onClose);
  const row = (which: SightEndName) => {
    const end = sight[which];
    const letter = LETTER[which];
    const choosing = sight.picking === which;
    const words = choosing ? "Choosing" : end ? (end.name ?? locatorOf(end.position)) : "Not chosen";
    return (
      <button
        type="button"
        onClick={() => sight.pick(which)}
        aria-label={`Point ${letter}: ${words}. ${end ? "Move" : "Choose"}`}
        aria-current={choosing ? "true" : undefined}
        className={cn(
          "flex min-h-11 w-full min-w-0 items-center gap-2.5 px-3 text-left hover:bg-spine-active focus-visible:-outline-offset-2 focus-visible:outline-spine-ink",
          choosing && "bg-spine-active",
        )}
      >
        {/* The same lettered dot as marks this end on the map. */}
        <span
          aria-hidden
          className="grid size-5 shrink-0 place-content-center rounded-full bg-spine-ink text-micro font-semibold text-spine"
        >
          {letter}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 py-1.5 text-body break-words",
            end && !choosing ? "font-semibold text-spine-ink" : "text-spine-ink-muted",
          )}
        >
          {words}
        </span>
      </button>
    );
  };
  return (
    <TaskBarShell>
      <div className="flex items-center gap-1 pt-2 pb-2">
        <BarClose label="Stop checking line of sight" onClose={onClose} />
        <div className="min-w-0 flex-1">
          <h2 className="sr-only">Line of sight</h2>
          <div className="divide-y divide-spine-border overflow-hidden rounded-control bg-spine-raised">
            {row("from")}
            {row("to")}
          </div>
        </div>
        <button
          type="button"
          aria-label="Swap A and B"
          onClick={sight.swap}
          disabled={!sight.from || !sight.to}
          className={cn(barButton, "disabled:opacity-50")}
        >
          <ArrowUpDown aria-hidden className="size-5" strokeWidth={1.8} />
        </button>
      </div>
    </TaskBarShell>
  );
}

export function SightSheet({
  sight,
  engine,
  onOpenOffline,
}: {
  sight: Sight;
  engine: MapEngine | null;
  /** Where terrain is downloaded, when the answer needs it. */
  onOpenOffline: () => void;
}) {
  const { picking } = sight;
  if (picking) {
    const letter = LETTER[picking];
    return (
      <TaskSheet label="Line of sight" low>
        <div className={cn("scroll-quiet grid min-h-0 gap-3 overflow-y-auto", sheetPad)}>
          {/* What is pressed first, what explains it after: in a short sheet the last is what scrolls. */}
          {engine ? (
            <Button variant="primary" size="lg" onClick={() => sight.place({ position: engine.getCenter() })}>
              Use this point as {letter}
            </Button>
          ) : null}
          {sight.from && sight.to ? (
            <Button variant="ghost" onClick={sight.keep}>
              Keep {letter} where it was
            </Button>
          ) : null}
          <p className="text-small text-ink-muted" aria-live="polite">
            {picking === "from" ? "Point A is the first antenna" : "Point B is the other antenna"}. Move the map until the cross is on it,
            or {pressWord(true)} the map there; a saved place puts the point exactly on it.
          </p>
        </div>
      </TaskSheet>
    );
  }
  return (
    <TaskSheet label="Line of sight" low>
      {/* The answer first, then what it was worked out for: the sheet scrolls, and its first lines are what is read. */}
      <div className={cn("scroll-quiet grid min-h-0 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-y-auto", sheetPad)}>
        <SightAnswer sight={sight} engine={engine} onOpenOffline={onOpenOffline} />
        <dl className="border-t border-border">
          <SightDistance sight={sight} />
        </dl>
        <SightSettingsFields sight={sight} />
        <Button variant="ghost" onClick={sight.restart} className="justify-self-start">
          Start again
        </Button>
      </div>
    </TaskSheet>
  );
}
