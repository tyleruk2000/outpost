/** What the radios heard on a printed map (features/maps/map/overlay-screen.tsx, `MapOverlayPrint`). Read by the print dialog alone. */
import { mapOverlayPrint } from "@/features/maps/map/overlay-screen";
import { formatDateTime, plural } from "@/lib/utils";
import { heardSnapshot } from "./heard";
import { heardOverlay } from "./map-overlay";

export const heardPrint = mapOverlayPrint(heardOverlay, {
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
        // Each mark on its own, with its name and age: the screen gathers them into counts when zoomed out (HEARD_CLUSTER),
        // and a "2 stations" disc on paper can never be opened to say which, or how old (outpost-x0q9).
        for (const [source, data] of snapshot.data) draft.sources[source] = { type: "geojson", data: data as never };
        draft.notes.push(`Heard on the radio as at ${formatDateTime(snapshot.at)}; each mark gives its age at that time.`);
      },
    },
  ],
});
