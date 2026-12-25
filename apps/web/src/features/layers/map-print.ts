/**
 * Nearby places and the other reference layers on a printed map (features/maps/map/overlay-screen.tsx,
 * `MapOverlayPrint`): the marks, lines and areas as the map shows them now, in the light theme's colours whatever the
 * screen is set to, with a key in words. Read by the print dialog alone.
 */
import { REFERENCE_LAYER_INFO, type ReferenceLayerId } from "@outpost/shared";
import { mapOverlayPrint } from "@/features/maps/map/overlay-screen";
import { onScreenHere } from "@/features/maps/print/on-screen";
import type { PrintContext } from "@/features/maps/print/overlays";
import { plural } from "@/lib/utils";
import { referenceOverlay } from "./map-overlay";
import { LAYER_TOKENS, paperLayerColours, REFERENCE_SOURCE } from "./symbols";

/** What each colour token is called on paper, for the key. */
const COLOUR_WORDS: Record<string, string> = {
  "--chart-1": "teal",
  "--chart-2": "orange",
  "--chart-3": "violet",
  "--chart-4": "pink",
  "--chart-other": "grey",
  "--ink": "black",
  "--ink-muted": "grey",
  "--ink-faint": "light grey",
};

/** What the reference layers show on screen on the page: not the ring round a record that is open. */
const referenceHere = (context: PrintContext) =>
  onScreenHere(context, REFERENCE_SOURCE, (feature) => feature.properties?.kind !== "selected");

const layerOf = (feature: { properties?: Record<string, unknown> | null }) => feature.properties?.layer as ReferenceLayerId | undefined;

export const referencePrint = mapOverlayPrint(referenceOverlay, {
  print: [
    {
      id: "reference",
      label: "Nearby places",
      unavailable: (context) =>
        referenceHere(context).length === 0 ? "No nearby places or other layers are showing on the map here." : undefined,
      hint: (context) => {
        const layers = new Set(
          referenceHere(context)
            .map(layerOf)
            .filter((layer) => layer !== undefined),
        );
        const names = [...layers].map((layer) => REFERENCE_LAYER_INFO[layer].label.toLowerCase());
        return `${names.length > 0 ? `${names.slice(0, 3).join(", ")}${names.length > 3 ? `, ${plural(names.length - 3, "more layer")}` : ""}: ` : ""}as the map shows them now, with a key.`.replace(
          /^./,
          (first) => first.toUpperCase(),
        );
      },
      initially: (context) => referenceHere(context).length > 0,
      apply: (draft, context) => {
        const colours = paperLayerColours();
        const features = referenceHere(context).map((feature) => {
          const layer = layerOf(feature);
          // In the light theme's colours: the screen's own may be the dark theme's.
          return layer && feature.properties?.colour
            ? { ...feature, properties: { ...feature.properties, colour: colours[layer] } }
            : feature;
        });
        draft.data[REFERENCE_SOURCE] = { type: "FeatureCollection", features };
        const layers = [...new Set(features.map(layerOf).filter((layer) => layer !== undefined))];
        if (layers.length === 0) return;
        const key = layers.map((layer) => `${REFERENCE_LAYER_INFO[layer].label} (${COLOUR_WORDS[LAYER_TOKENS[layer]] ?? "grey"})`);
        const counts = features.some((feature) => feature.properties?.kind === "cell");
        draft.notes.push(
          `Nearby places as the map showed them: ${key.join(", ")}. A filled dot is a published public record, a ring marked H a historical document, a ring marked ? unverified.${counts ? " A number counts places too close together to draw one by one." : ""} Not checked on the ground: as their publishers give them.`,
        );
      },
    },
  ],
});
