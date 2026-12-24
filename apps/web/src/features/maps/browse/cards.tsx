/**
 * One card for every thing (docs/development/maps-redesign.md, rule 3): the cards of the
 * person's own things, in the sheet's place on a phone. Each is a `MapCard` in the same order
 * as every other card: its name, one line saying what it is, one primary action, at most three
 * more, and Close.
 */
import { haversineMeters, type MarkerDto, roadDistanceText, roadDurationText, type SavedRouteResult, type TrackDto } from "@outpost/shared";
import { Move, Pencil, Route as RouteIcon, Scan, Star } from "lucide-react";
import { useEffect, useRef } from "react";
import { Joined } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { errorMessage } from "@/lib/api";
import { formatDistance } from "@/lib/map/geo";
import { MARKER_HEX } from "@/lib/map/palette";
import { iconOf, isDrawn, PLACE_ICON_NAMES } from "@/lib/map/place-icons";
import { cn } from "@/lib/utils";
import { formatPosition, type ReadoutFormat } from "../lib/coords";
import { trackSummary } from "../lib/tracks";
import { MapCard } from "../map-chrome";
import { useRoadUnits, useSavedRoadRoute } from "../road-route/data";
import { SAVED_KIND } from "../road-route/saved-route-page";
import { planAgain, type RouteMode } from "../road-route/street-words";
import type { RoutePointChoice } from "../road-route/words";
import { PlaceMark } from "../ui";
import type { MeasuredFrom } from "./maps-list";

/** The row of a card's actions: the primary first, then the others, wrapping rather than running off a narrow phone. */
const actionsRow = "mt-3 flex flex-wrap items-center gap-2";

/**
 * A saved place: pressed on the map, chosen from Places or the favourites, found by search, or opened from a link. Its
 * name with its icon and colour, its star beside Close; its note's first line (or where it is) and how far it is;
 * Directions; Edit (the place's form) and Move.
 */
export function SavedPlaceCard({
  marker,
  format,
  from,
  focusOnOpen,
  onDirections,
  onEdit,
  onMove,
  onToggleFavourite,
  onClose,
}: {
  marker: MarkerDto;
  format: ReadoutFormat;
  /** Where its distance is measured from: where the device is, else home. */
  from: MeasuredFrom | null;
  /** Opened from somewhere that has just gone (the search list, the Places page): the card takes the keyboard. */
  focusOnOpen?: boolean;
  onDirections: () => void;
  onEdit: () => void;
  /** Left out where there is no map to move it on. */
  onMove?: () => void;
  onToggleFavourite: () => void;
  onClose: () => void;
}) {
  const icon = iconOf(marker);
  const note = marker.note.split("\n")[0]?.trim();
  const meters = from ? haversineMeters(from.position.lat, from.position.lon, marker.lat, marker.lon) : null;
  return (
    <MapCard
      labelled
      focusOnOpen={focusOnOpen}
      title={
        <span className="flex items-start gap-2">
          <PlaceMark color={marker.color} icon={icon} className="mt-px" />
          <span className="min-w-0 font-title [overflow-wrap:anywhere]">
            {marker.name}
            {isDrawn(icon) ? <span className="sr-only">, {PLACE_ICON_NAMES[icon]}</span> : null}
          </span>
        </span>
      }
      // The star on the title's line, beside Close: in sight however narrow the card, where the row of actions wraps.
      action={
        <Button
          size="icon-sm"
          variant="ghost"
          aria-pressed={marker.isFavorite}
          aria-label={marker.isFavorite ? `Remove ${marker.name} from favourites` : `Make ${marker.name} a favourite`}
          onClick={onToggleFavourite}
          className="-mt-1"
        >
          <Star className={cn(marker.isFavorite ? "fill-lamp text-lamp" : "text-ink-muted")} />
        </Button>
      }
      onClose={onClose}
    >
      <p className={cn("text-small text-ink-muted", note ? "line-clamp-2" : "tabular font-mono text-[0.8125rem]")}>
        {note || formatPosition(marker.lat, marker.lon, format).text}
      </p>
      {meters !== null && from ? (
        <p className="tabular text-small text-ink">
          {meters < 10
            ? from.name === "where you are"
              ? "You are here"
              : `At ${from.name}`
            : `${formatDistance(meters)} from ${from.name}`}
        </p>
      ) : null}
      <div className={actionsRow}>
        <Button size="sm" variant="primary" onClick={onDirections}>
          <RouteIcon aria-hidden /> Directions
        </Button>
        <Button size="sm" onClick={onEdit}>
          <Pencil aria-hidden /> Edit
        </Button>
        {onMove ? (
          <Button size="sm" onClick={onMove}>
            <Move aria-hidden /> Move
          </Button>
        ) : null}
      </div>
    </MapCard>
  );
}

/** A short stroke in the route's colour, as it is drawn on the map. */
function Swatch({ color }: { color: string }) {
  return <span aria-hidden className="mt-2.5 h-1 w-5 shrink-0 rounded-full" style={{ background: color }} />;
}

/** A saved route drawn on the map or imported from a file: its length and climb; Show all of it; Details. */
export function TrackCard({
  track,
  focusOnOpen,
  onShowAll,
  onDetails,
  onClose,
}: {
  track: TrackDto;
  focusOnOpen?: boolean;
  onShowAll: () => void;
  onDetails: () => void;
  onClose: () => void;
}) {
  return (
    <MapCard
      labelled
      focusOnOpen={focusOnOpen}
      title={
        <span className="flex items-start gap-2">
          <Swatch color={MARKER_HEX[track.color]} />
          <span className="min-w-0 font-title [overflow-wrap:anywhere]">{track.name}</span>
        </span>
      }
      onClose={onClose}
    >
      <p className="tabular text-small text-ink-muted">{trackSummary(track)}</p>
      <div className={actionsRow}>
        <Button size="sm" variant="primary" onClick={onShowAll} disabled={!track.bounds}>
          <Scan aria-hidden /> Show all of it
        </Button>
        <Button size="sm" onClick={onDetails}>
          Details
        </Button>
      </div>
    </MapCard>
  );
}

/**
 * A saved road route (a drive, a walk or a ride planned in Directions): where it goes and how far; Plan it again, into
 * Directions; Details (the saved route's page). It is drawn on the map while its card is open.
 */
export function SavedRoadRouteCard({
  id,
  onShow,
  onPlanAgain,
  onDetails,
  onClose,
}: {
  id: string;
  /** Draws it on the map (and fits the map to it) once it has been read. */
  onShow: (route: SavedRouteResult) => void;
  onPlanAgain: (points: Array<RoutePointChoice | null>, mode: RouteMode) => void;
  onDetails: () => void;
  onClose: () => void;
}) {
  const saved = useSavedRoadRoute(id);
  // In the units chosen now, whatever it was planned in (outpost-immx).
  const units = useRoadUnits();
  const shown = useRef<string | null>(null);
  const show = useRef(onShow);
  show.current = onShow;
  useEffect(() => {
    if (!saved.data || shown.current === saved.data.id) return;
    shown.current = saved.data.id;
    show.current(saved.data.route);
  }, [saved.data]);

  if (saved.isPending) {
    return (
      <MapCard title="Saved route" onClose={onClose}>
        <div className="grid gap-2" aria-busy>
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-8 w-40" />
          <span className="sr-only">Loading the saved route</span>
        </div>
      </MapCard>
    );
  }
  if (saved.isError) {
    return (
      <MapCard title="Saved route" onClose={onClose}>
        <p className="text-small text-danger" role="alert">
          This route could not be read. {errorMessage(saved.error)}
        </p>
        <div className={actionsRow}>
          <Button size="sm" onClick={() => void saved.refetch()}>
            Try again
          </Button>
        </div>
      </MapCard>
    );
  }
  const route = saved.data;
  return (
    <MapCard labelled title={<span className="font-title [overflow-wrap:anywhere]">{route.name}</span>} onClose={onClose}>
      <p className="tabular text-small text-ink-muted">
        <Joined
          parts={[route.fromTo || SAVED_KIND[route.mode], roadDistanceText(route.distanceM, units), roadDurationText(route.durationS)]}
        />
      </p>
      <div className={actionsRow}>
        <Button
          size="sm"
          variant="primary"
          onClick={() => {
            const again = planAgain(route.route);
            onPlanAgain(again.points, again.mode);
          }}
        >
          <RouteIcon aria-hidden /> Plan it again
        </Button>
        <Button size="sm" onClick={onDetails}>
          Details
        </Button>
      </div>
    </MapCard>
  );
}
