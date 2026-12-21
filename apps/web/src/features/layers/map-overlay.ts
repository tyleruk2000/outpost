/**
 * The reference layers on the map, as the map's list of overlays takes them (features/maps/map/overlay-entry.tsx):
 * what is drawn. Its hook, its card and its panel in the Layers sheet are still called by the Maps screen by name
 * (features/maps/use-map-things.ts).
 */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { floodZoneLayers, POPULATION_SOURCE, populationLayers, REFERENCE_SOURCE, referenceLayers } from "./symbols";

export const referenceOverlay = mapOverlay({
  id: "reference",
  sources: [{ id: POPULATION_SOURCE }, { id: REFERENCE_SOURCE }],
  layers: {
    // Population density beneath everything else drawn over the map, then flood zones, under the names and the night shading.
    ground: () => [...populationLayers(), ...floodZoneLayers()],
    // Publicly mapped places, boundaries and historical records: over repeaters, under what the radios heard.
    things: referenceLayers,
  },
});
