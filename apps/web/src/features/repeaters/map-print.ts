/**
 * Repeaters and the estimated radio ranges on a printed map (features/maps/map/overlay-screen.tsx, `MapOverlayPrint`):
 * the repeaters' marks as the map shows them, and a point's range as well as the repeaters', both drawn by the
 * repeaters' range layers. Read by the print dialog alone.
 */
import { rangeRadio } from "@outpost/shared";
import { mapOverlayPrint } from "@/features/maps/map/overlay-screen";
import { shadeStyle } from "@/features/maps/map/shades";
import { onScreenHere } from "@/features/maps/print/on-screen";
import type { PrintContext } from "@/features/maps/print/overlays";
import { paperShades } from "@/features/maps/print/range-paper";
import { FALLBACK_THEME } from "@/lib/map/palette";
import { plural } from "@/lib/utils";
import { REPEATER_SOURCE } from "./map/layers";
import { isIntoRepeater, isReachDrawn, rangesData, rangesShown, reachPromiseWords, reachSurroundingsWords } from "./map/range";
import { repeatersOverlay } from "./map-overlay";

/** The repeaters' marks on screen that are on the page, and the counts where they are too close to draw: not the ring round one that is open. */
const repeatersHere = (context: PrintContext) =>
  onScreenHere(context, REPEATER_SOURCE, (feature) => feature.properties?.kind === "point" || feature.properties?.kind === "cell");
/** The zoom from which the map writes each repeater's frequency under its callsign (map/layers.ts). */
const FREQUENCY_ZOOM = 10.5;

export const repeatersPrint = mapOverlayPrint(repeatersOverlay, {
  print: [
    {
      // As the map on screen shows them: each repeater's band by its shape, with its callsign (and its frequency from closer in).
      id: "repeaters",
      label: "Repeaters",
      unavailable: (context) => (repeatersHere(context).length === 0 ? "No repeaters are showing on the map here." : undefined),
      hint: (context) => {
        const count = repeatersHere(context).filter((feature) => feature.properties?.kind === "point").length;
        return `${plural(count, "repeater")} as the map shows them now, each with its callsign${context.zoom >= FREQUENCY_ZOOM ? " and frequency" : ""}.`;
      },
      initially: (context) => repeatersHere(context).length > 0,
      apply: (draft, context) => {
        const features = repeatersHere(context);
        draft.data[REPEATER_SOURCE] = { type: "FeatureCollection", features };
        const counts = features.some((feature) => feature.properties?.kind === "cell");
        draft.notes.push(
          `Repeaters: the mark's shape is the band (circle 2 m, square 70 cm, triangle 6 m and 10 m, diamond 23 cm and up, a circle with a dot in it any other band), hollow where its list says it is off air, with its callsign${context.zoom >= FREQUENCY_ZOOM ? " and output frequency" : ""}.${counts ? " A number counts repeaters too close together to draw one by one." : ""}`,
        );
      },
    },
    {
      // The estimated radio ranges on the map on screen (repeaters and a point): the shading, its edge, the grey rings
      // out to the first beyond the furthest ground in sight, and the typical-range circle, as drawn there.
      id: "radio-range",
      label: "Estimated radio range",
      unavailable: () => (rangesShown().length === 0 ? "No estimated radio range is showing on the map." : undefined),
      hint: () => {
        const count = rangesShown().length;
        return `${count === 1 ? "The range" : `${count} ranges`} as the map shows ${count === 1 ? "it" : "them"} now.`;
      },
      initially: () => rangesShown().length > 0,
      usesTerrain: true,
      apply: (draft, context) => {
        draft.data["o-range"] = rangesData(rangesShown());
        // Painted again in the light map's colours for paper, not the picture on screen (range-paper.ts).
        // A radio's reach in the light map's ramp: the theme's own on a light screen, the light fallback's on a dark one.
        const ramp = context.theme.reach ?? FALLBACK_THEME.light.reach;
        const shade = shadeStyle({ range: paperShades(rangesShown(), context.theme.range, ramp) });
        Object.assign(draft.sources, shade.sources);
        draft.layers.push(...shade.layers);
        // A point's range with a radio chosen, or a repeater's on 2 m or 70 cm, is a reach graded by strength; any other, line of sight.
        const ranges = rangesShown();
        const reaches = ranges.filter(({ range }) => isReachDrawn(range));
        // Beside a point's range only the point's is shaded (`shadedOf`): the repeaters' are their edges and circles.
        const outlined = ranges.some((one) => one.point);
        const sightOnly = ranges.filter(({ range }) => !isReachDrawn(range));
        if (sightOnly.length > 0)
          draft.notes.push(
            outlined && sightOnly.every((one) => !one.point)
              ? "Estimated radio range: line of sight only, over the terrain held. Beside the range from a point a repeater's is drawn as its edge and its dashed circle only, named: the dashed circle is the typical range, the middle of the furthest ground in sight over every direction."
              : "Estimated radio range: line of sight only, over the terrain held. Shaded ground is in sight; the dashed circle is the typical range, the middle of the furthest ground in sight over every direction; the grey rings give the distance.",
          );
        // A repeater's range is a handheld's reach into it, said apart from a point's reach to a set of its own kind.
        const intoRepeaters = reaches.filter(({ range }) => isIntoRepeater(range));
        if (intoRepeaters.length > 0) {
          const handhelds = [...new Set(intoRepeaters.map(({ range }) => rangeRadio(range.reach!.radio).name))].join(" or ");
          draft.notes.push(
            outlined
              ? `Estimated repeater range: where a ${handhelds} should get into the repeater, from a handheld's usual figures, with an aerial a little better than a handheld's at the repeater. Beside the range from a point it is drawn as its edge and its dashed circle only, named, so that the point's shading reads alone. The dashed circle is the usual reach, how far out at least half of all directions are still within reach.`
              : `Estimated repeater range: where a ${handhelds} should get into the repeater, from a handheld's usual figures, with an aerial a little better than a handheld's at the repeater.${intoRepeaters.length > 1 ? " Where reaches overlap, the colour is the strongest of them." : ""} Shaded by strength from violet, weak (may be scratchy; a few steps can lose it), through blue and cyan to green, good, and yellow, orange and red, strong; clear ground is out of reach. Being indoors or in a car and a poor aerial take some away. The dashed circle is the usual reach, how far out at least half of all directions are still within reach; the grey rings give the distance.`,
          );
        }
        for (const name of new Set(
          reaches.filter(({ range }) => !isIntoRepeater(range)).map(({ range }) => rangeRadio(range.reach!.radio).name),
        ))
          draft.notes.push(
            `Estimated radio range of a ${name}: an estimate from the radio's usual figures, with the same kind of set at both ends. Shaded by strength from violet, weak (may be scratchy; a few steps can lose it), through blue and cyan to green, good, and yellow, orange and red, strong; clear ground is out of reach. Being indoors or in a car and a poor aerial take some away. The dashed circle is the usual reach, how far out at least half of all directions are still within reach; the grey rings give the distance.`,
          );
        // What the shading promises and where the surroundings came from, as each answer says: each once.
        for (const words of new Set(
          reaches
            .flatMap(({ range }) => [
              reachPromiseWords(range.reach) ?? [],
              reachSurroundingsWords(range.reach, isIntoRepeater(range) ? "the repeater's aerial" : "the aerial") ?? [],
            ])
            .flat(),
        ))
          draft.notes.push(`${words}.`);
      },
    },
  ],
  printAt: "ranges",
});
