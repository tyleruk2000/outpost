/** Every household's home on the map, as every map draws them (features/maps/map/overlay-entry.ts). */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { HOUSEHOLDS_SOURCE, householdLayers } from "./map";

export const householdsOverlay = mapOverlay({
  id: "households",
  sources: [{ id: HOUSEHOLDS_SOURCE }],
  // Over saved places and their names.
  layers: { homes: householdLayers },
});
