/** Every household's home on the Maps screen (features/maps/map/overlay-screen.tsx): the hook that fills them. */
import { mapOverlayScreen } from "@/features/maps/map/overlay-screen";
import { useHouseholdsOnMap } from "./map";
import { householdsOverlay } from "./map-overlay";

export const householdsScreen = mapOverlayScreen(householdsOverlay, {
  stage: "after-links",
  useOnMap: useHouseholdsOnMap,
});
