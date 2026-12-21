/**
 * What the nuclear screens draw on their maps, as the map's list of overlays takes it
 * (features/maps/map/overlay-entry.tsx). The Maps screen draws nothing here: the nuclear screens fill the source on
 * the maps they open.
 */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { NUCLEAR_SOURCE, nuclearLayers } from "./layers";

export const nuclearOverlay = mapOverlay({
  id: "nuclear",
  sources: [{ id: NUCLEAR_SOURCE }],
  // Over the night shading and an HF coverage map's cells, under the grey line's own lines.
  layers: { cells: nuclearLayers },
});
