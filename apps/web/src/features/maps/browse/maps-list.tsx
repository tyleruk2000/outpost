/**
 * The Maps list: the phone's sheet while browsing (docs/development/maps-redesign.md, part 2).
 * Raised, it is one list: Places, Routes and Sun, each leading to what its tab held as a page in
 * the sheet, then the favourite places, nearest first, each opening its place's card. Its first
 * line (the handle, Nearest and Directions) belongs to the sheet itself.
 */
import { haversineMeters, type MarkerDto } from "@outpost/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import { MapPin, Route, Sun } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { formatDistance, type LatLon } from "../lib/geo";
import { iconOf, isDrawn, PLACE_ICON_NAMES } from "../lib/place-icons";
import { PlaceMark } from "../ui";
import { SheetGroupHeading, SheetRow } from "./sheet";
import type { SheetPage } from "./sheet-page";

/** Where distances in the list are measured from: where the device is, else home. */
export interface MeasuredFrom {
  position: LatLon;
  /** "where you are", "home". */
  name: string;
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
}: {
  markers: UseQueryResult<MarkerDto[]>;
  /** The saved routes of both kinds, when known. */
  routeCount: number | undefined;
  from: MeasuredFrom | null;
  onPage: (page: Exclude<SheetPage, "maps">) => void;
  onPlace: (marker: MarkerDto) => void;
}) {
  const heading = useId();
  const favourites = markers.data ? favouritesNearest(markers.data, from?.position ?? null) : [];
  return (
    <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto pb-4">
      <h2 className="sr-only">Maps</h2>
      <ul className="divide-y divide-border border-y border-border">
        <li>
          <SheetRow icon={<MapPin aria-hidden />} name="Places" trailing={markers.data?.length} more onClick={() => onPage("places")} />
        </li>
        <li>
          <SheetRow icon={<Route aria-hidden />} name="Routes" trailing={routeCount} more onClick={() => onPage("routes")} />
        </li>
        <li>
          <SheetRow icon={<Sun aria-hidden />} name="Sun" more onClick={() => onPage("sun")} />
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
