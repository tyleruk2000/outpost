/**
 * Where a named radio would still reach from an aerial, graded by strength: a parallel answer to the estimated range's
 * strict line of sight (`viewshed.ts`), worked out over the same ground samples on the same 720 bearings.
 *
 * Line of sight is too strict for radio: a signal bends over a ridge and is still heard behind it, weaker, and how much
 * weaker depends on the frequency. So for every sample the path loss from the aerial to a station there is worked out
 * by the delta-Bullington method of ITU-R P.526-15 §4.5.4 (the same as P.452-17 §4.2 and P.1812 §4.3), over an Earth of
 * 4/3 its radius as the viewshed uses:
 * - free-space loss;
 * - diffraction over the ground as it is, by Bullington's one equivalent knife edge (§4.5.1, with its empirical term);
 * - and what the curve of the Earth costs beyond that, which Bullington alone makes far too little of with low aerials
 *   over open ground: a smooth Earth is fitted to the ground between (P.452 Attachment 2 §5.1.6), and the
 *   spherical-Earth loss over it (P.452 §4.2.2, vertical polarisation over average ground: relative permittivity 22,
 *   conductivity 0.003 S/m) is added less Bullington's own loss over the same smooth Earth.
 * The power the radio puts out, the gain of the aerial at the far end and the weakest signal it can use then give a
 * margin, and the margin a strength: strong, good, weak or none.
 *
 * It is an estimate from a terrain model and nothing more. Not modelled: woods, buildings and other clutter (often 10 to
 * 20 dB more in a wood or a town), reflection off water or flat ground, the sea's better ground for the smooth-Earth part,
 * weather and ducting, fading, skywave, an aerial's pattern, and noise beyond what each radio's weakest usable signal
 * allows for. CB in particular is rough: at 27 MHz the ground wave and skywave carry much of what is heard. Treat the
 * strengths as a guide to where to try, not a promise.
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
import { decodeBits, encodeBits, RANGE_SHARE_WITHIN_METERS, rangeDistances, type SightRange, typicalRangeMeters } from "./radio-range.ts";

/**
 * The radios a reach can be worked out for. Both ends are taken to be the same kind of set. Every figure here is an
 * assumption about a typical set and its own aerial, not a measurement, and they are kept together in this one place so
 * they can be checked and changed together:
 * - `eirpDbm`: the power leaving the aerial, its gain and the feeder's loss included.
 * - `rxAerialDbi`: the gain of the receiving set's aerial; a short whip on a handheld is below a dipole.
 * - `weakestDbm`: the weakest signal the set can still use, with the noise picked up from outside (man-made and
 *   atmospheric, high at 27 MHz) allowed for.
 */
export const RANGE_RADIOS = [
  {
    id: "vhf",
    name: "2 m handheld",
    frequencyMHz: 145,
    eirpDbm: 34,
    rxAerialDbi: -3,
    weakestDbm: -113,
    about: "5 W, its own short aerial",
  },
  {
    id: "uhf",
    name: "70 cm handheld",
    frequencyMHz: 433,
    eirpDbm: 35,
    rxAerialDbi: -2,
    weakestDbm: -117,
    about: "5 W, its own short aerial",
  },
  { id: "pmr446", name: "PMR446", frequencyMHz: 446, eirpDbm: 27, rxAerialDbi: -2, weakestDbm: -117, about: "half a watt, licence-free" },
  { id: "cb", name: "CB", frequencyMHz: 27, eirpDbm: 33, rxAerialDbi: -3, weakestDbm: -97, about: "4 W, a short aerial, noisy band" },
  {
    id: "meshtastic",
    name: "Meshtastic (868 MHz)",
    frequencyMHz: 868,
    eirpDbm: 22,
    rxAerialDbi: 0,
    weakestDbm: -126,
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
export type RadioFigures = Pick<RangeRadio, "frequencyMHz" | "eirpDbm" | "rxAerialDbi" | "weakestDbm">;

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
 * gain less its feeder's loss, taken at a deliberately modest 3 dBi. It replaces the preset's `rxAerialDbi` (−3 dBi on
 * 2 m, −2 on 70 cm), the preset's weakest usable signal being kept, so the budget is 6 dB more than handheld to
 * handheld on 2 m and 5 dB more on 70 cm. A repeater's listing gives no power or gain to do better with.
 */
export const REPEATER_END = { gainDbi: 3 } as const;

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
 * What stands round the other radio (the station, at its height above the ground), an allowance taken off a reach for
 * the buildings and trees about it, which the diffraction over the bare ground does not count: ITU-R P.2108-1 §3.1, the
 * height-gain terminal correction, at the station's end only. `open` (open ground, the default) allows nothing; the
 * others take a clutter height (`REACH_CLUTTER_METERS`). One figure for the whole map, chosen by a person, not read from
 * the map's land cover.
 */
export const REACH_SURROUNDINGS = ["open", "suburban", "urban"] as const;
export type ReachSurroundings = (typeof REACH_SURROUNDINGS)[number];

export function isReachSurroundings(value: unknown): value is ReachSurroundings {
  return typeof value === "string" && (REACH_SURROUNDINGS as readonly string[]).includes(value);
}

/** The clutter's height in metres for each choice but open ground (P.2108-1 Table 3's suburban and urban). */
export const REACH_CLUTTER_METERS: Readonly<Record<Exclude<ReachSurroundings, "open">, number>> = { suburban: 10, urban: 15 };

/** P.2108-1 §3.1's street width, in metres: its default. */
const CLUTTER_STREET_METERS = 27;

/**
 * The allowance for clutter round a station `stationMeters` above the ground, in dB (never below 0): ITU-R P.2108-1
 * §3.1, for a terminal below the clutter's height R. h_dif = R − h, θ = atan(h_dif / ws) in degrees, ν = K_ν √(h_dif·θ)
 * with K_ν = 0.342 √f (f in GHz), and the allowance J(ν) − 6.03 dB, J(ν) = 6.9 + 20 log₁₀(√((ν − 0.1)² + 1) + ν − 0.1).
 * At or above the clutter, and on open ground, nothing. The recommendation starts at 30 MHz; CB at 27 MHz is given it
 * all the same, roughly.
 */
export function clutterAllowanceDb(surroundings: ReachSurroundings | undefined, frequencyMHz: number, stationMeters: number): number {
  if (!surroundings || surroundings === "open") return 0;
  const clutter = REACH_CLUTTER_METERS[surroundings];
  if (stationMeters >= clutter) return 0;
  const above = clutter - stationMeters;
  const theta = (Math.atan(above / CLUTTER_STREET_METERS) * 180) / Math.PI;
  const nu = 0.342 * Math.sqrt(frequencyMHz / 1000) * Math.sqrt(above * theta);
  const j = 6.9 + 20 * Math.log10(Math.sqrt((nu - 0.1) ** 2 + 1) + nu - 0.1);
  return Math.max(0, j - 6.03);
}

/** What the reach is worked out for besides the radio: what stands at the far end, and what stands round it. */
export interface ReachEnds {
  far?: ReachFarEnd;
  surroundings?: ReachSurroundings;
}

/** The ends as an answer carries them and a key names them: open ground left out, so that it is as before. */
export function reachEndsOf(ends: ReachEnds | undefined): ReachEnds {
  return {
    ...(ends?.far ? { far: ends.far } : {}),
    ...(ends?.surroundings && ends.surroundings !== "open" ? { surroundings: ends.surroundings } : {}),
  };
}

/** The margin a radio has to spend on path loss, in dB: its EIRP, the far end's aerial, less the weakest signal it can use. */
export function reachBudgetDb(radio: RadioFigures, far?: ReachFarEnd): number {
  const receiving = far === "repeater" ? REPEATER_END.gainDbi : radio.rxAerialDbi;
  return radio.eirpDbm + receiving - radio.weakestDbm;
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

/**
 * Bullington's knife-edge loss (P.526 §4.5.1, the J(ν) of its one edge) for a station at flattened height `top`, the
 * `j`th sample out, over the flattened points of the chain nearer in, from an aerial at height `e`; `steepest` is the
 * steepest slope from the aerial up to any of them (`slopeFrom`).
 */
function edgeLossOver(chain: Chain, d: Float64Array, j: number, e: number, top: number, steepest: number, lambda: number): number {
  if (j === 0) return 0;
  const D = d[j]!;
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
    return knifeEdgeLossDb(-Math.sqrt(best));
  }
  // Beyond the horizon: the station's own horizon is its tangent to the upper hull of the points nearer in, and
  // Bullington's point is where the two horizons cross (P.526 eqs. 24 and 25).
  const back = chain.smooth ? seaSlopeBack(chain, d, j, D, top) : slopeBack(chain, d, D, top);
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
  ): number {
    const eye = groundMeters + aerialMeters;
    flat.size = 0;
    flat.last = 0;
    plain.size = 0;
    sea.last = 0;
    // The steepest slopes from the aerial up to any ground so far, flattened (the viewshed's) and not.
    let steepest = Number.NEGATIVE_INFINITY;
    let steepestPlain = Number.NEGATIVE_INFINITY;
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

      // Bullington over the ground as it is.
      const actual = bullingtonLossDb(edgeLossOver(flat, d, j, eye, hrs - drop[j]!, steepest, lambda), D);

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
          smooth = bullingtonLossDb(edgeLossOver(sea, d, j, hte, hre - drop[j]!, seaSlopeFrom(sea, d, j, hte), lambda), D);
        }
        out[j] = free[j]! + actual + Math.max(sphere - smooth, 0);
      }

      const low = ground - drop[j]!;
      extend(flat, d, j, low);
      if ((low - eye) / D > steepest) steepest = (low - eye) / D;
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
}

/**
 * The path loss in dB from the aerial to a station at every sample along one profile, and Bullington's part of it over
 * the ground as it is; NaN from the first unknown ground.
 */
export function radioPathLossPartsAlong(input: RadioPathProfile): { loss: Float64Array; bullington: Float64Array } {
  const walk = createLossWalker(input.distances, input.frequencyMHz, input.earthFactor ?? RADIO_EARTH_FACTOR);
  const loss = new Float64Array(input.distances.length).fill(Number.NaN);
  const bullington = new Float64Array(input.distances.length).fill(Number.NaN);
  walk(input.heights, 0, input.groundMeters, input.aerialMeters, input.stationMeters, loss, bullington);
  return { loss, bullington };
}

/** The path loss in dB from the aerial to a station at every sample along one profile; NaN from the first unknown ground. */
export function radioPathLossAlong(input: RadioPathProfile): Float64Array {
  return radioPathLossPartsAlong(input).loss;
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
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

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
  /** What stands round the station (`REACH_SURROUNDINGS`): its allowance comes off the budget. None, open ground. */
  surroundings?: ReachSurroundings;
  earthFactor?: number;
}): RadioReachOf {
  const { distances, heights, bearings: count } = input;
  const radio = typeof input.radio === "string" ? rangeRadio(input.radio) : input.radio;
  const samples = distances.length;
  const walk = createLossWalker(distances, radio.frequencyMHz, input.earthFactor ?? RADIO_EARTH_FACTOR);
  // The allowance for what stands round the station comes off before any level, margin or figure is worked out.
  const budget = reachBudgetDb(radio, input.far) - clutterAllowanceDb(input.surroundings, radio.frequencyMHz, input.stationMeters);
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
  const furthestMeters: number[] = [];
  for (let b = 0; b < count; b += 1) {
    const offset = b * samples;
    // Past the budget a sample is out of reach however much more it loses.
    const walked = walk(heights, offset, input.groundMeters, input.aerialMeters, input.stationMeters, loss, undefined, budget);
    let furthest = -1;
    for (let i = 0; i < walked; i += 1) {
      // The level and the margin's step from the one margin, so that they always agree.
      const margin = budget - loss[i]!;
      const level = reachLevelOf(margin);
      levels[offset + i] = level;
      margins[offset + i] = reachMarginStep(margin);
      if (level > 0) furthest = i;
      const r = ring[i]!;
      const w = weight[i]!;
      known[r]! += w;
      if (level >= 1) weak[r]! += w;
      if (level >= 2) good[r]! += w;
    }
    furthestMeters.push(furthest === -1 ? 0 : distances[furthest]!);
  }
  return {
    levels,
    margins,
    furthestMeters,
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

/** What an answer says of the surroundings: which, and the dB allowed for them; nothing for open ground. */
function surroundingsOf(
  radio: RangeRadioId,
  ends: ReachEnds,
  stationMeters: number | undefined,
): Pick<SightRangeReach, "surroundings" | "clutterDb"> {
  if (!ends.surroundings || ends.surroundings === "open" || stationMeters === undefined) return {};
  const clutterDb = Math.round(clutterAllowanceDb(ends.surroundings, rangeRadio(radio).frequencyMHz, stationMeters) * 10) / 10;
  return { surroundings: ends.surroundings, clutterDb };
}

/** The reach as `SightRange.reach` carries it; `stationMeters` the station's height, for the allowance said. */
export function sightRangeReach(
  radio: RangeRadioId,
  reach: RadioReachOf | null,
  given?: ReachEnds,
  stationMeters?: number,
): SightRangeReach {
  const ends = reachEndsOf(given);
  const far = ends.far;
  const round = surroundingsOf(radio, ends, stationMeters);
  if (!reach)
    return {
      radio,
      ...(far ? { far } : {}),
      ...round,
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
    ...round,
    levels: encodeReachLevels(reach.levels),
    margins: encodeReachMargins(reach.margins),
    marginStepDb: REACH_MARGIN_STEP_DB,
    shares: reach.shares,
    furthestMeters: reach.furthestMeters,
    typicalMeters: typicalRangeMeters(reach.furthestMeters.map((furthestMeters) => ({ furthestMeters }))),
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
  /** What stands round the station (`REACH_SURROUNDINGS`); left out for open ground. */
  surroundings?: Exclude<ReachSurroundings, "open">;
  /** The allowance taken off for the surroundings, in dB to a tenth (`clutterAllowanceDb`); with `surroundings`. */
  clutterDb?: number;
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
  /** The median of `furthestMeters` (`typicalRangeMeters`); null with no terrain. */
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
