/**
 * What is in hand on the Maps screen: the tool, a place being saved or changed (`draft`) or moved, a found point
 * (`pin`), the route that is open, Find a route and the route it previews, the point under the pointer on a route's
 * profile, the ends a line-of-sight check starts with, and a position to bring into view once the sheet has moved.
 *
 * Plain state and no effects (CQ-1), so that where it is called cannot change the order of the screen's effects. The
 * setters are React's own, the same from one render to the next.
 */
import type { TrackWithGeometryDto } from "@outpost/shared";
import { useState } from "react";
import type { SightStart } from "@/features/repeaters/map/use-repeaters-on-map";
import type { LatLon } from "@/lib/map/geo";
import { drawingWasLeft } from "../draw/use-draw";
import type { Pin } from "../map-cards";
import type { Tool } from "../map-chrome";
import type { PlaceDraft } from "../panels/places";
import type { PlaceMove } from "../use-move-place";

export function useHandState() {
  const [tool, setTool] = useState<Tool>(() => (drawingWasLeft() ? "draw" : "browse"));
  /** A position to bring into the clear part of the map once the sheet has moved: a place being saved. */
  const [reveal, setReveal] = useState<LatLon | null>(null);
  /** The two ends a line-of-sight check starts with, when it is taken up from a measured path. */
  const [sightStart, setSightStart] = useState<SightStart | null>(null);
  const [draft, setDraft] = useState<PlaceDraft | null>(null);
  const [moving, setMoving] = useState<PlaceMove | null>(null);
  const [pin, setPin] = useState<Pin | null>(null);
  const [trackId, setTrackId] = useState<string | null>(null);
  /** "Find a route" is open in the Routes tab; `routePreview` is the route it is showing on the map, if any. */
  const [finding, setFinding] = useState(false);
  const [routePreview, setRoutePreview] = useState<TrackWithGeometryDto | null>(null);
  const [profilePoint, setProfilePoint] = useState<LatLon | null>(null);

  return {
    ...{ tool, setTool, reveal, setReveal, sightStart, setSightStart, draft, setDraft, moving, setMoving, pin, setPin },
    ...{ trackId, setTrackId, finding, setFinding, routePreview, setRoutePreview, profilePoint, setProfilePoint },
  };
}

export type HandState = ReturnType<typeof useHandState>;
