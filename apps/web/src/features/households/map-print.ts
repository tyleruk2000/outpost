/**
 * Households' homes on a printed map (features/maps/map/overlay-screen.tsx, `MapOverlayPrint`): each household's name
 * at its home as the map shows it now, and for a portable household its last position and how old that was. Read by
 * the print dialog alone.
 */
import { mapOverlayPrint } from "@/features/maps/map/overlay-screen";
import { onScreenHere } from "@/features/maps/print/on-screen";
import type { PrintContext } from "@/features/maps/print/overlays";
import { formatDateTime, plural } from "@/lib/utils";
import { HOUSEHOLDS_SOURCE } from "./map";
import { householdsOverlay } from "./map-overlay";

const householdsHere = (context: PrintContext) => onScreenHere(context, HOUSEHOLDS_SOURCE);

export const householdsPrint = mapOverlayPrint(householdsOverlay, {
  print: [
    {
      id: "households",
      label: "Households",
      unavailable: (context) => (householdsHere(context).length === 0 ? "No household's home is marked on the map here." : undefined),
      hint: (context) =>
        `${plural(householdsHere(context).length, "household")}, named at ${householdsHere(context).length === 1 ? "its" : "their"} home.`,
      initially: (context) => householdsHere(context).length > 0,
      apply: (draft, context) => {
        const features = householdsHere(context);
        draft.data[HOUSEHOLDS_SOURCE] = { type: "FeatureCollection", features };
        if (features.some((feature) => feature.properties?.kind === "here"))
          draft.notes.push(
            `Households: each named at its home; a ringed dot is where a portable household last said it was, as at ${formatDateTime(Date.now())}, with how long before that.`,
          );
      },
    },
  ],
});
