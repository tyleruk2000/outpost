/**
 * Repeaters and their estimated ranges on the map, as the map's list of overlays takes them
 * (features/maps/map/overlay-entry.tsx): what is drawn. Its hook, its card, its switch among the map's buttons and
 * its tick box on a printed map are still the Maps screen's, by name (features/maps/use-map-things.ts,
 * features/maps/print/overlays.ts).
 */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { REPEATER_SOURCE, repeaterLayers } from "./map/layers";
import { RANGE_SOURCE, rangeLayers } from "./map/range";

export const repeatersOverlay = mapOverlay({
  id: "repeaters",
  sources: [{ id: RANGE_SOURCE }, { id: REPEATER_SOURCE }],
  // The estimated range of the repeater that is open, beneath the repeaters; both under the reference layers.
  layers: { things: (theme) => [...rangeLayers(theme), ...repeaterLayers(theme)] },
});
