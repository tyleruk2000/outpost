/** Satellites now on the map, as the map's list of overlays takes them (features/maps/map/overlay-entry.tsx). */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { SATELLITES_SOURCE, SatellitesLayerPanel, satelliteLayers, useSatellitesOnMap } from "./map";

export const satellitesOverlay = mapOverlay({
  id: "satellites",
  sources: [{ id: SATELLITES_SOURCE }],
  // With footprints and one satellite's track: over what the radios heard, under a line-of-sight path.
  layers: { things: satelliteLayers },
  layerRows: (layer: ReturnType<typeof useSatellitesOnMap>) => <SatellitesLayerPanel layer={layer} />,
  stage: "after-reach",
  useOnMap: useSatellitesOnMap,
});
