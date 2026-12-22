/** What the household's receivers heard on the map, as every map draws it (features/maps/map/overlay-entry.ts). */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { HEARD_CLUSTER, heardLayers } from "./heard";

export const heardOverlay = mapOverlay({
  id: "heard",
  // Each kind of thing heard (`HEARD_SOURCES`) is gathered into counts when zoomed out; the trail of the one opened, a
  // receiver's range and the household's own stations, pinned, are not.
  sources: [
    { id: "o-heard-trail" },
    { id: "o-heard-range" },
    { id: "o-heard-mesh", options: HEARD_CLUSTER },
    { id: "o-heard-aprs", options: HEARD_CLUSTER },
    { id: "o-heard-adsb", options: HEARD_CLUSTER },
    { id: "o-heard-ais", options: HEARD_CLUSTER },
    { id: "o-heard-pinned" },
  ],
  // Above the reference layers, under satellites and saved places.
  layers: { things: heardLayers },
});
