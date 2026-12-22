/** The lines of position and the fix on the map, as every map draws them (features/maps/map/overlay-entry.ts). */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { CELNAV_SOURCE, celnavLayers } from "./map-layers";

export const celnavOverlay = mapOverlay({
  id: "celnav",
  sources: [{ id: CELNAV_SOURCE }],
  // Over the lines of a resection, under a track being recorded.
  layers: { fixes: celnavLayers },
});
