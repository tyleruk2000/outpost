/**
 * Where a named radio would still reach from an aerial, graded by strength: a parallel answer to the estimated range's
 * strict line of sight (`viewshed.ts`), worked out over the same ground samples on the same 720 bearings.
 *
 * Line of sight is too strict for radio: a signal bends over a ridge and is still heard behind it, weaker, and how much
 * weaker depends on the frequency. So for every sample the path loss from the aerial to a station there is the
 * free-space loss plus the diffraction loss of the ground between them, by the Bullington method of ITU-R P.526-15
 * §4.5.1 (its own part only, with its empirical term; not the spherical-Earth correction of §4.5.4), over an Earth of
 * 4/3 its radius as the viewshed uses. The power the radio puts out, the gain of the aerial at the far end and the
 * weakest signal it can use then give a margin, and the margin a strength: strong, good, weak or none.
 *
 * It is an estimate from a terrain model and nothing more. No trees, buildings or other clutter, no reflection off
 * water or ground, no weather, no fading, no aerial pattern, no noise beyond what each radio's weakest usable signal
 * allows for. Treat the strengths as a guide to where to try, not a promise.
 *
 * How it is fast enough. Seen in "flattened" coordinates, where every height is lowered by d² / (2·k·R), the Earth's
 * curve drops out and Bullington's construction is plain geometry with straight lines. Walking outward along a bearing:
 * the slope from the aerial to its horizon is the running maximum the viewshed keeps; the slope from a station back to
 * its horizon is a tangent to the upper convex hull of the ground nearer in, which is kept as the walk goes and searched
 * in O(log n). Within line of sight the loss is set by the point closest to the ray in units of the Fresnel zone, which
 * is not always on the hull, so the ground is kept in blocks with the highest point of each, and a block is passed over
 * whenever its highest point could not come closer than the closest point found so far, nor within the -0.78 the
 * knife-edge loss starts at. The tests hold this to a plain O(n²) reading of the method.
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

// ── The losses ──────────────────────────────────────────────────────────────

const SPEED_OF_LIGHT = 299_792_458;
/** Below this the knife-edge loss is taken as nothing (P.526 eq. 31). */
const NU_EDGE = -0.78;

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

/** Ground kept this many samples to a block, with the highest of each, for passing over ground far below the ray. */
const BLOCK = 16;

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
  // The flattened ground so far, relative to the aerial; the upper hull of it; the highest of each block.
  const z = new Float64Array(n);
  const hull = new Int32Array(n);
  const blockTop = new Float64Array(Math.ceil(n / BLOCK));

  /**
   * Within line of sight, the smallest of h²·(2D/λ)/(x·(D−x)) over the ground from `from` to `to`, h being each point's
   * height above the ray (never above it here): ν² for the point closest to the ray in Fresnel terms.
   */
  function closest(from: number, to: number, s: number, D: number, scale: number, best: number): number {
    for (let i = from; i < to; i += 1) {
      const h = z[i]! - s * d[i]!;
      // Only rounding puts ground on or above a ray that clears it: it touches.
      if (h >= 0) return 0;
      const x = d[i]!;
      const q = h * h * scale;
      const across = x * (D - x);
      if (q < best * across) best = q / across;
    }
    return best;
  }

  /**
   * Walks one bearing: the heights from `offset` in `heights`, the aerial `eye` metres above sea level and the station
   * `station` metres above the ground. Writes the loss in dB at each sample to `out` and returns how many samples are
   * known: unknown ground ends the walk, as it does for the viewshed.
   */
  return function walk(heights: ArrayLike<number>, offset: number, eye: number, station: number, out: Float64Array): number {
    let hullSize = 0;
    // The steepest slope from the aerial up to any ground so far: the aerial's horizon, as the viewshed keeps it.
    let steepest = Number.NEGATIVE_INFINITY;
    let lastBlock = 0;
    for (let j = 0; j < n; j += 1) {
      const ground = heights[offset + j]!;
      if (Number.isNaN(ground)) return j;
      const D = d[j]!;
      const zj = ground - drop[j]! - eye;
      const Z = zj + station;
      const s = Z / D;
      const scale = (2 * D) / lambda;
      let edge = 0;
      if (j > 0) {
        if (steepest <= s) {
          // In line of sight: the knife edge is the point closest to the ray in Fresnel terms (P.526 eq. 21).
          let best = NU_EDGE * NU_EDGE;
          const full = (j / BLOCK) | 0;
          // The partial block nearest the station first, then the block that held the closest point last time.
          best = closest(full * BLOCK, j, s, D, scale, best);
          const first = lastBlock;
          for (let step = -1; step < full && best > 0; step += 1) {
            const k = step === -1 ? first : step;
            if (k >= full || (step >= 0 && k === first)) continue;
            const lo = k * BLOCK;
            const hi = lo + BLOCK - 1;
            // No point of the block stands higher above the ray than this: its highest, or the aerial's horizon.
            let top = blockTop[k]! - s * (s >= 0 ? d[lo]! : d[hi]!);
            const horizon = (steepest - s) * d[lo]!;
            if (horizon < top) top = horizon;
            if (top < 0) {
              // Nearest the middle of the path, where the Fresnel zone is widest and a point counts for least.
              const x = Math.max(d[lo]!, Math.min(D / 2, d[hi]!));
              if (top * top * scale >= best * x * (D - x)) continue;
            }
            const before = best;
            best = closest(lo, hi + 1, s, D, scale, best);
            if (best < before) lastBlock = k;
          }
          edge = knifeEdgeLossDb(-Math.sqrt(best));
        } else {
          // Beyond the horizon: the station's own horizon is its tangent to the upper hull of the ground nearer in.
          let lo = 0;
          let hi = hullSize - 1;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            const p = hull[mid]!;
            const q = hull[mid + 1]!;
            if ((d[q]! - d[p]!) * (Z - z[p]!) - (z[q]! - z[p]!) * (D - d[p]!) >= 0) hi = mid;
            else lo = mid + 1;
          }
          const t = hull[lo]!;
          const back = (z[t]! - Z) / (D - d[t]!);
          // Bullington's point, where the two horizons cross (P.526 eqs. 24 and 25).
          let at = (Z + back * D) / (steepest + back);
          if (!(at > 0)) at = d[0]! / 2;
          if (at >= D) at = D - d[0]! / 2;
          edge = knifeEdgeLossDb((steepest - s) * at * Math.sqrt(scale / (at * (D - at))));
        }
      }
      out[j] = free[j]! + bullingtonLossDb(edge, D);

      z[j] = zj;
      if (zj / D > steepest) steepest = zj / D;
      while (hullSize >= 2) {
        const p = hull[hullSize - 2]!;
        const q = hull[hullSize - 1]!;
        if ((d[q]! - d[p]!) * (zj - z[p]!) - (z[q]! - z[p]!) * (D - d[p]!) >= 0) hullSize -= 1;
        else break;
      }
      hull[hullSize++] = j;
      const k = (j / BLOCK) | 0;
      if (j % BLOCK === 0 || zj > blockTop[k]!) blockTop[k] = zj;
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

/** The path loss in dB from the aerial to a station at every sample along one profile; NaN from the first unknown ground. */
export function radioPathLossAlong(input: RadioPathProfile): Float64Array {
  const walk = createLossWalker(input.distances, input.frequencyMHz, input.earthFactor ?? RADIO_EARTH_FACTOR);
  const out = new Float64Array(input.distances.length).fill(Number.NaN);
  walk(input.heights, 0, input.groundMeters + input.aerialMeters, input.stationMeters, out);
  return out;
}

// ── Over every bearing ──────────────────────────────────────────────────────

/** The reach over every bearing, as worked out: the levels one byte a sample, and what is said of them. */
export interface RadioReachOf {
  /** The level at every sample of every bearing (0 to 3), bearing by bearing; 0 where the ground is not known. */
  levels: Uint8Array;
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
  earthFactor?: number;
}): RadioReachOf {
  const { distances, heights, bearings: count } = input;
  const radio = typeof input.radio === "string" ? rangeRadio(input.radio) : input.radio;
  const samples = distances.length;
  const walk = createLossWalker(distances, radio.frequencyMHz, input.earthFactor ?? RADIO_EARTH_FACTOR);
  const budget = radio.eirpDbm + radio.rxAerialDbi - radio.weakestDbm;
  const weight = new Float64Array(samples);
  for (let i = 0; i < samples; i += 1) {
    const d = distances[i]!;
    // As the viewshed weighs it: the ground a sample stands for, a ring's area.
    weight[i] = d * ((distances[i + 1] ?? d) - (distances[i - 1] ?? 0));
  }
  const within = RANGE_SHARE_WITHIN_METERS.map((meters) => ({ meters, weak: 0, good: 0, known: 0 }));
  const levels = new Uint8Array(count * samples);
  const loss = new Float64Array(samples);
  const furthestMeters: number[] = [];
  const eye = input.groundMeters + input.aerialMeters;
  for (let b = 0; b < count; b += 1) {
    const offset = b * samples;
    const known = walk(heights, offset, eye, input.stationMeters, loss);
    let furthest = -1;
    for (let i = 0; i < known; i += 1) {
      const level = reachLevelOf(budget - loss[i]!);
      levels[offset + i] = level;
      if (level > 0) furthest = i;
      const d = distances[i]!;
      const w = weight[i]!;
      for (const share of within) {
        if (d > share.meters) continue;
        share.known += w;
        if (level >= 1) share.weak += w;
        if (level >= 2) share.good += w;
      }
    }
    furthestMeters.push(furthest === -1 ? 0 : distances[furthest]!);
  }
  return {
    levels,
    furthestMeters,
    shares: within.map((share) => ({
      withinMeters: share.meters,
      share: share.known > 0 ? round(share.weak / share.known, 3) : null,
      goodShare: share.known > 0 ? round(share.good / share.known, 3) : null,
    })),
  };
}

/** The reach as `SightRange.reach` carries it. */
export function sightRangeReach(radio: RangeRadioId, reach: RadioReachOf | null): SightRangeReach {
  if (!reach)
    return {
      radio,
      levels: "",
      shares: RANGE_SHARE_WITHIN_METERS.map((withinMeters) => ({ withinMeters, share: null, goodShare: null })),
      furthestMeters: [],
      typicalMeters: null,
    };
  return {
    radio,
    levels: encodeReachLevels(reach.levels),
    shares: reach.shares,
    furthestMeters: reach.furthestMeters,
    typicalMeters: typicalRangeMeters(reach.furthestMeters.map((furthestMeters) => ({ furthestMeters }))),
  };
}

/**
 * `SightRange.reach`: where the radio named would still reach, for a station of the same kind at the station height,
 * graded by strength. Given only when a radio is asked for.
 */
export interface SightRangeReach {
  radio: RangeRadioId;
  /**
   * The level at every sample of every bearing (`REACH_LEVELS`: 0 none, 1 weak, 2 good, 3 strong), two bits a sample in
   * base64 (`reachGrid` reads them): bearing `b`, sample `i` is bit pair `b × samples + i`, the lowest bits of each
   * byte first. Ground not known, and everything beyond it on a bearing, is 0.
   */
  levels: string;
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

/** A range's reach made ready to read: the level of the sample `index` out along bearing `bearing` (by number). */
export interface ReachGrid {
  radio: RangeRadioId;
  bearingCount: number;
  distances: number[];
  level(bearing: number, index: number): 0 | 1 | 2 | 3;
}

/** Reads `SightRange.reach`, as `rangeGrid` reads `seen`; null when the range has no reach. */
export function reachGrid(range: Pick<SightRange, "reach" | "bearingCount" | "bands" | "maxMeters">): ReachGrid | null {
  if (!range.reach) return null;
  const distances = rangeDistances(range.maxMeters, range.bands);
  const count = distances.length;
  const levels = decodeReachLevels(range.reach.levels, range.bearingCount * count);
  return {
    radio: range.reach.radio,
    bearingCount: range.bearingCount,
    distances,
    level(bearing, index) {
      if (index < 0 || index >= count || range.bearingCount === 0) return 0;
      const b = ((bearing % range.bearingCount) + range.bearingCount) % range.bearingCount;
      return levels[b * count + index]! as 0 | 1 | 2 | 3;
    },
  };
}
