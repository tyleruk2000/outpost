/**
 * The lines of position on the Maps screen (features/maps/map/overlay-screen.tsx): the hook that draws them when the
 * map is opened from Celestial navigation, and their card.
 */
import { mapOverlayScreen } from "@/features/maps/map/overlay-screen";
import { celnavOverlay } from "./map-overlay";
import { useCelnavOnMap } from "./on-map";

export const celnavScreen = mapOverlayScreen(celnavOverlay, {
  stage: "before-range",
  useOnMap: useCelnavOnMap,
  // The card of the lines of position, before any other card over the map.
  card: (celnav) => celnav.card,
});
