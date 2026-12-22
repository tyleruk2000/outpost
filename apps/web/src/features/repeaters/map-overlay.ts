/**
 * Repeaters and their estimated ranges on the map, as the map's list of overlays takes them
 * (features/maps/map/overlay-entry.tsx): what is drawn, and the hook that draws it. Its card, its switch among the
 * map's buttons and its tick box on a printed map are still the Maps screen's, by name (features/maps/map-cards.tsx,
 * features/maps/map-chrome.tsx, features/maps/print/overlays.ts).
 */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { REPEATER_SOURCE, repeaterLayers } from "./map/layers";
import { RANGE_SOURCE, rangeLayers } from "./map/range";
import { useRepeatersOnMap } from "./map/use-repeaters-on-map";

export const repeatersOverlay = mapOverlay({
  id: "repeaters",
  sources: [{ id: RANGE_SOURCE }, { id: REPEATER_SOURCE }],
  // The estimated range of the repeater that is open, beneath the repeaters; both under the reference layers.
  layers: { things: (theme) => [...rangeLayers(theme), ...repeaterLayers(theme)] },
  // Called first of its stage, after "Reachable from here" and its address link, as it always was.
  stage: "after-reach",
  useOnMap: (context) =>
    useRepeatersOnMap({
      // "Estimated radio range from here", from the menu a long press or a right-click opens: drawn with the repeaters' ranges.
      extraRange: context.rangeOutline,
      engine: context.engine,
      browsing: context.browsing,
      here: context.here,
      onSight: context.checkSight,
      onOpenOffline: context.openOffline,
    }),
});
