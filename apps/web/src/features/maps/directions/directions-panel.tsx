/**
 * Directions at the head of the panel beside the map on a wide screen (docs/development/maps-redesign.md, part 4):
 * the From and To rows always there, each opening the picker over the panel (picker.tsx, `over`), and the route
 * edited in place under them. It is planned as soon as both ends are known (use-directions.ts: there is no Plan
 * route button); stops, the way of travelling and the options change it where it is, and its answer, its steps and
 * the page to print are one under the other rather than pages of their own. The same hook, the same picker and the
 * same parts of the answer as Directions on a phone (route-sheet.tsx).
 */
import { ArrowUpDown, Circle, Flag, MapPin, Plus, X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/misc";
import { useCanChange } from "@/features/access/data";
import type { LatLon } from "@/lib/map/geo";
import { cn } from "@/lib/utils";
import { routePace } from "../road-route/directions";
import { streetsPace } from "../road-route/street-directions";
import { ROUTE_MODES, type RouteMode } from "../road-route/street-words";
import { readKept } from "./kept";
import { ChooseFoot, ClearRoute, OptionFields, PrintBody, type RouteHelp, SheetBody, StepsBody } from "./route-sheet";
import { type Directions, MAX_STOPS, type PickerTarget } from "./use-directions";
import { pointLabel } from "./words";

export function DirectionsPanel({
  directions,
  help,
  hereNow,
  onWhole,
}: {
  directions: Directions;
  help: RouteHelp;
  /** Where the device is, while it is followed: the start before home. */
  hereNow: () => LatLon | null;
  /** The whole route on the map again, after a step was looked at. */
  onWhole: () => void;
}) {
  const { active, points, result, choosing } = directions;
  const heading = useId();
  const rows = useRef<HTMLDivElement>(null);
  /** The point whose row opened the picker: the keyboard goes back to it when the picker is put away. */
  const opened = useRef<number | null>(null);
  const count = active ? points.length : 2;

  const open = (target: PickerTarget) => {
    opened.current = target.adding ? count : target.index;
    // Not begun yet: as it was kept for the tab (kept.ts), or begun from here or home, as on a phone, and then the point
    // asked for. A row pressed asks for its own point, kept route or not: the rows said "Not chosen" for a route that
    // came back, and To pressed opened no list.
    if (!active) {
      const kept = readKept();
      directions.start({ here: hereNow() });
      // Before it is begun there are two rows: To is the kept route's end, after any stops.
      const index = kept && target.index > 0 ? kept.points.length - 1 : target.index;
      // The keyboard goes back to that row, not to a stop in its place.
      opened.current = index;
      if (kept || index === 0) directions.openPicker({ index, adding: false });
      return;
    }
    directions.openPicker(target);
  };

  // The picker put away (Back, Escape, a point chosen): the keyboard back on the row that opened it, unless something
  // else (the answer's heading) has taken it.
  const pickerOpen = directions.picker !== null;
  useEffect(() => {
    if (pickerOpen || opened.current === null) return;
    const at = opened.current;
    opened.current = null;
    const held = document.activeElement;
    if (held && held !== document.body && held.isConnected && held.getClientRects().length > 0) return;
    const buttons = rows.current?.querySelectorAll<HTMLButtonElement>("button[data-point]");
    if (!buttons || buttons.length === 0) return;
    (buttons[Math.min(at, buttons.length - 1)] ?? buttons[buttons.length - 1])?.focus();
  }, [pickerOpen]);

  // Opened by a link (quick search's Directions), the picker's field has the keyboard once what was open before (quick
  // search itself) has given the keyboard back to where it was.
  const inputRef = directions.inputRef;
  useEffect(() => {
    if (!pickerOpen) return;
    const timer = window.setTimeout(() => {
      const field = inputRef.current;
      if (field && document.activeElement !== field && field.getClientRects().length > 0) field.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [pickerOpen, inputRef]);

  // Ended with End directions: the keyboard on To, where a route begins again. The button that had it has gone, and
  // the keyboard fell to the start of the page (outpost-6og7).
  const ended = useRef(false);
  useEffect(() => {
    if (active || !ended.current) return;
    ended.current = false;
    const held = document.activeElement;
    if (held && held !== document.body && held.isConnected) return;
    const buttons = rows.current?.querySelectorAll<HTMLButtonElement>("button[data-point]");
    buttons?.[buttons.length - 1]?.focus();
  }, [active]);

  const stops = count - 2;
  const selectedLeg = directions.step !== null ? (directions.steps[directions.step]?.leg ?? null) : null;

  return (
    <section aria-labelledby={heading} className="shrink-0 border-b border-border">
      <div className="flex min-h-11 items-center justify-between gap-2 pt-2 pr-2 pl-4">
        <h2 id={heading} className="text-lead font-semibold text-ink">
          Directions
        </h2>
        {active ? (
          <span className="flex flex-wrap justify-end gap-1">
            <ClearRoute directions={directions} />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                ended.current = true;
                directions.close();
              }}
            >
              <X aria-hidden /> End directions
            </Button>
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-1 px-3 pb-2">
        <div ref={rows} className="min-w-0 flex-1 divide-y divide-border overflow-hidden rounded-control border border-border-strong">
          {Array.from({ length: count }, (_, index) => {
            const point = active ? points[index] : null;
            const label = pointLabel(index, count);
            const icon =
              index === 0 ? (
                <Circle aria-hidden className="size-3.5 shrink-0 text-ink-muted" strokeWidth={2.4} />
              ) : index === count - 1 ? (
                <Flag aria-hidden className="size-4 shrink-0 text-ink-muted" />
              ) : (
                <MapPin aria-hidden className="size-4 shrink-0 text-ink-muted" />
              );
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: a point is its place in the order
              <div key={index} className="flex items-center">
                <button
                  type="button"
                  data-point={index}
                  onClick={() => open({ index, adding: false })}
                  aria-label={`${label}: ${point ? point.name : "not chosen"}. Change`}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 px-3 py-1.5 text-left hover:bg-surface focus-visible:-outline-offset-2"
                >
                  {icon}
                  {/* The point's label is drawn, not written: the row's name says it ("From: Reims. Change"), and the words
                      that show are then a part of that name, as voice control needs (WCAG 2.5.3). */}
                  <span
                    aria-hidden
                    data-label={label}
                    className="w-12 shrink-0 text-small text-ink-muted before:content-[attr(data-label)]"
                  />
                  <span
                    className={cn("line-clamp-2 min-w-0 flex-1 text-body break-words", point ? "font-semibold text-ink" : "text-ink-muted")}
                  >
                    {point ? point.name : "Not chosen"}
                  </span>
                </button>
                {index > 0 && index < count - 1 ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${label.toLowerCase()}`}
                    className="mr-1"
                    onClick={() => directions.removeStop(index)}
                  >
                    <X aria-hidden />
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
        <Button variant="ghost" size="icon" aria-label="Swap the start and the end" disabled={!active} onClick={directions.swap}>
          <ArrowUpDown aria-hidden />
        </Button>
      </div>
      {active ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-3">
          {stops < MAX_STOPS ? (
            <Button variant="ghost" size="sm" className="-ml-2 text-primary" onClick={() => open({ index: count - 1, adding: true })}>
              <Plus aria-hidden /> Add a stop
            </Button>
          ) : (
            <p className="text-small text-ink-muted">Ten stops is as many as a route takes.</p>
          )}
          {directions.streetsInstalled ? (
            <Segmented<RouteMode> label="Way of travelling" value={directions.mode} onChange={directions.setMode} options={ROUTE_MODES} />
          ) : null}
          {directions.streets && !directions.streets.installed ? <StreetsAddOn /> : null}
        </div>
      ) : (
        <p className="px-4 pb-3 text-small text-ink-muted">Choose where to, and the route is planned at once, on this Outpost.</p>
      )}

      {!active ? null : choosing ? (
        <div className="grid gap-2 px-4 pb-4">
          <p className="text-body font-semibold text-ink">Move the map until the cross is on it</p>
          <ChooseFoot directions={directions} className="" />
          <Button variant="ghost" className="justify-self-start" onClick={directions.stopChoosing}>
            Stop choosing on the map
          </Button>
        </div>
      ) : (
        <>
          <div className="grid gap-4 px-4 pb-4">
            <SheetBody
              directions={directions}
              onOpenNetworks={help.onOpenNetworks}
              onOpenStreets={help.onOpenStreets}
              inPlace
              onWhole={onWhole}
            />
            {directions.complete ? <OptionFields directions={directions} gpx={false} /> : null}
          </div>
          {result && directions.view === "print" ? (
            <section aria-label="Print or save" className="grid grid-cols-[minmax(0,1fr)] gap-5 border-t border-border px-4 py-4">
              <PrintBody route={result} />
            </section>
          ) : null}
          {result ? (
            <section aria-label="Steps" className="grid grid-cols-[minmax(0,1fr)] gap-4 border-t border-border pt-3 pb-4">
              <h3 className="px-4 text-body font-semibold text-ink">Steps</h3>
              {/* When it was planned and what its time allows for, as the route's own page says it. */}
              <p className="px-4 text-small text-ink-muted">{"mode" in result ? streetsPace(result) : routePace(result)}</p>
              <StepsBody
                directions={directions}
                route={result}
                selected={selectedLeg}
                onOpenNetworks={help.onOpenNetworks}
                onLeg={(leg) => {
                  const index = directions.steps.findIndex((each) => each.leg === leg);
                  if (index >= 0) directions.setStep(index);
                }}
                onLine={(line, step) => (step !== null ? directions.setStep(step) : help.onFitLine(line))}
              />
            </section>
          ) : null}
        </>
      )}
    </section>
  );
}

/**
 * Where the streets add-on is not installed there is one way, a drive, and no choice to show: one line says the other
 * ways exist and how to turn them on, or who can, as the old form said it.
 */
function StreetsAddOn() {
  const canChange = useCanChange();
  return (
    <p className="basis-full text-small text-ink-muted">
      Door to door, walking and cycling routes come with an optional add-on for the streets.{" "}
      {canChange === false ? "Whoever looks after this Outpost can turn it on." : null}
      {canChange === true ? (
        <Link
          to="/help/road-routes#h-door-to-door-walking-and-cycling"
          className="text-primary underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
        >
          How to turn it on
        </Link>
      ) : null}
    </p>
  );
}
