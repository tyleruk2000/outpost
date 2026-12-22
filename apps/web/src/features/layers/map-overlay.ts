/**
 * The reference layers on the map, as the map's list of overlays takes them (features/maps/map/overlay-entry.tsx):
 * what is drawn, the hook that draws it, its panel in the Layers sheet and its card.
 */
import { useCallback } from "react";
import { mapOverlay } from "@/features/maps/map/overlay-entry";
import { floodZoneLayers, POPULATION_SOURCE, populationLayers, REFERENCE_SOURCE, referenceLayers } from "./symbols";
import { useReferenceLayers } from "./use-reference-layers";

export const referenceOverlay = mapOverlay({
  id: "reference",
  sources: [{ id: POPULATION_SOURCE }, { id: REFERENCE_SOURCE }],
  layers: {
    // Population density beneath everything else drawn over the map, then flood zones, under the names and the night shading.
    ground: () => [...populationLayers(), ...floodZoneLayers()],
    // Publicly mapped places, boundaries and historical records: over repeaters, under what the radios heard.
    things: referenceLayers,
  },
  // Last of all, after what was heard and a receiver's range, as it always was.
  stage: "last",
  useOnMap: (context) =>
    useReferenceLayers({
      engine: context.engine,
      // While finding in layers the chosen record's card is the task's sheet.
      browsing: context.browsing || context.findingInLayers,
      onFind: context.sheet.findInLayers,
      // Places to find are added and looked after on Map data; an older link (/maps?reference=manage) leads there too.
      onManage: useCallback(() => {
        const fromLink = new URLSearchParams(window.location.search).get("reference") === "manage";
        context.navigate(fromLink ? "/maps/data" : "/maps/data?get=places", { replace: fromLink });
      }, [context.navigate]),
      // On a phone the raised sheet hid the map that moved to the record, and its card with it; the Layers sheet it was
      // found from goes too.
      onFound: context.sheet.showMap,
      way: { from: context.directions.from, onDirections: context.directions.to },
    }),
  // Its panel (what is switched on, finding by name, the nearest) at the foot of the Layers sheet, under the rows of what
  // was heard and of satellites.
  layerRows: (reference) => reference.panel,
  rowsAt: "foot",
  // The card of the record that is open: behind every other overlay's.
  card: (reference) => reference.card,
  cardAt: "behind",
});
