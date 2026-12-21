/** Every household's home on the map, as the map's list of overlays takes it (features/maps/map/overlay-entry.tsx). */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { HOUSEHOLDS_SOURCE, householdLayers, useHouseholdsOnMap } from "./map";

export const householdsOverlay = mapOverlay({
  id: "households",
  sources: [{ id: HOUSEHOLDS_SOURCE }],
  // Over saved places and their names.
  layers: { homes: householdLayers },
  stage: "after-links",
  useOnMap: useHouseholdsOnMap,
});
