/**
 * The estimated radio ranges on a printed map (features/maps/map/overlay-screen.tsx, `MapOverlayPrint`): a point's as
 * well as the repeaters', both drawn by the repeaters' range layers. Read by the print dialog alone.
 */
import { rangeRadio } from "@outpost/shared";
import { FALLBACK_THEME } from "@/features/maps/lib/palette";
import { mapOverlayPrint } from "@/features/maps/map/overlay-screen";
import { shadeStyle } from "@/features/maps/map/shades";
import { paperShades } from "@/features/maps/print/range-paper";
import { isIntoRepeater, isReachDrawn, rangesData, rangesShown, reachPromiseWords, reachSurroundingsWords } from "./map/range";
import { repeatersOverlay } from "./map-overlay";

export const repeatersPrint = mapOverlayPrint(repeatersOverlay, {
  print: [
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
        if (reaches.length < ranges.length)
          draft.notes.push(
            "Estimated radio range: line of sight only, over the terrain held. Shaded ground is in sight; the dashed circle is the typical range, the middle of the furthest ground in sight over every direction; the grey rings give the distance.",
          );
        // A repeater's range is a handheld's reach into it, said apart from a point's reach to a set of its own kind.
        const intoRepeaters = reaches.filter(({ range }) => isIntoRepeater(range));
        if (intoRepeaters.length > 0) {
          const handhelds = [...new Set(intoRepeaters.map(({ range }) => rangeRadio(range.reach!.radio).name))].join(" or ");
          draft.notes.push(
            `Estimated repeater range: where a ${handhelds} should get into the repeater, from a handheld's usual figures, with an aerial a little better than a handheld's at the repeater.${intoRepeaters.length > 1 ? " Where reaches overlap, the colour is the strongest of them." : ""} Shaded by strength from violet, weak (may be scratchy; a few steps can lose it), through blue and cyan to green, good, and yellow, orange and red, strong; clear ground is out of reach. Being indoors or in a car and a poor aerial take some away. The dashed circle is the usual reach, how far out at least half of all directions are still within reach; the grey rings give the distance.`,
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
