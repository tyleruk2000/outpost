/**
 * A saved road route's page, in Routes on every screen (its card's Details on a phone): kept as
 * it was planned, never planned again on opening. Its directions (a drive's main roads and the
 * places on their signs; a walk's, a ride's or a door-to-door drive's turns), the files it can be
 * taken away as, Rename, Delete, and Plan it again, which hands its points to Directions
 * (directions/). Routes are planned by Directions alone; this page plans nothing.
 */

import type { RoadRouteResult, SavedRoadRouteDto, SavedRouteResult, StreetLine, StreetsRouteResult } from "@outpost/shared";
import { roadDistanceText, roadDurationText } from "@outpost/shared";
import { ArrowLeft, CircleAlert, Download, Route, Scan, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorState, Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import type { MapEngine } from "../map/engine";
import { downloadText } from "../radio/range-files";
import { NameToRename } from "../task/name-to-rename";
import { useDeleteRoadRoute, useRenameRoadRoute, useRoadUnits, useSavedRoadRoute, useSavedRoadRoutes } from "./data";
import { DirectionsList, RouteCredit, RouteTotals, RouteWarnings } from "./directions";
import { PlainTextBox } from "./plain-text";
import { RouteCardPdf } from "./route-card-pdf";
import { buildRouteGpx, routeGpxFileName } from "./route-gpx";
import { DoorToDoorList, StreetLinesList, StreetsCredit, StreetsTotals } from "./street-directions";
import { geometryBounds, planAgain, type RouteMode, savedRouteBounds } from "./street-words";
import { legBounds, legLines, type RoutePointChoice, routeBounds, routeInUnits } from "./words";

export type RoadRouteMap = Pick<MapEngine, "getCenter" | "fitBounds">;

const header = (label: string, onBack: () => void) => (
  // The sheet's first line on a phone while this has the sheet: what shows when it is lowered.
  <div data-sheet-peek className="flex items-center gap-1 border-b border-border px-2 py-1.5">
    <Button variant="ghost" size="sm" onClick={onBack} data-panel-back="" className="max-md:min-h-11 md:pointer-coarse:min-h-11">
      <ArrowLeft /> {label}
    </Button>
  </div>
);

/** A route drawn on the map by road: a drive, or one planned on streets. */
export type ShownRoute = RoadRouteResult | StreetsRouteResult;

export function SavedRoadRoutePage({
  id,
  engine,
  onClose,
  onShow,
  onNeedMap,
  onPlanAgain,
  renameByName = true,
}: {
  id: string;
  engine: RoadRouteMap | null;
  /** "← Routes": back to the list. */
  onClose: () => void;
  /** Draws the route on the map with one leg picked out, or takes it off. */
  onShow: (route: ShownRoute | null, selected: number | null) => void;
  /** On a phone, lowers the sheet so the map can be seen. */
  onNeedMap: () => void;
  /** Plan it again: its points and way, handed to Directions. */
  onPlanAgain: (points: Array<RoutePointChoice | null>, mode: RouteMode) => void;
  /** On a phone the name at its head is pressed to rename it; a wide screen keeps the Name field lower down. */
  renameByName?: boolean;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  // Leaving the page takes the route off the map.
  const show = useRef(onShow);
  show.current = onShow;
  useEffect(() => () => show.current(null, null), []);

  const fitLeg = (route: RoadRouteResult, index: number) => {
    const next = selected === index ? null : index;
    setSelected(next);
    show.current(route, next);
    const leg = route.legs[index];
    if (leg) engine?.fitBounds(next === null ? routeBounds(route) : legBounds(leg, legLines(route)[index] ?? []), { maxZoom: 12 });
    onNeedMap();
  };
  const streetsLeg = (result: StreetsRouteResult, index: number) => {
    if (!result.road) return;
    const next = selected === index ? null : index;
    setSelected(next);
    show.current(result, next);
    const leg = result.road.legs[index];
    if (leg)
      engine?.fitBounds(next === null ? geometryBounds(result) : legBounds(leg, legLines(result.road)[index] ?? []), {
        maxZoom: 12,
      });
    onNeedMap();
  };
  const streetLine = (line: StreetLine) => {
    const [lon, lat] = line.at;
    engine?.fitBounds([lon - 0.002, lat - 0.0013, lon + 0.002, lat + 0.0013], { maxZoom: 17 });
    onNeedMap();
  };

  return (
    <SavedRoute
      key={id}
      backLabel="Routes"
      renameByName={renameByName}
      id={id}
      selected={selected}
      onLeg={(route, index) => ("mode" in route ? streetsLeg(route, index) : fitLeg(route, index))}
      onLine={streetLine}
      onShown={(route) => {
        setSelected(null);
        show.current(route, null);
        engine?.fitBounds(savedRouteBounds(route));
      }}
      onFit={(route) => engine?.fitBounds(savedRouteBounds(route))}
      onBack={onClose}
      onPlanAgain={(route) => {
        const again = planAgain(route);
        onPlanAgain(again.points, again.mode);
      }}
    />
  );
}

// ── Taking a route away as a file ──

/** Save GPX: the route as a file for another app or a GPS, made here and handed to the browser to keep. */
export function SaveGpxButton({ route, name }: { route: SavedRouteResult; name: string }) {
  return (
    <Button
      className="justify-self-start"
      onClick={() => {
        const { gpx } = buildRouteGpx(route, name);
        downloadText(routeGpxFileName(name), gpx, "application/gpx+xml");
        toast.success("Saved the route as GPX.");
      }}
    >
      <Download aria-hidden /> Save GPX
    </Button>
  );
}

/** What a route can be taken away as: a printable card, a GPX file, plain text. */
function RouteFiles({ route, name, from }: { route: SavedRouteResult; name: string; from: { what: string; path: string } }) {
  return (
    <>
      <div className="flex flex-wrap items-start gap-2">
        <RouteCardPdf route={route} name={name} from={from} />
        <SaveGpxButton route={route} name={name} />
      </div>
      <PlainTextBox route={route} title={name} />
    </>
  );
}

// ── A route planned on streets ──

/** A route on streets, under its title: the warnings, the directions, the files. */
function StreetsBody({
  result,
  name,
  selected,
  onLeg,
  onLine,
  onFit,
  from,
}: {
  result: StreetsRouteResult;
  name: string;
  selected: number | null;
  onLeg: (index: number) => void;
  onLine: (line: StreetLine) => void;
  onFit: () => void;
  from: { what: string; path: string };
}) {
  const door = result.mode === "drive-door" && result.road;
  return (
    <>
      <StreetsTotals result={result} />
      {result.warnings.length > 0 ? (
        <div className="grid gap-2">
          {result.warnings.map((warning) => (
            <Notice key={warning} tone="warning" icon={<CircleAlert />}>
              {warning}
            </Notice>
          ))}
        </div>
      ) : null}
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-body font-semibold text-ink">Directions</h4>
          <Button size="sm" variant="ghost" onClick={onFit} className="max-md:min-h-11 md:pointer-coarse:min-h-11">
            <Scan /> Whole route on the map
          </Button>
        </div>
        <p className="text-small text-ink-muted">
          {door ? "Choose a road to see it on the map; open the start or the end for its turns." : "Choose a turn to see it on the map."}
        </p>
        <div className="-mx-4">
          {door ? (
            <DoorToDoorList result={result} selected={selected} onLeg={onLeg} onLine={onLine} />
          ) : result.streets ? (
            <div className="border-y border-border">
              <StreetLinesList directions={result.streets} label="Directions" onLine={onLine} />
            </div>
          ) : null}
        </div>
      </div>
      <RouteFiles route={result} name={name} from={from} />
      <StreetsCredit result={result} />
    </>
  );
}

// ── A planned route ──

function RouteBody({
  route,
  name,
  selected,
  onLeg,
  onFit,
  from,
}: {
  route: RoadRouteResult;
  name: string;
  selected: number | null;
  onLeg: (index: number) => void;
  onFit: () => void;
  from: { what: string; path: string };
}) {
  return (
    <>
      <RouteTotals route={route} />
      <RouteWarnings route={route} />
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-body font-semibold text-ink">Directions</h4>
          <Button size="sm" variant="ghost" onClick={onFit} className="max-md:min-h-11 md:pointer-coarse:min-h-11">
            <Scan /> Whole route on the map
          </Button>
        </div>
        <p className="text-small text-ink-muted">Choose a line to see it on the map.</p>
        <div className="-mx-4">
          <DirectionsList route={route} selected={selected} onLeg={onLeg} />
        </div>
      </div>
      <RouteFiles route={route} name={name} from={from} />
      <RouteCredit route={route} />
    </>
  );
}

// ── A saved route ──

export const SAVED_KIND: Record<SavedRoadRouteDto["mode"], string> = {
  drive: "Drive",
  "drive-door": "Door to door",
  walk: "Walk",
  cycle: "Cycle",
};

function SavedRoute({
  id,
  selected,
  onLeg,
  onLine,
  onShown,
  onFit,
  onBack,
  onPlanAgain,
  backLabel = "Routes",
  renameByName = false,
}: {
  /** Where Back leads: the list of routes. */
  backLabel?: string;
  /** On a phone: the name at the head of the page is pressed to rename the route, rather than a field under it. */
  renameByName?: boolean;
  id: string;
  selected: number | null;
  onLeg: (route: SavedRouteResult, index: number) => void;
  onLine: (line: StreetLine) => void;
  onShown: (route: SavedRouteResult) => void;
  onFit: (route: SavedRouteResult) => void;
  onBack: () => void;
  onPlanAgain: (route: SavedRouteResult) => void;
}) {
  const remove = useDeleteRoadRoute();
  const saved = useSavedRoadRoute(id, remove.isIdle || remove.isError);
  // Kept as it was planned, and said in the units chosen now (outpost-immx).
  const units = useRoadUnits();
  const rename = useRenameRoadRoute();
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState(false);
  const nameId = useId();
  const shown = useRef<string | null>(null);
  const shownRef = useRef(onShown);
  shownRef.current = onShown;
  useEffect(() => {
    if (!saved.data) return;
    setName(saved.data.name);
    if (shown.current !== saved.data.id) {
      shown.current = saved.data.id;
      shownRef.current(saved.data.route);
    }
  }, [saved.data]);

  return (
    <div key="saved" className="flex min-h-0 flex-1 flex-col">
      {header(backLabel, onBack)}
      <div className="scroll-quiet grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-y-auto px-4 py-4">
        {saved.isPending ? (
          <div className="grid gap-3" aria-busy>
            <Skeleton className="h-7 w-2/3" />
            <Skeleton className="h-40" />
          </div>
        ) : saved.isError ? (
          <ErrorState error={saved.error} onRetry={() => saved.refetch()} />
        ) : (
          <>
            <div>
              <p className="text-micro font-medium text-ink-muted">{SAVED_KIND[saved.data.mode]}</p>
              {renameByName ? (
                <NameToRename
                  name={saved.data.name}
                  maxLength={160}
                  saving={rename.isPending}
                  onSave={(wanted, done) =>
                    rename.mutate(
                      { id, name: wanted },
                      {
                        onSuccess: (next) => {
                          toast.success(`Renamed it “${next.name}”.`);
                          done();
                        },
                      },
                    )
                  }
                />
              ) : (
                <h3 className="font-title text-lead break-words text-ink">{saved.data.name}</h3>
              )}
              <p className="text-small text-ink-muted">
                {saved.data.fromTo ? `${saved.data.fromTo}. ` : ""}Kept as it was planned, never planned again on opening: it opens and
                prints even if the routes or streets are removed from Offline maps.
              </p>
            </div>
            {renameByName ? null : (
              <form
                className="grid gap-2"
                aria-label="Rename this route"
                onSubmit={(event) => {
                  event.preventDefault();
                  const wanted = name.trim();
                  if (wanted && wanted !== saved.data.name)
                    rename.mutate({ id, name: wanted }, { onSuccess: (next) => toast.success(`Renamed it “${next.name}”.`) });
                }}
              >
                <label htmlFor={nameId} className="text-small font-medium text-ink">
                  Name
                </label>
                <div className="flex flex-wrap gap-2">
                  <Input
                    id={nameId}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={160}
                    enterKeyHint="done"
                    autoComplete="off"
                    className="min-w-0 flex-[1_1_10rem]"
                  />
                  <Button type="submit" loading={rename.isPending} disabled={!name.trim() || name.trim() === saved.data.name}>
                    Rename
                  </Button>
                </div>
              </form>
            )}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => onPlanAgain(saved.data.route)}>
                <Route /> Plan it again
              </Button>
              <Button variant="ghost" onClick={() => setDeleting(true)} className="text-danger">
                <Trash2 /> Delete
              </Button>
            </div>
            {"mode" in saved.data.route ? (
              <StreetsBody
                result={routeInUnits(saved.data.route, units)}
                name={saved.data.name}
                selected={selected}
                onLeg={(index) => onLeg(saved.data.route, index)}
                onLine={onLine}
                onFit={() => onFit(saved.data.route)}
                from={{ what: `the saved route “${saved.data.name}”`, path: "/maps?tab=routes" }}
              />
            ) : (
              <RouteBody
                route={routeInUnits(saved.data.route, units)}
                name={saved.data.name}
                selected={selected}
                onLeg={(index) => onLeg(saved.data.route, index)}
                onFit={() => onFit(saved.data.route)}
                from={{ what: `the saved road route “${saved.data.name}”`, path: "/maps?tab=routes" }}
              />
            )}
            <ConfirmDialog
              open={deleting}
              onOpenChange={setDeleting}
              title={`Delete “${saved.data.name}”?`}
              description="The saved route and its directions go. A PDF or GPX file of it already made is not touched."
              confirmLabel="Delete route"
              loading={remove.isPending}
              onConfirm={() =>
                remove.mutate(id, {
                  onSuccess: () => {
                    setDeleting(false);
                    toast.success(`Deleted “${saved.data.name}”.`);
                    onBack();
                  },
                })
              }
            />
          </>
        )}
      </div>
    </div>
  );
}

// ── The saved routes ──

export function SavedRoutesList({ onOpen }: { onOpen: (id: string) => void }) {
  const routes = useSavedRoadRoutes();
  // In the units chosen now, as each route's page and card say it (outpost-immx).
  const units = useRoadUnits();
  return (
    <section aria-labelledby="saved-road-routes" className="grid gap-2 border-t border-border pt-4">
      <h4 id="saved-road-routes" className="text-body font-semibold text-ink">
        Saved routes
      </h4>
      {routes.isPending ? (
        <Skeleton className="h-12" />
      ) : routes.isError ? (
        <ErrorState error={routes.error} onRetry={() => routes.refetch()} />
      ) : routes.data.length === 0 ? (
        <p className="text-small text-ink-muted">
          Routes you save are listed here, drives, walks and rides alike, to open, print, save as GPX or plan again.
        </p>
      ) : (
        <ul className="-mx-4 divide-y divide-border border-y border-border">
          {routes.data.map((route) => (
            <li key={route.id}>
              <button
                type="button"
                onClick={() => onOpen(route.id)}
                className="flex w-full items-start justify-between gap-3 px-4 py-2.5 text-left hover:bg-surface focus-visible:-outline-offset-2 max-md:min-h-11 md:pointer-coarse:min-h-11"
              >
                <span className="min-w-0">
                  <span className="block text-small font-medium text-ink">{route.name}</span>
                  <span className="block text-small text-ink-muted">
                    {SAVED_KIND[route.mode]}
                    {route.fromTo ? ` · ${route.fromTo}` : ""}
                  </span>
                </span>
                <span className="tabular shrink-0 text-right text-small text-ink">
                  {roadDistanceText(route.distanceM, units)}
                  <span className="block text-ink-muted">{roadDurationText(route.durationS)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
