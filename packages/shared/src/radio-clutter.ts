/**
 * What stands on the ground a radio's reach is worked out over (`radio-reach.ts`): buildings and trees, which the
 * terrain alone knows nothing of. Kept apart from the losses so that every figure taken from a Recommendation is in one
 * place with its source, and so that the server (reading the installed map) and a phone (with none) share them.
 *
 * Three things follow from the surroundings, each from a published source:
 *
 * 1. Along the path, ITU-R P.1812-8 §3.2.1, read plainly: a representative clutter height by category (its Table 2)
 *    is added to the ground at every point between the two aerials (eq. 1d), so that the signal has to pass over the
 *    roofs and the trees, and both aerials stay at their own heights on the bare ground (g₁ = h₁, gₙ = hₙ). The
 *    Recommendation says of bare terrain that "the diffraction loss will be under-estimated in cluttered
 *    environments". An aerial among buildings is so given the loss of getting over the nearest of them, which the
 *    profile puts `CLUTTER_NEAR_METERS` away.
 * 2. How much the signal differs from place to place (`placeMarginDb`).
 * 3. How much noise there is to hear it over (`outsideNoiseDb`).
 *
 * What was tried first and given up (21 December 2026): taking an aerial below its clutter up to the clutter's height
 * and adding ITU-R P.2108-2 §3.1's loss from there down to it. That agreed with measurements between handhelds at
 * 1 km (ITU-R P.1411-13 §4.3.1) but lost too little with distance: the raised aerials stood high over the smooth
 * Earth, so the loss rose as 20 log d where plane earth and every measurement rise as about 40 log d, and it came out
 * up to 17 dB below Okumura-Hata from a 30 m mast across 20 km of town. With the aerials at their own heights the
 * slope is right; the price is that it is cautious between two handhelds in a suburb (the tests and the guide give
 * the figures). Caution is the better error for a reach someone may rely on.
 *
 * None of it is a survey. A category is a guess at a height from a map's label; the clutter "is not necessarily
 * physical" (P.1812-8), and a signal goes round buildings and down streets as well as over them.
 */

/** The kinds of ground cover told apart, by code: what one byte a sample holds. */
export const CLUTTER_KINDS = ["open", "suburban", "urban", "trees"] as const;
export type ClutterKind = (typeof CLUTTER_KINDS)[number];
export const CLUTTER_OPEN = 0;
export const CLUTTER_SUBURBAN = 1;
export const CLUTTER_URBAN = 2;
export const CLUTTER_TREES = 3;

/**
 * The representative height of each kind in metres: ITU-R P.1812-8 Table 2. Open ground and water are 0; suburban 10; "urban/trees/forest" 15. Its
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
 * OpenStreetMap's landuse, leisure, natural and amenity tags) as a kind of clutter, with why. A kind not here is one
 * of two things:
 * - fields and wild ground (`LANDUSE_OPEN`): open, and mapped beside the houses and woods, not over them, so they
 *   are drawn under everything here and cut nothing out. P.1812-8 says small heights "rather than zero, might be
 *   appropriate" for such ground; none is added.
 * - a designation that says who owns or protects the ground and not what stands on it (`nature_reserve`,
 *   `national_park`, `military`, `protected_area`, `zoo`, and the map's `other`), which lies over woods and villages
 *   alike: not read, so the ground is whatever else is drawn there, and where nothing is, ground the map says
 *   nothing about (`CLUTTER_HEMMED_METERS` says what becomes of that).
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
  // Trees: "urban/trees/forest", 15 m.
  wood: "trees",
  forest: "trees",
};

/**
 * Kinds of the `landuse` layer that say nothing stands on the ground, drawn under everything in `LANDUSE_CLUTTER`:
 * fields and wild ground. With the cut-outs above and the map's water (every polygon of its `water` layer: a wide
 * river has no land use, and must stay open) they are the ground the map says is open, as against ground it says
 * nothing about (`CLUTTER_HEMMED_METERS`). An orchard or a vineyard is taken as open, as it was.
 */
export const LANDUSE_OPEN: readonly string[] = [
  "farmland",
  "meadow",
  "grassland",
  "scrub",
  "heath",
  "wetland",
  "beach",
  "sand",
  "bare_rock",
  "glacier",
  "orchard",
  "vineyard",
  "pier",
  "platform",
  "taxiway",
];

/**
 * Ground the map says nothing about. Much of a town has no land use on the map: the roads between the houses never
 * have, and where every building is drawn the block they stand in often has none (measured on the map of a dense
 * inner city, 21 December 2026: a quarter to a third of the ground within 6 km at zoom 12, and over half at zoom 10,
 * which leaves the smaller polygons out). Taken as open, as it was at first, the point itself, in a street of houses,
 * came out in the open, and so did half the ground round it.
 *
 * It is now taken as houses (P.1812's suburban, 10 m) in three cases, and as open in every other:
 * (a) where the map's coarse `landcover` layer (in its low zooms only; Protomaps takes it from satellite land cover)
 *     has the ground inside an `urban_area`. Those are few, large and roughly drawn: five in a tile 300 km across,
 *     the smallest 31 km², with 95 points between them. Only the biggest towns have one.
 * (b) where at least `CLUTTER_HEMMED_SHARE` of the ground within `CLUTTER_HEMMED_METERS` is drawn as houses, shops
 *     or works: the roads inside a town or village, and a gap among its houses up to about 150 m across. Half,
 *     because ground just outside a straight edge of a village has just under half of its surroundings built on, and
 *     stays open: a village does not grow into unmapped fields beside it (over 320 km² of villages and country on the
 *     map measured, it added 3% to the houses the map draws). The price is that the last 100 m of a street running
 *     out of a town stays open, and so does the middle of any unlabelled gap wider than about 200 m: a whole block
 *     with no land use is not filled in by this. Tried on the same map (zoom 12) against closing gaps of 100 to
 *     300 m and against shares of a third and two fifths within 150 and 250 m: the closings fill streets and
 *     nothing wider, the lower shares spread a town's edge by a cell or two into the nooks of its outline, and all
 *     of them, this one included, settle only a third to three quarters of the unlabelled ground in the inner city,
 *     which is why (a) is needed. Woods do not count towards the half, and nothing is ever filled in as woods.
 * (c) where at least `CLUTTER_BUILDINGS_SHARE` of the ground within the same 150 m is under the map's buildings (its
 *     `buildings` layer, whatever the land use there). (a) and (b) both miss a small town of which only the buildings
 *     are mapped: it has no `urban_area`, and with no land use there is nothing for (b) to count (24 December 2026).
 *     The map Outpost installs carries buildings in its tiles of zoom 11 and finer, the smaller left out and those
 *     close together merged into one shape below zoom 15 (as the Protomaps basemap's layers are built; on an installed
 *     map of Great Britain a city centre's tiles had a `buildings` layer at zoom 11, 12 and 13 and none at 10), so they reach the ground read to 25 km and not beyond; a map downloaded to zoom 10 has
 *     none. A third, because a band of buildings crossing the circle is under a third
 *     of it up to about 75 m wide (2w / πr): houses on both sides of a country road, merged across it, stay open, as
 *     does a farmyard (about a tenth); a terraced town drawn that way is about half under buildings. Evidence of both
 *     kinds adds up, a cell under a building counting as one and a half of houses by land use, so that a block with
 *     only its buildings drawn in a town of land use is filled too. The price is that up to 100 m at the edge of a
 *     town of buildings alone stays open (most at its corners), where the fields round it make up too much of the
 *     150 m.
 * Ground the map says is open (`LANDUSE_OPEN`, a park, water) is never filled in, whatever is round it.
 *
 * All are judgements, not readings: the map does not say what stands on ground it has not labelled. Inside an
 * `urban_area` an unlabelled car park, a wharf or a piece of waste ground is taken as houses; a town centre whose
 * shops have no land use is taken as houses of 10 m and not a town's 15 m (nothing in P.1812-8 says how much of the
 * ground a town's buildings cover, so their share is not used to tell the two apart); and a town of buildings alone is
 * open beyond 25 km, where the map's tiles of zoom 10 have no buildings. The `landcover` layer's `forest` was looked
 * at for woods the land use lacks and is not used: on the map measured it lies over 40 to 60% of all the ground, a
 * fifth of that houses by the map's own land use and only a fifth woods.
 */
export const CLUTTER_HEMMED_METERS = 150;
export const CLUTTER_HEMMED_SHARE = 0.5;
export const CLUTTER_BUILDINGS_SHARE = 1 / 3;

/** Names the rules above: part of what a kept answer is kept under, so change it whenever they change. */
export const CLUTTER_RULES = "3";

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

// ── How near an aerial the clutter comes ────────────────────────────────────

/**
 * The nearest clutter to an aerial, in metres: none is put on the profile nearer either aerial than this, and an
 * aerial that stands in clutter has some at just this distance whatever the spacing of the samples (`radio-reach.ts`).
 *
 * A calibrated figure, not one a Recommendation gives. P.1812-8 §3.2.1 puts the clutter on every point of the profile
 * but the two ends and asks for a spacing "no less than the order of 30 m", so the nearest clutter is one step of the
 * profile away: how far that is, is the profile's choice, and the loss over a 10 or 15 m roof seen from 1.5 m depends
 * on it by several dB. 50 m is this range's own spacing from 2 to 25 km. 27 m (P.2108-2's street width) and 50 m were
 * both tried against Okumura-Hata and P.1411-13 on flat ground (22 December 2026): 27 m loses 5.4 dB more between two
 * handhelds among buildings (+6.8 to +24.3 dB against P.1411 where 50 m is +1.4 to +18.9 dB) and 3 to 5 dB more from a
 * 30 m mast, up to +15 dB against Hata from a 200 m one where 50 m is within 12.1 dB; 50 m is the nearer over all the
 * cases. `radio-reach-validation.test.ts` holds the model to its figures at 50 m.
 */
export const CLUTTER_NEAR_METERS = 50;

// ── From place to place ─────────────────────────────────────────────────────

/** The share of places the shaded reach is worked out for: the signal is at least what is shown at 9 places in 10. */
export const REACH_PLACES = 0.9;
/** The standard normal deviate for `REACH_PLACES`: 90% of places are within 1.2816 σ of the median, on the low side. */
export const REACH_PLACES_SIGMAS = 1.2816;

/**
 * How much the signal differs from one place to another within the square a prediction is made for, as a standard
 * deviation in dB (log-normal): (0.024·f + 0.52)·w^0.28 with f in GHz and w = 100 m, ITU-R P.1812-8 eq. (64), about
 * 1.9 dB; 100 m is about how far apart the ground is read. It is the Recommendation's own figure for its own method,
 * "outdoors" and for a terminal below the clutter, and is used for every path.
 *
 * Its eq. (65) makes the spread less for a terminal above the clutter (none from 10 m over it); that is not applied,
 * the cautious reading, and under 2.5 dB either way. ITU-R P.1411-13's 7 dB (§4.3.1, the spread of measurements
 * between low terminals about one formula for a whole town) was used with the first clutter method; it is not used
 * now, since much of that spread is what a profile with the map's own clutter on it accounts for path by path, and
 * the plain reading is already above those measurements' median (`radio-reach-validation.test.ts`).
 * It does not count the quick fading within a few steps (multipath); see `RANGE_RADIOS` for how that is spoken of.
 */
export function placeSigmaDb(frequencyMHz: number): number {
  return (0.024 * (frequencyMHz / 1000) + 0.52) * 100 ** 0.28;
}

/** The dB taken off so that the reach holds at `REACH_PLACES` of places and not half of them. */
export function placeMarginDb(frequencyMHz: number): number {
  return REACH_PLACES_SIGMAS * placeSigmaDb(frequencyMHz);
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
 * the noise round it. The whole of a figure below 0 dBi is taken as loss here; whatever part of it is the pattern or
 * the polarisation would let more noise in, so this is the kinder reading. A gain above 0 dBi is directivity, not
 * more of the noise: P.372's f_a is what a lossless aerial hears of noise from all round, which an aerial that favours
 * some directions hears no more of (outpost-4re0). So g is never taken above 1.
 */
export function noiseRiseDb(frequencyMHz: number, place: NoisePlace, aerialDbi: number, noiseFigureDb: number): number {
  const outside = 10 ** (outsideNoiseDb(frequencyMHz, place) / 10) - 1;
  if (!(outside > 0)) return 0;
  return 10 * Math.log10(1 + (outside * 10 ** (Math.min(aerialDbi, 0) / 10)) / 10 ** (noiseFigureDb / 10));
}

/** The noisier of two kinds of place. */
export function noisier(a: NoisePlace, b: NoisePlace): NoisePlace {
  return NOISE_PLACES.indexOf(a) >= NOISE_PLACES.indexOf(b) ? a : b;
}
