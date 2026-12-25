/**
 * A repeater's estimated range on the map, apart from React: what this device
 * remembers about it, the heights the estimate is made with, the ground in sight as a
 * shaded picture with rings round it, and the result said in a few short sentences.
 *
 * The viewshed itself is worked out on the server (`GET /api/maps/sight-range`) from
 * installed terrain; see `radio-range.ts` in the shared package for the sums.
 */

import type { Bbox, ClutterKind, SightRangeReach } from "@outpost/shared";
import {
  bandName,
  bandOfHz,
  compassWords,
  destinationPoint,
  encodeBits,
  isReachAmong,
  RANGE_DEFAULT_AERIAL_METERS,
  RANGE_MAX_HEIGHT_METERS,
  RANGE_STATIONS,
  type RangeGrid,
  type RangeRadio,
  type RangeRadioId,
  type RangeStationId,
  REACH_MARGIN_STEP_DB,
  REACH_MARGINS_DB,
  REPEATER_END,
  type ReachAmong,
  type ReachFarEnd,
  type ReachGrid,
  rangeGrid,
  rangeRadio,
  rangeSampleIndex,
  reachAmongFrom,
  reachGrid,
  reachMarginDb,
  repeaterReachRadio,
  type SightRange,
  typicalRangeMeters,
} from "@outpost/shared";
import { paintShade, rgbOf, type ShadePicture } from "@/features/maps/map/shades";
import { formatHeight as formatFineHeight } from "@/lib/heights";
import type { FeatureCollection } from "@/lib/map/feature-collection";
import { MAP_FONTS, type MapTheme } from "@/lib/map/style";
import type { LayerSpecification } from "@/lib/map/style-types";
import { formatNumber } from "@/lib/utils";

export const RANGE_SOURCE = "o-range";
export const RANGE_KEY = "outpost.maps.repeaters.range";

/** At most this many ranges are shown at once: each is asked of the server and drawn, and more would be hard to tell apart. */
export const RANGE_MOST = 8;
/**
 * What this device remembers: the repeaters whose range is shown, the other station,
 * the aerial height assumed where a list gives none, and whether a handheld's reach into
 * the repeater is shown (`reach`) or line of sight only. All apply to every range shown.
 */
export interface RangePrefs {
  chosen: string[];
  station: RangeStationId;
  assumedAerial: number;
  /** A handheld's reach into each repeater on 2 m or 70 cm; false, line of sight only. Other bands are always line of sight. */
  reach: boolean;
  /** Where the reach takes its surroundings from (`REACH_AMONG`): the installed map, or one kind everywhere. */
  among: ReachAmong;
}

export const DEFAULT_RANGE_PREFS: RangePrefs = {
  chosen: [],
  station: "handheld",
  assumedAerial: RANGE_DEFAULT_AERIAL_METERS,
  reach: true,
  among: "map",
};

const isStation = (value: unknown): value is RangeStationId => RANGE_STATIONS.some((station) => station.id === value);
const isHeight = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= RANGE_MAX_HEIGHT_METERS;

export function isRangePrefs(value: unknown): value is RangePrefs {
  if (!value || typeof value !== "object") return false;
  const prefs = value as Partial<RangePrefs>;
  return (
    Array.isArray(prefs.chosen) &&
    prefs.chosen.length <= RANGE_MOST &&
    prefs.chosen.every((id) => typeof id === "string") &&
    new Set(prefs.chosen).size === prefs.chosen.length &&
    isStation(prefs.station) &&
    isHeight(prefs.assumedAerial) &&
    typeof prefs.reach === "boolean" &&
    isReachAmong(prefs.among)
  );
}

/**
 * What is stored, made into the present shape. The first shape had one switch for the
 * device (`on`) in place of the repeaters chosen: its station and assumed height are kept,
 * and a range that was on is taken as none chosen, since it was never said for which. The
 * second had no choice of reach: it is kept whole, and opens as the reach, line of sight
 * alone having been found far too strict. Before the map could be read the surroundings were
 * chosen by hand (`surroundings`): houses or a town are kept as chosen, and open ground, which
 * everyone had who chose nothing, becomes the map's own (`reachAmongFrom`).
 */
export function migrateRangePrefs(value: unknown): RangePrefs {
  if (isRangePrefs(value)) return value;
  const { surroundings: before, ...old } = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const withReach = {
    ...old,
    reach: typeof old.reach === "boolean" ? old.reach : DEFAULT_RANGE_PREFS.reach,
    among: reachAmongFrom(old.among, before),
  };
  if (isRangePrefs(withReach)) return withReach;
  return {
    chosen: [],
    station: isStation(old.station) ? old.station : DEFAULT_RANGE_PREFS.station,
    assumedAerial: isHeight(old.assumedAerial) ? old.assumedAerial : DEFAULT_RANGE_PREFS.assumedAerial,
    reach: withReach.reach,
    among: withReach.among,
  };
}

/** Where a reach takes its surroundings from, as the cards offer it: the map first, then one kind everywhere. */
export const SURROUNDINGS_CHOICES: ReadonlyArray<{ value: ReachAmong; label: string; words: string }> = [
  { value: "map", label: "From the map", words: "what the map shows" },
  { value: "open", label: "Open ground", words: "open ground" },
  { value: "suburban", label: "Houses or trees", words: "houses or trees" },
  { value: "urban", label: "Town", words: "a town's buildings" },
];

/** What the choice of surroundings says under it. */
export const SURROUNDINGS_HINT =
  "From the map counts houses, works and woods where the installed map shows them. The others take one kind of ground everywhere";

/** What an aerial stands among, as the answer names it (`SightRangeReach.aerialIn`). */
const AMONG_WORDS: Readonly<Record<ClutterKind, string>> = {
  open: "open ground",
  suburban: "houses",
  urban: "a town's buildings",
  trees: "trees",
};

/** A choice made by hand, in a sentence without its full stop. */
function handWords(surroundings: ReachAmong | undefined): string {
  return !surroundings || surroundings === "open" || surroundings === "map"
    ? "Worked out over open ground everywhere, as chosen: buildings and trees are not counted"
    : `Worked out with ${SURROUNDINGS_CHOICES.find((each) => each.value === surroundings)!.words} everywhere, as chosen`;
}

/**
 * Where a reach's surroundings came from, in a sentence without its full stop, as the answer says it
 * (`SightRangeReach.clutter`): the installed map (and what the aerial itself stands among, `aerial` naming whose it
 * is), a choice by hand, or nothing, where no map was held (no map installed, or worked out on a phone away from its
 * Outpost). Null for an answer that does not say, kept from before the map could be read.
 */
export function reachSurroundingsWords(
  reach: Pick<SightRangeReach, "clutter" | "surroundings" | "aerialIn"> | undefined,
  aerial = "your aerial",
): string | null {
  if (!reach?.clutter) return null;
  if (reach.clutter === "hand") return handWords(reach.surroundings);
  if (reach.clutter === "none") return "No map is held for here, so buildings and trees are not counted: among them it reaches less far";
  const here = reach.aerialIn && reach.aerialIn !== "open" ? `; ${aerial} is among ${AMONG_WORDS[reach.aerialIn]}` : "";
  return `Buildings and woods are counted where the installed map shows them${here}`;
}

/** The same before the answer is known, from the choice: what was chosen by hand, or nothing yet for the map's own. */
export const chosenSurroundingsWords = (among: ReachAmong): string | null => (among === "map" ? null : handWords(among));

/**
 * What the shading of a reach promises, in a sentence without its full stop: the share of places it should work at
 * (`SightRangeReach.places`). Null for an answer that does not say, kept from before: that was the middle case, about
 * half of places.
 */
export function reachPromiseWords(reach: SightRange["reach"]): string | null {
  if (!reach?.places) return null;
  return `Shaded where it should get through at about ${Math.round(reach.places * 10)} places in 10; at the others a few steps may find it`;
}

/**
 * The handheld whose reach into this repeater is shown, by the band of its output (`repeaterReachRadio`: 2 m and 70 cm),
 * or null where it is line of sight only: another band, or line of sight chosen.
 */
export function repeaterRadio(repeater: { outputHz?: number | null }, prefs: Pick<RangePrefs, "reach">): RangeRadioId | null {
  if (!prefs.reach || typeof repeater.outputHz !== "number") return null;
  return repeaterReachRadio(bandOfHz(repeater.outputHz));
}

/** The band of a repeater's output as words ("23 cm"), for saying why its range is line of sight only. */
export function repeaterBandName(repeater: { outputHz?: number | null }): string | null {
  if (typeof repeater.outputHz !== "number") return null;
  const band = bandOfHz(repeater.outputHz);
  return band === "other" ? null : bandName(band);
}

export const stationOf = (id: RangeStationId) => RANGE_STATIONS.find((station) => station.id === id) ?? RANGE_STATIONS[0];

/** The repeater's aerial height: as its list gives it, or the height assumed on this device where it gives none. */
export function aerialOf(antennaMeters: number | null, prefs: RangePrefs): { meters: number; listed: boolean } {
  return antennaMeters === null ? { meters: prefs.assumedAerial, listed: false } : { meters: antennaMeters, listed: true };
}

// ── Saying it ───────────────────────────────────────────────────────────────

const METERS_PER_MILE = 1609.344;

/**
 * A reach, no finer than the estimate is good for: whole kilometres from 10 km, half
 * kilometres below that, hundreds of metres below 1 km; miles beside it, as roughly.
 */
export function formatReach(meters: number): string {
  if (meters < 950) return `${Math.max(100, Math.round(meters / 100) * 100)} m`;
  const km = meters / 1000;
  const shown = km >= 10 ? Math.round(km) : Math.round(km * 2) / 2;
  const miles = meters / METERS_PER_MILE;
  const roughMiles = miles >= 10 ? Math.round(miles) : Math.round(miles * 2) / 2;
  return `${formatNumber(shown)} km (${formatNumber(roughMiles)} mi)`;
}

/** A reach as `formatReach` gives it, without the miles: for the card folded to one line. */
export const formatKm = (meters: number) => formatReach(meters).replace(/ \(.*\)$/, "");

/** An aerial's height above the ground: to a tenth of a metre below 10 m and whole metres above, or to the foot (`@/lib/heights`). */
export function formatHeight(meters: number): string {
  return formatFineHeight(meters, "fine");
}

/** A share of the ground as a person says it: "none", "under 1%", "12%", "all". */
export function formatShare(share: number): string {
  if (share <= 0) return "none";
  if (share < 0.01) return "under 1%";
  if (share >= 0.995) return "all";
  return `${Math.round(share * 100)}%`;
}

/** The share of the ground within a distance that is in sight, or null where none of it is known. */
export function shareWithin(range: SightRange, meters: number): number | null {
  return range.shares.find((share) => share.withinMeters === meters)?.share ?? null;
}

/**
 * Whether terrain is held out to `meters` on every bearing. A share within a distance is of the ground known there
 * (`SightRange.shares`): where the terrain runs out sooner on some bearing it is a share of the ground held, not of all
 * the ground within that distance, and is said so (`sharesWords`, `nearShareWords`). Otherwise "all in reach within 10 km" could stand
 * beside "furthest 2 km", the terrain having run out at 2 km (outpost-cpo8).
 */
export function heldAllRound(range: SightRange, meters: number): boolean {
  return range.bearings.every((bearing) => bearing.unknownFromMeters === null || bearing.unknownFromMeters > meters);
}

/** "held " where the terrain runs out within `meters` on some bearing (`heldAllRound`), for "of the ground held within". */
const heldWord = (range: SightRange, meters: number) => (heldAllRound(range, meters) ? "" : "held ");

/** The shares near and further out, for a title: "all of the ground within 10 km, 52% within 25 km". */
function sharesWords(range: SightRange, near: string, mid: string, nearAfter = ""): string {
  const midWords = heldAllRound(range, 25_000) ? `${mid} within 25 km` : `${mid} of the ground held within 25 km`;
  return `${near} of the ground ${heldWord(range, 10_000)}within 10 km${nearAfter}, ${midWords}`;
}

/** The share near, for the short line: "all in reach within 10 km", or "all of the ground held within 10 km in reach". */
function nearShareWords(range: SightRange, share: number, verb: "in sight" | "in reach"): string {
  return heldAllRound(range, 10_000)
    ? `${formatShare(share)} ${verb} within 10 km`
    : `${formatShare(share)} of the ground held within 10 km ${verb}`;
}

/** The furthest ground in sight: how far, in which direction, and how wide the opening it is seen through. */
export function furthestOf(range: SightRange): { meters: number; bearingDeg: number; widthDeg: number } | null {
  const { bearings } = range;
  if (bearings.length === 0) return null;
  let best = 0;
  for (let index = 1; index < bearings.length; index += 1)
    if (bearings[index]!.furthestMeters > bearings[best]!.furthestMeters) best = index;
  const meters = bearings[best]!.furthestMeters;
  if (meters <= 0) return null;
  // The bearings either side that see at least half as far: the width of the opening.
  const far = (index: number) => bearings[(index + bearings.length) % bearings.length]!.furthestMeters >= meters / 2;
  let right = 0;
  while (right + 1 < bearings.length && far(best + right + 1)) right += 1;
  let left = 0;
  while (left + right + 1 < bearings.length && far(best - left - 1)) left += 1;
  return { meters, bearingDeg: bearings[best]!.bearingDeg, widthDeg: ((1 + left + right) * 360) / bearings.length };
}

/**
 * The typical range: the median over the bearings of the furthest ground in sight on each (`typicalRangeMeters`).
 * From the answer, or worked out here for an answer kept from before the server gave it. Null with no terrain.
 */
export function typicalOf(range: SightRange): number | null {
  if (range.coverage === "none" || range.bearings.length === 0) return null;
  return range.typicalMeters ?? typicalRangeMeters(range.bearings);
}

const stopsAtTerrain = new WeakMap<SightRange, boolean>();

/**
 * Whether the typical range (or a radio's usual reach, as `drawnRange` draws it) is where the terrain held runs out
 * rather than where the ground stops being in sight or in reach: had the ground beyond been known, enough directions
 * could have gone further to put it further out. Then it is only the least it could be, and is said and drawn so.
 * Ground not known counts as out of reach (`SightRangeReach.typicalMeters`), so without this a reach over a small box
 * of terrain "usually" ends at the box's edge.
 */
export function typicalStopsAtTerrain(range: SightRange): boolean {
  const known = stopsAtTerrain.get(range);
  if (known !== undefined) return known;
  const answer = typicalStopsAtTerrainOf(range);
  stopsAtTerrain.set(range, answer);
  return answer;
}

function typicalStopsAtTerrainOf(range: SightRange): boolean {
  if (range.coverage !== "partial" || range.bearings.length === 0) return false;
  const typical = typicalOf(range);
  if (typical === null) return false;
  // The bearings still in sight, or in reach, at the last ground known on them.
  const cut = range.bearings.filter((bearing) => bearing.limit === "terrain" && bearing.unknownFromMeters !== null);
  if (cut.length === 0) return false;
  const count = range.bearings.length;
  // A radio's usual reach, as the server gives it now: the furthest distance at which half the directions are in reach.
  // Further out, the directions cut short by the terrain could each have been in reach too.
  const grid = isReachDrawn(range) && range.reach?.places !== undefined ? reachGrid(range) : null;
  if (grid) {
    const cutFrom = cut.map((bearing) => bearing.unknownFromMeters!);
    for (let i = 0; i < grid.distances.length; i += 1) {
      const meters = grid.distances[i]!;
      if (meters <= typical) continue;
      let could = cutFrom.filter((from) => from <= meters).length;
      for (let b = 0; b < grid.bearingCount; b += 1) if (grid.level(b, i) > 0) could += 1;
      if (could * 2 >= count) return true;
    }
    return false;
  }
  // The middle of the furthest on each bearing (`typicalRangeMeters`): the bearings cut short at or inside it could
  // each have gone further, and with those beyond it be more than half.
  const beyond = range.bearings.filter((bearing) => bearing.furthestMeters > typical).length;
  const short = cut.filter((bearing) => bearing.furthestMeters <= typical).length;
  return short > 0 && (beyond + short) * 2 > count;
}

/** What "typical" means, in one line under the answer. */
export const TYPICAL_MEANS =
  "Typical is the middle of the furthest ground in sight over all 720 directions: half reach further, half not as far.";
/** What the usual reach of a radio means: `SightRangeReach.typicalMeters`. */
export const TYPICAL_REACH_MEANS =
  "The usual reach is how far out at least half of all directions are still within reach. The furthest is one direction, often a single hilltop.";

/**
 * A radio's assumed figures in one plain line: "145 MHz, 5 W, its own short aerial; the same kind of set at both ends",
 * or, into a repeater (`far`), what is assumed at the repeater's end instead.
 */
export function radioAssumptions(radio: RangeRadio, far?: ReachFarEnd): string {
  if (far === "repeater")
    return `${formatNumber(radio.frequencyMHz)} MHz, ${radio.about}; at the repeater, an aerial a little better than a handheld's (${formatNumber(REPEATER_END.gainDbi)} dBi) at the height listed`;
  // CB is the roughest of them: its short aerial's loss and the band's noise are the least well known.
  return `${formatNumber(radio.frequencyMHz)} MHz, ${radio.about}; the same kind of set at both ends${radio.id === "cb" ? ". The roughest of these estimates" : ""}`;
}

/** Whether a range's reach is a handheld's into a repeater (`far=repeater`), not a set's to one of its own kind. */
export const isIntoRepeater = (range: SightRange): boolean => range.reach?.far === "repeater";

/** The strengths, strongest first, as the key names them: a few words each, nothing the model cannot stand behind. */
export const REACH_STRENGTHS = [
  { level: 3, name: "Strong", about: "clear, with room to spare" },
  { level: 2, name: "Good", about: "should be clear" },
  { level: 1, name: "Weak", about: "may be scratchy; a few steps can lose it" },
] as const;

/** A level as a word in a sentence: "strong", "good", "weak"; null for none. */
export const reachLevelWord = (level: number): string | null =>
  REACH_STRENGTHS.find((strength) => strength.level === level)?.name.toLowerCase() ?? null;

export interface RangeReading {
  coverage: SightRange["coverage"];
  /** The answer in a sentence: how much of the ground near and further out is in sight. */
  title: string;
  /**
   * The typical range and the furthest ground in sight with its direction, in a sentence ("Typical range about 12 km;
   * furthest 31 km to the north-east."); null when no ground is in sight or no terrain is held.
   */
  furthest: string | null;
  /** What typical means, in one line; null when `furthest` is. */
  typicalMeans: string | null;
  /**
   * For a radio's reach: what the shading promises (about 9 places in 10) and where the surroundings came from (the
   * installed map, a choice by hand, or nowhere), said beside the answer. Null for line of sight.
   */
  promise: string | null;
  /** The answer in a few words, for the card folded to one line. */
  short: string;
  /** What the shading rests on, when that is less than the terrain all round: one short sentence, said beside the answer. */
  note: string | null;
  /** What else is worth knowing, shortest first: said behind the disclosure. */
  sentences: string[];
  /** Where terrain could be got, when there is too little of it. */
  needsTerrain: boolean;
}

/**
 * How far to trust the shading, said in both range cards. From the check against GDAL's viewshed and a 5 m walk over
 * the same terrain at four places (docs/radio.md, "How accurate it is").
 */
export const RANGE_ACCURACY =
  "How close it is: over the terrain held, the share of ground in sight is within about 1.5 percentage points of a careful reading, and errs on the generous side; the edge of the shading is good to a sample or two. Trees and buildings are not in the terrain, so expect less in practice, often much less in a town or a wood.";

/**
 * What a radio's reach is an estimate from and what its shading promises, said in both range cards behind "What this
 * is, and is not".
 */
export const REACH_ESTIMATE =
  "It is an estimate, not a measurement: from the radio's usual figures, the terrain, and the houses, works and woods the installed map shows. The shading is where it should get through at about 9 places in 10. A signal varies from one spot to the next by more than any map knows, so about one place in ten inside the shading will be worse, and some places outside it will work. Being indoors or in a car, a poor aerial, or the radio worn on a belt take more away.";

/**
 * How far to trust a radio's reach, said in both range cards. From the comparison with published measurements
 * (`radio-reach-validation.test.ts` in the shared package; docs/map-sun-and-radio.md, "How close it is").
 */
export const REACH_ACCURACY =
  "How close it is: nobody has yet measured signals against it. Against published measurements over flat ground it is within about 8 dB from a mast into a town at 450 and 900 MHz out to 20 km, and within 9 dB between two handhelds among buildings at 868 MHz; 8 dB is most of one step of strength. Where it is further off it is nearly always on the cautious side: between two handhelds among buildings on 70 cm and PMR446 it loses 9 to 19 dB more than was measured, so the reach drawn there is likely to be short of the truth, by as much as half. The line of sight under it is checked against a careful reading of the same terrain.";

/**
 * `where` says where the aerial is, for the one sentence that names it: a repeater, or a point chosen on the map
 * ("here"). A range with a radio's reach, as the map draws it (`drawnRange`), is said in the words of reach and names
 * the radio; any other in the words of line of sight.
 */
export function readRange(range: SightRange, where: "repeater" | "here" = "repeater"): RangeReading {
  const radio = isReachDrawn(range) ? rangeRadio(range.reach!.radio) : null;
  return radio ? readReach(range, radio, where) : readSight(range, where);
}

function readSight(range: SightRange, where: "repeater" | "here"): RangeReading {
  const max = formatReach(range.maxMeters);
  if (range.coverage === "none") {
    const horizon = Math.min(range.horizonMeters, range.maxMeters);
    return {
      coverage: "none",
      title: `Without terrain: the smooth-Earth radio horizon, about ${formatReach(horizon)}.`,
      furthest: null,
      typicalMeans: null,
      promise: null,
      short: `No terrain: about ${formatKm(horizon)}`,
      note: "No terrain is held here, so it is a plain circle.",
      sentences: [
        `No terrain is held ${where === "here" ? "here" : "under this repeater"}, so the circle is drawn as if the ground were flat all round. Hills will cut it short in places and stretch it in others.`,
      ],
      needsTerrain: true,
    };
  }
  const near = shareWithin(range, 10_000);
  const mid = shareWithin(range, 25_000);
  const said = (share: number | null) => (share === null ? "not known" : formatShare(share));
  const title =
    near === null && mid === null
      ? "No terrain is held around here to say what is in sight."
      : `In sight: ${sharesWords(range, said(near), said(mid))}.`;
  const far = furthestOf(range);
  const gap = far && far.widthDeg <= 6 ? `, through a gap about ${Math.max(1, Math.round(far.widthDeg))}° wide` : "";
  const typical = typicalOf(range) ?? 0;
  const atLeast = typical > 0 && typicalStopsAtTerrain(range);
  const farWordsLong = far ? `furthest ${formatKm(far.meters)} to the ${compassWords(far.bearingDeg)}${gap}` : "";
  const furthest = !far
    ? null
    : atLeast
      ? `Typical range at least ${formatKm(typical)}, where the terrain held runs out; ${farWordsLong}.`
      : typical > 0
        ? `Typical range about ${formatKm(typical)}; ${farWordsLong}.`
        : `In most directions no ground is in sight; ${farWordsLong}.`;

  const sentences: string[] = [];
  const cut = range.bearings.filter((bearing) => bearing.limit === "terrain").length;
  if (range.coverage === "partial") {
    sentences.push(
      cut > 0
        ? `Terrain is held for only part of the area within ${max}. On ${cut} of ${range.bearings.length} bearings it runs out while the ground is still in sight, so more may be in sight beyond.`
        : `Terrain is held for only part of the area within ${max}. Where none is held, high ground further out could be in sight.`,
    );
  }
  const capped = range.bearings.filter((bearing) => bearing.limit === "max").length;
  if (capped > 0)
    sentences.push(
      `On ${capped} ${capped === 1 ? "bearing" : "bearings"} ground is still in sight at ${max}, where the estimate stops looking.`,
    );
  const partial = range.coverage === "partial";
  const nearWords = near === null ? null : nearShareWords(range, near, "in sight");
  const farWords = far
    ? `${atLeast ? `typical at least ${formatKm(typical)} (terrain runs out), ` : typical > 0 ? `typical ${formatKm(typical)}, ` : ""}furthest ${formatKm(far.meters)} ${compassWords(far.bearingDeg)}`
    : "nothing further in sight";
  return {
    coverage: range.coverage,
    title,
    furthest,
    typicalMeans: far && typical > 0 ? TYPICAL_MEANS : null,
    promise: null,
    short: [
      nearWords ? `${nearWords.charAt(0).toUpperCase()}${nearWords.slice(1)}` : null,
      nearWords ? farWords : `In sight: ${farWords}`,
      partial ? "terrain partial" : null,
    ]
      .filter(Boolean)
      .join(", "),
    note: partial ? `Terrain covers only part of the area within ${max}.` : null,
    sentences,
    needsTerrain: partial,
  };
}

/**
 * A radio's reach in words, in the pattern of line of sight's: the share within reach near and further out (and of it
 * the share at good or better), the typical and furthest reach, and the radio named where it helps.
 */
function readReach(range: SightRange, radio: RangeRadio, where: "repeater" | "here"): RangeReading {
  const sight = readSight(range, where);
  const max = formatReach(range.maxMeters);
  const shares = range.reach!.shares;
  const near = shareWithin(range, 10_000);
  const mid = shareWithin(range, 25_000);
  const nearGood = shares.find((share) => share.withinMeters === 10_000)?.goodShare ?? null;
  const said = (share: number | null) => (share === null ? "not known" : formatShare(share));
  const good = near !== null && near > 0 && nearGood !== null ? ` (${formatShare(nearGood)} at good or strong)` : "";
  const into = isIntoRepeater(range);
  const title =
    near === null && mid === null
      ? "No terrain is held around here to say what is within reach."
      : into
        ? `A ${radio.name} should get into it from ${sharesWords(range, said(near), said(mid), good)}.`
        : `Within reach of a ${radio.name}: ${sharesWords(range, said(near), said(mid), good)}.`;
  const far = furthestOf(range);
  const gap = far && far.widthDeg <= 6 ? `, through a gap about ${Math.max(1, Math.round(far.widthDeg))}° wide` : "";
  const typical = typicalOf(range) ?? 0;
  const atLeast = typical > 0 && typicalStopsAtTerrain(range);
  const farWordsLong = far ? `furthest ${formatKm(far.meters)} to the ${compassWords(far.bearingDeg)}${gap}` : "";
  const furthest = !far
    ? null
    : atLeast
      ? `Usually reaches at least ${formatKm(typical)}, where the terrain held runs out; ${farWordsLong}.`
      : typical > 0
        ? `Usually reaches about ${formatKm(typical)}; ${farWordsLong}.`
        : `In most directions nothing is within reach; ${farWordsLong}.`;

  // What the shading promises and where the surroundings came from: how to read all the rest.
  const promise = [reachPromiseWords(range.reach), reachSurroundingsWords(range.reach, into ? "the repeater's aerial" : "your aerial")]
    .flatMap((words) => (words ? [`${words}.`] : []))
    .join(" ");
  const sentences: string[] = [];
  const reaches = into ? `a ${radio.name} still gets into the repeater` : `the ${radio.name} still reaches`;
  const cut = range.bearings.filter((bearing) => bearing.limit === "terrain").length;
  if (range.coverage === "partial") {
    sentences.push(
      cut > 0
        ? `Terrain is held for only part of the area within ${max}. On ${cut} of ${range.bearings.length} bearings it runs out while ${reaches}, so it may reach further.`
        : `Terrain is held for only part of the area within ${max}. Where none is held, ${into ? `a ${radio.name} on high ground further out could get into the repeater` : `the ${radio.name} could reach high ground further out`}.`,
    );
  }
  const capped = range.bearings.filter((bearing) => bearing.limit === "max").length;
  if (capped > 0)
    sentences.push(`On ${capped} ${capped === 1 ? "bearing" : "bearings"} ${reaches} at ${max}, where the estimate stops looking.`);
  const partial = range.coverage === "partial";
  const nearWords = near === null ? null : nearShareWords(range, near, "in reach");
  const farWords = far
    ? `${atLeast ? `usually at least ${formatKm(typical)} (terrain runs out), ` : typical > 0 ? `usually ${formatKm(typical)}, ` : ""}furthest ${formatKm(far.meters)} ${compassWords(far.bearingDeg)}`
    : "nothing further in reach";
  return {
    ...sight,
    title,
    furthest,
    typicalMeans: far && typical > 0 ? TYPICAL_REACH_MEANS : null,
    promise: promise || null,
    short: [`${radio.name}: ${nearWords ?? farWords}`, nearWords ? farWords : null, partial ? "terrain partial" : null]
      .filter(Boolean)
      .join(", "),
    sentences,
  };
}

/** How the ground was read, in one sentence: the steps and the size of the terrain's cells. */
export function describeRangeTerrain(range: SightRange): string | null {
  if (!range.terrain) return null;
  const cells = (meters: number) => `${formatNumber(Math.round(meters / 10) * 10)} m`;
  const { finestCellMeters: finest, coarsestCellMeters: coarsest } = range.terrain;
  const size = cells(finest) === cells(coarsest) ? `about ${cells(finest)}` : `from about ${cells(finest)} to ${cells(coarsest)}`;
  let from = 0;
  const steps = range.bands.map((band) => {
    const words = `every ${band.stepMeters} m ${from === 0 ? "out to" : "to"} ${formatNumber(band.toMeters / 1000)} km`;
    from = band.toMeters;
    return words;
  });
  const listed = steps.length > 1 ? `${steps.slice(0, -1).join(", ")} and ${steps.at(-1)}` : (steps[0] ?? "");
  return `Ground read along ${formatNumber(range.bearingCount)} bearings, ${formatNumber(360 / Math.max(1, range.bearingCount))}° apart: ${listed}, from installed terrain whose cells are ${size} wide.`;
}

// ── On the map ──────────────────────────────────────────────────────────────

/** The rings drawn round a range, and in the disc of the why view. */
export const RANGE_RINGS = [10_000, 25_000, 50_000, 100_000] as const;
/**
 * How solid the shading of the ground in sight is: the map's names, roads and coast still show through it. With the
 * edge drawn round it (`rangeEdges`), it reads on the light, dark and satellite maps and every map style at phone
 * size in sunlight; at the 0.42 it once was, specks and narrow fingers of ground in sight were lost in hill shading.
 */
export const SIGHT_SHADE_OPACITY = 0.55;
/**
 * How solid the picture laid over the map is at its deepest: the strongest step of a radio's reach in the night style.
 * Deeper than the ground in sight, so that three strengths have room to stand apart (80%, 48% and 24% on the map: on
 * the owner's ground at 55%, 33% and 17% the three could not be told from one another under the edge). The ground in
 * sight is painted at `SIGHT_SHADE_DEPTH` of it, and so stands at its 55% as before; a radio's reach drawn as a ramp of
 * colour at `REACH_RAMP_DEPTH`, its 60%.
 */
export const RANGE_SHADE_OPACITY = 0.8;
/** The ground in sight in the picture, as a share of the picture's full depth. */
export const SIGHT_SHADE_DEPTH = SIGHT_SHADE_OPACITY / RANGE_SHADE_OPACITY;
/** A range kept on the map while another is worked out in its place is shaded at this share of that opacity. */
export const RANGE_STALE_FADE = 0.45;

const EARTH = 6_371_008.8;
const DEG = Math.PI / 180;

/** How far out the shading reaches: the furthest ground in sight, or the smooth-Earth horizon with no terrain. */
export function rangeExtent(range: SightRange): number {
  if (range.coverage === "none") return Math.min(range.horizonMeters, range.maxMeters);
  return Math.max(0, ...range.bearings.map((bearing) => bearing.furthestMeters));
}

/**
 * The rings that are drawn: each one out to the first that reaches round all the ground in sight, and none beyond it.
 * With the furthest ground in sight 31 km out, 10, 25 and 50 km; never 100 km for a range that ends far short of it.
 */
export function ringsFor(extentMeters: number): number[] {
  const enclosing = RANGE_RINGS.findIndex((ring) => ring >= extentMeters);
  return RANGE_RINGS.slice(0, enclosing === -1 ? RANGE_RINGS.length : enclosing + 1);
}

const circle = (range: SightRange, meters: number, steps = 180): Array<[number, number]> =>
  Array.from({ length: steps + 1 }, (_, index) => {
    const at = destinationPoint(range.at, (index * 360) / steps, meters);
    return [Number(at.lon.toFixed(6)), Number(at.lat.toFixed(6))];
  });

/**
 * The rings, their distances, the typical-range circle and its distance, and (with no terrain) the plain circle of
 * the smooth-Earth horizon, as map data.
 */
/**
 * `name` (a repeater's callsign) goes with each range's features, so that what is drawn can be told apart. With more
 * than one range drawn, each typical-range circle and each ring's distance is labelled with whose it is ("GB3XX: usual
 * reach 8 km", "GB3XX: 10 km", "From here: …" for a point's), so that they can be told apart; one alone is named by its
 * card.
 */
export function rangesData(ranges: ReadonlyArray<ShownRange>): FeatureCollection {
  const named = ranges.length > 1;
  return {
    type: "FeatureCollection",
    features: ranges.flatMap((one) => rangeData(one.range, one.name, named ? ownerOf(one) : undefined).features),
  };
}

/** A range as it is drawn with others: a repeater's (named by its callsign), or a point's (`point`). */
export interface ShownRange {
  range: SightRange;
  name?: string;
  /** The last answer, kept faded while other heights are worked out. */
  dim?: boolean;
  /** The estimated range from a point, not a repeater's. */
  point?: boolean;
}

/** Whose a range is, on its circle's label: a repeater's callsign, or "From here" (or "From" a place) for a point's. */
function ownerOf(one: ShownRange): string | undefined {
  if (!one.point) return one.name || undefined;
  return !one.name || one.name === "Estimated range" ? "From here" : `From ${one.name}`;
}

/**
 * Which of the ranges drawn together are shaded. A point's range is its own question, a set's reach to one of its own
 * kind, coloured on the same ramp as the repeaters' reaches into them: laid over theirs the two blended into colours
 * that match no step of the key, and the point's card describes only its own. So while a point's range is drawn only
 * it is shaded, and the repeaters' are left as their edges and circles. Otherwise all are.
 */
export function shadedOf<T extends ShownRange>(drawn: readonly T[]): readonly T[] {
  return drawn.some((one) => one.point) ? drawn.filter((one) => one.point) : drawn;
}

export function rangeData(range: SightRange | undefined, name = "", owner?: string): FeatureCollection {
  if (!range) return { type: "FeatureCollection", features: [] };
  const features: FeatureCollection["features"] = [];
  if (range.coverage === "none") {
    const ring = circle(range, rangeExtent(range), 96);
    features.push({ type: "Feature", properties: { kind: "area", name }, geometry: { type: "Polygon", coordinates: [ring] } });
    features.push({
      type: "Feature",
      properties: { kind: "ring", dashed: true, name },
      geometry: { type: "LineString", coordinates: ring },
    });
    return { type: "FeatureCollection", features };
  }
  if (rangeExtent(range) <= 0) return { type: "FeatureCollection", features };
  const edges = rangeEdges(range);
  if (edges.length > 0)
    // A reach is many more patches than the ground in sight, and graded: its edge is a neutral hairline, so the colours read.
    features.push({
      type: "Feature",
      properties: { kind: "seen-edge", name, ...(isReachDrawn(range) ? { reach: true } : {}) },
      geometry: { type: "MultiLineString", coordinates: edges },
    });
  for (const meters of ringsFor(rangeExtent(range))) {
    features.push({
      type: "Feature",
      // Its distance is written along it wherever it is on screen (`o-range-label`): written once at its top, a ring's
      // was lost under the keys or past the edge of a map fitted to the ground in sight within it (outpost-deh2). Beside
      // another range, named for whose it is, as the typical circle is: "10 km" twice, side by side, said nothing of
      // which ring was whose (outpost-6dsx).
      properties: { kind: "ring", dashed: false, name, label: `${owner ? `${owner}: ` : ""}${formatNumber(meters / 1000)} km` },
      geometry: { type: "LineString", coordinates: circle(range, meters) },
    });
  }
  const typical = typicalOf(range);
  // Where the terrain held runs out first, the circle would mark the terrain's edge, not the radio's: the words say it.
  if (typical && typical > 0 && !typicalStopsAtTerrain(range)) {
    features.push({
      type: "Feature",
      properties: { kind: "typical", name },
      geometry: { type: "LineString", coordinates: circle(range, typical) },
    });
    // Written once, at the south, clear of the rings' distances at the north.
    const bottom = destinationPoint(range.at, 180, typical);
    features.push({
      type: "Feature",
      properties: {
        kind: "typical-label",
        name,
        label: owner
          ? `${owner}: ${reachViews.has(range) ? "usual reach" : "typical"} ${formatKm(typical)}`
          : `${reachViews.has(range) ? "Usual reach" : "Typical"} ${formatKm(typical)}`,
      },
      geometry: { type: "Point", coordinates: [bottom.lon, bottom.lat] },
    });
  }
  return { type: "FeatureCollection", features };
}

// ── What is shown, for a printed page ──────────────────────────────────────

let shown: ShownRange[] = [];

/** The ranges drawn on the map on screen now, kept for "Print or save as PDF" (print/overlays.ts). */
export function setRangesShown(ranges: ShownRange[]): void {
  shown = ranges;
}

export function rangesShown(): ShownRange[] {
  return shown;
}

/** The box the shading and its rings fill, to bring them into view. */
export function rangeBounds(range: SightRange): Bbox {
  return boxAround(range, Math.max(500, rangeExtent(range)));
}

const boxAround = (range: SightRange, meters: number): Bbox => {
  const lat = meters / EARTH / DEG;
  const lon = lat / Math.max(0.05, Math.cos(range.at.lat * DEG));
  return [range.at.lon - lon, range.at.lat - lat, range.at.lon + lon, range.at.lat + lat];
};

/** The share of the ground in sight the map is fitted round when a range is first shown. */
const FIT_SHARE = 0.9;

/**
 * The box the map is fitted round when a range is first shown: round nine tenths of the ground in sight (and at least
 * 1.5 km), not round the furthest. Fitted round the furthest, one glen in sight 30 km out shrank the patch round the
 * aerial, which is most of the answer, to a few pixels on a phone. The rings and the card say how far the rest goes.
 */
export function rangeFitBounds(range: SightRange): Bbox {
  if (range.coverage === "none" || range.bearingCount === 0) return rangeBounds(range);
  const grid = rangeGrid(range);
  const { distances } = grid;
  const seenAt = new Float64Array(distances.length);
  let total = 0;
  for (let i = 0; i < distances.length; i += 1) {
    let count = 0;
    for (let b = 0; b < grid.bearingCount; b += 1) if (grid.seen(b, i)) count += 1;
    // The ground a sample stands for grows with its distance and the step around it.
    const weight = count * distances[i]! * ((distances[i + 1] ?? distances[i]!) - (distances[i - 1] ?? 0));
    seenAt[i] = weight;
    total += weight;
  }
  if (total <= 0) return rangeBounds(range);
  let sum = 0;
  let meters = rangeExtent(range);
  for (let i = 0; i < distances.length; i += 1) {
    sum += seenAt[i]!;
    if (sum >= FIT_SHARE * total) {
      meters = distances[i]!;
      break;
    }
  }
  return boxAround(range, Math.min(Math.max(500, rangeExtent(range)), Math.max(1_500, meters)));
}

/**
 * Whether ground a distance away along a bearing is in sight, from 0 to 1: between two bearings the two are blended,
 * so that the shading's edge is smooth rather than stepped. Any bearing and distance; 0 beyond what was looked at.
 */
export function seenAt(range: SightRange, grid: RangeGrid, bearingDeg: number, meters: number): number {
  if (meters > range.maxMeters) return 0;
  const position = ((((bearingDeg % 360) + 360) % 360) * grid.bearingCount) / 360;
  const first = Math.floor(position);
  const blend = position - first;
  const index = Math.max(0, rangeSampleIndex(meters, range.bands));
  const a = grid.seen(first, index) ? 1 : 0;
  const b = grid.seen(first + 1, index) ? 1 : 0;
  return a * (1 - blend) + b * blend;
}

// ── A radio's reach, drawn as the ground in sight is ───────────────────────

/**
 * How deep each strength is shaded where a radio's reach is drawn in one colour (the night style, whose one red keeps
 * night vision), as a share of the picture's full depth (`RANGE_SHADE_OPACITY`): none, weak, good, strong. Three steps
 * of the one colour, each about twice the one below, so that they are told apart by lightness, and the key names them.
 * Everywhere else the reach is a ramp of colour (`REACH_RAMP_OPACITY`).
 */
export const REACH_SHADE_DEPTHS = [0, 0.3, 0.6, 1] as const;

const drawnViews = new WeakMap<SightRange, SightRange>();
const reachViews = new WeakSet<SightRange>();

/** Whether this range is one `drawnRange` made from a radio's reach. */
export function isReachDrawn(range: SightRange): boolean {
  return reachViews.has(range);
}

/**
 * What the map draws for an answer: the answer itself, or, where it carries a radio's reach over terrain, the same
 * answer with the reach (weak or better) in the place of the ground in sight: its `seen`, the furthest on each bearing,
 * the shares and the typical range. So the edge, the rings, the typical circle, fitting the map, the printed page, the
 * files and the words all follow the reach by the same code that draws line of sight, and the shading is graded by
 * the levels it keeps (`rangeShade`). The line-of-sight answer stays as it was, for the why view. The same view for the
 * same answer, so that it is not drawn again on every render. With no terrain the answer is drawn as it is.
 */
export function drawnRange(range: SightRange): SightRange {
  if (!range.reach || range.coverage === "none" || range.bearingCount === 0 || reachViews.has(range)) return range;
  const known = drawnViews.get(range);
  if (known) return known;
  const reach = range.reach;
  const grid = reachGrid(range)!;
  const count = grid.distances.length;
  const bits = new Uint8Array(Math.ceil((range.bearingCount * count) / 8));
  const bearings = range.bearings.map((bearing, b) => {
    let last = -1;
    for (let i = 0; i < count; i += 1) {
      if (grid.level(b, i) === 0) continue;
      const bit = b * count + i;
      bits[bit >> 3]! |= 1 << (bit & 7);
      last = i;
    }
    const unknownFrom = bearing.unknownFromMeters;
    const lastKnown = unknownFrom === null ? count - 1 : grid.distances.findLastIndex((meters) => meters < unknownFrom);
    const limit: SightRange["bearings"][number]["limit"] =
      last >= 0 && last === count - 1 ? "max" : last >= 0 && unknownFrom !== null && last === lastKnown ? "terrain" : "sight";
    return { ...bearing, furthestMeters: reach.furthestMeters[b] ?? (last >= 0 ? grid.distances[last]! : 0), limit };
  });
  const view: SightRange = {
    ...range,
    seen: encodeBits(bits),
    bearings,
    shares: reach.shares.map(({ withinMeters, share }) => ({ withinMeters, share })),
    typicalMeters: reach.typicalMeters ?? typicalRangeMeters(bearings),
    // Said of the ground in sight only.
    hiddenShare: null,
  };
  reachViews.add(view);
  drawnViews.set(range, view);
  return view;
}

/** The radio's level at a place (0 to 3), at the nearer bearing and the sample the place falls in; 0 beyond the answer. */
export function reachLevelAt(range: SightRange, grid: ReachGrid, bearingDeg: number, meters: number): 0 | 1 | 2 | 3 {
  if (meters > range.maxMeters || grid.bearingCount === 0) return 0;
  const bearing = Math.round(((((bearingDeg % 360) + 360) % 360) * grid.bearingCount) / 360);
  return grid.level(bearing, Math.max(0, rangeSampleIndex(meters, range.bands)));
}

/** How deep the shading is at a place (0 to 1), blended between two bearings as `seenAt` is. */
function reachDepthAt(range: SightRange, grid: ReachGrid, bearingDeg: number, meters: number): number {
  if (meters > range.maxMeters) return 0;
  const position = ((((bearingDeg % 360) + 360) % 360) * grid.bearingCount) / 360;
  const first = Math.floor(position);
  const blend = position - first;
  const index = Math.max(0, rangeSampleIndex(meters, range.bands));
  return REACH_SHADE_DEPTHS[grid.level(first, index)] * (1 - blend) + REACH_SHADE_DEPTHS[grid.level(first + 1, index)] * blend;
}

// ── A radio's reach as a ramp of colour ─────────────────────────────────────

/**
 * How solid a radio's reach is on the map when drawn as a ramp of colour (the owner's choice, DESIGN.md): one opacity
 * for every strength, the colour alone telling them apart, light enough that names, roads and the land show through.
 */
export const REACH_RAMP_OPACITY = 0.6;
/** The ramp in the picture, as a share of the picture's full depth (`RANGE_SHADE_OPACITY`): so it stands at its 60%. */
export const REACH_RAMP_DEPTH = REACH_RAMP_OPACITY / RANGE_SHADE_OPACITY;
/** The margin in dB the ramp's last colour stands for; the stops are evenly spread from 0 (5 dB apart for seven). */
export const REACH_RAMP_TOP_DB = 30;

/** Where a margin falls along the ramp, from 0 (its first colour, 0 dB) to 1 (its last, 30 dB or more). */
export function reachRampPosition(marginDb: number): number {
  return Math.max(0, Math.min(1, marginDb / REACH_RAMP_TOP_DB));
}

/** How many colours the ramp is made into for painting: fine enough that no step is seen. */
const RAMP_SHADES = 256;

/**
 * The ramp's colour at a position (0 to 1): between its two nearest stops, mixed in sRGB as the key's CSS gradient
 * mixes them, so the map and the key agree.
 */
export function reachRampColour(ramp: readonly string[], position: number): [number, number, number] {
  const stops = ramp.map(rgbOf);
  if (stops.length === 1) return stops[0]!;
  const at = Math.max(0, Math.min(1, position)) * (stops.length - 1);
  const low = Math.min(stops.length - 2, Math.floor(at));
  const t = at - low;
  const [a, b] = [stops[low]!, stops[low + 1]!];
  return [0, 1, 2].map((k) => Math.round(a[k]! + (b[k]! - a[k]!) * t)) as [number, number, number];
}

function rampTable(ramp: readonly string[]): Uint8Array {
  const table = new Uint8Array(RAMP_SHADES * 3);
  for (let i = 0; i < RAMP_SHADES; i += 1) table.set(reachRampColour(ramp, i / (RAMP_SHADES - 1)), i * 3);
  return table;
}

/** Where the margin of a sample may lie, in dB: what its level and its step both allow (the top step taken as 3 dB wide). */
function marginSpan(level: number, step: number): [number, number] {
  const levelFrom = REACH_MARGINS_DB[level - 1]!;
  const levelTo = level >= 3 ? Number.POSITIVE_INFINITY : REACH_MARGINS_DB[level]!;
  const low = Math.max(levelFrom, (step - 1) * REACH_MARGIN_STEP_DB);
  const high = Math.min(levelTo, step * REACH_MARGIN_STEP_DB);
  return low < high ? [low, high] : [low, low];
}

const fields = new WeakMap<SightRange, Float32Array>();

/**
 * The margin to colour each sample by, in dB, bearing by bearing (NaN out of reach), worked out once for each answer
 * drawn. The answer keeps the margin to 3 dB; drawn at each step's middle, smooth ground would show as rings a step
 * apart. So along a bearing each run of samples at one step is given a slope across its span instead: from where it
 * meets the run before to where it meets the run after (the top of the lower step, the bottom of the higher; at the
 * edge of the reach, the bottom of its own), never outside what its level and step allow (`marginSpan`). On smooth
 * ground that is an even gradient; on broken ground, where the step changes every sample or two, it is the step's
 * middle near enough. Without `margins` (an answer kept from before them), each level's middle (`reachMarginDb`).
 */
export function reachMarginField(range: SightRange, grid: ReachGrid): Float32Array {
  const known = fields.get(range);
  if (known) return known;
  const count = grid.distances.length;
  const field = new Float32Array(grid.bearingCount * count).fill(Number.NaN);
  for (let b = 0; b < grid.bearingCount; b += 1) {
    const offset = b * count;
    let i = 0;
    while (i < count) {
      const level = grid.level(b, i);
      if (level === 0) {
        i += 1;
        continue;
      }
      if (!grid.hasMargins) {
        field[offset + i] = reachMarginDb(level, 0)!;
        i += 1;
        continue;
      }
      const step = grid.margin(b, i);
      let end = i;
      while (end + 1 < count && grid.level(b, end + 1) === level && grid.margin(b, end + 1) === step) end += 1;
      const [low, high] = marginSpan(level, step);
      // Where the run meets its neighbour on one side: the edge of the two spans between them; out of reach is below.
      const meets = (at: number) => {
        const other = at >= 0 && at < count ? grid.level(b, at) : 0;
        if (other === 0) return low;
        const [otherLow, otherHigh] = marginSpan(other, grid.margin(b, at));
        const edge = otherHigh <= low ? (otherHigh + low) / 2 : otherLow >= high ? (otherLow + high) / 2 : (low + high) / 2;
        return Math.max(low, Math.min(high, edge));
      };
      const from = meets(i - 1);
      const to = meets(end + 1);
      const length = end - i + 1;
      for (let k = i; k <= end; k += 1) field[offset + k] = from + ((to - from) * (k - i + 0.5)) / length;
      i = end + 1;
    }
  }
  fields.set(range, field);
  return field;
}

/**
 * The margin to colour a place by, in dB (`reachMarginField`), and how much of it is within reach (0 to 1). How much
 * is within reach is blended between the two bearings either side at the sample the place falls in, as `seenAt` blends
 * the ground in sight, so the shape and its edge are those of the levels. The margin is blended over the four samples
 * round the place (two bearings, the sample before and the one at or beyond it), only those within reach counted, so
 * the colour runs smoothly between bearings and along them.
 */
export function reachMarginAt(
  range: SightRange,
  grid: ReachGrid,
  field: Float32Array,
  bearingDeg: number,
  meters: number,
): { reached: number; marginDb: number } | null {
  if (meters > range.maxMeters || grid.bearingCount === 0) return null;
  const position = ((((bearingDeg % 360) + 360) % 360) * grid.bearingCount) / 360;
  const first = Math.floor(position);
  const blend = position - first;
  const index = Math.max(0, rangeSampleIndex(meters, range.bands));
  const count = grid.distances.length;
  if (index >= count) return null;
  const a = (first % grid.bearingCount) * count;
  const b = ((first + 1) % grid.bearingCount) * count;
  const reached = (field[a + index]! >= 0 ? 1 - blend : 0) + (field[b + index]! >= 0 ? blend : 0);
  if (reached <= 0) return null;
  const { distances } = grid;
  const before = Math.max(0, index - 1);
  const span = distances[index]! - distances[before]!;
  const out = span > 0 ? Math.max(0, Math.min(1, (meters - distances[before]!) / span)) : 1;
  let sum = 0;
  let weights = 0;
  const add = (at: number, weight: number) => {
    const value = field[at]!;
    // NaN (out of reach) fails the test and is left out.
    if (!(value >= 0) || weight <= 0) return;
    sum += value * weight;
    weights += weight;
  };
  // A little weight always on the sample the place falls in, so that it counts where the place is at the one before.
  add(a + index, (1 - blend) * (out + 1e-3));
  add(b + index, blend * (out + 1e-3));
  if (before !== index) {
    add(a + before, (1 - blend) * (1 - out));
    add(b + before, blend * (1 - out));
  }
  return { reached, marginDb: sum / weights };
}

/**
 * The ground in sight as a picture to lay over the map: in sight shaded in the range's colour, hidden ground clear.
 * For a radio's reach (`drawnRange`), coloured by its margin along `ramp` (weakest to strongest, `--map-reach-*`) at
 * `REACH_RAMP_DEPTH`; with no ramp (the night style keeps one red), each strength at its depth of `colour`
 * (`REACH_SHADE_DEPTHS`). Ground out of reach is clear. Null when nothing is in sight, or with no terrain (the plain
 * circle is drawn as a shape). Line of sight is never drawn with the ramp.
 */
export function rangeShade(range: SightRange, colour: string, pixels = 1536, ramp: readonly string[] | null = null): ShadePicture | null {
  if (range.coverage === "none" || range.bearingCount === 0) return null;
  const extent = rangeExtent(range);
  if (extent <= 0) return null;
  const grid = rangeGrid(range);
  const levels = isReachDrawn(range) ? reachGrid(range) : null;
  const table = levels && ramp && ramp.length > 0 ? rampTable(ramp) : null;
  const field = table && levels ? reachMarginField(range, levels) : null;
  const [west, south, east, north] = rangeBounds(range);
  const [r, g, b] = rgbOf(colour);
  const { lat: lat0, lon: lon0 } = range.at;
  const reach = extent + 300;
  return paintShade({ west, south, east, north }, { pixels, finestMeters: 20 }, (lat, lon, out, offset) => {
    const dy = (lat - lat0) * DEG * EARTH;
    const dx = (lon - lon0) * DEG * EARTH * Math.cos(((lat + lat0) / 2) * DEG);
    const meters = Math.hypot(dx, dy);
    if (meters > reach) return;
    const bearing = Math.atan2(dx, dy) / DEG;
    if (table && levels && field) {
      const here = reachMarginAt(range, levels, field, bearing, meters);
      if (!here) return;
      const shade = Math.round(reachRampPosition(here.marginDb) * (RAMP_SHADES - 1)) * 3;
      out[offset] = table[shade]!;
      out[offset + 1] = table[shade + 1]!;
      out[offset + 2] = table[shade + 2]!;
      out[offset + 3] = Math.round(255 * here.reached * REACH_RAMP_DEPTH);
      return;
    }
    const seen = levels ? reachDepthAt(range, levels, bearing, meters) : seenAt(range, grid, bearing, meters) * SIGHT_SHADE_DEPTH;
    if (seen <= 0) return;
    out[offset] = r;
    out[offset + 1] = g;
    out[offset + 2] = b;
    out[offset + 3] = Math.round(255 * seen);
  });
}

/**
 * Several reaches as one picture: at each place the strongest of them there, the highest margin (or, in one colour, the
 * deepest strength), so that where repeaters' reaches overlap the colour still says how well a handheld should get into
 * one of them from there, rather than two pictures' colours mixing. Each range is a `drawnRange` view with a reach; any
 * other is left out (line of sight is drawn as its own picture). How much of a place is within reach is the most any of
 * them gives, so the edges stay as smooth as one reach's. Null when none has anything within reach.
 */
export function strongestShade(
  ranges: readonly SightRange[],
  colour: string,
  pixels = 1536,
  ramp: readonly string[] | null = null,
): ShadePicture | null {
  const reaches = ranges.filter(
    (range) => isReachDrawn(range) && range.coverage !== "none" && range.bearingCount > 0 && rangeExtent(range) > 0,
  );
  if (reaches.length === 0) return null;
  if (reaches.length === 1) return rangeShade(reaches[0]!, colour, pixels, ramp);
  const table = ramp && ramp.length > 0 ? rampTable(ramp) : null;
  const each = reaches.map((range) => {
    const grid = reachGrid(range)!;
    return { range, grid, field: table ? reachMarginField(range, grid) : null, reach: rangeExtent(range) + 300 };
  });
  const boxes = reaches.map(rangeBounds);
  const west = Math.min(...boxes.map((box) => box[0]));
  const south = Math.min(...boxes.map((box) => box[1]));
  const east = Math.max(...boxes.map((box) => box[2]));
  const north = Math.max(...boxes.map((box) => box[3]));
  const [r, g, b] = rgbOf(colour);
  return paintShade({ west, south, east, north }, { pixels, finestMeters: 20 }, (lat, lon, out, offset) => {
    let reached = 0;
    let best = Number.NEGATIVE_INFINITY;
    for (const one of each) {
      const { lat: lat0, lon: lon0 } = one.range.at;
      const dy = (lat - lat0) * DEG * EARTH;
      const dx = (lon - lon0) * DEG * EARTH * Math.cos(((lat + lat0) / 2) * DEG);
      const meters = Math.hypot(dx, dy);
      if (meters > one.reach) continue;
      const bearing = Math.atan2(dx, dy) / DEG;
      if (one.field) {
        const here = reachMarginAt(one.range, one.grid, one.field, bearing, meters);
        if (!here) continue;
        if (here.reached > reached) reached = here.reached;
        if (here.marginDb > best) best = here.marginDb;
      } else {
        const depth = reachDepthAt(one.range, one.grid, bearing, meters);
        if (depth > best) best = depth;
      }
    }
    if (table) {
      if (reached <= 0) return;
      const shade = Math.round(reachRampPosition(best) * (RAMP_SHADES - 1)) * 3;
      out[offset] = table[shade]!;
      out[offset + 1] = table[shade + 1]!;
      out[offset + 2] = table[shade + 2]!;
      out[offset + 3] = Math.round(255 * reached * REACH_RAMP_DEPTH);
      return;
    }
    if (!(best > 0)) return;
    out[offset] = r;
    out[offset + 1] = g;
    out[offset + 2] = b;
    out[offset + 3] = Math.round(255 * best);
  });
}

/**
 * The pictures for ranges drawn together: line of sight and each point's reach a picture of its own, as `rangeShade`
 * paints them, and the reaches into repeaters (`isIntoRepeater`) one picture with the strongest at each place
 * (`strongestShade`); with a point's range among them, that one only (`shadedOf`). `pixels` is told which range a picture is for, the first such for the reaches into repeaters.
 */
export function shadesOf<T extends ShownRange>(
  all: readonly T[],
  colour: string,
  ramp: readonly string[] | null,
  pixels: (one: T, together: number) => number,
): Array<{ of: T[]; picture: ShadePicture }> {
  // With a point's range among them, only it (`shadedOf`).
  const drawn = shadedOf(all);
  const together = drawn.filter(({ range }) => isReachDrawn(range) && isIntoRepeater(range));
  const pictures: Array<{ of: T[]; picture: ShadePicture }> = [];
  if (together.length > 0) {
    const picture = strongestShade(
      together.map(({ range }) => range),
      colour,
      pixels(together[0]!, together.length),
      ramp,
    );
    if (picture) pictures.push({ of: together, picture });
  }
  for (const one of drawn) {
    if (together.includes(one)) continue;
    const picture = rangeShade(one.range, colour, pixels(one, 1), ramp);
    if (picture) pictures.push({ of: [one], picture });
  }
  return pictures;
}

/** How many squares across the edge is traced in: fine enough to follow a glen, few enough to stay quick. */
const EDGE_CELLS = 640;

/**
 * The edge of the ground in sight, as short lines to draw over the shading, so that its shape reads however busy the
 * map beneath is (hill shading, woods, satellite imagery) and a small patch in sight is not lost. Traced by marching
 * squares over the same in-sight values the picture is painted from, where they cross one half, on a lattice laid on
 * the map's own projection over the box the picture fills. Empty with no terrain (the plain circle has its own line).
 */
export function rangeEdges(range: SightRange, cells = EDGE_CELLS): Array<[[number, number], [number, number]]> {
  if (range.coverage === "none" || range.bearingCount === 0) return [];
  const extent = rangeExtent(range);
  if (extent <= 0) return [];
  const grid = rangeGrid(range);
  const [west, south, east, north] = rangeBounds(range);
  const mercator = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * DEG) / 2));
  const top = mercator(north);
  const spanY = top - mercator(south);
  const { lat: lat0, lon: lon0 } = range.at;
  const reach = extent + 300;
  const size = cells + 1;
  const lons = new Float64Array(size);
  const lats = new Float64Array(size);
  for (let i = 0; i < size; i += 1) {
    lons[i] = west + (i / cells) * (east - west);
    lats[i] = (2 * Math.atan(Math.exp(top - (i / cells) * spanY)) - Math.PI / 2) / DEG;
  }
  const values = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const dy = (lats[y]! - lat0) * DEG * EARTH;
    const across = Math.cos(((lats[y]! + lat0) / 2) * DEG);
    for (let x = 0; x < size; x += 1) {
      const dx = (lons[x]! - lon0) * DEG * EARTH * across;
      const meters = Math.hypot(dx, dy);
      values[y * size + x] = meters > reach ? 0 : seenAt(range, grid, Math.atan2(dx, dy) / DEG, meters);
    }
  }
  const round = (value: number) => Number(value.toFixed(6));
  // A point on a lattice edge, where the value crosses one half between its two ends.
  const cross = (x0: number, y0: number, x1: number, y1: number): [number, number] => {
    const a = values[y0 * size + x0]!;
    const b = values[y1 * size + x1]!;
    const t = a === b ? 0.5 : Math.min(1, Math.max(0, (0.5 - a) / (b - a)));
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    const lon = west + (x / cells) * (east - west);
    const lat = (2 * Math.atan(Math.exp(top - (y / cells) * spanY)) - Math.PI / 2) / DEG;
    return [round(lon), round(lat)];
  };
  const lines: Array<[[number, number], [number, number]]> = [];
  for (let y = 0; y < cells; y += 1) {
    for (let x = 0; x < cells; x += 1) {
      const tl = values[y * size + x]! >= 0.5 ? 1 : 0;
      const tr = values[y * size + x + 1]! >= 0.5 ? 1 : 0;
      const br = values[(y + 1) * size + x + 1]! >= 0.5 ? 1 : 0;
      const bl = values[(y + 1) * size + x]! >= 0.5 ? 1 : 0;
      const corners = tl * 8 + tr * 4 + br * 2 + bl;
      if (corners === 0 || corners === 15) continue;
      const topEdge = () => cross(x, y, x + 1, y);
      const right = () => cross(x + 1, y, x + 1, y + 1);
      const bottom = () => cross(x, y + 1, x + 1, y + 1);
      const left = () => cross(x, y, x, y + 1);
      switch (corners) {
        case 1:
        case 14:
          lines.push([left(), bottom()]);
          break;
        case 2:
        case 13:
          lines.push([bottom(), right()]);
          break;
        case 3:
        case 12:
          lines.push([left(), right()]);
          break;
        case 4:
        case 11:
          lines.push([topEdge(), right()]);
          break;
        case 6:
        case 9:
          lines.push([topEdge(), bottom()]);
          break;
        case 7:
        case 8:
          lines.push([left(), topEdge()]);
          break;
        case 5:
          lines.push([left(), topEdge()], [bottom(), right()]);
          break;
        case 10:
          lines.push([topEdge(), right()], [left(), bottom()]);
          break;
      }
    }
  }
  return lines;
}

/**
 * What the map draws beside the shading: grey rings at 10, 25, 50 and 100 km, out to the first beyond the furthest
 * ground in sight, thin and cased in the page colour so that they read on the plain map, on satellite imagery and in
 * the dark theme, each written once with its distance; over them the typical range, dashed and heavier in a hue of its
 * own (`--map-range-typical`), cased the same way and written once at the south. With no terrain, the plain circle of
 * the smooth-Earth horizon, washed and dashed in the range's colour.
 */
export function rangeLayers(theme: MapTheme): LayerSpecification[] {
  const ring = ["==", ["get", "kind"], "ring"];
  // The edge of a radio's reach (`rangeData`): a hairline with no casing in the muted ink of the rings, fainter than
  // them, so that it neither fights the ramp's colours nor is taken for one of them.
  const ofReach = ["boolean", ["get", "reach"], false];
  const sightEdge = ["all", ["==", ["get", "kind"], "seen-edge"], ["!", ofReach]];
  return [
    {
      id: "o-range-area",
      type: "fill",
      source: RANGE_SOURCE,
      filter: ["==", ["get", "kind"], "area"],
      paint: { "fill-color": theme.range, "fill-opacity": 0.18 },
    },
    {
      id: "o-range-edge-casing",
      type: "line",
      source: RANGE_SOURCE,
      filter: sightEdge as never,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": theme.page, "line-width": 4, "line-opacity": 0.75 },
    },
    {
      id: "o-range-edge",
      type: "line",
      source: RANGE_SOURCE,
      filter: sightEdge as never,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": theme.range, "line-width": 2 },
    },
    {
      id: "o-range-reach-edge",
      type: "line",
      source: RANGE_SOURCE,
      filter: ["all", ["==", ["get", "kind"], "seen-edge"], ofReach] as never,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": theme.inkMuted, "line-width": 0.75, "line-opacity": 0.5 },
    },
    {
      id: "o-range-casing",
      type: "line",
      source: RANGE_SOURCE,
      filter: ring as never,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": theme.page, "line-width": 3.5, "line-opacity": 0.6 },
    },
    {
      id: "o-range-ring",
      type: "line",
      source: RANGE_SOURCE,
      filter: ["all", ring, ["!", ["get", "dashed"]]] as never,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": theme.inkMuted, "line-width": 1.25, "line-opacity": 0.85 },
    },
    {
      id: "o-range-ring-dashed",
      type: "line",
      source: RANGE_SOURCE,
      filter: ["all", ring, ["get", "dashed"]] as never,
      layout: { "line-join": "round" },
      paint: { "line-color": theme.range, "line-width": 1.75, "line-opacity": 0.9, "line-dasharray": [3, 2] },
    },
    {
      id: "o-range-typical-casing",
      type: "line",
      source: RANGE_SOURCE,
      filter: ["==", ["get", "kind"], "typical"],
      layout: { "line-join": "round" },
      paint: { "line-color": theme.page, "line-width": 5, "line-opacity": 0.75 },
    },
    {
      id: "o-range-typical",
      type: "line",
      source: RANGE_SOURCE,
      filter: ["==", ["get", "kind"], "typical"],
      layout: { "line-join": "round" },
      // Dashed, and heavier than the rings: told from the solid edge and rings by form too, as in the night style, where every line is red.
      paint: { "line-color": theme.rangeTypical, "line-width": 2.5, "line-dasharray": [4, 2] },
    },
    {
      id: "o-range-label",
      type: "symbol",
      source: RANGE_SOURCE,
      filter: ["all", ["==", ["get", "kind"], "ring"], ["has", "label"]],
      layout: {
        // Along the ring, every so often, as the rings of a blast's effects are (nuclear/layers.ts): wherever part of it is
        // on screen, its distance is there with it.
        "symbol-placement": "line",
        "symbol-spacing": 320,
        "text-font": [MAP_FONTS.medium] as string[],
        "text-field": ["get", "label"],
        "text-size": 11.5,
        "text-keep-upright": true,
        "text-max-angle": 40,
      },
      paint: { "text-color": theme.ink, "text-halo-color": theme.page, "text-halo-width": 1.6 },
    },
    {
      id: "o-range-typical-label",
      type: "symbol",
      source: RANGE_SOURCE,
      filter: ["==", ["get", "kind"], "typical-label"],
      layout: {
        "text-font": [MAP_FONTS.medium] as string[],
        "text-field": ["get", "label"],
        "text-size": 12,
        "text-anchor": "top",
        "text-offset": [0, 0.35],
        "text-optional": true,
      },
      paint: { "text-color": theme.ink, "text-halo-color": theme.page, "text-halo-width": 1.8 },
    },
  ];
}
