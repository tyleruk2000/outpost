/** Satellites now on the Maps screen (features/maps/map/overlay-screen.tsx): the hook and its rows in the Layers sheet. */
import { mapOverlayScreen } from "@/features/maps/map/overlay-screen";
import { SatellitesLayerPanel, useSatellitesOnMap } from "./map";
import { satellitesOverlay } from "./map-overlay";

export const satellitesScreen = mapOverlayScreen(satellitesOverlay, {
  layerRows: (layer: ReturnType<typeof useSatellitesOnMap>) => <SatellitesLayerPanel layer={layer} />,
  stage: "after-reach",
  useOnMap: useSatellitesOnMap,
});
