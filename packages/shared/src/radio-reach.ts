/**
 * Where a named radio would still reach from an aerial, graded by strength: a parallel answer to the estimated range's
 * strict line of sight (`viewshed.ts`), worked out over the same ground samples on the same 720 bearings.
 *
 * Line of sight is too strict for radio: a signal bends over a ridge and is still heard behind it, weaker, and how much
 * weaker depends on the frequency. So for every sample the median path loss from the aerial to a station there is
 * worked out by the method of ITU-R P.1812-8 §4.3, delta-Bullington (the same as P.526 §4.5.4 and P.452 §4.2), over an
 * Earth of 4/3 its radius as the viewshed uses:
 * - free-space loss;
 * - diffraction over the ground as it is, with what stands on it, by Bullington's one equivalent knife edge (§4.3.1,
 *   with its empirical term): a representative height for the buildings or trees at each point between the aerials is
 *   added to the ground there (P.1812-8 §3.2.1, eq. 1d, Table 2; `radio-clutter.ts`);
 * - what the curve of the Earth costs beyond that, which Bullington alone makes far too little of with low aerials
 *   over open ground: a smooth Earth is fitted to the terrain between, without the clutter, as P.1812-8 Attachment 1
 *   §5.6.1 and §5.6.2 fit it (they use the terrain heights h, not the surface heights g), and the spherical-Earth
 *   loss over it (§4.3.2, vertical polarisation over average ground: relative permittivity 22, conductivity
 *   0.003 S/m) is added less Bullington's own loss over the same smooth Earth;
 * Both aerials are at their own heights on the bare ground, as P.1812-8 has them, and none of the clutter is nearer
 * either than `CLUTTER_NEAR_METERS`: an aerial among buildings loses what it costs to get over the nearest of them.
 * Never less than the same path would lose over bare ground: buildings do not help.
 * The power the radio puts out, the aerials at both ends as they are on a person, the weakest signal the set can use
 * over the noise where it is heard, and an allowance so that the answer holds at 9 places in 10 and not at half of
 * them (`radio-clutter.ts`) then give a margin, and the margin a strength: strong, good, weak or none.
 *
 * It is an estimate from a terrain model and a map's land use, and nothing more. Not modelled: single buildings and
 * trees, streets that carry a signal along them, reflection off water or flat ground, the sea's better ground for the
 * smooth-Earth part, weather and ducting, the quick fading within a few steps, skywave, and an aerial's pattern. CB in
 * particular is rough: 27 MHz is below every one of the Recommendations used (30 MHz), and its ground wave and skywave
 * carry much of what is heard. Treat the strengths as a guide to where to try, not a promise.
 *
 * How it is fast enough. Seen in "flattened" coordinates, where every height is lowered by d² / (2·k·R), the Earth's
 * curve drops out and Bullington's construction is plain geometry with straight lines. Walking outward along a bearing:
 * the slope from the aerial to its horizon is the running maximum the viewshed keeps; the slope from a station back to
 * its horizon is a tangent to the upper convex hull of the ground nearer in, which is kept as the walk goes and searched
 * in O(log n). Within line of sight the loss is set by the point closest to the ray in units of the Fresnel zone, which
 * is not always on the hull, so the ground is kept in blocks with the highest point of each, and a block is passed over
 * whenever its highest point could not come closer than the closest point found so far, nor within the -0.78 the
 * knife-edge loss starts at. The smooth Earth's fit is a running sum; its highest obstruction and the slopes to it are
 * searches of a second hull, of the ground not flattened; and over the smooth Earth itself every search is a halving or
 * a formula. The tests hold this to a plain O(n²) reading of the method.
 */
import { EARTH_RADIUS_METERS, RADIO_EARTH_FACTOR } from "./radio.ts";
import {
  CLUTTER_HEIGHT_METERS,
  CLUTTER_KINDS,
  CLUTTER_NEAR_METERS,
  CLUTTER_NOISE,
  CLUTTER_OPEN,
  CLUTTER_SUBURBAN,
  CLUTTER_URBAN,
  type ClutterKind,
  type NoisePlace,
  noiseRiseDb,
  noisier,
  placeMarginDb,
  REACH_PLACES,
} from "./radio-clutter.ts";
import { decodeBits, encodeBits, RANGE_SHARE_WITHIN_METERS, rangeDistances, type SightRange } from "./radio-range.ts";

/**
 * The radios a reach can be worked out for. Both ends are taken to be the same kind of set, held at the head by a
 * person standing. The figures are a typical set's, each from a published source where one was found, kept together
 * here so that they can be checked and changed together:
 * - `eirpDbm`: the power leaving the set as it is held, the aerial's gain on the body included.
 * - `rxAerialDbi`: the gain of the receiving set's aerial, on the body.
 * - `sensitivityDbm`: the weakest signal the receiver can use in a quiet place: for an FM set 12 dB SINAD, speech that
 *   can be followed with effort; for a LoRa node its packets getting through.
 * - `noiseFigureDb`: the receiver's own noise above thermal, for setting it against the noise from outside
 *   (`noiseRiseDb`).
 *
 * The sources. TIA TSB-88.1-D Annex D, Table D5 (read; it gives Hill and Kneisel's 1991 measurements, not read): the
 * median loss of a portable's aerial held at head level, against a half-wave dipole: a helical 11.3 dB at 150 MHz and
 * 6.1 dB at 450 MHz, which are −9.2 and −4.0 dBi; a quarter-wave whip 8.6 dB at 800 MHz. Its Table D4 default for
 * 30 to 50 MHz, −15 dBd (−12.9 dBi), is the only figure found near 27 MHz. Makers give 0.2 µV for 12 dB SINAD
 * (−121 dBm) for amateur handhelds (read at second hand, from specification sheets), and for PMR446 sets 0.18 to
 * 0.35 µV. Semtech's SX1276 data sheet, Table 10: −130 dBm at spreading factor 11 in 250 kHz, Meshtastic's Long Fast.
 *
 * The budgets, from sender to receiver over quiet open ground (what the path may lose at the median):
 * - 2 m handheld: 5 W is 37.0 dBm; −9.2 dBi leaves 27.8 dBm; the other set's aerial −9.2 dBi; −121 dBm: 139.6 dB
 *   (before: 34 − 3 + 113 = 144 dB).
 * - 70 cm handheld: 37.0 − 4.0 = 33.0 dBm; −4.0 dBi; −121 dBm: 150.0 dB (before: 35 − 2 + 117 = 150 dB).
 * - PMR446: the law's 500 mW is effective radiated power from the set's fixed aerial, 27.0 dBm ERP or 29.2 dBm EIRP,
 *   measured with nobody holding it. So the aerial's own shortcomings are already inside that figure on sending, and
 *   only the body's part of the head-level loss comes off: 3 dB, the 6.1 dB above less the 3 dB below a dipole a maker
 *   gives a short UHF aerial in free space (read at second hand; an assumption). 26.2 dBm. Receiving, the whole
 *   −4.0 dBi; −119 dBm, the middle of what makers give: 141.2 dB (before: 27 − 2 + 117 = 142 dB).
 * - CB: 4 W is 36.0 dBm; −12.9 dBi leaves 23.1 dBm; −12.9 dBi; −113 dBm (0.5 µV, an assumption: no source was found
 *   for a CB handheld): 123.2 dB in a place with no noise, which at 27 MHz there is not; with the noise of a quiet
 *   farm about 115 dB (before: 33 − 3 + 97 = 127 dB).
 * - Meshtastic: a node sends 22 dBm and is not held at the head. No measurement of its stub aerial on a person was
 *   found; −3 dBi is assumed at each end (a small whip of half efficiency). 19 dBm; −3 dBi; −130 dBm: 146 dB (before:
 *   22 + 0 + 126 = 148 dB).
 * `reachBudgetDb` then takes off for the noise where the signal is heard, and `radioReachOf` for the place.
 *
 * What a strength means. Weak begins where the signal at 9 places in 10 is at least the set's sensitivity: readable
 * standing still, scratchy, and lost on the move as the signal fades within a few steps. TSB-88.1-D Table A1 puts
 * speech "understandable with slight effort" through such fading at 13 to 16 dB above 12 dB SINAD for analogue FM,
 * which is in the upper part of good (10 dB more than weak), and all of strong (20 dB more) is above it.
 */
export const RANGE_RADIOS = [
  {
    id: "vhf",
    name: "2 m handheld",
    frequencyMHz: 145,
    eirpDbm: 27.8,
    rxAerialDbi: -9.2,
    sensitivityDbm: -121,
    noiseFigureDb: 7,
    about: "5 W, its own short aerial, held at the head",
  },
  {
    id: "uhf",
    name: "70 cm handheld",
    frequencyMHz: 433,
    eirpDbm: 33,
    rxAerialDbi: -4,
    sensitivityDbm: -121,
    noiseFigureDb: 7,
    about: "5 W, its own short aerial, held at the head",
  },
  {
    id: "pmr446",
    name: "PMR446",
    frequencyMHz: 446,
    eirpDbm: 26.2,
    rxAerialDbi: -4,
    sensitivityDbm: -119,
    noiseFigureDb: 7,
    about: "half a watt, licence-free, held at the head",
  },
  {
    id: "cb",
    name: "CB",
    frequencyMHz: 27,
    eirpDbm: 23.1,
    rxAerialDbi: -12.9,
    sensitivityDbm: -113,
    noiseFigureDb: 7,
    about: "4 W handheld, a short aerial, noisy band: the roughest estimate",
  },
  {
    id: "meshtastic",
    name: "Meshtastic (868 MHz)",
    frequencyMHz: 868,
    eirpDbm: 19,
    rxAerialDbi: -3,
    sensitivityDbm: -130,
    noiseFigureDb: 6,
    about: "a small LoRa node, slow but sensitive",
  },
] as const;
export type RangeRadioId = (typeof RANGE_RADIOS)[number]["id"];
export type RangeRadio = (typeof RANGE_RADIOS)[number];
/** The ids alone, for checking a request against. */
export const RANGE_RADIO_IDS = RANGE_RADIOS.map((radio) => radio.id) as unknown as readonly [RangeRadioId, ...RangeRadioId[]];

export function isRangeRadioId(value: unknown): value is RangeRadioId {
  return typeof value === "string" && (RANGE_RADIO_IDS as readonly string[]).includes(value);
}

export function rangeRadio(id: RangeRadioId): RangeRadio {
  return RANGE_RADIOS.find((radio) => radio.id === id)!;
}

/** What a radio is worked out from: one of the presets, or the same figures given directly (the tests use these). */
export interface RadioFigures {
  frequencyMHz: number;
  eirpDbm: number;
  rxAerialDbi: number;
  sensitivityDbm: number;
  noiseFigureDb: number;
}

/**
 * What can stand at the far end of a reach in place of a set of the same kind. `repeater`: the reach is a handheld's
 * signal getting into a repeater's aerial (`REPEATER_END`), the weaker way of the two, since a repeater sends with far
 * more power than a handheld. Path loss is the same both ways, so it is worked out from the repeater's aerial as any
 * other reach is.
 */
export const REACH_FAR_ENDS = ["repeater"] as const;
export type ReachFarEnd = (typeof REACH_FAR_ENDS)[number];

export function isReachFarEnd(value: unknown): value is ReachFarEnd {
  return typeof value === "string" && (REACH_FAR_ENDS as readonly string[]).includes(value);
}

/**
 * The receiving end at a repeater, an assumption that may be tuned: an aerial better than a handheld's own, a collinear's
 * gain less its feeder's loss, taken at a deliberately modest 3 dBi. It replaces the preset's `rxAerialDbi` (−9.2 dBi
 * on 2 m, −4.0 on 70 cm), the receiver being taken as good as the handheld's. So good an aerial hears the noise round
 * it in full, as a lossless aerial does, which takes back 2 to 6 dB of that on 2 m (`noiseRiseDb`). A repeater's listing gives no power or gain to
 * do better with.
 *
 * `clearFromMeters`: a repeater's aerial this high or higher is taken to stand in the open, whatever the map says
 * is at its own spot: it was put where it is to see over what is there, and 10 m is what a listing without a height is
 * given (`RANGE_DEFAULT_AERIAL_METERS`). So it is not said to be among houses, and hears the country's noise and not a
 * town's. What the map shows from `CLUTTER_NEAR_METERS` out is on its paths as on any aerial's, at its listed height.
 */
export const REPEATER_END = { gainDbi: 3, clearFromMeters: 10 } as const;

/**
 * The repeaters a handheld's reach is worked out for, by the band of their output: a 2 m one with the 2 m handheld, a
 * 70 cm one with the 70 cm handheld. Any other band has no handheld preset and stays line of sight.
 */
const REPEATER_BAND_RADIOS: Readonly<Record<string, RangeRadioId>> = { "2m": "vhf", "70cm": "uhf" };

/** The handheld whose reach into a repeater on this band is worked out (`REPEATER_BAND_RADIOS`), or null for line of sight. */
export function repeaterReachRadio(band: string): RangeRadioId | null {
  return REPEATER_BAND_RADIOS[band] ?? null;
}

/**
 * What stands round both radios and between them, chosen by hand for the whole map in place of what the map's land use
 * says: open ground, a suburb (houses, 10 m) or a town (15 m) everywhere. With none chosen the surroundings are read
 * from the map, place by place (`ClutterSampler`), and where no map is held they are open ground, which the answer
 * says (`SightRangeReach.clutter`).
 */
export const REACH_SURROUNDINGS = ["open", "suburban", "urban"] as const;
export type ReachSurroundings = (typeof REACH_SURROUNDINGS)[number];

export function isReachSurroundings(value: unknown): value is ReachSurroundings {
  return typeof value === "string" && (REACH_SURROUNDINGS as readonly string[]).includes(value);
}

/**
 * Where a reach takes its surroundings from, as a person chooses it: `map`, the installed map's land use, place by
 * place (nothing is then asked for, and the answer says whether a map was held); or one of `REACH_SURROUNDINGS`,
 * everywhere.
 */
export const REACH_AMONG = ["map", ...REACH_SURROUNDINGS] as const;
export type ReachAmong = (typeof REACH_AMONG)[number];

export function isReachAmong(value: unknown): value is ReachAmong {
  return typeof value === "string" && (REACH_AMONG as readonly string[]).includes(value);
}

/** What a choice asks for (`surroundings`): nothing for the map's own. */
export const surroundingsAsked = (among: ReachAmong): ReachSurroundings | undefined => (among === "map" ? undefined : among);

/**
 * A choice as it stands now, from what was kept: the choice itself, or, from before the map could be read
 * (`before`, the surroundings then kept), houses or a town as they were chosen. Open ground was then what everyone had
 * who had chosen nothing, so it becomes the map's own.
 */
export function reachAmongFrom(among: unknown, before?: unknown): ReachAmong {
  if (isReachAmong(among)) return among;
  return before === "suburban" || before === "urban" ? before : "map";
}

/** The kind of clutter a choice made by hand puts everywhere, by code. */
export const SURROUNDINGS_CLUTTER: Readonly<Record<ReachSurroundings, number>> = {
  open: CLUTTER_OPEN,
  suburban: CLUTTER_SUBURBAN,
  urban: CLUTTER_URBAN,
};

/** Where an answer's surroundings came from: the map's land use, a choice made by hand, or nowhere (open ground taken). */
export const REACH_CLUTTER_SOURCES = ["map", "hand", "none"] as const;
export type ReachClutterSource = (typeof REACH_CLUTTER_SOURCES)[number];

/** What the reach is worked out for besides the radio: what stands at the far end, and the surroundings chosen by hand. */
export interface ReachEnds {
  far?: ReachFarEnd;
  /** A choice made by hand for the whole map, open ground among them; none, the surroundings are read from the map. */
  surroundings?: ReachSurroundings;
}

/** The ends as an answer carries them and a key names them: only what was given. */
export function reachEndsOf(ends: ReachEnds | undefined): ReachEnds {
  return {
    ...(ends?.far ? { far: ends.far } : {}),
    ...(ends?.surroundings ? { surroundings: ends.surroundings } : {}),
  };
}

/**
 * The most a path may lose at the median for the weakest usable signal to arrive, in dB: the sender's EIRP, the
 * receiving aerial, less the set's sensitivity and what the noise where it is heard adds to that (`noiseRiseDb`).
 * Between two sets of a kind each must hear the other, so the noise is that of the noisier end (`place`); into a
 * repeater it is the noise at the repeater, heard by the repeater's better aerial.
 */
export function reachBudgetDb(radio: RadioFigures, far?: ReachFarEnd, place: NoisePlace = "rural"): number {
  const receiving = far === "repeater" ? REPEATER_END.gainDbi : radio.rxAerialDbi;
  return radio.eirpDbm + receiving - radio.sensitivityDbm - noiseRiseDb(radio.frequencyMHz, place, receiving, radio.noiseFigureDb);
}

/** The strengths, by level: 0 is out of reach (or not known), 3 the strongest. */
export const REACH_LEVELS = ["none", "weak", "good", "strong"] as const;
export type ReachLevelName = (typeof REACH_LEVELS)[number];
/** The margin over the weakest usable signal, in dB, at which each level starts: weak, good, strong. */
export const REACH_MARGINS_DB = [0, 10, 20] as const;

/** The level for a margin in dB: 3 at 20 dB or more, 2 at 10, 1 at 0, else 0. */
export function reachLevelOf(marginDb: number): 0 | 1 | 2 | 3 {
  if (marginDb >= REACH_MARGINS_DB[2]) return 3;
  if (marginDb >= REACH_MARGINS_DB[1]) return 2;
  if (marginDb >= REACH_MARGINS_DB[0]) return 1;
  return 0;
}

/** How fine the margin is kept (`SightRangeReach.margins`): in steps of this many dB. */
export const REACH_MARGIN_STEP_DB = 3;
/** The highest step: 15, for 42 dB or more. */
export const REACH_MARGIN_TOP_STEP = 15;

/**
 * The step a margin in dB is kept as: 0 below nothing (out of reach), else 1 + whole steps of 3 dB, at most 15. Step
 * `v` holds the margins from (v−1)×3 up to v×3 dB. A margin with a level above 0 (`reachLevelOf`) always has a step
 * above 0, and the other way round, since both start at 0 dB.
 */
export function reachMarginStep(marginDb: number): number {
  if (!(marginDb >= 0)) return 0;
  return Math.min(REACH_MARGIN_TOP_STEP, Math.floor(marginDb / REACH_MARGIN_STEP_DB) + 1);
}

/** Where each level's margins start and stop, in dB (none has none; strong has no top). */
const LEVEL_SPAN: ReadonlyArray<readonly [number, number]> = [
  [Number.NaN, Number.NaN],
  [REACH_MARGINS_DB[0], REACH_MARGINS_DB[1]],
  [REACH_MARGINS_DB[1], REACH_MARGINS_DB[2]],
  [REACH_MARGINS_DB[2], Number.POSITIVE_INFINITY],
];
/** The margin taken for a level alone (an answer with no `margins`): the middle of weak and good, 5 dB into strong. */
export const REACH_LEVEL_MIDDLE_DB = [Number.NaN, 5, 15, 25] as const;

/**
 * The margin in dB to draw a sample at, from its level and its step (0 where the answer has no margins): the middle of
 * what the step and the level both allow, so that a step across a level's start (9 to 12 dB across good's 10) is drawn
 * at 9.5 for weak and 11 for good, never as the other level; with no step, the middle of the level
 * (`REACH_LEVEL_MIDDLE_DB`). Null out of reach.
 */
export function reachMarginDb(level: number, step: number): number | null {
  if (level <= 0 || level > 3) return null;
  if (step <= 0) return REACH_LEVEL_MIDDLE_DB[level]!;
  const [from, to] = LEVEL_SPAN[level]!;
  // The top step has no top: taken as one step wide, as the others are.
  const low = Math.max(from, (step - 1) * REACH_MARGIN_STEP_DB);
  const high = Math.min(to, step * REACH_MARGIN_STEP_DB);
  return low < high ? (low + high) / 2 : Math.max(from, Math.min(to, low));
}

// ── The losses ──────────────────────────────────────────────────────────────

const SPEED_OF_LIGHT = 299_792_458;
/** Below this the knife-edge loss is taken as nothing (P.526 eq. 31). */
const NU_EDGE = -0.78;
/**
 * The ground the smooth-Earth part diffracts over: average ground (relative permittivity 22, conductivity 0.003 S/m,
 * as P.452 and P.1812 take for land), with the signal vertically polarised, as from a handheld's or a node's aerial.
 */
const GROUND_PERMITTIVITY = 22;
const GROUND_CONDUCTIVITY = 0.003;

/** Free-space loss in dB over a distance in metres: 32.45 + 20·log10(MHz) + 20·log10(km). */
export function freeSpaceLossDb(frequencyMHz: number, meters: number): number {
  return 32.45 + 20 * Math.log10(frequencyMHz) + 20 * Math.log10(meters / 1000);
}

/** The loss of a single knife edge, J(ν) of P.526 eq. 31: 6.9 + 20·log10(√((ν−0.1)²+1) + ν − 0.1) for ν > −0.78, else 0. */
export function knifeEdgeLossDb(nu: number): number {
  if (nu <= NU_EDGE) return 0;
  const v = nu - 0.1;
  return 6.9 + 20 * Math.log10(Math.sqrt(v * v + 1) + v);
}

/** Bullington's loss from its knife edge's loss over a path in metres, with P.526's empirical term (eq. 26). */
export function bullingtonLossDb(edgeLossDb: number, meters: number): number {
  if (edgeLossDb <= 0) return 0;
  return edgeLossDb + (1 - Math.exp(-edgeLossDb / 6)) * (10 + (0.02 * meters) / 1000);
}

/** The ground's part of K for a frequency in GHz: [(εr−1)² + (18σ/f)²]^(−1/4)·[εr² + (18σ/f)²]^(1/2), kept for the last asked. */
let groundGHz = Number.NaN;
let groundPart = 0;
function groundFactor(gigahertz: number): number {
  if (gigahertz !== groundGHz) {
    const conduction = (18 * GROUND_CONDUCTIVITY) / gigahertz;
    groundPart =
      ((GROUND_PERMITTIVITY - 1) ** 2 + conduction * conduction) ** -0.25 * Math.sqrt(GROUND_PERMITTIVITY ** 2 + conduction * conduction);
    groundGHz = gigahertz;
  }
  return groundPart;
}

/** G(Y) of P.452 eq. 33 for B = β·Y, never below `floor` (2 + 20·log10 K); at no height (log of 0) the floor is left. */
function heightGainDb(b: number, floor: number): number {
  const g = b > 2 ? 17.6 * Math.sqrt(b - 1.1) - 5 * Math.log10(b - 1.1) - 8 : 20 * Math.log10(b + 0.1 * b * b * b);
  return Math.max(g, floor);
}

/**
 * The first term of the spherical-Earth diffraction loss, Ldft of P.452-17 §4.2.2.1 (P.526 §3.2): -F(X) - G(Yt) - G(Yr)
 * over average ground, vertical polarisation. In the Recommendation's units: Earth radius and path in km, heights in m,
 * frequency in GHz.
 */
function firstTermLossDb(radiusKm: number, pathKm: number, hte: number, hre: number, gigahertz: number): number {
  const scales = radiusKm === farRadiusKm && gigahertz === farGHz ? far : firstTermScales(radiusKm, gigahertz, near);
  const x = scales[0]! * pathKm;
  const distanceTerm = x >= 1.6 ? 11 + 10 * Math.log10(x) - 17.6 * x : -20 * Math.log10(x) - 5.6488 * Math.exp(1.425 * Math.log(x));
  return -distanceTerm - heightGainDb(scales[1]! * hte, scales[2]!) - heightGainDb(scales[1]! * hre, scales[2]!);
}

/**
 * What the first term needs of an Earth radius and a frequency, written to `into`: X per km of path, B per metre of
 * height (B = β·Y = β²·0.9575·(f²/a)^(1/3)·h), and the floor under G. The last radius asked for at the horizon is kept,
 * since every station beyond it asks for the same.
 */
const far = new Float64Array(3);
const near = new Float64Array(3);
let farRadiusKm = Number.NaN;
let farGHz = Number.NaN;
function firstTermScales(radiusKm: number, gigahertz: number, into: Float64Array): Float64Array {
  const root = Math.cbrt(radiusKm);
  const rootF = Math.cbrt(gigahertz);
  const k = (0.036 / (root * rootF)) * groundFactor(gigahertz);
  const k2 = k * k;
  const beta = (1 + 1.6 * k2 + 0.67 * k2 * k2) / (1 + 4.5 * k2 + 1.53 * k2 * k2);
  into[0] = (21.88 * beta * rootF) / (root * root);
  into[1] = (0.9575 * beta * beta * rootF * rootF) / root;
  into[2] = 2 + 20 * Math.log10(k);
  return into;
}

/**
 * The spherical-Earth diffraction loss Ldsph of P.452-17 §4.2.2 for a path in metres between aerials `hte` and `hre`
 * metres above a smooth Earth: the first term beyond the smooth-Earth horizon; within it, nothing while the path clears
 * the Earth by 0.552·√(d1·d2·λ/d) (about 0.6 of the first Fresnel zone), and a share of the first term for the Earth
 * radius at which the path would just be in sight otherwise.
 */
export function smoothEarthLossDb(
  meters: number,
  hte: number,
  hre: number,
  frequencyMHz: number,
  earthFactor = RADIO_EARTH_FACTOR,
): number {
  const radiusKm = (earthFactor * EARTH_RADIUS_METERS) / 1000;
  const d = meters / 1000;
  const gigahertz = frequencyMHz / 1000;
  const horizonKm = Math.sqrt(2 * radiusKm) * (Math.sqrt(0.001 * hte) + Math.sqrt(0.001 * hre));
  if (d >= horizonKm) {
    if (radiusKm !== farRadiusKm || gigahertz !== farGHz) {
      firstTermScales(radiusKm, gigahertz, far);
      farRadiusKm = radiusKm;
      farGHz = gigahertz;
    }
    return firstTermLossDb(radiusKm, d, hte, hre, gigahertz);
  }
  // Within the smooth-Earth horizon, so hte + hre > 0: where the path comes closest to the Earth (P.452 eqs. 22 to 25).
  const c = (hte - hre) / (hte + hre);
  const m = (250 * d * d) / (radiusKm * (hte + hre));
  const cosine = Math.max(-1, Math.min(1, ((3 * c) / 2) * Math.sqrt((3 * m) / (m + 1) ** 3)));
  const b = 2 * Math.sqrt((m + 1) / (3 * m)) * Math.cos(Math.PI / 3 + Math.acos(cosine) / 3);
  // With an aerial at the ground the closest point is that end, b = -1, which rounding can put just past it.
  const d1 = (d / 2) * (1 + Math.max(-1, Math.min(1, b)));
  const d2 = d - d1;
  const clearance = ((hte - (500 * d1 * d1) / radiusKm) * d2 + (hre - (500 * d2 * d2) / radiusKm) * d1) / d;
  const lambda = SPEED_OF_LIGHT / (frequencyMHz * 1e6);
  const needed = 17.456 * Math.sqrt((d1 * d2 * lambda) / d);
  if (clearance > needed) return 0;
  const justInSight = 500 * (d / (Math.sqrt(hte) + Math.sqrt(hre))) ** 2;
  const first = firstTermLossDb(justInSight, d, hte, hre, gigahertz);
  if (!(first > 0)) return 0;
  // Where the closest point is at an end the clearance asked for is nothing: all of the first term, as at the horizon.
  const share = needed > 0 ? 1 - clearance / needed : 1;
  return first * Math.max(0, Math.min(1, share));
}

/** How near a sample must lie to `CLUTTER_NEAR_METERS` from an aerial to be the point there, in metres. */
const NEAR_SLACK = 1e-6;

/** Ground kept this many samples to a block, with the highest of each, for passing over ground far below the ray. */
const BLOCK = 16;

/**
 * The ground along a bearing as far as it has been walked: each point's height, the upper convex hull of the points
 * (by index, nearest first), and the highest point of each block. Heights may be flattened (lowered by the Earth's
 * curve) or not; the searches below do not mind which.
 */
interface Chain {
  y: Float64Array;
  hull: Int32Array;
  size: number;
  top: Float64Array;
  /** The block that held the point closest to the ray last time, looked at first next time. */
  last: number;
  /** The smooth Earth: every point on the hull, and ν along it rising then falling (see `edgeLossOver`). */
  smooth: boolean;
  /** For the smooth Earth, 2·k·R: its height is −x²/curve. */
  curve: number;
}

function chainOf(samples: number): Chain {
  return {
    y: new Float64Array(samples),
    hull: new Int32Array(samples),
    size: 0,
    top: new Float64Array(Math.ceil(samples / BLOCK)),
    last: 0,
    smooth: false,
    curve: 0,
  };
}

/** Adds point `j`, every point nearer in being in already. */
function extend(chain: Chain, d: Float64Array, j: number, height: number) {
  const { y, hull, top } = chain;
  y[j] = height;
  let size = chain.size;
  while (size >= 2) {
    const p = hull[size - 2]!;
    const q = hull[size - 1]!;
    if ((d[q]! - d[p]!) * (height - y[p]!) - (y[q]! - y[p]!) * (d[j]! - d[p]!) >= 0) size -= 1;
    else break;
  }
  hull[size] = j;
  chain.size = size + 1;
  const k = (j / BLOCK) | 0;
  if (j % BLOCK === 0 || height > top[k]!) top[k] = height;
}

// Each of these is a largest value over the points, which a convex hull holds at one of its corners, and which rises
// then falls along the hull: found by halving.

/** The steepest slope back from a station at height `top`, `at` metres out, up to any point: max (y − top) / (at − d). */
function slopeBack(chain: Chain, d: Float64Array, at: number, top: number): number {
  const { y, hull } = chain;
  let lo = 0;
  let hi = chain.size - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const p = hull[mid]!;
    const q = hull[mid + 1]!;
    if ((y[q]! - top) / (at - d[q]!) > (y[p]! - top) / (at - d[p]!)) lo = mid + 1;
    else hi = mid;
  }
  const t = hull[lo]!;
  return (y[t]! - top) / (at - d[t]!);
}

/** The most any point stands above a line of slope `m` through nothing at the aerial: max (y − m·d). */
function highestAbove(chain: Chain, d: Float64Array, m: number): number {
  const { y, hull } = chain;
  let lo = 0;
  let hi = chain.size - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const p = hull[mid]!;
    const q = hull[mid + 1]!;
    if (y[q]! - m * d[q]! > y[p]! - m * d[p]!) lo = mid + 1;
    else hi = mid;
  }
  const t = hull[lo]!;
  return y[t]! - m * d[t]!;
}

/**
 * Within line of sight, the smallest of h²·scale/(x·(D−x)) over the points from `from` to `to`, h being each point's
 * height above the ray from `e` at a slope `s` (never above it here): ν² for the point closest to the ray in Fresnel terms.
 */
function closest(chain: Chain, d: Float64Array, from: number, to: number, e: number, s: number, D: number, scale: number, best: number) {
  const y = chain.y;
  for (let i = from; i < to; i += 1) {
    const x = d[i]!;
    const h = y[i]! - e - s * x;
    // Only rounding puts ground on or above a ray that clears it: it touches.
    if (h >= 0) return 0;
    const q = h * h * scale;
    const across = x * (D - x);
    if (q < best * across) best = q / across;
  }
  return best;
}

/** The first of the `count` nearest samples at or past `x` metres out, or the last of them. */
function sampleAtOrPast(d: Float64Array, count: number, x: number): number {
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (d[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Over the smooth Earth (flattened, y = −x²/c with c = 2·k·R) the horizons need no search of the hull. From height e at
// the aerial the slope (y − e)/x is −x/c − e/x; back from a station h above the sea D metres out it is (2D − u)/c − h/u
// with u = D − x. Each is concave, highest √(c·height) from its own end, so the highest sample is one of the two either
// side of there.

/** `slopeFrom` over the smooth Earth's first `count` samples. */
function seaSlopeFrom(chain: Chain, d: Float64Array, count: number, e: number): number {
  const { y } = chain;
  const i = sampleAtOrPast(d, count, Math.sqrt(chain.curve * e));
  const here = (y[i]! - e) / d[i]!;
  if (i === 0) return here;
  const before = (y[i - 1]! - e) / d[i - 1]!;
  return Math.max(before, here);
}

/** `slopeBack` over the smooth Earth's first `count` samples, for a station at flattened height `top`, `D` metres out. */
function seaSlopeBack(chain: Chain, d: Float64Array, count: number, D: number, top: number): number {
  const { y } = chain;
  const above = top + (D * D) / chain.curve;
  const i = sampleAtOrPast(d, count, D - Math.sqrt(chain.curve * Math.max(above, 0)));
  const here = (y[i]! - top) / (D - d[i]!);
  if (i === 0) return here;
  const before = (y[i - 1]! - top) / (D - d[i - 1]!);
  return Math.max(before, here);
}

/** ν² for point `i` below the ray from `e` at slope `s` to a station `D` metres out (0 should it touch the ray). */
function fresnelSquared(chain: Chain, d: Float64Array, i: number, e: number, s: number, D: number, scale: number): number {
  const x = d[i]!;
  const h = chain.y[i]! - e - s * x;
  return h >= 0 ? 0 : (h * h * scale) / (x * (D - x));
}

/** A few points of a profile kept apart from a chain: their distances and flattened heights, and how many. */
interface Besides {
  x: Float64Array;
  y: Float64Array;
  count: number;
}

/**
 * Bullington's knife-edge loss (P.526 §4.5.1, the J(ν) of its one edge) for a station at flattened height `top`, `D`
 * metres out, over the first `j` flattened points of the chain and the points `besides` (those near the station, which
 * a chain built from the aerial outward cannot hold: see the walk), from an aerial at height `e`; `steepest` is the
 * steepest slope from the aerial up to any of them all (`slopeFrom`).
 */
function edgeLossOver(
  chain: Chain,
  d: Float64Array,
  j: number,
  D: number,
  e: number,
  top: number,
  steepest: number,
  lambda: number,
  besides?: Besides,
): number {
  const more = besides?.count ?? 0;
  if (j === 0 && more === 0) return 0;
  const rise = top - e;
  const s = rise / D;
  const scale = (2 * D) / lambda;
  if (steepest <= s && chain.smooth) {
    // In sight over the smooth Earth. With t = √(x/(D−x)), how far each point is below the ray in Fresnel terms goes as
    // a/t + b·t − c·t/(1+t²) for some a, b, c ≥ 0, whose slope is nothing where b·u³ + (2b − a + c)·u² + (b − 2a − c)·u
    // − a = 0 with u = t². By Descartes' rule that has one positive root at most (three would need b > 2a + c and
    // a > 2b + c at once), so the closest point is found by halving, as on a hull.
    let lo = 0;
    let hi = j - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (fresnelSquared(chain, d, mid + 1, e, s, D, scale) < fresnelSquared(chain, d, mid, e, s, D, scale)) lo = mid + 1;
      else hi = mid;
    }
    const best = fresnelSquared(chain, d, lo, e, s, D, scale);
    return best < NU_EDGE * NU_EDGE ? knifeEdgeLossDb(-Math.sqrt(best)) : 0;
  }
  if (steepest <= s) {
    // In line of sight: the knife edge is the point closest to the ray in Fresnel terms (P.526 eq. 21).
    const full = (j / BLOCK) | 0;
    // The partial block nearest the station first, then the block that held the closest point last time.
    let best = closest(chain, d, full * BLOCK, j, e, s, D, scale, NU_EDGE * NU_EDGE);
    const first = chain.last;
    for (let step = -1; step < full && best > 0; step += 1) {
      const k = step === -1 ? first : step;
      if (k >= full || (step >= 0 && k === first)) continue;
      const lo = k * BLOCK;
      const hi = lo + BLOCK - 1;
      // No point of the block stands higher above the ray than this: its highest, or the aerial's horizon.
      let above = chain.top[k]! - e - s * (s >= 0 ? d[lo]! : d[hi]!);
      const horizon = (steepest - s) * d[lo]!;
      if (horizon < above) above = horizon;
      if (above < 0) {
        // Nearest the middle of the path, where the Fresnel zone is widest and a point counts for least.
        const x = Math.max(d[lo]!, Math.min(D / 2, d[hi]!));
        if (above * above * scale >= best * x * (D - x)) continue;
      }
      const before = best;
      best = closest(chain, d, lo, hi + 1, e, s, D, scale, best);
      if (best < before) chain.last = k;
    }
    for (let i = 0; i < more && best > 0; i += 1) {
      const x = besides!.x[i]!;
      const h = besides!.y[i]! - e - s * x;
      if (h >= 0) best = 0;
      else if (h * h * scale < best * x * (D - x)) best = (h * h * scale) / (x * (D - x));
    }
    return knifeEdgeLossDb(-Math.sqrt(best));
  }
  // Beyond the horizon: the station's own horizon is its tangent to the upper hull of the points nearer in, and
  // Bullington's point is where the two horizons cross (P.526 eqs. 24 and 25).
  let back = j === 0 ? Number.NEGATIVE_INFINITY : chain.smooth ? seaSlopeBack(chain, d, j, D, top) : slopeBack(chain, d, D, top);
  for (let i = 0; i < more; i += 1) back = Math.max(back, (besides!.y[i]! - top) / (D - besides!.x[i]!));
  let at = (rise + back * D) / (steepest + back);
  if (!(at > 0)) at = d[0]! / 2;
  if (at >= D) at = D - d[0]! / 2;
  return knifeEdgeLossDb((steepest - s) * at * Math.sqrt(scale / (at * (D - at))));
}

/**
 * A walk outward along bearings with the same sample distances, working out the path loss to a station at every
 * sample. The scratch it needs is made once and used for every bearing.
 */
function createLossWalker(distances: ArrayLike<number>, frequencyMHz: number, earthFactor: number) {
  const n = distances.length;
  const d = Float64Array.from(distances);
  const curve = 2 * earthFactor * EARTH_RADIUS_METERS;
  const lambda = SPEED_OF_LIGHT / (frequencyMHz * 1e6);
  const drop = new Float64Array(n);
  const free = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    drop[i] = (d[i]! * d[i]!) / curve;
    free[i] = freeSpaceLossDb(frequencyMHz, d[i]!);
  }
  // The ground flattened, for Bullington over it; the ground as it is, for the smooth Earth fitted to it.
  const flat = chainOf(n);
  const plain = chainOf(n);
  // The points near the station, kept apart from the chain: the samples within `CLUTTER_NEAR_METERS` of it and the two
  // points taken at that distance from each end. Never more than the samples that fit in that distance, and two.
  let most = 2;
  for (let i = 0, from = 0; i < n; i += 1) {
    while (d[i]! - d[from]! >= CLUTTER_NEAR_METERS) from += 1;
    most = Math.max(most, i - from + 3);
  }
  const besides: Besides = { x: new Float64Array(most), y: new Float64Array(most), count: 0 };
  /** Puts a point beside the chain and gives the slope up to it from an aerial at `eye`. */
  const beside = (x: number, y: number, eye: number): number => {
    besides.x[besides.count] = x;
    besides.y[besides.count] = y;
    besides.count += 1;
    return (y - eye) / x;
  };
  // The smooth Earth at sea level, flattened: every point of it is on its hull, so the hull is every index in turn.
  const sea = chainOf(n);
  for (let i = 0; i < n; i += 1) {
    sea.y[i] = -drop[i]!;
    sea.hull[i] = i;
    sea.smooth = true;
    sea.curve = curve;
    if (i % BLOCK === 0) sea.top[i / BLOCK] = -drop[i]!;
  }

  /**
   * Walks one bearing: the heights from `offset` in `heights`, the ground under the aerial, the aerial and the station
   * above their ground. Writes the loss in dB at each sample to `out` (and Bullington's part of it to `bullington`) and
   * returns how many samples are known: unknown ground ends the walk, as it does for the viewshed. Where Bullington's
   * loss alone is past `enough` (out of reach whatever else), that is the loss written, and the rest is not worked out.
   *
   * With `clutter` (the height in metres of what stands on the ground at each sample, from `clutterOffset`) and
   * `aerialClutter` (the same at the aerial): ITU-R P.1812-8 §3.2.1 as written. Both aerials are at their own heights
   * above the bare ground (its eq. 1d: g₁ = h₁, gₙ = hₙ), and the clutter is added to the ground at the points between
   * them, none of it nearer either aerial than `CLUTTER_NEAR_METERS`. Where no sample lies at just that distance from
   * an aerial that stands in clutter, a point is taken there, on the ground between the samples either side, with the
   * height of what that aerial stands in: so the answer does not turn on how far apart the ground happens to be read.
   * The smooth Earth is fitted to the terrain without the clutter (P.1812-8 Attachment 1 §5.6).
   *
   * The chain of points Bullington's edge is found over is built from the aerial outward, and holds a sample (with
   * what stands on it) only once the station is `CLUTTER_NEAR_METERS` past it; the few samples nearer the station than
   * that are bare ground, and are looked at one by one with the points taken at that distance from each end.
   */
  return function walk(
    heights: ArrayLike<number>,
    offset: number,
    groundMeters: number,
    aerialMeters: number,
    station: number,
    out: Float64Array,
    bullington?: Float64Array,
    enough = Number.POSITIVE_INFINITY,
    clutter?: ArrayLike<number> | null,
    clutterOffset = 0,
    aerialClutter = 0,
  ): number {
    const eye = groundMeters + aerialMeters;
    const near = clutter || aerialClutter > 0 ? CLUTTER_NEAR_METERS : 0;
    flat.size = 0;
    flat.last = 0;
    plain.size = 0;
    sea.last = 0;
    // How many samples the chain with the clutter on it holds: those the station is `near` past, or more.
    let held = 0;
    // The steepest slopes from the aerial up to any ground so far: flattened with its clutter, as far as the chain
    // holds it; and not flattened, bare (for the smooth Earth's fit).
    let steepest = Number.NEGATIVE_INFINITY;
    let steepestPlain = Number.NEGATIVE_INFINITY;
    // The point taken `near` from the aerial, where it stands in clutter and no sample lies there: on the ground between
    // the samples either side, flattened. Looked for once the walk has passed it.
    let aerialPointY = Number.NaN;
    let aerialPointSought = !(near > 0 && aerialClutter > 0);
    // The sums the smooth Earth is fitted from (P.452 Attachment 2 §5.1.6.2), from the ground under the aerial out.
    let v1 = 0;
    let v2 = 0;
    let lastD = 0;
    let lastH = groundMeters;
    for (let j = 0; j < n; j += 1) {
      const ground = heights[offset + j]!;
      if (Number.isNaN(ground)) return j;
      const D = d[j]!;
      const hrs = ground + station;
      const step = D - lastD;
      v1 += step * (ground + lastH);
      v2 += step * (ground * (2 * D + lastD) + lastH * (D + 2 * lastD));
      lastD = D;
      lastH = ground;

      // The samples the station is now `near` past go on the chain, with what stands on them unless they are nearer the
      // aerial than that.
      while (held < j && d[held]! <= D - near + NEAR_SLACK) {
        const x = d[held]!;
        const standing = clutter && x >= near - NEAR_SLACK ? clutter[clutterOffset + held]! : 0;
        const low = heights[offset + held]! + standing - drop[held]!;
        extend(flat, d, held, low);
        if ((low - eye) / x > steepest) steepest = (low - eye) / x;
        held += 1;
      }
      // Those nearer the station, bare; and the points taken `near` from each end.
      let all = steepest;
      besides.count = 0;
      if (near > 0) {
        for (let i = held; i < j; i += 1) all = Math.max(all, beside(d[i]!, heights[offset + i]! - drop[i]!, eye));
        if (D >= 2 * near - NEAR_SLACK) {
          if (!aerialPointSought && D >= near) {
            aerialPointSought = true;
            // The first sample at or past `near`: at it, nothing is taken; short of it, the ground between.
            let k = 0;
            while (d[k]! < near - NEAR_SLACK) k += 1;
            if (d[k]! > near + NEAR_SLACK) {
              const x0 = k === 0 ? 0 : d[k - 1]!;
              const h0 = k === 0 ? groundMeters : heights[offset + k - 1]!;
              const between = h0 + ((heights[offset + k]! - h0) * (near - x0)) / (d[k]! - x0);
              aerialPointY = between + aerialClutter - (near * near) / curve;
            }
          }
          if (!Number.isNaN(aerialPointY)) all = Math.max(all, beside(near, aerialPointY, eye));
          const standing = clutter ? clutter[clutterOffset + j]! : 0;
          const x = D - near;
          if (standing > 0 && !(held > 0 && Math.abs(d[held - 1]! - x) <= NEAR_SLACK)) {
            // Between the samples either side of it: the last on the chain (or the aerial's ground) and the next.
            const x0 = held === 0 ? 0 : d[held - 1]!;
            const h0 = held === 0 ? groundMeters : heights[offset + held - 1]!;
            const between = h0 + ((heights[offset + held]! - h0) * (x - x0)) / (d[held]! - x0);
            all = Math.max(all, beside(x, between + standing - (x * x) / curve, eye));
          }
        }
      }

      // Bullington over the ground as it is.
      const actual = bullingtonLossDb(edgeLossOver(flat, d, held, D, eye, hrs - drop[j]!, all, lambda, besides), D);

      if (bullington) bullington[j] = actual;
      if (free[j]! + actual > enough) {
        // Out of reach on Bullington alone: the smooth Earth only ever adds to the loss, so it is not worked out.
        out[j] = free[j]! + actual;
      } else {
        // The smooth Earth fitted to the ground out to the station, lowered under the highest obstruction, and no higher
        // than the ground at either end (P.452 Attachment 2 §5.1.6.3): the aerials' heights above it.
        let hst = (2 * v1 * D - v2) / (D * D);
        let hsr = (v2 - v1 * D) / (D * D);
        if (j > 0) {
          const m = (hrs - eye) / D;
          const obstruction = highestAbove(plain, d, m) - eye;
          if (obstruction > 0) {
            const towardsAerial = steepestPlain - m;
            const towardsStation = slopeBack(plain, d, D, hrs) + m;
            const sum = towardsAerial + towardsStation;
            if (sum > 0) {
              hst -= (obstruction * towardsAerial) / sum;
              hsr -= (obstruction * towardsStation) / sum;
            }
          }
        }
        const hte = eye - Math.min(hst, groundMeters);
        const hre = hrs - Math.min(hsr, ground);

        // The spherical-Earth loss over that smooth Earth, less what Bullington makes of it: what the smooth Earth costs
        // beyond Bullington (P.526 §4.5.4). Where the sphere costs nothing, Bullington over it is not needed.
        const sphere = smoothEarthLossDb(D, hte, hre, frequencyMHz, earthFactor);
        let smooth = 0;
        if (j > 0 && sphere > 0) {
          sea.size = j;
          smooth = bullingtonLossDb(edgeLossOver(sea, d, j, D, hte, hre - drop[j]!, seaSlopeFrom(sea, d, j, hte), lambda), D);
        }
        out[j] = free[j]! + actual + Math.max(sphere - smooth, 0);
      }

      // The smooth Earth's fit is to the ground alone.
      extend(plain, d, j, ground);
      if ((ground - eye) / D > steepestPlain) steepestPlain = (ground - eye) / D;
    }
    return n;
  };
}

export interface RadioPathProfile {
  /** Ground height under the aerial, in metres above sea level. */
  groundMeters: number;
  aerialMeters: number;
  stationMeters: number;
  /** Distances of the samples from the aerial, in metres, increasing. */
  distances: ArrayLike<number>;
  /** Ground height at each distance; NaN where none is known. */
  heights: ArrayLike<number>;
  frequencyMHz: number;
  earthFactor?: number;
  /** The height in metres of what stands on the ground at each distance (buildings, trees); none, bare ground. */
  clutterMeters?: ArrayLike<number>;
  /** The same at the aerial. */
  aerialClutterMeters?: number;
}

/**
 * The walk's own answer along one profile: the loss in dB from the aerial to a station at every sample, and
 * Bullington's part of it over the ground with what stands on it; NaN from the first unknown ground.
 */
export function radioPathLossPartsAlong(input: RadioPathProfile): { loss: Float64Array; bullington: Float64Array } {
  const walk = createLossWalker(input.distances, input.frequencyMHz, input.earthFactor ?? RADIO_EARTH_FACTOR);
  const loss = new Float64Array(input.distances.length).fill(Number.NaN);
  const bullington = new Float64Array(input.distances.length).fill(Number.NaN);
  walk(
    input.heights,
    0,
    input.groundMeters,
    input.aerialMeters,
    input.stationMeters,
    loss,
    bullington,
    Number.POSITIVE_INFINITY,
    input.clutterMeters ?? null,
    0,
    input.aerialClutterMeters ?? 0,
  );
  return { loss, bullington };
}

/**
 * The median path loss in dB from the aerial to a station at every sample along one profile, all of it: the walk's
 * loss with what stands on the ground, and never less than the same path loses over the bare ground (Bullington's one
 * edge can come out a little lower with a point added, and buildings and trees never help). NaN from the first unknown
 * ground. What the reach is worked out from, and what the tests hold to published figures.
 */
export function radioPathLossAlong(input: RadioPathProfile): Float64Array {
  const { loss } = radioPathLossPartsAlong(input);
  if (!input.clutterMeters && !((input.aerialClutterMeters ?? 0) > 0)) return loss;
  const bare = radioPathLossPartsAlong({ ...input, clutterMeters: undefined, aerialClutterMeters: 0 }).loss;
  for (let i = 0; i < loss.length; i += 1) loss[i] = Math.max(loss[i]!, bare[i]!);
  return loss;
}

// ── Over every bearing ──────────────────────────────────────────────────────

/** The reach over every bearing, as worked out: the levels and margins one byte a sample, and what is said of them. */
export interface RadioReachOf {
  /** The level at every sample of every bearing (0 to 3), bearing by bearing; 0 where the ground is not known. */
  levels: Uint8Array;
  /** The margin's step at every sample (`reachMarginStep`, 0 to 15), laid out as `levels`, from the same margin. */
  margins: Uint8Array;
  furthestMeters: number[];
  shares: SightRangeReach["shares"];
  /** How far the radio usually gets (`SightRangeReach.typicalMeters`). */
  usualMeters: number;
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/** What stands on the ground a reach is worked out over: at every sample of every bearing, and at the aerial. */
export interface ReachClutter {
  /** The kind (`CLUTTER_KINDS`, by code) at every sample of every bearing, laid out as the heights are. */
  codes: Uint8Array;
  /** The kind at the aerial. */
  aerial: number;
}

/**
 * What the path may lose to a station standing in each kind of clutter, in dB, for the weakest usable signal to arrive
 * at 9 places in 10, given what the aerial stands in: the radio's budget with the noise where the signal is heard,
 * less the allowance for the place (`placeMarginDb`). What stands on the ground is in the path's loss, not here.
 */
export function reachBudgets(input: {
  radio: RadioFigures;
  far?: ReachFarEnd;
  aerialMeters: number;
  /** The kind of clutter at the aerial, by code. */
  aerialKind: number;
}): { budgets: Float64Array; aerialClutterMeters: number } {
  const { radio, far, aerialMeters } = input;
  // A repeater's aerial on a mast is taken as open to the country round it: its own place puts no clutter in front of
  // it and gives it no town's noise (what the map shows from `CLUTTER_NEAR_METERS` out counts as for any aerial).
  const clear = far === "repeater" && aerialMeters >= REPEATER_END.clearFromMeters;
  const aerialKind = clear ? CLUTTER_OPEN : input.aerialKind;
  const aerialClutterMeters = CLUTTER_HEIGHT_METERS[aerialKind] ?? 0;
  const aerialNoise = CLUTTER_NOISE[aerialKind] ?? "rural";
  const budgets = new Float64Array(CLUTTER_KINDS.length);
  for (let kind = 0; kind < CLUTTER_KINDS.length; kind += 1) {
    // Into a repeater only the repeater has to hear; between two sets each must hear the other.
    const place = far === "repeater" ? aerialNoise : noisier(aerialNoise, CLUTTER_NOISE[kind]!);
    budgets[kind] = reachBudgetDb(radio, far, place) - placeMarginDb(radio.frequencyMHz);
  }
  return { budgets, aerialClutterMeters };
}

export function radioReachOf(input: {
  groundMeters: number;
  aerialMeters: number;
  stationMeters: number;
  bearings: number;
  distances: Float64Array;
  heights: Float32Array;
  radio: RangeRadioId | RadioFigures;
  /** What is at the far end in place of the same kind of set (`REACH_FAR_ENDS`); none, the same kind of set. */
  far?: ReachFarEnd;
  /** What stands on the ground, sample by sample; none, open ground everywhere. */
  clutter?: ReachClutter | null;
  earthFactor?: number;
}): RadioReachOf {
  const { distances, heights, bearings: count } = input;
  const radio = typeof input.radio === "string" ? rangeRadio(input.radio) : input.radio;
  const samples = distances.length;
  const walk = createLossWalker(distances, radio.frequencyMHz, input.earthFactor ?? RADIO_EARTH_FACTOR);
  const codes = input.clutter?.codes ?? null;
  const { budgets, aerialClutterMeters } = reachBudgets({
    radio,
    far: input.far,
    aerialMeters: input.aerialMeters,
    aerialKind: input.clutter?.aerial ?? CLUTTER_OPEN,
  });
  // No station has more to spend than one on open ground: past that a sample is out of reach whatever stands there.
  let most = Number.NEGATIVE_INFINITY;
  for (let kind = 0; kind < budgets.length; kind += 1) most = Math.max(most, budgets[kind]!);
  const weight = new Float64Array(samples);
  for (let i = 0; i < samples; i += 1) {
    const d = distances[i]!;
    // As the viewshed weighs it: the ground a sample stands for, a ring's area.
    weight[i] = d * ((distances[i + 1] ?? d) - (distances[i - 1] ?? 0));
  }
  // The ground is added up in rings between one share's distance and the next, and the rings summed at the end.
  const rings = RANGE_SHARE_WITHIN_METERS.length;
  const ring = new Int32Array(samples);
  for (let i = 0; i < samples; i += 1) {
    let r = 0;
    while (r < rings && distances[i]! > RANGE_SHARE_WITHIN_METERS[r]!) r += 1;
    ring[i] = r;
  }
  const known = new Float64Array(rings + 1);
  const weak = new Float64Array(rings + 1);
  const good = new Float64Array(rings + 1);
  const levels = new Uint8Array(count * samples);
  const margins = new Uint8Array(count * samples);
  const loss = new Float64Array(samples);
  const bare = new Float64Array(samples);
  const standing = new Float32Array(samples);
  // How many bearings are within reach at each distance out, for how far the radio usually gets.
  const reached = new Int32Array(samples);
  const furthestMeters: number[] = [];
  for (let b = 0; b < count; b += 1) {
    const offset = b * samples;
    // What stands on this bearing, as heights; where nothing does, at either end or between, one walk does.
    let cluttered = aerialClutterMeters > 0;
    if (codes) {
      for (let i = 0; i < samples; i += 1) {
        const height = CLUTTER_HEIGHT_METERS[codes[offset + i]!] ?? 0;
        standing[i] = height;
        if (height > 0) cluttered = true;
      }
    }
    // Past the budget a sample is out of reach however much more it loses.
    const walked = walk(
      heights,
      offset,
      input.groundMeters,
      input.aerialMeters,
      input.stationMeters,
      loss,
      undefined,
      most,
      cluttered && codes ? standing : null,
      0,
      aerialClutterMeters,
    );
    // Buildings and trees never help: the same path over bare ground is the least it loses.
    if (cluttered) walk(heights, offset, input.groundMeters, input.aerialMeters, input.stationMeters, bare, undefined, most);
    let furthest = -1;
    for (let i = 0; i < walked; i += 1) {
      const kind = codes ? codes[offset + i]! : CLUTTER_OPEN;
      const budget = budgets[kind] ?? budgets[CLUTTER_OPEN]!;
      // The level and the margin's step from the one margin, so that they always agree.
      const margin = budget - (cluttered && bare[i]! > loss[i]! ? bare[i]! : loss[i]!);
      const level = reachLevelOf(margin);
      levels[offset + i] = level;
      margins[offset + i] = reachMarginStep(margin);
      if (level > 0) {
        furthest = i;
        reached[i]! += 1;
      }
      const r = ring[i]!;
      const w = weight[i]!;
      known[r]! += w;
      if (level >= 1) weak[r]! += w;
      if (level >= 2) good[r]! += w;
    }
    furthestMeters.push(furthest === -1 ? 0 : distances[furthest]!);
  }
  let usualMeters = 0;
  for (let i = samples - 1; i >= 0; i -= 1) {
    if (reached[i]! * 2 >= count) {
      usualMeters = distances[i]!;
      break;
    }
  }
  return {
    levels,
    margins,
    furthestMeters,
    usualMeters,
    shares: RANGE_SHARE_WITHIN_METERS.map((withinMeters, r) => {
      let all = 0;
      let some = 0;
      let most = 0;
      for (let inner = 0; inner <= r; inner += 1) {
        all += known[inner]!;
        some += weak[inner]!;
        most += good[inner]!;
      }
      return { withinMeters, share: all > 0 ? round(some / all, 3) : null, goodShare: all > 0 ? round(most / all, 3) : null };
    }),
  };
}

/** What an answer says of where its surroundings came from, besides the reach itself. */
export interface ReachSaid {
  /** Where the surroundings came from. */
  clutter: ReachClutterSource;
  /** What the aerial itself stands in, by code; left out of the answer for a repeater's aerial taken as clear. */
  aerialKind?: number;
}

/** The reach as `SightRange.reach` carries it. */
export function sightRangeReach(radio: RangeRadioId, reach: RadioReachOf | null, given?: ReachEnds, said?: ReachSaid): SightRangeReach {
  const ends = reachEndsOf(given);
  const far = ends.far;
  const about: Pick<SightRangeReach, "clutter" | "surroundings" | "aerialIn" | "places"> = {
    clutter: ends.surroundings ? "hand" : (said?.clutter ?? "none"),
    ...(ends.surroundings ? { surroundings: ends.surroundings } : {}),
    ...(said?.aerialKind !== undefined && CLUTTER_KINDS[said.aerialKind] ? { aerialIn: CLUTTER_KINDS[said.aerialKind]! } : {}),
    places: REACH_PLACES,
  };
  if (!reach)
    return {
      radio,
      ...(far ? { far } : {}),
      ...about,
      levels: "",
      margins: "",
      marginStepDb: REACH_MARGIN_STEP_DB,
      shares: RANGE_SHARE_WITHIN_METERS.map((withinMeters) => ({ withinMeters, share: null, goodShare: null })),
      furthestMeters: [],
      typicalMeters: null,
    };
  return {
    radio,
    ...(far ? { far } : {}),
    ...about,
    levels: encodeReachLevels(reach.levels),
    margins: encodeReachMargins(reach.margins),
    marginStepDb: REACH_MARGIN_STEP_DB,
    shares: reach.shares,
    furthestMeters: reach.furthestMeters,
    typicalMeters: reach.usualMeters,
  };
}

/**
 * `SightRange.reach`: where the radio named would still reach, for a station of the same kind at the station height,
 * graded by strength; with `far`, where that radio at the station height would get into what `far` names at the aerial
 * (a repeater). Given only when a radio is asked for.
 */
export interface SightRangeReach {
  radio: RangeRadioId;
  /** What is at the far end in place of a set of the same kind (`REACH_FAR_ENDS`); left out for a set of the same kind. */
  far?: ReachFarEnd;
  /**
   * Where the surroundings came from: `map`, the installed map's land use, place by place; `hand`, the choice in
   * `surroundings`, everywhere; `none`, no land use was held, so open ground was taken everywhere. Left out by answers
   * kept from before surroundings were read from the map: those allowed for them at the other radio only, or not at all.
   */
  clutter?: ReachClutterSource;
  /** The surroundings chosen by hand for the whole map (`REACH_SURROUNDINGS`); with `clutter: "hand"`. */
  surroundings?: ReachSurroundings;
  /** What the aerial itself stands in (`CLUTTER_KINDS`), where that is known. */
  aerialIn?: ClutterKind;
  /** The share of places the strengths hold at (`REACH_PLACES`, 0.9); left out by answers from before, which were the median. */
  places?: number;
  /**
   * The level at every sample of every bearing (`REACH_LEVELS`: 0 none, 1 weak, 2 good, 3 strong), two bits a sample in
   * base64 (`reachGrid` reads them): bearing `b`, sample `i` is bit pair `b × samples + i`, the lowest bits of each
   * byte first. Ground not known, and everything beyond it on a bearing, is 0.
   */
  levels: string;
  /**
   * The margin above the weakest usable signal at every sample, four bits a sample in base64 (`reachGrid` reads them):
   * bearing `b`, sample `i` is nibble `b × samples + i`, the low nibble of each byte first. 0 is out of reach or ground
   * not known; 1 to 15 the margin in steps of `marginStepDb` (3 dB): `v` is from (v−1)×3 up to v×3 dB, and 15 is 42 dB
   * or more. Worked out from the same margin as `levels`, so a sample has a step above 0 exactly where its level is.
   * Not in answers kept from before it was given: they are drawn from `levels`.
   */
  margins?: string;
  /** The dB in each step of `margins`: 3. With `margins`. */
  marginStepDb?: typeof REACH_MARGIN_STEP_DB;
  /**
   * Of the known ground within each distance (`RANGE_SHARE_WITHIN_METERS`), weighted by area as the line of sight's
   * shares are: the share at weak or better, and at good or better (0 to 1); null where none of it is known.
   */
  shares: Array<{ withinMeters: number; share: number | null; goodShare: number | null }>;
  /** On each bearing, as in `SightRange.bearings`: the furthest sample at weak or better, in metres; 0 if none. */
  furthestMeters: number[];
  /**
   * How far the radio usually gets: the greatest distance at which at least half the directions are still within
   * reach (weak or better), in metres; 0 when at no distance half are; null with no terrain. Ground not known counts
   * as out of reach. Not the median of `furthestMeters`, which one far hilltop on each bearing sets (answers kept from
   * before `places` was given hold that).
   */
  typicalMeters: number | null;
}

// ── Levels as two bits a sample ─────────────────────────────────────────────

/** Levels (one byte a sample, 0 to 3) as base64 of two bits a sample, the lowest bits of each byte first. */
export function encodeReachLevels(levels: ArrayLike<number>): string {
  const packed = new Uint8Array(Math.ceil(levels.length / 4));
  for (let i = 0; i < levels.length; i += 1) packed[i >> 2]! |= (levels[i]! & 3) << ((i & 3) * 2);
  return encodeBits(packed);
}

/** The levels back, one byte a sample, for `count` samples. */
export function decodeReachLevels(text: string, count: number): Uint8Array {
  const packed = decodeBits(text);
  const levels = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) levels[i] = ((packed[i >> 2] ?? 0) >> ((i & 3) * 2)) & 3;
  return levels;
}

/** Margins' steps (one byte a sample, 0 to 15) as base64 of four bits a sample, the low nibble of each byte first. */
export function encodeReachMargins(steps: ArrayLike<number>): string {
  const packed = new Uint8Array(Math.ceil(steps.length / 2));
  for (let i = 0; i < steps.length; i += 1) packed[i >> 1]! |= (steps[i]! & 15) << ((i & 1) * 4);
  return encodeBits(packed);
}

/** The margins' steps back, one byte a sample, for `count` samples. */
export function decodeReachMargins(text: string, count: number): Uint8Array {
  const packed = decodeBits(text);
  const steps = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) steps[i] = ((packed[i >> 1] ?? 0) >> ((i & 1) * 4)) & 15;
  return steps;
}

/** A range's reach made ready to read: the level of the sample `index` out along bearing `bearing` (by number). */
export interface ReachGrid {
  radio: RangeRadioId;
  bearingCount: number;
  distances: number[];
  level(bearing: number, index: number): 0 | 1 | 2 | 3;
  /** Whether the answer carries `margins`; without them `margin` is 0 everywhere. */
  hasMargins: boolean;
  /** The margin's step there (0 to 15, `SightRangeReach.margins`); 0 out of reach or with no margins. */
  margin(bearing: number, index: number): number;
}

/** Reads `SightRange.reach`, as `rangeGrid` reads `seen`; null when the range has no reach. */
export function reachGrid(range: Pick<SightRange, "reach" | "bearingCount" | "bands" | "maxMeters">): ReachGrid | null {
  if (!range.reach) return null;
  const distances = rangeDistances(range.maxMeters, range.bands);
  const count = distances.length;
  const levels = decodeReachLevels(range.reach.levels, range.bearingCount * count);
  const hasMargins = Boolean(range.reach.margins);
  const margins = hasMargins ? decodeReachMargins(range.reach.margins!, range.bearingCount * count) : null;
  const at = (bearing: number, index: number) => {
    if (index < 0 || index >= count || range.bearingCount === 0) return -1;
    const b = ((bearing % range.bearingCount) + range.bearingCount) % range.bearingCount;
    return b * count + index;
  };
  return {
    radio: range.reach.radio,
    bearingCount: range.bearingCount,
    distances,
    level(bearing, index) {
      const i = at(bearing, index);
      return i < 0 ? 0 : (levels[i]! as 0 | 1 | 2 | 3);
    },
    hasMargins,
    margin(bearing, index) {
      const i = at(bearing, index);
      return i < 0 || !margins ? 0 : margins[i]!;
    },
  };
}
