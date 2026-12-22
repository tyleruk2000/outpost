/** Satellites now on the map, as every map draws them (features/maps/map/overlay-entry.ts). */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { SATELLITES_SOURCE, satelliteLayers } from "./map";

export const satellitesOverlay = mapOverlay({
  id: "satellites",
  sources: [{ id: SATELLITES_SOURCE }],
  // With footprints and one satellite's track: over what the radios heard, under a line-of-sight path.
  layers: { things: satelliteLayers },
});
