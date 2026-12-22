/** The mesh radios on the Maps screen (features/maps/map/overlay-screen.tsx): the hook that finds them. */
import { mapOverlayScreen } from "@/features/maps/map/overlay-screen";
import { useMeshOnMap } from "./map";
import { meshOverlay } from "./map-overlay";

export const meshScreen = mapOverlayScreen(meshOverlay, {
  stage: "after-reach",
  useOnMap: useMeshOnMap,
});
