/**
 * What stands on the ground a radio's reach is worked out over (`radio-reach.ts`): buildings and trees, which the
 * terrain alone knows nothing of. Kept apart from the losses so that every figure taken from a Recommendation is in one
 * place with its source, and so that the server (reading the installed map) and a phone (with none) share them.
 *
 * Three things follow from the surroundings, each from a published source:
 *
 * 1. Along the path, ITU-R P.1812-8 §3.2.1: a representative clutter height by category (its Table 2) is added to the
 *    ground at every point between the two aerials (eq. 1d), so that the signal has to pass over the roofs and the
 *    trees. The Recommendation says of bare terrain that "the diffraction loss will be under-estimated in cluttered
 *    environments".
 * 2. At an aerial that stands below the clutter of its own place, ITU-R P.2108-2 §3.1 (the height-gain terminal
 *    correction, 0.03 to 3 GHz, "can be applied to both transmitting and receiving ends of the path"): the path is
 *    worked out to the clutter's height there, as that section says it should be, and its eq. (2a) gives the loss from
 *    there down to the aerial. P.1812-8 itself instead leaves the aerial at its own height on unraised ground and
 *    lets the next point of the profile (30 m or more away) stand for the clutter; the two are alternatives, never
 *    added. Why P.2108 here: P.1812-8 as written, with both aerials at 1.5 m in a suburb, came out 18 to 24 dB above
 *    the measured median of ITU-R P.1411-13 §4.3.1 at 433 MHz (10 to 14 dB at 868 MHz) when it was tried (21 December
 *    2026), because its smooth-Earth term is worked out for aerials 1.5 m above bare ground; with P.2108's terminal
 *    correction the same paths come within the figures the tests hold it to (`radio-reach-validation.test.ts`).
 * 3. How much the signal differs from place to place, and how much noise there is to hear it over: below.
 *
 * None of it is a survey. A category is a guess at a height from a map's label; the clutter "is not necessarily
 * physical" (P.1812-8), a signal goes round buildings and down streets as well as over them, and P.2108 gives the
 * median for its kind of place.
 */

/** The kinds of ground cover told apart, by code: what one byte a sample holds. */
export const CLUTTER_KINDS = ["open", "suburban", "urban", "trees"] as const;
export type ClutterKind = (typeof CLUTTER_KINDS)[number];
export const CLUTTER_OPEN = 0;
export const CLUTTER_SUBURBAN = 1;
export const CLUTTER_URBAN = 2;
export const CLUTTER_TREES = 3;

/**
 * The representative height of each kind in metres: ITU-R P.1812-8 Table 2 (and the same heights as P.2108-2 Table 3's
 * R for the kinds its eq. 2a applies to). Open ground and water are 0; suburban 10; "urban/trees/forest" 15. Its
 * "dense urban" (20 m) is not used: no label on the map says which streets are dense.
 */
export const CLUTTER_HEIGHT_METERS: readonly number[] = [0, 10, 15, 15];

/** How noisy each kind of place is taken to be, for the noise picked up from outside (`outsideNoiseDb`). */
export const NOISE_PLACES = ["rural", "residential", "city"] as const;
export type NoisePlace = (typeof NOISE_PLACES)[number];
/** Woods and open ground are quiet, houses residential, shops and works "city" (P.372's business areas). */
export const CLUTTER_NOISE: readonly NoisePlace[] = ["rural", "residential", "city", "rural"];

/**
 * The map's land use (the `kind` of a polygon in the `landuse` layer of the Protomaps basemap Outpost installs, which is
 * OpenStreetMap's landuse, leisure, natural and amenity tags) as a kind of clutter, with why. A kind not here is left
 * as it is found, open unless something else is drawn there:
 * - designations that say who owns or protects the ground and not what stands on it (`nature_reserve`,
 *   `national_park`, `military`, `protected_area`, `zoo`), which lie over woods and villages alike;
 * - fields and wild ground (`farmland`, `meadow`, `grassland`, `scrub`, `heath`, `wetland`, `beach`, `sand`,
 *   `bare_rock`, `orchard`): open, and mapped beside the houses and woods, not over them, so there is nothing for
 *   them to cut out. They are more than half of a tile's polygons, and not reading them halves the work. P.1812-8
 *   says small heights "rather than zero, might be appropriate" for such ground; none is added.
 *
 * Drawn in the order of `LANDUSE_ORDER`, later over earlier, so that a park inside a town is open and a wood inside a
 * park is trees.
 */
export const LANDUSE_CLUTTER: Readonly<Record<string, ClutterKind>> = {
  // Houses and gardens: P.1812's "suburban", 10 m.
  residential: "suburban",
  // Campuses: buildings of a few storeys with ground between them, taken as suburban.
  school: "suburban",
  university: "suburban",
  college: "suburban",
  kindergarten: "suburban",
  hospital: "suburban",
  // Shops, offices, works and warehouses: larger and taller, closer together: "urban", 15 m.
  commercial: "urban",
  retail: "urban",
  industrial: "urban",
  // Ground with nothing tall on it that is mapped inside a town, named so that it is cut out of the houses round it: 0 m.
  park: "open",
  garden: "open",
  grass: "open",
  allotments: "open",
  golf_course: "open",
  pitch: "open",
  recreation_ground: "open",
  playground: "open",
  dog_park: "open",
  village_green: "open",
  cemetery: "open",
  aerodrome: "open",
  airfield: "open",
  runway: "open",
  railway: "open",
  pedestrian: "open",
  // Trees: "urban/trees/forest", 15 m. P.833-10's woodland loss for a terminal among trees (11, 17.5 and 23.5 dB at
  // 145, 433 and 868 MHz by its St Petersburg fit) is close to what P.2108 gives for 15 m (14.7, 19.4, 22.4 dB).
  wood: "trees",
  forest: "trees",
};

/** The order kinds are drawn in, later over earlier (`LANDUSE_CLUTTER`). */
export const LANDUSE_ORDER: readonly ClutterKind[] = ["suburban", "urban", "open", "trees"];

export const clutterCode = (kind: ClutterKind): number => CLUTTER_KINDS.indexOf(kind);

/** Reads what stands on the ground at many positions at once, as the terrain's sampler reads heights. */
export interface ClutterSampler {
  /**
   * The kind of clutter (`CLUTTER_KINDS`, by code) at each position, laid out as given; `stepMeters` is how far apart
   * the positions are along a bearing, for choosing how fine a map to read. Null when no land use is held at all.
   */
  sampleGrid(lons: Float64Array, lats: Float64Array, stepMeters: number, signal?: { throwIfAborted(): void }): Promise<Uint8Array | null>;
}

// ── An aerial below the clutter round it (P.2108-2 §3.1) ─────────────────────

/** P.2108-2 Table 2: the street's width, in metres, "unless there is specific local information". */
export const CLUTTER_STREET_METERS = 27;

/**
 * Clutter is not put on the profile nearer the aerial than this, in metres: P.1812-8 §3.2.1 asks for points "no less
 * than the order of 30 m" apart, and the ground is read every 10 m near the aerial. A roof 10 m away would otherwise
 * be taken as a wall in front of it.
 */
export const CLUTTER_NEAR_METERS = 30;

/**
 * The loss from the clutter's height down to an aerial `heightMeters` above the ground, in dB: ITU-R P.2108-2 §3.1
 * eq. (2a) to (2g) for a terminal below a representative clutter height R. h_dif = R − h, θ = atan(h_dif / ws) in
 * degrees, ν = K_ν √(h_dif·θ) with K_ν = 0.342 √f (f in GHz), and the loss J(ν) − 6.03 dB, J(ν) = 6.9 +
 * 20 log₁₀(√((ν − 0.1)² + 1) + ν − 0.1). At or above the clutter, and with none, nothing. The Recommendation starts at
 * 30 MHz; CB at 27 MHz is given it all the same.
 *
 * Its eq. (2b) for open ground (R = 10 m) is not used: that is for a path worked out to 10 m, and over open ground
 * ours is worked out to the aerial's own height.
 */
export function terminalClutterLossDb(frequencyMHz: number, clutterMeters: number, heightMeters: number): number {
  if (!(clutterMeters > heightMeters)) return 0;
  const above = clutterMeters - heightMeters;
  const theta = (Math.atan(above / CLUTTER_STREET_METERS) * 180) / Math.PI;
  const nu = 0.342 * Math.sqrt(frequencyMHz / 1000) * Math.sqrt(above * theta);
  const j = 6.9 + 20 * Math.log10(Math.sqrt((nu - 0.1) ** 2 + 1) + nu - 0.1);
  return Math.max(0, j - 6.03);
}

// ── From place to place ─────────────────────────────────────────────────────

/** The share of places the shaded reach is worked out for: the signal is at least what is shown at 9 places in 10. */
export const REACH_PLACES = 0.9;
/** The standard normal deviate for `REACH_PLACES`: 90% of places are within 1.2816 σ of the median, on the low side. */
export const REACH_PLACES_SIGMAS = 1.2816;

/**
 * How much the signal differs from one place to another of the same kind and distance, as a standard deviation in dB
 * (log-normal):
 * - with either aerial below the clutter round it, 7 dB: ITU-R P.1411-13 §4.3.1 eq. (62), measured between low
 *   terminals in two towns (300 to 3 000 MHz; used below that too, for want of anything else);
 * - otherwise (0.024·f + 0.52)·w^0.28 with f in GHz and w = 100 m: ITU-R P.1812-8 eq. (64), the spread left inside
 *   one square of a prediction made from terrain, about 1.9 dB. 100 m is about how far apart the ground is read.
 * Neither counts the quick fading within a few steps (multipath); see `RANGE_RADIOS` for how that is spoken of.
 */
export function placeSigmaDb(frequencyMHz: number, belowClutter: boolean): number {
  if (belowClutter) return 7;
  return (0.024 * (frequencyMHz / 1000) + 0.52) * 100 ** 0.28;
}

/** The dB taken off so that the reach holds at `REACH_PLACES` of places and not half of them. */
export function placeMarginDb(frequencyMHz: number, belowClutter: boolean): number {
  return REACH_PLACES_SIGMAS * placeSigmaDb(frequencyMHz, belowClutter);
}

// ── Noise from outside ──────────────────────────────────────────────────────

/**
 * The median man-made noise an aerial without loss picks up, F_a in dB above thermal noise (kT₀B), by the kind of
 * place. From ITU-R P.372-9 (the edition read; the constants were not checked against P.372-18, in force):
 * - below 100 MHz its formula F_am = c − 27.7·log₁₀(f MHz), c = 76.8 city (business), 72.5 residential, 67.2 rural
 *   (§5, valid 0.3 to 250 MHz): 37, 33 and 28 dB at 27 MHz;
 * - 100 to 300 MHz, its Table 3 of measurements made in Europe in 2006 and 2007 at 140 MHz: 12, 8 and 6 dB (the
 *   formula gives 4 to 5 dB more in towns);
 * - 300 to 600 MHz, the same table at 425 MHz: 6, 4 and 3 dB (the formula, beyond what it is valid for, would give
 *   less than nothing);
 * - above 600 MHz nothing: no figure was found for 868 MHz, and Ofcom's long watch found noise "negligible" above
 *   400 MHz outdoors (read at second hand). An assumption.
 */
export function outsideNoiseDb(frequencyMHz: number, place: NoisePlace): number {
  const index = NOISE_PLACES.indexOf(place);
  if (frequencyMHz < 100) return [67.2, 72.5, 76.8][index]! - 27.7 * Math.log10(frequencyMHz);
  if (frequencyMHz < 300) return [6, 8, 12][index]!;
  if (frequencyMHz < 600) return [3, 4, 6][index]!;
  return 0;
}

/**
 * How much the noise from outside raises a set's weakest usable signal, in dB: 10·log₁₀(1 + g·(f_a − 1) / f_rx), with
 * f_a the outside noise (`outsideNoiseDb`), g the aerial's gain and f_rx the set's own noise figure, all as ratios.
 * It is P.372's sum of noise factors, f = f_a + (f_c − 1) + …, for an aerial whose loss is at the reference
 * temperature: the noises are added as powers, not as dB, and outside noise no greater than thermal (f_a = 1) adds
 * nothing. A lossy aerial (a handheld's against the body, −9 dBi on 2 m) picks up that much less of the noise outside
 * as well as of the signal, so a handheld is nearly always limited by its own noise and a repeater's good aerial by
 * the noise round it. The whole of the aerial's figure is taken as loss here; whatever part of it is the pattern or
 * the polarisation would let more noise in, so this is the kinder reading.
 */
export function noiseRiseDb(frequencyMHz: number, place: NoisePlace, aerialDbi: number, noiseFigureDb: number): number {
  const outside = 10 ** (outsideNoiseDb(frequencyMHz, place) / 10) - 1;
  if (!(outside > 0)) return 0;
  return 10 * Math.log10(1 + (outside * 10 ** (aerialDbi / 10)) / 10 ** (noiseFigureDb / 10));
}

/** The noisier of two kinds of place. */
export function noisier(a: NoisePlace, b: NoisePlace): NoisePlace {
  return NOISE_PLACES.indexOf(a) >= NOISE_PLACES.indexOf(b) ? a : b;
}
