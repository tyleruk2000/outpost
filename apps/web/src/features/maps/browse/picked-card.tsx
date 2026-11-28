/**
 * On a phone, the card of the one thing of the person's own that was picked (on the map, from a
 * list, from search or from a link): a saved place, a track, or a saved road route.
 */
import type { MarkerDto, SavedRouteResult, TrackDto } from "@outpost/shared";
import type { ReadoutFormat } from "../lib/coords";
import type { RouteMode } from "../road-route/street-words";
import type { RoutePointChoice } from "../road-route/words";
import { SavedPlaceCard, SavedRoadRouteCard, TrackCard } from "./cards";
import type { MeasuredFrom } from "./maps-list";
import type { Picked } from "./use-browse";

/** What the cards' buttons do, given by the Maps screen. */
export interface PickedActions {
  directionsTo: (marker: MarkerDto) => void;
  edit: (marker: MarkerDto) => void;
  /** Left out where there is no map to move a place on. */
  move?: (marker: MarkerDto) => void;
  toggleFavourite: (marker: MarkerDto) => void;
  showAll: (track: TrackDto) => void;
  showRoad: (route: SavedRouteResult) => void;
  planAgain: (points: Array<RoutePointChoice | null>, mode: RouteMode) => void;
  /** The thing's page in the sheet: a track's or a saved road route's. */
  details: (picked: Picked) => void;
  close: (picked: Picked) => void;
}

export function PickedCard({
  picked,
  markers,
  tracks,
  format,
  from,
  actions,
}: {
  picked: Picked;
  markers: MarkerDto[];
  tracks: TrackDto[];
  format: ReadoutFormat;
  from: MeasuredFrom | null;
  actions: PickedActions;
}) {
  if (picked.kind === "place") {
    const marker = markers.find((each) => each.id === picked.id);
    if (!marker) return null;
    return (
      <SavedPlaceCard
        key={`place ${marker.id}`}
        marker={marker}
        format={format}
        from={from}
        focusOnOpen={picked.focus}
        onDirections={() => actions.directionsTo(marker)}
        onEdit={() => actions.edit(marker)}
        onMove={actions.move ? () => actions.move?.(marker) : undefined}
        onToggleFavourite={() => actions.toggleFavourite(marker)}
        onClose={() => actions.close(picked)}
      />
    );
  }
  if (picked.kind === "track") {
    const track = tracks.find((each) => each.id === picked.id);
    if (!track) return null;
    return (
      <TrackCard
        key={`track ${track.id}`}
        track={track}
        focusOnOpen={picked.focus}
        onShowAll={() => actions.showAll(track)}
        onDetails={() => actions.details(picked)}
        onClose={() => actions.close(picked)}
      />
    );
  }
  return (
    <SavedRoadRouteCard
      key={`road ${picked.id}`}
      id={picked.id}
      onShow={actions.showRoad}
      onPlanAgain={actions.planAgain}
      onDetails={() => actions.details(picked)}
      onClose={() => actions.close(picked)}
    />
  );
}
