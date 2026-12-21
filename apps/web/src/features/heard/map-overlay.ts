/**
 * What the household's receivers heard on the map, as the map's list of overlays takes it
 * (features/maps/map/overlay-entry.tsx): what is drawn and what is printed. Its hooks and its rows in the Layers
 * sheet are still called by the Maps screen by name (features/maps/use-map-things.ts).
 */
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { formatDateTime, plural } from "@/lib/utils";
import { HEARD_CLUSTER, heardLayers, heardSnapshot } from "./heard";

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
  print: [
    {
      // As the map on screen shows it at this moment.
      id: "heard",
      label: "Heard on the radio",
      unavailable: () => (heardSnapshot().count === 0 ? "Nothing heard on the radio is showing on the map." : undefined),
      hint: () => `${plural(heardSnapshot().count, "mark")} as the map shows them now, with the time they were taken.`,
      initially: () => heardSnapshot().count > 0,
      apply: (draft) => {
        const snapshot = heardSnapshot();
        for (const [source, data] of snapshot.data) draft.data[source] = data;
        draft.notes.push(`Heard on the radio as at ${formatDateTime(snapshot.at)}; each mark gives its age at that time.`);
      },
    },
  ],
});
