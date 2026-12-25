/**
 * The sheet at the foot of the map while Directions is in hand on a phone: what you have got.
 * As tall as what it says (planning, the answer, a step), or the whole room under the bar (the
 * steps, the page to print, the stops and options). Its first line is always the answer, so
 * the route is in view above it and nothing is typed in it.
 *
 * Its parts are the wide panel's too (directions-panel.tsx), where the route is edited in place:
 * the answer, its steps, its options and the page to print, one under the other.
 */
import { type RoadRouteResult, roadDistanceText, type StreetLine, type StreetsRouteResult } from "@outpost/shared";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Ellipsis,
  Flag,
  List,
  Map as MapIcon,
  MapPin,
  PenLine,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Scan,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { Segmented, Select, Skeleton, Spinner } from "@/components/ui/misc";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useRenameRoadRoute, useSaveRoadRoute } from "../road-route/data";
import { DirectionsList, RouteCredit, RouteWarnings } from "../road-route/directions";
import { PlainTextBox } from "../road-route/plain-text";
import { RouteCardPdf } from "../road-route/route-card-pdf";
import { AddRoadsButton, problemCountries, problemOf, RouteNeedsNotice } from "../road-route/route-needs";
import { SaveGpxButton } from "../road-route/saved-route-page";
import { DoorToDoorList, StreetLinesList, StreetsCredit } from "../road-route/street-directions";
import {
  addStreetsLabel,
  climbText,
  ROUTE_MODES,
  type RouteMode,
  steepestText,
  streetsName,
  streetsTitle,
  unavailableLine,
} from "../road-route/street-words";
import { routeTitle, suggestedName } from "../road-route/words";
import { sheetPad, TaskSheet, taskAction } from "../task/frame";
import { RenameForm } from "../task/name-to-rename";
import { type Directions, MAX_STOPS } from "./use-directions";
import { type DirectionsRoute, pointLabel, routeSummary } from "./words";

/** The four actions under the answer. */
const action = taskAction;

const titleOf = (route: DirectionsRoute) => ("mode" in route ? streetsTitle(route) : routeTitle(route));

/** What finds roads, streets or a turn for the route: the same on a phone and in the wide panel. */
export interface RouteHelp {
  onOpenNetworks: (countries?: readonly string[]) => void;
  onOpenStreets: (country?: string | null) => void;
  /** Brings one turn of a walk, a ride or a door's streets into view. */
  onFitLine: (line: StreetLine) => void;
}

export function DirectionsSheet({
  directions,
  onHeight,
  onOpenNetworks,
  onOpenStreets,
  onFitLine,
}: {
  directions: Directions;
  /** Told the sheet's height whenever it changes (the frame is told too: task/frame.tsx). */
  onHeight?: (height: number) => void;
  onOpenNetworks: (countries?: readonly string[]) => void;
  onOpenStreets: (country?: string | null) => void;
  /** Brings one turn of a walk, a ride or a door's streets into view. */
  onFitLine: (line: StreetLine) => void;
}) {
  const { view, result, choosing } = directions;
  const full = !choosing && view !== "route" && (view === "options" || result !== null);
  return (
    <TaskSheet label="Directions" full={full} onHeight={onHeight}>
      {choosing ? (
        <ChooseFoot directions={directions} />
      ) : view === "options" ? (
        <OptionsPage directions={directions} />
      ) : result && view === "steps" ? (
        <StepsPage directions={directions} route={result} onOpenNetworks={onOpenNetworks} onFitLine={onFitLine} />
      ) : result && view === "print" ? (
        <PrintPage directions={directions} route={result} />
      ) : (
        <div className={cn("scroll-quiet min-h-0 overflow-y-auto", sheetPad)}>
          <SheetBody directions={directions} onOpenNetworks={onOpenNetworks} onOpenStreets={onOpenStreets} />
          <ClearRoute directions={directions} className="mt-2 -ml-2" />
        </div>
      )}
    </TaskSheet>
  );
}

/**
 * Directions' own Start again: its ends and stops are kept for the tab however it is left (kept.ts), and this starts
 * afresh, asking where to. Named by what it does, apart from End directions beside it, which puts Directions away
 * (outpost-ocam). Only once something past the start is chosen; the start alone is what opening it gives anyway.
 */
export function ClearRoute({ directions, className }: { directions: Directions; className?: string }) {
  if (!directions.points.slice(1).some(Boolean)) return null;
  return (
    <Button variant="ghost" size="sm" className={className} onClick={() => directions.clear()}>
      <RotateCcw aria-hidden /> Start again
    </Button>
  );
}

/**
 * What the sheet says at its summary height: what stops the route, its planning, its answer or the step in hand. In
 * place (the wide panel) the answer's steps and options are under it already, and it has no buttons that open them.
 */
export function SheetBody({
  directions,
  onOpenNetworks,
  onOpenStreets,
  inPlace = false,
  onWhole,
}: {
  directions: Directions;
  onOpenNetworks: (countries?: readonly string[]) => void;
  onOpenStreets: (country?: string | null) => void;
  inPlace?: boolean;
  /** In place: the whole route on the map again. */
  onWhole?: () => void;
}) {
  const { result, step, steps, mode, streets, routeCountry } = directions;
  if (!directions.complete) {
    return (
      <p className="py-2 text-small text-ink-muted">
        {directions.points[0]
          ? "Choose where to, and the route is planned at once."
          : "Choose where from, and the route is planned at once."}
      </p>
    );
  }
  if (result && step !== null && steps[step] && !inPlace) return <StepCard directions={directions} />;
  if (result) return <Summary directions={directions} route={result} inPlace={inPlace} onWhole={onWhole} />;
  if (directions.planning) {
    return (
      <div className="grid gap-2" aria-busy>
        <div className="flex items-center gap-3">
          <Spinner delay label="Planning" className="size-5 text-lamp" />
          <p className="min-w-0 flex-1 text-body font-semibold text-ink" role="status">
            Planning the route
          </p>
          <Button size="sm" onClick={directions.cancel}>
            Cancel
          </Button>
        </div>
        <p className="text-small text-ink-muted">
          {mode === "drive"
            ? "On the roads kept on this Outpost. The first route in a while can take up to a minute on a small computer. Nothing is sent anywhere."
            : "On the streets built on this Outpost. Nothing is sent anywhere."}
        </p>
      </div>
    );
  }
  if (directions.stopped) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-body text-ink" role="status">
          Planning stopped.
        </p>
        <Button variant="primary" onClick={directions.retry}>
          Plan the route
        </Button>
      </div>
    );
  }
  if (directions.error) {
    const problem = mode === "drive" ? problemOf(directions.error) : null;
    const wanted = problem ? problemCountries(problem) : [];
    const message = errorMessage(directions.error);
    return (
      <div className="grid gap-3">
        <Notice tone="danger" icon={<CircleAlert />} title="The route could not be planned">
          {message}
        </Notice>
        <div className="flex flex-wrap gap-2">
          {wanted.length > 0 ? (
            <AddRoadsButton countries={wanted} onAdd={onOpenNetworks} all={problem !== null && problem.missing.length === 0} />
          ) : mode !== "drive" && /not installed for/i.test(message) ? (
            <Button variant="primary" onClick={() => onOpenStreets(routeCountry?.code)}>
              {addStreetsLabel(routeCountry)}
            </Button>
          ) : (
            <Button variant="primary" onClick={() => directions.openPicker({ index: directions.points.length - 1, adding: false })}>
              Change the end
            </Button>
          )}
          <Button onClick={directions.retry}>Try again</Button>
        </div>
      </div>
    );
  }
  if (mode !== "drive" && streets && directions.blocked) {
    // A way that cannot be used yet still shows; chosen, it says why and what puts it right.
    const { text, action: fix } = unavailableLine(streets, { way: mode, country: routeCountry });
    return (
      <div className="grid justify-items-start gap-3" role="status">
        <p className="text-body text-ink">{text}</p>
        {fix === "add" ? (
          <Button variant="primary" onClick={() => onOpenStreets(routeCountry?.code)}>
            {addStreetsLabel(routeCountry)}
          </Button>
        ) : fix === "progress" ? (
          <Button onClick={() => onOpenStreets()}>See its progress</Button>
        ) : null}
        <Button variant="ghost" onClick={() => directions.setMode("drive")}>
          Drive instead
        </Button>
      </div>
    );
  }
  if (mode === "drive" && directions.blocked) {
    return <RouteNeedsNotice coverage={directions.coverage} onAdd={(codes) => onOpenNetworks(codes)} />;
  }
  // Both ends known, the roads they need being looked up: a moment, said only if it is more than one.
  return (
    <p className="flex items-center gap-2.5 py-2 text-small text-ink-muted" role="status">
      <Spinner delay label="Checking" /> Checking which roads this route needs
    </p>
  );
}

/** A walk or a ride timed over the installed terrain: its climb and its steepest stretch, as the panel's totals say them. */
export function RouteClimb({ route }: { route: DirectionsRoute }) {
  if (!("mode" in route) || !route.hills) return null;
  const climb = climbText(route.hills);
  const steepest = steepestText(route);
  return (
    <p className="tabular text-small text-ink">
      <span aria-hidden>{climb.short}</span>
      <span className="sr-only">{climb.words}</span>
      {steepest ? <span className="text-ink-muted">. {steepest}</span> : null}
    </p>
  );
}

function Summary({
  directions,
  route,
  inPlace,
  onWhole,
}: {
  directions: Directions;
  route: DirectionsRoute;
  inPlace: boolean;
  onWhole?: () => void;
}) {
  const { distance, time, how } = routeSummary(route);
  const save = useSaveRoadRoute();
  const [saved, setSaved] = useState<{ plannedAt: number; id: string; name: string; already: boolean } | null>(null);
  const savedNow = saved?.plannedAt === route.plannedAt ? saved : null;
  const warnings = route.warnings;
  const heading = useRef<HTMLHeadingElement>(null);
  // A person who chose a result lands on the totals.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each route planned
  useEffect(() => heading.current?.focus({ preventScroll: true }), [route.plannedAt]);
  return (
    <div className="grid gap-3">
      <div>
        <h2 ref={heading} tabIndex={-1} className="flex flex-wrap items-baseline gap-x-2.5 focus:outline-none">
          <span className="tabular text-title font-bold text-ink">{distance}</span>
          <span className="tabular text-lead text-ink-muted">{time}</span>
        </h2>
        <p className="text-small text-ink">{how}</p>
        <RouteClimb route={route} />
        {warnings.length > 0 && !inPlace ? (
          <p className="mt-1 flex items-start gap-1.5 text-small text-warning">
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {/* Said in full at the head of the steps; here, that there is something to read before setting off. */}
            <span className="line-clamp-2">
              {warnings.length === 1 ? warnings[0] : `${warnings.length} things to know before you go, in Steps.`}
            </span>
          </p>
        ) : null}
        <p className="sr-only" role="status">
          Route planned: {distance}, {time}.
        </p>
      </div>
      <div className={cn("grid gap-2", inPlace ? "grid-cols-3" : "grid-cols-4")}>
        {inPlace ? null : (
          <Button variant="primary" className={action} onClick={() => directions.setView("steps")}>
            <List aria-hidden /> Steps
          </Button>
        )}
        {/* Every way of travelling is saved alike: a drive, door to door, a walk or a ride. */}
        <Button
          className={action}
          loading={save.isPending}
          aria-pressed={savedNow !== null}
          onClick={() => {
            if (savedNow) return;
            // With its stops, whichever way it goes: "Leatherhead to Box Hill, via Mickleham".
            const name = "mode" in route ? streetsName(route) : suggestedName(route);
            save.mutate(
              { name, route },
              {
                onSuccess: (done) =>
                  setSaved({ plannedAt: route.plannedAt, id: done.id, name: done.name, already: done.alreadySaved === true }),
              },
            );
          }}
        >
          {savedNow ? <Check aria-hidden /> : <Save aria-hidden />} {savedNow ? "Saved" : "Save"}
        </Button>
        {/* In place the page to print is under the steps: Print opens it there. */}
        <Button
          className={action}
          aria-expanded={inPlace ? directions.view === "print" : undefined}
          onClick={() => directions.setView(inPlace && directions.view === "print" ? "route" : "print")}
        >
          <Printer aria-hidden /> Print
        </Button>
        {inPlace ? (
          <Button className={action} onClick={onWhole}>
            <Scan aria-hidden /> Whole route
          </Button>
        ) : (
          <Button className={action} onClick={() => directions.setView("options")}>
            <Ellipsis aria-hidden /> Options
          </Button>
        )}
      </div>
      {savedNow ? (
        <SavedLine saved={savedNow} onRenamed={(name) => setSaved({ ...savedNow, name })} />
      ) : save.isError ? (
        <p className="text-small text-danger" role="alert">
          {errorMessage(save.error)}
        </p>
      ) : null}
    </div>
  );
}

/** "Saved as …" under the buttons, with Rename: one plain field and Save, in place of the line while it is open. */
function SavedLine({ saved, onRenamed }: { saved: { id: string; name: string; already: boolean }; onRenamed: (name: string) => void }) {
  const rename = useRenameRoadRoute();
  const [renaming, setRenaming] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // The keyboard back on Rename once it is drawn again: after the commit, not a frame on, which a slow render (a
  // phone under load) can outlast, leaving the keyboard on the page.
  const refocus = useRef(false);
  useEffect(() => {
    if (renaming || !refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [renaming]);
  const stop = () => {
    refocus.current = true;
    setRenaming(false);
  };
  if (renaming) {
    return (
      <RenameForm
        name={saved.name}
        maxLength={160}
        saving={rename.isPending}
        onCancel={stop}
        onSave={(name) =>
          rename.mutate(
            { id: saved.id, name },
            {
              onSuccess: (next) => {
                onRenamed(next.name);
                stop();
              },
            },
          )
        }
      />
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <p className="flex min-w-0 flex-1 basis-48 items-start gap-2 text-small text-ink" role="status">
        <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
        <span className="min-w-0 break-words">
          {saved.already ? `Already saved as “${saved.name}”: not saved twice.` : `Saved as “${saved.name}”, with its directions.`}
        </span>
      </p>
      <Button ref={button} size="sm" variant="ghost" aria-label={`Rename “${saved.name}”`} onClick={() => setRenaming(true)}>
        <PenLine aria-hidden /> Rename
      </Button>
    </div>
  );
}

function StepCard({ directions }: { directions: Directions }) {
  const { steps, step } = directions;
  const at = step ?? 0;
  const current = steps[at]!;
  return (
    <div className="grid gap-3">
      <div aria-live="polite">
        <p className="text-small text-ink-muted">
          Step {at + 1} of {steps.length}
        </p>
        <p className="text-lead leading-snug font-bold break-words text-ink">{current.title}</p>
        {current.detail ? <p className="text-small text-ink-muted">{current.detail}</p> : null}
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-2">
        <Button aria-label="Previous step" disabled={at === 0} onClick={() => directions.setStep(at - 1)}>
          <ChevronLeft aria-hidden />
        </Button>
        <Button
          onClick={() => {
            directions.setStep(null);
            directions.setView("steps");
          }}
        >
          <List aria-hidden /> All steps
        </Button>
        <Button variant="primary" disabled={at >= steps.length - 1} onClick={() => directions.setStep(at + 1)}>
          Next <ChevronRight aria-hidden />
        </Button>
      </div>
    </div>
  );
}

/** The pinned first line of a page: the answer, and Map, the way back to it. */
function PageHead({ route, onMap }: { route: DirectionsRoute; onMap: () => void }) {
  const { distance, time, how } = routeSummary(route);
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="tabular text-body font-bold text-ink">
          {distance} · {time}
        </p>
        <p className="truncate text-small text-ink-muted">{how}</p>
      </div>
      <Button onClick={onMap}>
        <MapIcon aria-hidden /> Map
      </Button>
    </div>
  );
}

function StepsPage({
  directions,
  route,
  onOpenNetworks,
  onFitLine,
}: {
  directions: Directions;
  route: DirectionsRoute;
  onOpenNetworks: (countries?: readonly string[]) => void;
  onFitLine: (line: StreetLine) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const toMap = () => {
    directions.setStep(null);
    directions.setView("route");
  };
  /** A line pressed: the sheet drops to that step, and the map shows it. */
  const openLeg = (leg: number) => {
    const index = directions.steps.findIndex((each) => each.leg === leg);
    if (index >= 0) {
      directions.setStep(index);
      directions.setView("route");
    }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHead route={route} onMap={toMap} />
      <div className="scroll-quiet grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-y-auto pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <h2 ref={heading} tabIndex={-1} className="sr-only">
          Steps
        </h2>
        <StepsBody
          directions={directions}
          route={route}
          onOpenNetworks={onOpenNetworks}
          onLeg={openLeg}
          onLine={(line, index) => {
            if (index !== null) {
              directions.setStep(index);
              directions.setView("route");
            } else {
              onFitLine(line);
              toMap();
            }
          }}
        />
      </div>
    </div>
  );
}

/**
 * The route's steps: what to know before setting off, the lines, and the credit. A line pressed shows its part of the
 * route on the map: `onLine` is told its step, where a walk or a ride counts its streets as steps, else null.
 */
export function StepsBody({
  directions,
  route,
  onOpenNetworks,
  onLeg,
  onLine,
  selected = null,
}: {
  directions: Directions;
  route: DirectionsRoute;
  onOpenNetworks: (countries?: readonly string[]) => void;
  onLeg: (leg: number) => void;
  onLine: (line: StreetLine, step: number | null) => void;
  /** The leg shown on the map just now, picked out in the list. */
  selected?: number | null;
}) {
  const streets = "mode" in route ? route : null;
  const road: RoadRouteResult | null = streets ? streets.road : (route as RoadRouteResult);
  const openLine = (line: StreetLine) => {
    const index = streets?.streets?.lines.indexOf(line) ?? -1;
    onLine(line, streets && !streets.road && index >= 0 ? index : null);
  };
  return (
    <>
      {streets ? (
        streets.warnings.length > 0 ? (
          <div className="grid gap-2 px-4">
            {streets.warnings.map((warning) => (
              <Notice key={warning} tone="warning" icon={<CircleAlert />}>
                {warning}
              </Notice>
            ))}
          </div>
        ) : null
      ) : (
        <div className="px-4 empty:hidden">
          <RouteWarnings route={route as RoadRouteResult} onOpenNetworks={() => onOpenNetworks()} />
        </div>
      )}
      <div>
        {streets?.mode === "drive-door" && road ? (
          <DoorToDoorList result={streets} selected={selected} onLeg={onLeg} onLine={openLine} />
        ) : streets?.streets ? (
          <div className="border-y border-border">
            <StreetLinesList directions={streets.streets} label="Directions" onLine={openLine} />
          </div>
        ) : road ? (
          <DirectionsList route={road} selected={selected} onLeg={onLeg} />
        ) : null}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4 break-words">
        {streets ? <StreetsCredit result={streets} /> : <RouteCredit route={route as RoadRouteResult} />}
        <Button className="justify-self-start" onClick={() => directions.setView("print")}>
          <Printer aria-hidden /> Print or copy as text
        </Button>
      </div>
    </>
  );
}

function PrintPage({ directions, route }: { directions: Directions; route: DirectionsRoute }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHead route={route} onMap={() => directions.setView("route")} />
      <div className="scroll-quiet grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-5 overflow-y-auto px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <PrintBody route={route} />
      </div>
    </div>
  );
}

/** The route to print, as a file for a GPS, or to copy as text. */
export function PrintBody({ route }: { route: DirectionsRoute }) {
  const title = titleOf(route);
  return (
    <>
      <RouteCardPdf route={route} name={title} defaultOpen from={{ what: "a route planned on the map", path: "/maps?tab=routes&road=1" }} />
      <SaveGpxButton route={route} name={title} />
      <PlainTextBox route={route as RoadRouteResult | StreetsRouteResult} title={title} />
    </>
  );
}

/** Choosing a point on the map: the foot says what will be used, and one button uses it. */
export function ChooseFoot({ directions, className = sheetPad }: { directions: Directions; className?: string }) {
  const target = directions.choosing!;
  const count = directions.points.length;
  const role = target.adding ? "stop" : target.index === 0 ? "start" : target.index === count - 1 ? "end" : "stop";
  return (
    <div className={cn("grid gap-3", className)}>
      <p className="text-small text-ink-muted">The point under the cross. Move the map, or press a point to bring the cross to it.</p>
      <Button variant="primary" size="lg" onClick={() => directions.takeCentre()}>
        Use this point as the {role}
      </Button>
    </div>
  );
}

function OptionsPage({ directions }: { directions: Directions }) {
  const { points } = directions;
  const count = points.length;
  const stops = count - 2;
  return (
    <div className="scroll-quiet grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-6 overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))]">
      <section aria-label="Stops">
        <ul className="divide-y divide-border border-b border-border">
          {points.map((point, index) => {
            const label = pointLabel(index, count);
            const icon: ReactNode =
              index === count - 1 ? (
                <Flag aria-hidden className="size-5 shrink-0 text-ink-muted" />
              ) : (
                <MapPin aria-hidden className="size-5 shrink-0 text-ink-muted" />
              );
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: a point is its place in the order
              <li key={index} className="flex items-center">
                <button
                  type="button"
                  onClick={() => directions.openPicker({ index, adding: false })}
                  className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-2 text-left hover:bg-surface focus-visible:-outline-offset-2"
                >
                  {icon}
                  <span className="min-w-0">
                    <span className="block text-body font-semibold break-words text-ink">{point?.name ?? "Not chosen"}</span>
                    <span className="block text-small text-ink-muted">{label}</span>
                  </span>
                </button>
                {index > 0 && index < count - 1 ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${label.toLowerCase()}`}
                    className="mr-2"
                    onClick={() => directions.removeStop(index)}
                  >
                    <X aria-hidden />
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
        {stops < MAX_STOPS ? (
          <Button
            variant="ghost"
            className="mx-2 mt-1 text-primary"
            onClick={() => directions.openPicker({ index: count - 1, adding: true })}
          >
            <Plus aria-hidden /> Add a stop
          </Button>
        ) : (
          <p className="px-4 pt-2 text-small text-ink-muted">Ten stops is as many as a route takes.</p>
        )}
      </section>
      <div className="grid gap-5 px-4">
        {directions.streetsInstalled ? (
          <div className="grid justify-items-start gap-1.5">
            <p aria-hidden className="text-small font-medium text-ink">
              Way of travelling
            </p>
            <Segmented<RouteMode> label="Way of travelling" value={directions.mode} onChange={directions.setMode} options={ROUTE_MODES} />
          </div>
        ) : null}
        <OptionFields directions={directions} />
      </div>
    </div>
  );
}

/** The route's options that are not its points or its way of travelling: the units, the sea crossing, the file for a GPS. */
export function OptionFields({ directions, gpx = true }: { directions: Directions; gpx?: boolean }) {
  return (
    <>
      <div className="grid justify-items-start gap-1.5">
        <p aria-hidden className="text-small font-medium text-ink">
          Distances in
        </p>
        <Segmented
          label="Distances in"
          value={directions.units}
          onChange={directions.setUnits}
          options={[
            { value: "km", label: "Kilometres" },
            { value: "miles", label: "Miles" },
          ]}
        />
      </div>
      {directions.seaCrossing ? (
        <Field label="Sea crossing" hint="This route crosses the sea. Choose how, or let Outpost choose; the time given is time on board.">
          {(ids) =>
            directions.crossings.isError ? (
              <p className="text-small text-danger">{errorMessage(directions.crossings.error)}</p>
            ) : directions.crossings.isPending ? (
              <Skeleton className="h-11" />
            ) : (
              <Select
                {...ids}
                value={directions.crossing}
                onChange={(value) => directions.setCrossing(value)}
                options={directions.crossingOptions.map((option) => ({
                  value: option.value,
                  label: option.label,
                  description: option.description,
                  disabled: option.disabled,
                }))}
              />
            )
          }
        </Field>
      ) : null}
      {directions.result && gpx ? (
        <>
          <p className="text-small text-ink-muted">
            {roadDistanceText(directions.result.summary.distanceM, directions.units)} as planned. A change here plans the route again.
          </p>
          <div className="grid justify-items-start gap-1.5 border-t border-border pt-4">
            <p className="text-small text-ink-muted">The route as a file for a GPS or another app.</p>
            <SaveGpxButton route={directions.result} name={titleOf(directions.result)} />
          </div>
        </>
      ) : null}
    </>
  );
}
