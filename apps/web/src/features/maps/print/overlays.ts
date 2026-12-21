/**
 * What can be put on a printed map, as a list.
 *
 * Each entry is one tick box in "Print or save as PDF": its name, whether it can be
 * drawn on this page and whether it starts ticked, and `apply`, which switches it on in
 * the map that is drawn off screen for the page. That map is built from a style like
 * the one on screen (lib/style.ts), so switching something on means adding to a draft
 * of that style: a flag the style already understands, data for one of the map's own
 * overlay sources, or a source and layers of the entry's own.
 *
 * To add an overlay of the map's own, add an entry to PRINT_OVERLAYS. Another part of
 * Outpost gives its entries in its map overlay (map/overlay-entry.tsx, `print`), and they
 * follow the map's own in the dialog. An entry needs:
 *
 * - `id` and `label`;
 * - `initially(context)`: whether it starts ticked, usually whether it is showing on
 *   the map on screen;
 * - `apply(draft, context, parts)`: put its data in `draft.sources` under a name of its
 *   own and push its layers onto `draft.layers` (they are drawn above everything else,
 *   in the order pushed). `context.bbox` and `context.zoom` say what the page shows, and
 *   `context.theme` holds the colours. Sizes are in the map's own pixels, as on screen;
 *   the print draws them larger by itself.
 *
 * and may have `unavailable` (a sentence for when it cannot be drawn here), `hint`,
 * `parts` (things inside it to tick one at a time) and `usesTerrain` (it is drawn from
 * the installed terrain, which the page then credits). Nothing else needs to change:
 * the dialog, the preview and the PDF all work from this list.
 */

import type { Bbox, ImageryStyleSource, InstalledRegion, MapSources, MarkerDto, TrackDto, TrackWithGeometryDto } from "@outpost/shared";
import { rangeRadio } from "@outpost/shared";
import { heardSnapshot } from "@/features/heard/heard";
import {
  isIntoRepeater,
  isReachDrawn,
  rangesData,
  rangesShown,
  reachPromiseWords,
  reachSurroundingsWords,
} from "@/features/repeaters/map/range";
import { formatDateTime, plural } from "@/lib/utils";
import { greyLineData } from "../grey-line/geometry";
import { greyLineShown, momentText } from "../grey-line/grey-line";
import { mapMoment } from "../grey-line/time";
import { imageryOnPage, SATELLITE_OVERLAY } from "../imagery/print";
import { CONTOUR_MIN_ZOOM, contourInterval, contourReach } from "../lib/contours";
import type { FeatureCollection } from "../lib/feature-collection";
import { overlaps } from "../lib/geo";
import type { MapStyleId } from "../lib/map-styles";
import { FALLBACK_THEME } from "../lib/palette";
import { buildStyle, MAP_FONTS, type MapTheme, SOURCE_IDS } from "../lib/style";
import type { LayerSpecification, SourceSpecification, StyleSpecification } from "../lib/style-types";
import { utmGridShown } from "../lib/use-utm-grid";
import { printEntriesOf } from "../map/overlay-entry";
import { MAP_OVERLAYS } from "../map/overlay-list";
import { markersData, type OverlaySource, overlayLayers, overlaySources, tracksData } from "../map/overlays";
import { shadeStyle } from "../map/shades";
import { locatorGrid, locatorLengthAt } from "../radio/locator-grid";
import { locatorGridShown } from "../radio/use-locator-grid";
import { REACH_LINE_WORDS, reachData, reachSentence, reachShown } from "../reach/reach-map";
import { reachTimeText } from "../road-route/street-words";
import { formatWalkTime, walkShown } from "../walk/walk-map";
import { WALK_PAPER_SOURCE, walkNotes, walkPaperLayers, walkPaperShade } from "../walk/walk-paper";
import { readable } from "./coverage";
import { type Graticule, graticuleLines } from "./graticule";
import { paperShades } from "./range-paper";
import { formatScale, latitudeAt, longitudeAt, mercatorX, mercatorY, scaleForZoom } from "./scale";
import { utmGrid, utmGridNote } from "./utm-grid";

/** What an overlay may know about the page being made. */
export interface PrintContext {
  /** The ground on the page, and the zoom the map is drawn at for it. */
  bbox: Bbox;
  zoom: number;
  /** The map's colours, as the light theme has them: paper is always light. */
  theme: MapTheme;
  /** What is installed, as the server describes it. */
  sources: MapSources | undefined;
  regions: InstalledRegion[];
  /** Every saved place. */
  markers: MarkerDto[];
  /** Every route, and the lines of those that have been read so far. */
  tracks: TrackDto[];
  geometries: TrackWithGeometryDto[];
  /** The graticule's ticks, as the page's edge prints them. */
  graticule: Graticule;
  /** How the map on screen is set: where the page starts from. */
  live: { hillshade: boolean; contours: boolean; hiddenTracks: readonly string[]; satellite?: boolean; roadNumbers?: boolean };
}

/** The style of the off-screen map before it is built: overlays add to it. */
export interface PrintDraft {
  hillshade: boolean;
  contours: boolean;
  /** Satellite imagery, beneath the roads and names (imagery/print.ts). */
  satellite?: boolean;
  /** Names of places, roads and water on the basemap. */
  names: boolean;
  /** Road numbers from the tiles (lib/map-styles.ts). */
  roadNumbers?: boolean;
  /** Data for the map's own overlay sources: saved places, routes. */
  data: Partial<Record<OverlaySource, FeatureCollection>>;
  /** Sources and layers of an overlay's own, drawn above everything else in the order added. */
  sources: Record<string, SourceSpecification>;
  layers: LayerSpecification[];
  /** Sentences for the strip under the map, about what an overlay drew: the time the grey line is for. */
  notes: string[];
}

export interface PrintOverlayPart {
  id: string;
  label: string;
  initially: boolean;
}

export interface PrintOverlay {
  id: string;
  label: string;
  /** A line under the name: what to expect of it on this page. */
  hint?: (context: PrintContext) => string | undefined;
  /** Why it cannot be drawn on this page. The tick box is then shown switched off with this beside it. */
  unavailable?: (context: PrintContext) => string | undefined;
  initially: (context: PrintContext) => boolean;
  /** Things inside it that can be ticked one at a time (each route, say). */
  parts?: (context: PrintContext) => PrintOverlayPart[];
  /** Switches it on in the off-screen map. `parts` holds the ids of the parts that are ticked. */
  apply: (draft: PrintDraft, context: PrintContext, parts: ReadonlySet<string>) => void;
  /** True when it is drawn from the installed terrain, which then has to be credited. */
  usesTerrain?: boolean;
}

const inside = (bbox: Bbox, lat: number, lon: number) => lon >= bbox[0] && lon <= bbox[2] && lat >= bbox[1] && lat <= bbox[3];

const terrainBoxes = (context: PrintContext) =>
  context.regions.filter((region) => region.tileType === "terrain" && readable(region)).map((region) => region.bounds);

/** Why nothing can be drawn from terrain on this page, if that is so. */
function noTerrain(context: PrintContext): string | undefined {
  const reach = contourReach({ bounds: context.bbox, zoom: Math.max(context.zoom, CONTOUR_MIN_ZOOM) }, terrainBoxes(context));
  if (reach === "no-terrain") return "No terrain is downloaded, so there is nothing to draw this from.";
  if (reach === "no-terrain-here") return "No terrain is downloaded for this area.";
  return undefined;
}

const tracksHere = (context: PrintContext) => context.tracks.filter((track) => track.bounds && overlaps(track.bounds, context.bbox));
const markersHere = (context: PrintContext) => context.markers.filter((marker) => inside(context.bbox, marker.lat, marker.lon));

const GRATICULE_SOURCE = "print-graticule";
const UTM_SOURCE = "print-utm-grid";

export const PRINT_OVERLAYS: PrintOverlay[] = [
  {
    id: "names",
    label: "Names of places, roads and water",
    initially: () => true,
    apply: (draft) => {
      draft.names = true;
    },
  },
  {
    id: "contours",
    label: "Contour lines",
    usesTerrain: true,
    unavailable: (context) => {
      const missing = noTerrain(context);
      if (missing) return missing;
      if (Math.floor(context.zoom) >= CONTOUR_MIN_ZOOM) return undefined;
      const middle = (context.bbox[1] + context.bbox[3]) / 2;
      return `Not drawn at this scale: there would be too many to read. They appear from about ${formatScale(scaleForZoom(CONTOUR_MIN_ZOOM, middle))}.`;
    },
    hint: (context) => {
      const spacing = contourInterval(Math.floor(context.zoom));
      return spacing
        ? `Every ${spacing.interval} m, heavier and with its height every ${spacing.index} m. Drawn wherever terrain is downloaded.`
        : undefined;
    },
    initially: (context) => context.live.contours,
    apply: (draft) => {
      draft.contours = true;
    },
  },
  {
    id: "hillshade",
    label: "Hill shading",
    usesTerrain: true,
    unavailable: noTerrain,
    initially: (context) => context.live.hillshade,
    apply: (draft) => {
      draft.hillshade = true;
    },
  },
  SATELLITE_OVERLAY,
  {
    id: "road-numbers",
    label: "Road numbers",
    hint: () => "Motorways, trunk, primary and secondary roads, as the map data numbers them (M6, A591, B5289).",
    unavailable: (context) => (context.sources?.hasTiles ? undefined : "No detailed map is downloaded, so there are no roads to number."),
    initially: (context) => context.live.roadNumbers ?? false,
    apply: (draft) => {
      draft.roadNumbers = true;
    },
  },
  {
    id: "routes",
    label: "Routes and tracks",
    unavailable: (context) =>
      context.tracks.length === 0
        ? "You have no routes yet."
        : tracksHere(context).length === 0
          ? "None of your routes crosses this area."
          : undefined,
    initially: (context) => tracksHere(context).some((track) => !context.live.hiddenTracks.includes(track.id)),
    // The routes showing on the map start ticked; one that is hidden there can still be added to the page.
    parts: (context) =>
      tracksHere(context).map((track) => ({ id: track.id, label: track.name, initially: !context.live.hiddenTracks.includes(track.id) })),
    apply: (draft, context, parts) => {
      const drawn = context.geometries
        .filter((geometry) => parts.has(geometry.id))
        // Name and colour from the list, which is the newer of the two after a rename.
        .map((geometry) => ({ ...geometry, ...(context.tracks.find((track) => track.id === geometry.id) ?? {}) }));
      const data = tracksData(drawn, null);
      draft.data["o-tracks"] = data.lines;
      draft.data["o-track-ends"] = data.ends;
    },
  },
  {
    id: "places",
    label: "Saved places",
    unavailable: (context) =>
      context.markers.length === 0
        ? "You have no saved places yet."
        : markersHere(context).length === 0
          ? "None of your saved places is in this area."
          : undefined,
    hint: (context) => `${plural(markersHere(context).length, "place")} in this area.`,
    initially: () => true,
    apply: (draft, context) => {
      draft.data["o-markers"] = markersData(markersHere(context), null);
    },
  },
  {
    id: "graticule",
    label: "Lines of latitude and longitude",
    hint: () => "Thin lines across the map, joining the figures printed round its edge. The figures are printed either way.",
    initially: () => false,
    apply: (draft, context) => {
      draft.sources[GRATICULE_SOURCE] = { type: "geojson", data: graticuleLines(context.bbox, context.graticule) as never };
      draft.layers.push({
        id: GRATICULE_SOURCE,
        type: "line",
        source: GRATICULE_SOURCE,
        paint: { "line-color": context.theme.ink, "line-width": 0.6, "line-opacity": 0.5 },
      });
    },
  },
  {
    id: "utm-grid",
    label: "UTM grid lines",
    hint: (context) => {
      const grid = utmGrid(context.bbox, context.zoom);
      if (!grid) return undefined;
      const every = grid.spacing >= 1000 ? `${grid.spacing / 1000} km` : `${grid.spacing} m`;
      const name = grid.zone.startsWith("UPS") ? grid.zone : `zone ${grid.zone}`;
      return `Every ${every} in ${name}, for UTM positions and MGRS references off the paper.`;
    },
    unavailable: (context) => (utmGrid(context.bbox, context.zoom) ? undefined : "There is no UTM grid for this area."),
    // Ticked when the map on screen has its grid on.
    initially: () => utmGridShown(),
    apply: (draft, context) => {
      const grid = utmGrid(context.bbox, context.zoom);
      if (!grid) return;
      draft.sources[UTM_SOURCE] = { type: "geojson", data: grid.lines as never };
      draft.layers.push(
        {
          id: UTM_SOURCE,
          type: "line",
          source: UTM_SOURCE,
          paint: { "line-color": context.theme.primary, "line-width": 0.7, "line-opacity": 0.7 },
        },
        {
          id: `${UTM_SOURCE}-figures`,
          type: "symbol",
          source: UTM_SOURCE,
          layout: {
            "symbol-placement": "line",
            "symbol-spacing": 220,
            "text-field": ["get", "label"],
            "text-font": [MAP_FONTS.medium],
            "text-size": 10,
            "text-keep-upright": true,
          },
          paint: { "text-color": context.theme.primary, "text-halo-color": context.theme.page, "text-halo-width": 1.5 },
        },
      );
      draft.notes.push(utmGridNote(grid));
    },
  },
  {
    id: "locator-grid",
    label: "Maidenhead grid squares",
    // The same cells, at the same sizes, as the grid on the map on screen at this zoom.
    hint: (context) => `${LOCATOR_CELLS[locatorLengthAt(context.zoom)]} at this scale, each with its locator.`,
    initially: () => locatorGridShown(),
    apply: (draft, context) => {
      // The map's own grid layers draw it; they only need the cells for what the page shows.
      draft.data["o-grid"] = locatorGrid(context.bbox, context.zoom);
    },
  },
  {
    id: "grey-line",
    label: "Grey line (day and night)",
    hint: () => `Night shaded and the line where the Sun rises and sets, for ${momentText(greyLineMoment(), "utc", "UTC", "24")}.`,
    initially: () => greyLineShown(),
    apply: (draft) => {
      const at = greyLineMoment();
      draft.data["o-grey-line"] = greyLineData(at);
      draft.notes.push(
        `Day and night are drawn for ${momentText(at, "utc", "UTC", "24")}. The line is where the Sun rises or sets; the shading deepens at 6°, 12° and 18° below the horizon.`,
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
  {
    // The areas reachable from a point (reach/), as the map on screen shows them: up to three steps of one hue, each
    // step's outline its own (solid, dashed, dotted) with the time written on it, so it reads on a printer with no colour.
    id: "reach",
    label: "Reachable areas",
    unavailable: () => (reachShown() ? undefined : "No reachable areas are showing on the map."),
    hint: () => {
      const shown = reachShown();
      return shown ? reachSentence(shown) : undefined;
    },
    initially: () => reachShown() !== null,
    apply: (draft) => {
      const shown = reachShown();
      if (!shown) return;
      draft.data["o-reach"] = reachData(shown);
      const times = shown.areas.features.map((area) => area.properties.minutes).sort((a, b) => a - b);
      const key = times.map((minutes, step) => `${REACH_LINE_WORDS[step] ?? "dotted"}, ${reachTimeText(minutes)}`);
      draft.notes.push(`${reachSentence(shown)} Outlines: ${key.join("; ")}. ${shown.note}`);
    },
  },
  {
    // On foot in Reachable from here (walk/): the ground reached over the terrain, shaded by the hour with a ring and
    // its time at each, and the start; in the page's notes, the key in words, the pace and what the walk leaves out.
    id: "walk",
    label: "Reachable on foot",
    unavailable: () => (walkShown() ? undefined : "No walk is showing on the map."),
    hint: () => {
      const shown = walkShown();
      return shown ? `${formatWalkTime(shown.minutes)} on foot, with its rings and their times.` : undefined;
    },
    initially: () => walkShown() !== null,
    usesTerrain: true,
    apply: (draft, context) => {
      const shown = walkShown();
      if (!shown) return;
      const shade = walkPaperShade(shown, context.theme.walk);
      if (shade) {
        const style = shadeStyle({ walk: [shade] });
        Object.assign(draft.sources, style.sources);
        draft.layers.push(...style.layers);
      }
      const { source, layers } = walkPaperLayers(shown, context.theme);
      draft.sources[WALK_PAPER_SOURCE] = source;
      draft.layers.push(...layers);
      draft.notes.push(...walkNotes(shown, context.regions));
    },
  },
  {
    // What the household's receivers heard (features/heard), as the map on screen shows it at this moment.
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
  // What other parts of Outpost put on a printed map (map/overlay-list.ts).
  ...printEntriesOf(MAP_OVERLAYS),
];

/** The moment the grey line on the map on screen is drawn for, to the minute: now, unless another was chosen. */
function greyLineMoment(): number {
  const at = mapMoment() ?? Date.now();
  return Math.floor(at / 60_000) * 60_000;
}

const LOCATOR_CELLS = { 2: "Fields", 4: "Squares", 6: "Subsquares", 8: "Extended squares" } as const;

/** What is ticked: each overlay by id, and under it any parts whose tick differs from how they started. */
export interface PrintSelection {
  overlays: Record<string, boolean>;
  parts: Record<string, Record<string, boolean>>;
}

/** Whether an overlay is on: ticked (or left as it started) and able to be drawn here. */
export function overlayOn(overlay: PrintOverlay, context: PrintContext, selection: PrintSelection): boolean {
  if (overlay.unavailable?.(context)) return false;
  return selection.overlays[overlay.id] ?? overlay.initially(context);
}

/** The parts of an overlay that are ticked. */
export function partsOn(overlay: PrintOverlay, context: PrintContext, selection: PrintSelection): Set<string> {
  const chosen = selection.parts[overlay.id] ?? {};
  return new Set((overlay.parts?.(context) ?? []).filter((part) => chosen[part.id] ?? part.initially).map((part) => part.id));
}

const EDGE_SOURCE = "print-edge";

/**
 * Keeps names whole. MapLibre will happily draw a name that runs off the edge of the
 * picture, and on paper that is a word cut in half at the border. So the border is
 * lined, just outside the map, with a row of invisible marks that are placed before
 * anything else: a name that would cross the border collides with them and is left
 * out, as it would be if another name were in its way. Only the outside of the page is
 * lined, never the joins between pieces.
 */
function edgeGuard(bbox: Bbox, zoom: number): { source: SourceSpecification; layer: LayerSpecification } {
  const world = 512 * 2 ** zoom;
  const left = mercatorX(bbox[0]) * world;
  const right = mercatorX(bbox[2]) * world;
  const top = mercatorY(bbox[3]) * world;
  const bottom = mercatorY(bbox[1]) * world;
  // Each mark keeps clear a box about 24 px wide and 33 px high around itself; set this far out, the box
  // reaches a pixel or two inside the border and no further.
  const [aside, above, apart] = [11, 15, 12];
  const points: Array<[number, number]> = [];
  for (let x = left - aside; x <= right + aside + apart; x += apart) points.push([x, top - above], [x, bottom + above]);
  for (let y = top; y <= bottom + apart; y += apart) points.push([left - aside, y], [right + aside, y]);
  return {
    source: {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: points.map(([x, y]) => ({
          type: "Feature",
          properties: {},
          geometry: { type: "Point", coordinates: [longitudeAt(x / world), latitudeAt(y / world)] },
        })),
      } as never,
    },
    layer: {
      id: EDGE_SOURCE,
      type: "symbol",
      source: EDGE_SOURCE,
      layout: {
        "text-field": "0",
        "text-font": [MAP_FONTS.regular],
        "text-size": 14,
        "text-padding": 8,
        // Every mark is placed, whatever is near it, and everything placed after it has to keep clear.
        "text-allow-overlap": true,
        "text-ignore-placement": false,
      },
      paint: { "text-opacity": 0 },
    },
  };
}

export interface PrintStyle {
  style: StyleSpecification;
  /** Sentences for the strip under the map from what is drawn on it; see `PrintDraft.notes`. */
  notes: string[];
  /** Whether anything on the page is drawn from the installed terrain. */
  usesTerrain: boolean;
  /** The satellite imagery drawn on the page, to be credited. */
  imagery: ImageryStyleSource[];
}

/**
 * The style of the off-screen map for a page: the light basemap, with whatever is
 * ticked switched on. `origin` and `cacheKey` are the ones the map on screen uses.
 */
export function printStyle(
  context: PrintContext,
  selection: PrintSelection,
  overlays: PrintOverlay[],
  base: { origin: string; cacheKey: string; mapStyle?: MapStyleId },
): PrintStyle {
  const draft: PrintDraft = { hillshade: false, contours: false, names: false, data: {}, sources: {}, layers: [], notes: [] };
  let usesTerrain = false;
  for (const overlay of overlays) {
    if (!overlayOn(overlay, context, selection)) continue;
    overlay.apply(draft, context, partsOn(overlay, context, selection));
    if (overlay.usesTerrain) usesTerrain = true;
  }
  const style = buildStyle({
    sources: context.sources,
    flavour: "light",
    theme: context.theme,
    hillshade: draft.hillshade,
    contours: draft.contours,
    satellite: draft.satellite,
    mapStyle: base.mapStyle,
    roadNumbers: draft.roadNumbers,
    origin: base.origin,
    cacheKey: base.cacheKey,
    overlays: {
      // Only saved places and routes are ever given data, so the measuring line, the download box and the rest stay empty.
      sources: { ...overlaySources(draft.data), ...draft.sources },
      layers: [...overlayLayers(context.theme), ...draft.layers],
    },
  });
  if (!draft.names) {
    const named: string[] = [SOURCE_IDS.basemap, SOURCE_IDS.countryLabels];
    // Road numbers are a tick box of their own, and stay when names are left out.
    style.layers = style.layers.filter(
      (layer) => !(layer.type === "symbol" && named.includes(layer.source) && !layer.id.startsWith("road-numbers")),
    );
  }
  // Last, so above everything: MapLibre places names from the top layer down.
  const edge = edgeGuard(context.bbox, context.zoom);
  style.sources[EDGE_SOURCE] = edge.source;
  style.layers.push(edge.layer);
  return {
    style,
    notes: draft.notes,
    usesTerrain: usesTerrain && Boolean(context.sources?.hasTerrain),
    imagery: draft.satellite ? imageryOnPage(context) : [],
  };
}
