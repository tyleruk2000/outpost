/**
 * The Maps list: the phone's sheet while browsing (docs/development/maps-redesign.md, part 2).
 * Raised, it is one list: Places, Routes and Sun, each leading to what its tab held as a page in
 * the sheet, then the favourite places, nearest first, each opening its place's card. Its first
 * line (the handle, Nearest and Directions) belongs to the sheet itself.
 */
import { haversineMeters, type MarkerDto } from "@outpost/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import { MapPin, Route, Sun } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { formatDistance, type LatLon } from "@/lib/map/geo";
import { iconOf, isDrawn, PLACE_ICON_NAMES } from "@/lib/map/place-icons";
import { PlaceMark } from "../ui";
import { SheetGroupHeading, SheetRow } from "./sheet";
import type { SheetPage } from "./sheet-page";

/** Where distances in the list are measured from: where the device is, else home. */
export interface MeasuredFrom {
  position: LatLon;
  /** "where you are", "home". */
  name: string;
}

/** A position the device gave longer ago than this is not "where you are" any more. */
const FRESH_FIX_MS = 300_000;

/**
 * Where distances to the person's own places are measured from: where the device is, while it is followed and has said
 * so lately; else home; else nowhere.
 */
export function measuredFromOf(
  fix: { lat: number; lon: number; at?: number } | null,
  state: "off" | "waiting" | "following",
  home: { name: string; lat: number; lon: number } | null,
  now = Date.now(),
): MeasuredFrom | null {
  if (fix && state === "following" && now - (fix.at ?? now) < FRESH_FIX_MS) {
    return { position: { lat: fix.lat, lon: fix.lon }, name: "where you are" };
  }
  return home ? { position: { lat: home.lat, lon: home.lon }, name: home.name || "home" } : null;
}

/**
 * The count beside Routes: the tracks and the saved road routes. Where the road routes cannot be read, the tracks'
 * count with "+": what is known, and nothing false. Nothing while the tracks are on their way.
 */
export function routeCountOf(tracks: UseQueryResult<unknown[]>, roads: UseQueryResult<unknown[]>): string | undefined {
  if (!tracks.data) return undefined;
  if (roads.data) return String(tracks.data.length + roads.data.length);
  return roads.isError ? `${tracks.data.length}+` : undefined;
}

/** The starred places, nearest to `from` first; in name order when there is nowhere to measure from. */
export function favouritesNearest(markers: MarkerDto[], from: LatLon | null): Array<{ marker: MarkerDto; meters: number | null }> {
  return markers
    .filter((marker) => marker.isFavorite)
    .map((marker) => ({ marker, meters: from ? haversineMeters(from.lat, from.lon, marker.lat, marker.lon) : null }))
    .sort((a, b) => (a.meters ?? 0) - (b.meters ?? 0) || a.marker.name.localeCompare(b.marker.name, "en"));
}

export function MapsList({
  markers,
  routeCount,
  from,
  onPage,
  onPlace,
  focusRow,
}: {
  markers: UseQueryResult<MarkerDto[]>;
  /** The saved routes of both kinds, as `routeCountOf` words it; nothing while it is not known. */
  routeCount: string | undefined;
  from: MeasuredFrom | null;
  onPage: (page: Exclude<SheetPage, "maps">) => void;
  onPlace: (marker: MarkerDto) => void;
  /** Coming back from one of its pages: the row that opened it takes the keyboard again (WCAG 2.4.3). */
  focusRow?: Exclude<SheetPage, "maps">;
}) {
  const heading = useId();
  const rows = useRef<Partial<Record<Exclude<SheetPage, "maps">, HTMLButtonElement | null>>>({});
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the list comes back
  useEffect(() => {
    if (focusRow) rows.current[focusRow]?.focus();
  }, []);
  const favourites = markers.data ? favouritesNearest(markers.data, from?.position ?? null) : [];
  return (
    <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto pb-4">
      <h2 className="sr-only">Maps</h2>
      <ul className="divide-y divide-border border-y border-border">
        <li>
          <SheetRow
            ref={(element) => {
              rows.current.places = element;
            }}
            icon={<MapPin aria-hidden />}
            name="Places"
            trailing={markers.data ? String(markers.data.length) : undefined}
            more
            onClick={() => onPage("places")}
          />
        </li>
        <li>
          <SheetRow
            ref={(element) => {
              rows.current.routes = element;
            }}
            icon={<Route aria-hidden />}
            name="Routes"
            trailing={routeCount}
            more
            onClick={() => onPage("routes")}
          />
        </li>
        <li>
          <SheetRow
            ref={(element) => {
              rows.current.sun = element;
            }}
            icon={<Sun aria-hidden />}
            name="Sun"
            more
            onClick={() => onPage("sun")}
          />
        </li>
      </ul>
      {markers.isPending ? (
        <div className="grid gap-2 px-4 pt-4" aria-busy>
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <span className="sr-only">Loading your favourite places</span>
        </div>
      ) : markers.isError ? (
        <div className="grid justify-items-start gap-2 px-4 pt-4" role="alert">
          <p className="text-small text-ink-muted">Your saved places could not be read.</p>
          <Button size="sm" onClick={() => void markers.refetch()}>
            Try again
          </Button>
        </div>
      ) : favourites.length > 0 ? (
        <section aria-labelledby={heading}>
          <SheetGroupHeading id={heading}>Favourites</SheetGroupHeading>
          <ul aria-label="Favourite places" className="divide-y divide-border border-y border-border">
            {favourites.map(({ marker, meters }) => (
              <li key={marker.id}>
                <SheetRow
                  icon={<PlaceMark color={marker.color} icon={iconOf(marker)} />}
                  name={
                    <>
                      <span data-name>{marker.name}</span>
                      {isDrawn(iconOf(marker)) ? <span className="sr-only">, {PLACE_ICON_NAMES[iconOf(marker)]}</span> : null}
                    </>
                  }
                  line={marker.note ? <span className="line-clamp-1">{marker.note.split("\n")[0]}</span> : undefined}
                  trailing={meters !== null ? formatDistance(meters) : undefined}
                  onClick={() => onPlace(marker)}
                />
              </li>
            ))}
          </ul>
          {from ? <p className="px-4 pt-2 text-micro text-ink-muted">Nearest to {from.name} first.</p> : null}
        </section>
      ) : null}
    </div>
  );
}
