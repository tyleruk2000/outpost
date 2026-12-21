/**
 * The mesh radios on the map, as the map's list of overlays takes them (features/maps/map/overlay-entry.tsx). They
 * are drawn among what the household's receivers heard, in a source and layers that are that overlay's
 * (features/heard/map-overlay.ts), so this entry has only the hook that fills it.
 */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { useMeshOnMap } from "./map";

export const meshOverlay = mapOverlay({
  id: "mesh",
  sources: [],
  stage: "after-reach",
  useOnMap: useMeshOnMap,
});
