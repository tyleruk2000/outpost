/**
 * What the propagation screens draw on their maps, as the map's list of overlays takes it
 * (features/maps/map/overlay-entry.tsx): the cells of an HF coverage map and the place being chosen for the planner.
 * The Maps screen draws nothing here: the propagation screens fill the source on the maps they open.
 */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { PROPAGATION_SOURCE, propagationLayers } from "./map/layers";

export const propagationOverlay = mapOverlay({
  id: "propagation",
  sources: [{ id: PROPAGATION_SOURCE }],
  // Over the night shading, under what the nuclear screens draw and the grey line's own lines.
  layers: { cells: propagationLayers },
});
