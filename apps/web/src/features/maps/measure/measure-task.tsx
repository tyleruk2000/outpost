/**
 * Measure, as a task on a phone: the bar says "Measure" and the running total; the sheet holds
 * what is done with the points (add the centre, undo, start again) and with the path once it has two
 * (save it as a route, check the line of sight between its ends). A wide screen keeps its card
 * (map-chrome.tsx `MeasureCard`).
 */
import { Crosshair, PenLine, RadioTower, RotateCcw, Undo2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { formatDistance, formatDistanceWithMiles, formatTrueBearing } from "@/lib/map/geo";
import { useBackLayer } from "../back/use-back";
import { pressWord } from "../lib/press";
import { PathLocators } from "../radio/locator";
import { sheetPad, TaskSheet, taskAction } from "../task/frame";
import { TaskBar } from "../task/task-bar";
import type { Measure } from "./use-measure";

/** What the bar says under "Measure": the total once there is a leg, else what to do. */
export function measureDetail(points: number, totalMeters: number): string {
  if (points === 0) return `${pressWord()} the map to set the first point`;
  if (points === 1) return `First point set. ${pressWord()} the next one`;
  return formatDistanceWithMiles(totalMeters);
}

export function MeasureBar({ measure, onClose }: { measure: Measure; onClose: () => void }) {
  useBackLayer("task:measure", onClose);
  return (
    <TaskBar
      title="Measure"
      detail={measureDetail(measure.points.length, measure.result.totalMeters)}
      closeLabel="Stop measuring"
      onClose={onClose}
    />
  );
}

export function MeasureSheet({
  measure,
  onSaveAsRoute,
  onSight,
}: {
  measure: Measure;
  /** Keeps the measured path: opens it in the drawing tool, to be named and saved as a route. */
  onSaveAsRoute: () => void;
  /** Checks line of sight between the first point and the last. */
  onSight: () => void;
}) {
  const { points, result } = measure;
  const list = useRef<HTMLOListElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keep the newest leg in view as points are added
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [points.length]);
  const path = points.length >= 2;

  return (
    <TaskSheet label="Measure" low>
      {/* What is pressed first, what explains it last: in a short sheet the last is what scrolls. */}
      <div className={`scroll-quiet grid min-h-0 gap-3 overflow-y-auto ${sheetPad}`}>
        <div className="grid grid-cols-3 gap-2">
          <Button variant={path ? "secondary" : "primary"} className={taskAction} onClick={measure.addCentre} disabled={!measure.addCentre}>
            <Crosshair aria-hidden /> Add centre
          </Button>
          <Button className={taskAction} onClick={measure.undo} disabled={points.length === 0}>
            <Undo2 aria-hidden /> Undo
          </Button>
          <Button className={taskAction} onClick={measure.clear} disabled={points.length === 0}>
            <RotateCcw aria-hidden /> Start again
          </Button>
        </div>
        {path ? (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2">
            <Button variant="primary" onClick={onSaveAsRoute} className="h-auto min-h-11 whitespace-normal">
              <PenLine aria-hidden /> Save as a route
            </Button>
            <Button onClick={onSight} className="h-auto min-h-11 whitespace-normal">
              <RadioTower aria-hidden /> Check line of sight
            </Button>
          </div>
        ) : null}
        {/* Always in the page, so that each point set is said as it is set: a live region that arrives already full is not.
            The total is in the bar; here it is said, not written twice. */}
        <div aria-live="polite" aria-atomic>
          {path ? (
            <>
              <p className="sr-only">{formatDistanceWithMiles(result.totalMeters)}.</p>
              <p className="tabular text-small text-ink-muted">
                {result.legs.length === 1 ? "One leg" : `${result.legs.length} legs`}, last leg heading{" "}
                {formatTrueBearing(result.lastBearing ?? 0)}
              </p>
            </>
          ) : (
            <p className="text-small text-ink-muted">
              {points.length === 0
                ? `${pressWord()} the map to set the first point, or move the map and add the centre, where the cross is.`
                : `First point set. ${pressWord()} the next one.`}
            </p>
          )}
        </div>
        {path ? <PathLocators points={points} /> : null}
        {result.legs.length > 1 ? (
          <ol ref={list} className="scroll-quiet max-h-28 divide-y divide-border overflow-y-auto border-y border-border" aria-label="Legs">
            {result.legs.map((leg, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: legs are identified by their order
              <li key={index} className="tabular flex items-baseline justify-between gap-4 py-1.5 text-small">
                <span className="text-ink-muted">
                  Leg {index + 1}, {formatTrueBearing(leg.bearing)}
                </span>
                <span className="text-ink">
                  {formatDistance(leg.meters)}
                  <span className="ml-3 inline-block min-w-[4.5rem] text-right text-ink-muted">{formatDistance(leg.totalMeters)}</span>
                </span>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </TaskSheet>
  );
}
