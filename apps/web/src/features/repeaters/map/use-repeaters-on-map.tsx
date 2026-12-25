/**
 * Repeaters on the Maps screen: whether they are switched on (remembered in this
 * browser), keeping them drawn for the view, opening one when it is pressed, handing it
 * to the line-of-sight check, and the estimated ranges of those chosen.
 *
 * The Maps screen mounts this with one call and shows the card it returns. Everything
 * else about repeaters lives in this folder.
 */
import {
  bearingDegrees,
  formatMHz,
  haversineMeters,
  homeLabel,
  REPEATER_STATUS_NAMES,
  type RepeaterDetailResponse,
  type SightRange,
  toMaidenhead,
} from "@outpost/shared";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { useHome } from "@/features/households/home";
import type { MapEngine } from "@/features/maps/map/engine";
import { MapCard } from "@/features/maps/map-chrome";
import type { SightEnd } from "@/features/maps/radio/use-sight";
import { useStoredFlag } from "@/lib/device-storage";
import { EMPTY } from "@/lib/map/feature-collection";
import { formatBearing, formatDistance, type LatLon } from "@/lib/map/geo";
import { notify } from "@/lib/notify";
import { useRepeater, useRepeaterOverlay, useRepeatersOverview } from "../data";
import { accessParts, isApproximate, modesLine, precisionText, shiftWords, sourceOf } from "../words";
import { nearestHit, overlayBox, REPEATER_SOURCE, repeaterLabelDepth, repeatersData } from "./layers";
import { useRepeaterRange } from "./use-repeater-range";

const KEY = "outpost.maps.repeaters";

/** How much of the bottom of the map the repeater's card covers: on a phone it is most of the lower half. */
const cardCover = () => (window.matchMedia("(min-width: 48rem)").matches ? 0 : 290);

/** The two ends a line-of-sight check starts with. The first is null when the person is to choose it on the map. */
export type SightStart = [SightEnd | null, SightEnd];

export interface RepeatersOnMap {
  on: boolean;
  setOn(on: boolean): void;
  /** The card for the repeater that is open, or for having none to show. Null when there is nothing to say. */
  card: ReactNode | null;
  /** The open repeater's estimated range is drawn and its card folded to one line: on a phone the readout steps aside for the outline. */
  ranging: boolean;
  /** Ranges drawn with no repeater's card open: whose they are, their key and Hide, for under the search box. */
  notice: ReactNode | null;
}

/** The end of a line-of-sight path that a repeater makes, named so that the check says what its position is worth. */
export function sightEndOf(repeater: RepeaterDetailResponse["repeater"]): SightEnd | null {
  if (repeater.lat === null || repeater.lon === null) return null;
  // Short enough to be read whole in the panel, which gives an end's name one line.
  return {
    position: { lat: repeater.lat, lon: repeater.lon },
    name: isApproximate(repeater)
      ? `${repeater.callsign}: listed only to about ${formatDistance(repeater.positionPrecisionMeters ?? 0)}`
      : `${repeater.callsign}: listed position`,
  };
}

function RepeaterCard({
  detail,
  from,
  onSight,
  onClose,
  range,
  action,
  className,
}: {
  detail: RepeaterDetailResponse;
  /** Where distance and bearing are measured from, and what that place is called. */
  from: { position: LatLon; name: string } | null;
  onSight: (() => void) | undefined;
  onClose: () => void;
  /** The estimated range's switch and words; see use-repeater-range. */
  range: ReactNode;
  /** A button beside the close button: the estimated range's fold. */
  action?: ReactNode;
  /** Classes for the card, from the estimated range: a greatest height on a wide screen while it is on. */
  className?: string;
}) {
  const { repeater, list } = detail;
  const source = sourceOf(list);
  const access = accessParts(repeater);
  const placed = repeater.lat !== null && repeater.lon !== null;
  const locator = repeater.locator || (placed ? (toMaidenhead(repeater.lat!, repeater.lon!, 6) ?? "") : "");
  const meters = placed && from ? haversineMeters(from.position.lat, from.position.lon, repeater.lat!, repeater.lon!) : null;
  return (
    <MapCard title={repeater.callsign} onClose={onClose} closeLabel="Close this repeater" action={action} className={className}>
      <p className="tabular mt-0.5 text-body text-ink">
        <span className="font-mono text-[0.9375rem]">{formatMHz(repeater.outputHz)} MHz</span>, {shiftWords(repeater)}
      </p>
      <p className="tabular text-small text-ink">
        {[...access, modesLine(repeater)].filter(Boolean).join(" · ") || "No access details listed"}
      </p>
      {/* As on every card: its name, what it is, then what to do with it, before what more there is to read. */}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button asChild size="sm" variant="primary">
          <Link to={`/radio/repeaters/${repeater.id}`}>Details</Link>
        </Button>
        {onSight ? (
          <Button size="sm" onClick={onSight}>
            Check line of sight
          </Button>
        ) : null}
      </div>
      <p className="mt-1 text-small text-ink-muted">
        {[repeater.place, locator].filter(Boolean).join(" · ")}
        {meters !== null && from && meters >= 50 ? (
          <span className="tabular block text-ink">
            {isApproximate(repeater) ? "About " : ""}
            {formatDistance(meters)}, {formatBearing(bearingDegrees(from.position.lat, from.position.lon, repeater.lat!, repeater.lon!))}{" "}
            (true) from {from.name}
          </span>
        ) : null}
      </p>
      <p className="mt-1 text-small text-ink-muted">
        {REPEATER_STATUS_NAMES[repeater.status]}. {source.text}
        {source.age ? <span className="text-warning">, {source.age}</span> : null}.
      </p>
      {isApproximate(repeater) ? (
        <p className="mt-1 text-small text-ink-muted">
          Its position is listed only {precisionText(repeater)}, so the dot and any line of sight from it are rough.
        </p>
      ) : null}
      {range}
    </MapCard>
  );
}

export function useRepeatersOnMap({
  engine,
  browsing,
  here,
  onSight,
  onOpenOffline,
  extraRange,
}: {
  /** A point's estimated range, drawn with the repeaters' outlines by the same layers. */
  extraRange?: { range: SightRange; name: string; dim?: boolean } | null;
  engine: MapEngine | null;
  /** No tool is in hand, so a press on the map can open a repeater. */
  browsing: boolean;
  /** Where the device is, when it is being followed. */
  here: LatLon | null;
  /** Takes up the line-of-sight tool with these ends. */
  onSight: (start: SightStart) => void;
  /** Opens the part of the map's panel where terrain is downloaded, for the estimated range. */
  onOpenOffline?: () => void;
}): RepeatersOnMap {
  const location = useLocation();
  const navigate = useNavigate();
  const [on, setStored] = useStoredFlag(KEY);
  const [box, setBox] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [emptyDismissed, setEmptyDismissed] = useState(false);
  // Nothing is asked of the server about repeaters until they are switched on.
  const overview = useRepeatersOverview(on);
  const overlay = useRepeaterOverlay(on ? box : null, {});
  const { home } = useHome();
  const homeFrom = home
    ? { position: { lat: home.lat, lon: home.lon }, name: home.kind === "here" ? homeLabel(home, Date.now()) : home.name || "Home" }
    : null;
  const detail = useRepeater(selectedId);

  // Which part of the map to ask about: now, and each time the map comes to rest.
  useEffect(() => {
    if (!engine || !on) return;
    const read = () => {
      setBox(overlayBox(engine.getBounds()));
    };
    read();
    return engine.on("moveend", read);
  }, [engine, on]);

  const selected = detail.data?.repeater;
  const selectedAt = selected && selected.lat !== null && selected.lon !== null ? { lat: selected.lat, lon: selected.lon } : null;
  const ringLat = selectedAt?.lat;
  const ringLon = selectedAt?.lon;
  const range = useRepeaterRange({
    engine,
    visible: on,
    repeater: browsing && on && selectedId && selected ? selected : null,
    onOpenOffline,
    onClose: () => setSelectedId(null),
    extra: extraRange,
  });
  useEffect(() => {
    if (!engine) return;
    const ring = ringLat !== undefined && ringLon !== undefined ? { lat: ringLat, lon: ringLon, id: selectedId } : null;
    engine.setOverlay(REPEATER_SOURCE, on ? repeatersData(overlay.data, ring) : EMPTY);
  }, [engine, on, overlay.data, ringLat, ringLon, selectedId]);

  // On a phone the card covers the lower part of the map: the repeater it is about is kept clear of it.
  useEffect(() => {
    if (!engine || ringLat === undefined || ringLon === undefined) return;
    const covered = cardCover();
    const position = { lat: ringLat, lon: ringLon };
    if (covered > 0 && !engine.isInView(position, covered)) engine.panTo(position, covered);
  }, [engine, ringLat, ringLon]);

  // A press on a repeater (or its words) opens it; a press on a patch goes in closer to it; a press anywhere else
  // closes the card, as a press away from any card on the map does.
  const latest = useRef({ browsing, on, data: overlay.data });
  latest.current = { browsing, on, data: overlay.data };
  useEffect(() => {
    if (!engine) return;
    return engine.on("click", ({ point, hit }) => {
      const now = latest.current;
      if (!now.browsing || !now.on) return;
      // A saved place or a route under the press is what was meant: its card, not this one.
      const found = hit
        ? null
        : nearestHit(now.data, point, (position) => engine.project(position), 22, repeaterLabelDepth(engine.getZoom()));
      if (!found) {
        setSelectedId(null);
        return;
      }
      if (found.kind === "point" && found.id) setSelectedId(found.id);
      else engine.flyTo({ lat: found.lat, lon: found.lon }, Math.min(engine.getZoom() + 2, 14));
    });
  }, [engine]);

  // Putting a tool in hand, or switching repeaters off, closes the card.
  useEffect(() => {
    if (!browsing || !on) setSelectedId(null);
  }, [browsing, on]);

  const sightFrom = useCallback(
    (from: SightEnd | null) => {
      const end = selected ? sightEndOf(selected) : null;
      if (!end) return;
      setSelectedId(null);
      onSight([from, end]);
    },
    [selected, onSight],
  );

  // Links from the list and from search: /maps?repeater=…, with &sight=1 to go straight to the check.
  const handled = useRef<string | undefined>(undefined);
  const linked = new URLSearchParams(location.search).get("repeater");
  useEffect(() => {
    if (linked && handled.current !== location.key) {
      setStored(true);
      setSelectedId(linked);
    }
  }, [linked, location.key, setStored]);
  useEffect(() => {
    if (!engine || !linked || handled.current === location.key || selectedId !== linked) return;
    if (detail.isError) {
      handled.current = location.key;
      notify.error("That repeater is no longer held.");
      setSelectedId(null);
      return;
    }
    if (!detail.data) return;
    handled.current = location.key;
    const params = new URLSearchParams(location.search);
    const end = sightEndOf(detail.data.repeater);
    if (!end) {
      toast("That repeater has no position, so it is not on the map.", {
        action: { label: "Details", onClick: () => navigate(`/radio/repeaters/${linked}`) },
      });
    } else {
      engine.flyTo(end.position, Math.max(engine.getZoom(), 11), cardCover());
      if (params.get("range")) range.show(linked);
      if (params.get("sight")) {
        const match = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(params.get("from") ?? "");
        setSelectedId(null);
        onSight([match ? { position: { lat: Number(match[1]), lon: Number(match[2]) } } : null, end]);
      }
    }
    // The link has done its work; a reload should not do it again.
    for (const name of ["repeater", "sight", "from", "range"]) params.delete(name);
    const rest = params.toString();
    window.history.replaceState(window.history.state, "", `${location.pathname}${rest ? `?${rest}` : ""}`);
  }, [
    engine,
    linked,
    location.key,
    location.search,
    location.pathname,
    selectedId,
    detail.data,
    detail.isError,
    navigate,
    onSight,
    range.show,
  ]);

  // Switched on by hand: once it is known that there are some to draw, say how to use them and where the list is.
  const announce = useRef(false);
  const setOn = useCallback(
    (next: boolean) => {
      setStored(next);
      setEmptyDismissed(false);
      announce.current = next;
    },
    [setStored],
  );
  const drawable = overview.data?.withPosition;
  useEffect(() => {
    if (!on || !announce.current || drawable === undefined) return;
    announce.current = false;
    if (drawable === 0) return;
    const at = engine?.getCenter();
    toast("Repeaters are on the map. Press one for its details.", {
      action: {
        label: "Open the list",
        onClick: () =>
          navigate(
            `/radio/repeaters${at ? `?view=map&map=${at.lat.toFixed(4)},${at.lon.toFixed(4)},${engine?.getZoom().toFixed(2) ?? "9"}` : ""}`,
          ),
      },
    });
  }, [on, drawable, engine, navigate]);

  let card: ReactNode | null = null;
  if (browsing && on) {
    if (selectedId && detail.isPending) {
      card = (
        <MapCard title="Repeater" onClose={() => setSelectedId(null)}>
          <div className="mt-2 grid gap-2" aria-busy>
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-4 w-64" />
            <span className="sr-only">Loading the repeater</span>
          </div>
        </MapCard>
      );
    } else if (selectedId && detail.data) {
      // Where the device is when it is being followed; otherwise Home, as the Repeaters list measures from.
      const from = here ? { position: here, name: "where you are" } : homeFrom;
      card = range.folded ?? (
        <RepeaterCard
          detail={detail.data}
          from={from}
          onSight={selectedAt ? () => sightFrom(here ? { position: here, name: "Where you are" } : null) : undefined}
          onClose={() => setSelectedId(null)}
          range={range.control}
          action={range.foldButton}
          className={range.cardClass}
        />
      );
    } else if (overview.data && overview.data.withPosition === 0 && !emptyDismissed) {
      card = (
        <MapCard
          title={overview.data.total === 0 ? "No repeaters are held yet" : "None of your repeaters has a position"}
          onClose={() => setEmptyDismissed(true)}
          closeLabel="Dismiss"
        >
          <p className="mt-1 text-small text-ink-muted">
            {overview.data.total === 0
              ? // It said Outpost does not download a list itself, but the Repeaters screen gets a published list when asked
                // ("Get the list", sources-section.tsx) (outpost-6dsx).
                "Repeaters come from a list got or imported on the Repeaters screen, or are entered by hand."
              : "They are in the list, but with no position there is nothing to draw. A position or a locator can be added to an entry."}
          </p>
          <div className="mt-3">
            <Button asChild size="sm" variant="primary">
              <Link to="/radio/repeaters">Open repeaters</Link>
            </Button>
          </div>
        </MapCard>
      );
    }
  }

  return {
    on,
    setOn,
    card,
    ranging: Boolean(card && range.folded && card === range.folded),
    notice: selectedId ? null : range.notice,
  };
}
