/**
 * "Reachable from here": the areas reachable from a point by car or bicycle (up to 2 hours)
 * or on foot (up to 8 hours), from the menu a long press or a right-click opens and from
 * the quick search (/maps?reach=1, and /maps?reach=1&mode=walk on foot). Each way keeps its own time. A time draws up to three areas, one inside
 * another (2 hours on foot: 30 minutes, 1 and 2 hours), as steps of one hue with an outline
 * of its own for each, said in a card with a legend, the source ("Streets", or "Main roads
 * only" where the optional streets service is not installed) and what the times leave out
 * ("Free-flowing traffic, no stops", and no rests counted on a long walk). Printed with the
 * map (print/overlays.ts).
 *
 * The server works it out (`POST /api/streets/reach`): over every street where streets are
 * built, else over Outpost's own main roads for a drive, which every installation with a
 * road network can do. On foot it is the terrain walk instead (walk/walk-reach.tsx): over
 * the installed terrain with Tobler's hiking function, faster on the map's paths, barred by
 * water and cliffs, at a pace of the person's choosing. The streets service has no heights,
 * so its walking areas would take Snowdon as flat; the terrain walk needs no streets at all.
 */
import {
  type RoadCoverageCountry,
  STREETS_REACH_MINUTES,
  type StreetsReachMode,
  type StreetsReachRequest,
  type StreetsStatusResponse,
  WALK_PACES,
  type WalkPaceId,
} from "@outpost/shared";
import { ChevronDown, ChevronUp, CircleAlert, Printer } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Badge, Segmented, Spinner } from "@/components/ui/misc";
import { errorMessage } from "@/lib/api";
import { EMPTY } from "@/lib/map/feature-collection";
import { formatDistance, type LatLon } from "@/lib/map/geo";
import { useIsDesktop, useStoredState } from "../hooks";
import type { MapEngine } from "../map/engine";
import { MapCard } from "../map-chrome";
import { useRoadCoverage } from "../road-route/data";
import { AddRoadsButton, CountryProgress, progressText } from "../road-route/route-needs";
import { addStreetsLabel, reachTimeShort, reachTimeText, streetsMissFor, unavailableLine } from "../road-route/street-words";
import { useStreetsReach, useStreetsStatus } from "../road-route/streets-data";
import { dockedCardRoom } from "../use-map-padding";
import { formatWalkTime, walkReaches } from "../walk/walk-map";
import { useWalkArea } from "../walk/walk-reach";
import { REACH_DASHES, REACH_FILL_OPACITY, REACH_SOURCE, reachBounds, reachData, setReachShown } from "./reach-map";

const PREFS_KEY = "outpost.maps.reach";

type ReachTimes = Record<StreetsReachMode, number>;

interface ReachPrefs {
  mode: StreetsReachMode;
  /** The time chosen for each way: a walk keeps its 4 hours while a drive keeps its 30 minutes. */
  minutes: ReachTimes;
  /** The walking pace (WALK_PACES); a fit adult's when not chosen. */
  pace?: WalkPaceId;
}

/** Half an hour by car or bicycle, an hour on foot. */
export const REACH_DEFAULT_MINUTES: ReachTimes = { drive: 30, cycle: 30, walk: 60 };

const MODES = ["drive", "walk", "cycle"] as const;

const isPrefs = (value: unknown): value is ReachPrefs => {
  if (typeof value !== "object" || value === null) return false;
  const prefs = value as ReachPrefs;
  return (
    (MODES as readonly string[]).includes(prefs.mode) &&
    typeof prefs.minutes === "object" &&
    prefs.minutes !== null &&
    MODES.every((mode) => (STREETS_REACH_MINUTES[mode] as readonly number[]).includes(prefs.minutes[mode])) &&
    (prefs.pace === undefined || WALK_PACES.some((pace) => pace.id === prefs.pace))
  );
};

/** The pace chosen in How far on foot, before it was a way of Reachable from here: kept, so it is not asked again. */
function earlierPace(): WalkPaceId {
  try {
    const kept = JSON.parse(localStorage.getItem("outpost.maps.walk") ?? "null") as { pace?: string } | null;
    return WALK_PACES.find((pace) => pace.id === kept?.pace)?.id ?? "standard";
  } catch {
    return "standard";
  }
}

export const REACH_MODES: Array<{ value: StreetsReachMode; label: string }> = [
  { value: "drive", label: "Drive" },
  { value: "cycle", label: "Cycle" },
  { value: "walk", label: "Walk" },
];

/**
 * The areas drawn for the time chosen, shortest first: the time itself and up to two
 * shorter ones that read as steps (about a half and a quarter of it).
 */
const AREAS: Record<StreetsReachMode, Record<number, number[]>> = {
  drive: { 15: [15], 30: [15, 30], 60: [15, 30, 60], 90: [30, 60, 90], 120: [30, 60, 120] },
  cycle: { 15: [15], 30: [15, 30], 60: [15, 30, 60], 90: [30, 60, 90], 120: [30, 60, 120] },
  walk: { 30: [30], 60: [30, 60], 120: [30, 60, 120], 240: [60, 120, 240], 360: [120, 240, 360], 480: [120, 240, 480] },
};
export const reachAreas = (mode: StreetsReachMode, minutes: number): number[] => AREAS[mode][minutes] ?? [minutes];

/** The choices for a way: short on the button ("8 h"), in full for a screen reader ("8 hours"). */
const timeOptions = (mode: StreetsReachMode) =>
  STREETS_REACH_MINUTES[mode].map((minutes) => ({
    value: String(minutes),
    label: (
      <>
        <span aria-hidden>{reachTimeShort(minutes)}</span>
        <span className="sr-only">{reachTimeText(minutes)}</span>
      </>
    ),
  }));

/** Whether this way can be drawn here now. */
export function reachAvailable(status: StreetsStatusResponse | undefined, mode: StreetsReachMode): boolean {
  if (!status) return false;
  return mode === "drive" ? status.modes.reach.drive !== null : status.modes.reach[mode];
}

/** A small picture of one step (0 the shortest time): its share of the hue, and its outline. */
export function ReachSwatch({ step, steps }: { step: number; steps: number }) {
  const dash = REACH_DASHES[step] ?? null;
  // The nested areas lie one over another: the shortest time is covered `steps` times.
  const opacity = 1 - (1 - REACH_FILL_OPACITY) ** steps;
  return (
    <svg aria-hidden width="28" height="18" viewBox="0 0 28 18" className="shrink-0">
      <rect x="1" y="1" width="26" height="16" rx="2" fill="var(--map-walk)" fillOpacity={opacity} />
      <rect
        x="1"
        y="1"
        width="26"
        height="16"
        rx="2"
        fill="none"
        stroke="var(--map-walk)"
        strokeWidth="2"
        strokeDasharray={dash ? dash.map((each) => each * 2).join(" ") : undefined}
      />
    </svg>
  );
}

/** "France has no roads yet. [Add roads for France]", for the point's own country. */
function NoRoadsHere({ country, onAdd }: { country: RoadCoverageCountry | null; onAdd: (countries?: readonly string[]) => void }) {
  const text = !country
    ? "A drive's reach is worked out from the routes kept on this device, and none are kept for here yet."
    : country.state === "part"
      ? `Only part of ${country.name} has roads, and this point is outside it.`
      : `${country.name} has no roads yet.`;
  return (
    <div className="grid justify-items-start gap-2">
      <p className="text-small text-ink">{text}</p>
      {country?.progress?.phase === "failed" ? (
        <p className="text-small text-ink-muted">
          {country.name}: {progressText(country.progress)}.
        </p>
      ) : null}
      {country ? (
        <AddRoadsButton countries={[country]} onAdd={(codes) => onAdd(codes)} size="sm" all={country.state === "part"} />
      ) : (
        <Button size="sm" variant="primary" onClick={() => onAdd([])}>
          Keep a map of…
        </Button>
      )}
    </div>
  );
}

export interface ReachTool {
  /** Shows what is reachable from a point; `mode`, when given, is the way chosen (on foot, from a link). */
  start(position: LatLon, name?: string | null, mode?: StreetsReachMode): void;
  stop(): void;
  card: ReactNode | null;
}

export function useReach({
  engine,
  where,
  onOpenStreets,
  onOpenNetworks,
  onOpenOffline,
  onPrint,
}: {
  engine: MapEngine | null;
  /** The point's coordinates in the readout's format, for the card. */
  where: (position: LatLon) => string;
  onOpenStreets: (country?: string | null) => void;
  /** Opens Map data's add flow with roads for routes for these countries (two letters each). */
  onOpenNetworks: (countries?: readonly string[]) => void;
  /** Opens Offline maps to add terrain, which a walk needs. */
  onOpenOffline?: () => void;
  /** Takes up the page to print with what is shown (the map's own print, with the areas and their key). */
  onPrint?: () => void;
}): ReachTool {
  const [at, setAt] = useState<{ position: LatLon; name: string | null } | null>(null);
  const isDesktop = useIsDesktop();
  /** On a phone, opened again after the card folded itself once the areas were drawn. */
  const [unfolded, setUnfolded] = useState(false);
  const [prefs, setPrefs] = useStoredState<ReachPrefs>(PREFS_KEY, isPrefs, { mode: "drive", minutes: REACH_DEFAULT_MINUTES });
  const status = useStreetsStatus();
  // Without the streets service a drive (over main roads) and a walk (over terrain) can be drawn; a ride needs streets.
  const mode: StreetsReachMode = prefs.mode;
  const minutes = prefs.minutes[mode];
  const pace = prefs.pace ?? earlierPace();
  // The point's country and where its roads stand, worked out on this device: what to offer is for there, never home.
  const coverage = useRoadCoverage(at ? [at.position] : []);
  const here = at ? (coverage.data?.countries[0] ?? null) : null;
  const country = here ? { code: here.code, name: here.name } : null;
  const roadsHere =
    mode === "drive" && here && here.state !== "ready" ? (
      here.state === "downloading" ? (
        <div className="grid gap-2" role="status">
          <CountryProgress country={here} />
          <p className="text-small text-ink-muted">You can leave this screen.</p>
        </div>
      ) : (
        <NoRoadsHere country={here} onAdd={onOpenNetworks} />
      )
    ) : null;
  const available =
    mode !== "walk" &&
    !(at && coverage.isPending) &&
    reachAvailable(status.data, mode) &&
    roadsHere === null &&
    !(mode !== "drive" && streetsMissFor(status.data, country));
  const request = useMemo<StreetsReachRequest | null>(
    () =>
      at && available
        ? {
            point: { lat: at.position.lat, lon: at.position.lon, ...(at.name ? { name: at.name } : {}) },
            mode,
            minutes: reachAreas(mode, minutes),
          }
        : null,
    [at, available, mode, minutes],
  );
  const reach = useStreetsReach(request);
  const shown = at && request ? reach.data : undefined;
  const card = useRef<HTMLDivElement>(null);
  const clearBottom = useCallback(() => (card.current?.closest(".outpost-map-card")?.getBoundingClientRect().height ?? 0) + 16, []);
  const dockedRoom = useCallback(() => dockedCardRoom(card.current), []);
  const walk = useWalkArea({
    engine,
    at: at && mode === "walk" ? at.position : null,
    minutes,
    pace,
    onPace: (next) => setPrefs((current) => ({ ...current, pace: next })),
    ...(onOpenOffline ? { onOpenOffline } : {}),
    clearBottom,
    dockedRoom,
  });

  // On the map while the card is open, and kept for the print overlays.
  useEffect(() => {
    engine?.setOverlay(REACH_SOURCE, shown ? reachData(shown) : EMPTY);
    setReachShown(shown ?? null);
  }, [engine, shown]);
  useEffect(
    () => () => {
      engine?.setOverlay(REACH_SOURCE, EMPTY);
      setReachShown(null);
    },
    [engine],
  );

  // Once known, the largest area is brought into view, clear of the card.
  const fitted = useRef<number | null>(null);
  useEffect(() => {
    if (!engine || !shown || fitted.current === shown.madeAt) return;
    fitted.current = shown.madeAt;
    engine.fitBounds(reachBounds(shown), { clearBottom: clearBottom(), maxZoom: 14, keepClear: { bottom: dockedRoom() } });
  }, [engine, shown, clearBottom, dockedRoom]);

  const stop = () => {
    setAt(null);
    fitted.current = null;
  };

  const notHere = () => {
    if (!status.data) return null;
    // Cycling and walking need streets; a drive needs streets or roads for the point's country.
    if (mode === "cycle") {
      const { text, action } = unavailableLine(status.data, { way: "reach-cycle", country });
      return (
        <div className="grid justify-items-start gap-2">
          <p className="text-small text-ink">{text}</p>
          {action === "add" ? (
            <Button size="sm" variant="primary" onClick={() => onOpenStreets(country?.code)}>
              {addStreetsLabel(country)}
            </Button>
          ) : action === "progress" ? (
            <Button size="sm" onClick={() => onOpenStreets()}>
              See its progress
            </Button>
          ) : null}
        </div>
      );
    }
    return roadsHere ?? <NoRoadsHere country={null} onAdd={onOpenNetworks} />;
  };

  // On a phone the card folds once the areas are drawn, so that they show larger: the key stays, the choices fold away.
  const drawn = mode === "walk" ? walkReaches(walk.reach.data) : Boolean(shown);
  const foldable = !isDesktop && drawn;
  const folded = foldable && !unfolded;
  const legend = shown ? (
    <ul aria-label="Legend" className={folded ? "flex flex-wrap gap-x-4 gap-y-1.5" : "grid gap-1.5"}>
      {shown.areas.features.map((feature, index, all) => (
        <li key={feature.properties.minutes} className="flex items-center gap-2.5 text-small text-ink">
          <ReachSwatch step={index} steps={all.length - index} />
          Within {reachTimeText(feature.properties.minutes)}
        </li>
      ))}
    </ul>
  ) : null;

  const content = at ? (
    <MapCard
      title="Reachable from here"
      onClose={stop}
      closeLabel="Stop showing what is reachable"
      action={
        foldable ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={folded ? "Show the choices" : "Fold the card"}
            aria-expanded={!folded}
            onClick={() => setUnfolded(folded)}
            className="-mt-1 max-w-none"
          >
            {folded ? <ChevronUp /> : <ChevronDown />}
          </Button>
        ) : null
      }
    >
      {folded ? (
        <div ref={card} className="mt-1 grid grid-cols-[minmax(0,1fr)] gap-1.5" data-testid="reach-card">
          {mode === "walk" ? (
            <p className="text-small text-ink">
              On foot within {formatWalkTime(minutes)}:{" "}
              {walk.reach.data && walk.reach.data.furthestMeters > 0
                ? `as far as ${formatDistance(walk.reach.data.furthestMeters)}, straight-line.`
                : "nowhere is within reach."}
            </p>
          ) : (
            <>
              {legend}
              <p className="text-micro text-ink-muted">{shown?.credit}</p>
            </>
          )}
        </div>
      ) : (
        <div ref={card} className="mt-1 grid grid-cols-[minmax(0,1fr)] gap-2.5" data-testid="reach-card">
          <p className="tabular text-small text-ink-muted">
            From {at.name ?? where(at.position)}
            {mode === "walk" ? walk.ground : ""}
          </p>
          <Segmented<StreetsReachMode>
            label="Way of travelling"
            value={mode}
            onChange={(next) => setPrefs((current) => ({ ...current, mode: next }))}
            options={REACH_MODES}
          />
          <Segmented
            // Each way has its own times (up to 2 hours by car or bicycle, 8 on foot), and keeps the one chosen for it.
            label="Time"
            value={String(minutes)}
            onChange={(next) => setPrefs((current) => ({ ...current, minutes: { ...current.minutes, [mode]: Number(next) } }))}
            options={timeOptions(mode)}
          />
          <div aria-live="polite">
            {mode === "walk" ? (
              walk.body
            ) : status.isPending || (at && coverage.isPending) || (request && reach.isPending) ? (
              <p className="flex items-center gap-2 text-small text-ink-muted">
                <Spinner label="Working out the areas" delay /> Working out what is reachable
              </p>
            ) : status.isError ? (
              <Notice tone="danger" icon={<CircleAlert />} title="Could not tell what can be drawn">
                {errorMessage(status.error)}
              </Notice>
            ) : !available ? (
              notHere()
            ) : reach.isError ? (
              <Notice
                tone="danger"
                icon={<CircleAlert />}
                title="The areas could not be worked out"
                action={
                  <Button size="sm" variant="ghost" onClick={() => reach.refetch()}>
                    Try again
                  </Button>
                }
              >
                {errorMessage(reach.error)}
              </Notice>
            ) : shown ? (
              <div className="grid gap-2">
                {legend}
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink-muted">
                  <Badge>{shown.label}</Badge>
                  {shown.note}
                </p>
                <p className="text-micro text-ink-muted">{shown.credit}</p>
              </div>
            ) : null}
          </div>
          {mode === "walk" ? walk.details : null}
          {onPrint && drawn ? (
            <Button size="sm" variant="ghost" className="justify-self-start max-md:min-h-11 md:pointer-coarse:min-h-11" onClick={onPrint}>
              <Printer aria-hidden /> Print or save as PDF
            </Button>
          ) : null}
        </div>
      )}
    </MapCard>
  ) : null;

  return {
    start(position, name = null, way) {
      fitted.current = null;
      setUnfolded(false);
      if (way) setPrefs((current) => ({ ...current, mode: way }));
      setAt({ position, name });
    },
    stop,
    card: content,
  };
}
