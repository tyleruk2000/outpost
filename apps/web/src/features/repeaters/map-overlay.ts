/** Repeaters and their estimated ranges on the map, as every map draws them (features/maps/map/overlay-entry.ts). */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { openRepeaterLayers, REPEATER_SOURCE, repeaterLayers } from "./map/layers";
import { RANGE_SOURCE, rangeLayers } from "./map/range";

export const repeatersOverlay = mapOverlay({
  id: "repeaters",
  sources: [{ id: RANGE_SOURCE }, { id: REPEATER_SOURCE }],
  // The estimated range of the repeater that is open, beneath the repeaters; both under the reference layers. The open
  // repeater itself is drawn again higher up, over what is heard and found, so that its card's subject is never hidden.
  layers: { things: (theme) => [...rangeLayers(theme), ...repeaterLayers(theme)], fixes: openRepeaterLayers },
});
