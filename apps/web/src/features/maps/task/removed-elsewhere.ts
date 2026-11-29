/**
 * A saved place or a saved route removed on another device while its form is open here (the change arrives as a live
 * event and the list is read again). Saving would change something that is no longer there and fail every time; what
 * was typed or drawn is the person's work, so it is kept as a new place or a new route, and they are told plainly.
 * Only once the list is known: while it is being asked for again (a reconnect, a household switched) nothing changes.
 */
import type { MarkerDto, TrackDto } from "@outpost/shared";
import { type Dispatch, type SetStateAction, useEffect } from "react";
import { toast } from "sonner";
import type { PlaceDraft } from "../panels/places";
import type { RouteDraft } from "../panels/route-editor";

export function useRemovedElsewhere({
  draft,
  setDraft,
  markers,
  routeDraft,
  setRouteDraft,
  tracks,
  deletingHere,
}: {
  draft: PlaceDraft | null;
  setDraft: Dispatch<SetStateAction<PlaceDraft | null>>;
  markers: MarkerDto[] | undefined;
  routeDraft: RouteDraft | null;
  setRouteDraft: Dispatch<SetStateAction<RouteDraft | null>>;
  tracks: TrackDto[] | undefined;
  /** The place being deleted here, from its own form: gone, but not elsewhere. */
  deletingHere?: string;
}): void {
  const placeId = draft?.id;
  const placeGone = Boolean(placeId && placeId !== deletingHere && markers && !markers.some((marker) => marker.id === placeId));
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the place is found to have gone
  useEffect(() => {
    if (!placeGone) return;
    setDraft((current) => (current && current.id === placeId ? { ...current, id: undefined } : current));
    toast(`“${draft?.name.trim() || "The place"}” was removed on another device. Save keeps it as a new place.`);
  }, [placeGone, placeId]);

  const trackId = routeDraft?.trackId;
  const routeGone = Boolean(trackId && tracks && !tracks.some((track) => track.id === trackId));
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the route is found to have gone
  useEffect(() => {
    if (!routeGone) return;
    setRouteDraft((current) =>
      current && current.trackId === trackId ? { ...current, trackId: undefined, replacesRecording: undefined } : current,
    );
    toast(`“${routeDraft?.name.trim() || "The route"}” was removed on another device. Save keeps it as a new route.`);
  }, [routeGone, trackId]);
}
