/** The lines of position and the fix on the map, as the map's list of overlays takes them (features/maps/map/overlay-entry.tsx). */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { CELNAV_SOURCE, celnavLayers } from "./map-layers";
import { useCelnavOnMap } from "./on-map";

export const celnavOverlay = mapOverlay({
  id: "celnav",
  sources: [{ id: CELNAV_SOURCE }],
  // Over the lines of a resection, under a track being recorded.
  layers: { fixes: celnavLayers },
  stage: "before-range",
  useOnMap: useCelnavOnMap,
  // The card of the lines of position, before any other card over the map.
  card: (celnav) => celnav.card,
});
