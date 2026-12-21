/**
 * An estimated range as the server gives it, made from a rule for what is in sight, for the tests of what reads one.
 * Every figure is made up.
 */
import {
  encodeBits,
  encodeReachLevels,
  encodeReachMargins,
  RANGE_BANDS,
  RANGE_BEARINGS,
  RANGE_SHARE_WITHIN_METERS,
  type RangeRadioId,
  type RoutePoint,
  rangeDistances,
  reachLevelOf,
  reachMarginStep,
  type SightRange,
  type SightRangeReach,
  typicalRangeMeters,
} from "@outpost/shared";

/**
 * A rule for a radio's reach: the level at each place (0 none, 1 weak, 2 good, 3 strong), as an answer from before the
 * margins were given (no `margins`); or the margin at each place in dB, the levels and the margins both from it, as the
 * server gives them now.
 */
export type ReachRule =
  | { radio: RangeRadioId; level: (bearingDeg: number, meters: number) => 0 | 1 | 2 | 3; margin?: undefined }
  | { radio: RangeRadioId; margin: (bearingDeg: number, meters: number) => number; level?: undefined };

/**
 * By default the ground is in sight to 18 km all round, the smooth-Earth horizon for 10 m and 1.5 m. `unknownFrom` is
 * where terrain runs out on a bearing (partial only). With `reach`, the answer carries a radio's reach as the server
 * gives it, each sample at the level the rule says; with no terrain, the empty reach the server gives then.
 */
export function rangeFixture(
  coverage: SightRange["coverage"],
  {
    seen = (_bearing: number, meters: number) => meters <= 18_000,
    unknownFrom = () => 30_000,
    groundMeters = 100,
    reach,
  }: {
    seen?: (bearingDeg: number, meters: number) => boolean;
    unknownFrom?: (bearingDeg: number) => number;
    groundMeters?: number;
    reach?: ReachRule;
  } = {},
  at: RoutePoint = { lat: 57, lon: -3.4 },
  heights: { aerialMeters: number; stationMeters: number } = { aerialMeters: 10, stationMeters: 1.5 },
): SightRange {
  const base = {
    at,
    ...heights,
    maxMeters: 100_000,
    bands: RANGE_BANDS.map((band) => ({ ...band })),
    horizonMeters: 18_085,
  };
  if (coverage === "none")
    return {
      ...base,
      coverage,
      groundMeters: null,
      bearingCount: 0,
      seen: "",
      shares: RANGE_SHARE_WITHIN_METERS.map((withinMeters) => ({ withinMeters, share: null })),
      bearings: [],
      typicalMeters: null,
      hiddenShare: null,
      terrain: null,
      ...(reach
        ? {
            reach: {
              radio: reach.radio,
              levels: "",
              shares: RANGE_SHARE_WITHIN_METERS.map((withinMeters) => ({ withinMeters, share: null, goodShare: null })),
              furthestMeters: [],
              typicalMeters: null,
            },
          }
        : {}),
    };
  const distances = rangeDistances();
  const bits = new Uint8Array(Math.ceil((RANGE_BEARINGS * distances.length) / 8));
  const levels = new Uint8Array(RANGE_BEARINGS * distances.length);
  const margins = new Uint8Array(RANGE_BEARINGS * distances.length);
  const reachFurthest: number[] = [];
  const within = RANGE_SHARE_WITHIN_METERS.map((meters) => ({ meters, seen: 0, known: 0, weak: 0, good: 0 }));
  const bearings = Array.from({ length: RANGE_BEARINGS }, (_, b) => {
    const bearingDeg = (b * 360) / RANGE_BEARINGS;
    const end = coverage === "partial" ? unknownFrom(bearingDeg) : Number.POSITIVE_INFINITY;
    let furthest = 0;
    let lastKnown = 0;
    let reachedTo = 0;
    distances.forEach((d, i) => {
      if (d >= end) return;
      lastKnown = d;
      const inSight = seen(bearingDeg, d);
      const margin = reach?.margin ? reach.margin(bearingDeg, d) : Number.NaN;
      const level = reach?.margin ? reachLevelOf(margin) : reach ? reach.level(bearingDeg, d) : 0;
      levels[b * distances.length + i] = level;
      margins[b * distances.length + i] = reachMarginStep(margin);
      if (level > 0) reachedTo = d;
      const weight = d * ((distances[i + 1] ?? d) - (distances[i - 1] ?? 0));
      for (const share of within) {
        if (d > share.meters) continue;
        share.known += weight;
        if (inSight) share.seen += weight;
        if (level >= 1) share.weak += weight;
        if (level >= 2) share.good += weight;
      }
      if (!inSight) return;
      const bit = b * distances.length + i;
      bits[bit >> 3]! |= 1 << (bit & 7);
      furthest = d;
    });
    reachFurthest.push(reachedTo);
    return {
      bearingDeg,
      furthestMeters: furthest,
      limit: furthest === lastKnown && end <= 100_000 ? ("terrain" as const) : ("sight" as const),
      unknownFromMeters: end <= 100_000 ? end : null,
    };
  });
  const reachAnswer: SightRangeReach | null = reach
    ? {
        radio: reach.radio,
        // As a server that reads the surroundings from its map says: the map's own, at 9 places in 10.
        clutter: "map",
        places: 0.9,
        levels: encodeReachLevels(levels),
        ...(reach.margin ? { margins: encodeReachMargins(margins), marginStepDb: 3 as const } : {}),
        shares: within.map((share) => ({
          withinMeters: share.meters,
          share: share.known > 0 ? share.weak / share.known : null,
          goodShare: share.known > 0 ? share.good / share.known : null,
        })),
        furthestMeters: reachFurthest,
        typicalMeters: typicalRangeMeters(reachFurthest.map((furthestMeters) => ({ furthestMeters }))),
      }
    : null;
  return {
    ...base,
    coverage,
    groundMeters,
    bearingCount: RANGE_BEARINGS,
    seen: encodeBits(bits),
    shares: within.map((share) => ({ withinMeters: share.meters, share: share.known > 0 ? share.seen / share.known : null })),
    bearings,
    typicalMeters: typicalRangeMeters(bearings),
    hiddenShare: 0,
    terrain: { finestCellMeters: 41, coarsestCellMeters: 171, installedMaxZoom: 12 },
    ...(reachAnswer ? { reach: reachAnswer } : {}),
  };
}
