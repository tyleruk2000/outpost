/**
 * Repeaters on the Maps screen (features/maps/map/overlay-screen.tsx): the hook that draws them and their ranges, the
 * card of the one open and their switch among the map's buttons.
 */
import { RadioReceiver } from "lucide-react";
import { mapOverlayScreen } from "@/features/maps/map/overlay-screen";
import { useRepeatersOnMap } from "./map/use-repeaters-on-map";
import { repeatersOverlay } from "./map-overlay";

export const repeatersScreen = mapOverlayScreen(repeatersOverlay, {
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
  // The card of the repeater that is open: behind what was heard, before a record of the reference layers.
  card: (repeaters) => repeaters.card,
  cardAt: "behind",
  // Whether the repeaters held on this device are drawn over the map.
  switches: (repeaters) => [{ id: "repeaters", label: "Repeaters", icon: <RadioReceiver />, on: repeaters.on, set: repeaters.setOn }],
});
