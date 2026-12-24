/**
 * What the Maps screen itself draws over the map: saved places, the routes that are shown, the line of a road route
 * or the two ends of Directions, the point under the pointer on a route's profile, what is held offline, and the pin
 * of a place in hand or a found point (which the engine reports back as it is dragged). The layers other features
 * draw (repeaters, what was heard, reference records) are their own hooks.
 */
import type { MapOverview, MarkerDto, TrackDto, TrackWithGeometryDto } from "@outpost/shared";
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useMemo, useState } from "react";
import { EMPTY } from "@/lib/map/feature-collection";
import type { LatLon } from "@/lib/map/geo";
import { MARKER_HEX } from "@/lib/map/palette";
import { iconOf, pinGlyphOf } from "@/lib/map/place-icons";
import { useTrackGeometries } from "./data";
import { roadLine } from "./directions/shown-line";
import { endsData } from "./directions/words";
import { PREVIEW_TRACK_ID } from "./find-route/words";
import type { MapEngine } from "./map/engine";
import { coverageData, markersData, pointData, tracksData } from "./map/overlays";
import type { PlaceDraft } from "./panels/places";
import { ROAD_ROUTE_SOURCE, shownRouteData } from "./road-route/layers";
import type { PlaceMove } from "./use-move-place";

export function useMapOverlays({
  engine,
  container,
  markers,
  tracks,
  hiddenTracks,
  trackId,
  reshapingId,
  routePreview,
  road,
  profilePoint,
  offlineVisible,
  overview,
  draft,
  setDraft,
  moving,
  setMoving,
  movingMarker,
  pin,
  primary,
  following,
}: {
  engine: MapEngine | null;
  /** The element the map is drawn in, for whether the map itself has the keyboard. */
  container: RefObject<HTMLDivElement | null>;
  markers: MarkerDto[] | undefined;
  tracks: TrackDto[] | undefined;
  hiddenTracks: string[];
  /** The route that is open. */
  trackId: string | null;
  /** The route whose shape is being changed: drawn by the drawing tool instead, with its points. */
  reshapingId: string | null;
  /** A route being previewed in "Find a route". */
  routePreview: TrackWithGeometryDto | null;
  /** The lines a saved road route and Directions show, and Directions' ends (directions/shown-line.ts). */
  road: Parameters<typeof roadLine>[0];
  profilePoint: LatLon | null;
  /** Offline maps is open, or an area is being drawn to keep: what is held is outlined. */
  offlineVisible: boolean;
  overview: MapOverview | undefined;
  draft: PlaceDraft | null;
  setDraft: Dispatch<SetStateAction<PlaceDraft | null>>;
  moving: PlaceMove | null;
  setMoving: Dispatch<SetStateAction<PlaceMove | null>>;
  movingMarker: MarkerDto | undefined;
  /** A found point that has not been saved. */
  pin: { position: LatLon; title: string } | null;
  /** The theme's primary colour, for a found point's pin. */
  primary: string;
  /** A place is put where the cross is on a phone: the cross is the place, and no pin is drawn. */
  following: boolean;
}) {
  const [mapHasKeyboard, setMapHasKeyboard] = useState(false);

  const allTracks = tracks ?? [];
  const visibleIds = useMemo(
    () => (tracks ?? []).filter((track) => !hiddenTracks.includes(track.id)).map((track) => track.id),
    [tracks, hiddenTracks],
  );
  const geometries = useTrackGeometries(visibleIds);
  const selectedTrack = allTracks.find((track) => track.id === trackId) ?? null;

  useEffect(() => {
    // The place being edited or moved is shown as a pin instead of its dot.
    engine?.setOverlay("o-markers", markersData(markers ?? [], moving?.id ?? draft?.id ?? null));
  }, [engine, markers, draft?.id, moving?.id]);

  useEffect(() => {
    if (!engine) return;
    // Colour and name come from the list, which is refreshed first when a route is changed.
    const current = geometries
      .filter((geometry) => geometry.id !== reshapingId)
      .map((geometry) => ({ ...geometry, ...(tracks?.find((track) => track.id === geometry.id) ?? {}) }));
    // A route being previewed in "Find a route" is drawn like a chosen one, though it is not saved yet.
    const data = tracksData(routePreview ? [...current, routePreview] : current, routePreview ? PREVIEW_TRACK_ID : trackId);
    engine.setOverlay("o-tracks", data.lines);
    engine.setOverlay("o-track-ends", data.ends);
  }, [engine, geometries, tracks, trackId, reshapingId, routePreview]);

  // A saved route's line while its page or card has it, else Directions' route, or its two ends while it has none.
  const roadShown = useMemo(
    () => roadLine({ saved: road.saved, planned: road.planned, active: road.active, points: road.points }),
    [road.saved, road.planned, road.active, road.points],
  );
  useEffect(() => {
    engine?.setOverlay(
      ROAD_ROUTE_SOURCE,
      roadShown && "ends" in roadShown ? endsData(roadShown.ends) : shownRouteData(roadShown?.route ?? null, roadShown?.selected ?? null),
    );
  }, [engine, roadShown]);

  // The middle of the map is marked while the map itself has the keyboard, so "add a point at the centre" can be aimed.
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const onFocus = (event: FocusEvent) => setMapHasKeyboard(event.target instanceof HTMLElement && event.target.matches(":focus-visible"));
    const onBlur = () => setMapHasKeyboard(false);
    element.addEventListener("focusin", onFocus);
    element.addEventListener("focusout", onBlur);
    return () => {
      element.removeEventListener("focusin", onFocus);
      element.removeEventListener("focusout", onBlur);
    };
  }, [container]);

  useEffect(() => {
    engine?.setOverlay("o-profile", pointData(selectedTrack ? profilePoint : null));
  }, [engine, profilePoint, selectedTrack]);

  useEffect(() => {
    engine?.setOverlay("o-coverage", offlineVisible ? coverageData(overview?.regions ?? []) : EMPTY);
  }, [engine, offlineVisible, overview]);

  useEffect(() => {
    if (!engine) return;
    const howToMove = "Drag to move, or use the arrow keys; Shift moves it further.";
    // While a place is put where the cross is on a phone, the cross is the place.
    if (following) engine.setPin(null);
    else if (moving && movingMarker)
      engine.setPin({
        position: { lat: moving.lat, lon: moving.lon },
        color: MARKER_HEX[movingMarker.color],
        glyph: pinGlyphOf(iconOf(movingMarker), movingMarker.color),
        draggable: true,
        label: `${movingMarker.name}. ${howToMove} Enter saves the new position.`,
      });
    else if (draft)
      engine.setPin({
        position: { lat: draft.lat, lon: draft.lon },
        color: MARKER_HEX[draft.color],
        glyph: pinGlyphOf(draft.icon, draft.color),
        draggable: true,
        label: `${draft.name || "New place"}. ${howToMove}`,
      });
    else if (pin) engine.setPin({ position: pin.position, color: primary, draggable: false, label: pin.title });
    else engine.setPin(null);
  }, [engine, draft, moving, movingMarker, pin, primary, following]);

  useEffect(() => {
    if (!engine) return;
    return engine.on("pindrag", (position) => {
      const at = { lat: Number(position.lat.toFixed(6)), lon: Number(position.lon.toFixed(6)) };
      // Only one of the two has the pin at a time.
      setMoving((current) => (current ? { ...current, ...at } : current));
      setDraft((current) => (current ? { ...current, ...at } : current));
    });
  }, [engine, setMoving, setDraft]);

  return { allTracks, geometries, selectedTrack, roadShown, mapHasKeyboard };
}
