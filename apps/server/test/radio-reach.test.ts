/**
 * Where a named radio would still reach (`radio-reach.ts`): the losses against figures worked by hand, the fast walk
 * against a plain reading of ITU-R P.526-15 §4.5.1, and the reach as the range carries it.
 */
import {
  bullingtonLossDb,
  decodeReachLevels,
  EARTH_RADIUS_METERS,
  encodeReachLevels,
  freeSpaceLossDb,
  knifeEdgeLossDb,
  RANGE_BEARINGS,
  RANGE_RADIOS,
  RANGE_SHARE_WITHIN_METERS,
  type RangeGround,
  radioPathLossAlong,
  radioReachOf,
  rangeDistances,
  rangeFromGround,
  rangeGrid,
  reachGrid,
  reachLevelOf,
  typicalRangeMeters,
  viewshedOf,
} from "@outpost/shared";
import { describe, expect, it } from "vitest";

const K = 4 / 3;

/**
 * P.526-15 §4.5.1 as written, one station at a time over every point between: heights in metres, distances in km,
 * the Earth's curve as 500·Ce·di·(d−di). O(n²) along a profile, and plain enough to check by eye.
 */
function referenceLoss(input: {
  groundMeters: number;
  aerialMeters: number;
  stationMeters: number;
  distances: number[];
  heights: number[];
  frequencyMHz: number;
  earthFactor?: number;
}): number[] {
  const ce = 1 / (((input.earthFactor ?? K) * EARTH_RADIUS_METERS) / 1000);
  const lambda = 299.792458 / input.frequencyMHz;
  const hts = input.groundMeters + input.aerialMeters;
  const out: number[] = [];
  for (let j = 0; j < input.distances.length; j += 1) {
    if (Number.isNaN(input.heights[j]!)) break;
    const d = input.distances[j]! / 1000;
    const hrs = input.heights[j]! + input.stationMeters;
    let luc = 0;
    if (j > 0) {
      const di = (i: number) => input.distances[i]! / 1000;
      const lifted = (i: number) => input.heights[i]! + 500 * ce * di(i) * (d - di(i));
      let stim = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < j; i += 1) stim = Math.max(stim, (lifted(i) - hts) / di(i));
      const str = (hrs - hts) / d;
      if (stim < str) {
        let numax = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < j; i += 1) {
          const nu = (lifted(i) - (hts * (d - di(i)) + hrs * di(i)) / d) * Math.sqrt((0.002 * d) / (lambda * di(i) * (d - di(i))));
          numax = Math.max(numax, nu);
        }
        luc = knifeEdgeLossDb(numax);
      } else {
        let srim = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < j; i += 1) srim = Math.max(srim, (lifted(i) - hrs) / (d - di(i)));
        const db = (hrs - hts + srim * d) / (stim + srim);
        const nub = (hts + stim * db - (hts * (d - db) + hrs * db) / d) * Math.sqrt((0.002 * d) / (lambda * db * (d - db)));
        luc = knifeEdgeLossDb(nub);
      }
    }
    const lb = luc + (1 - Math.exp(-luc / 6)) * (10 + 0.02 * d);
    out.push(32.45 + 20 * Math.log10(input.frequencyMHz) + 20 * Math.log10(d) + lb);
  }
  return out;
}

/** A fixed sequence of numbers between 0 and 1, so the "random" ground is the same every run. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Rough ground: hills of several sizes and a scatter of sharp spikes, every sample on the range's own spacing. */
function roughProfile(seed: number, meters: number) {
  const random = seeded(seed);
  const distances = rangeDistances(meters);
  const phases = [random(), random(), random(), random()].map((value) => value * 6.28);
  const heights = distances.map(
    (d) =>
      200 +
      150 * Math.sin(d / 4100 + phases[0]!) +
      80 * Math.sin(d / 1300 + phases[1]!) +
      30 * Math.sin(d / 290 + phases[2]!) +
      (random() < 0.02 ? 120 * random() : 0) +
      10 * random(),
  );
  return { distances, heights, groundMeters: heights[0]! - 5 + 40 * random() };
}

describe("the losses, worked by hand", () => {
  it("gives the knife-edge loss of P.526 eq. 31", () => {
    expect(knifeEdgeLossDb(0)).toBeCloseTo(6.0, 1);
    expect(knifeEdgeLossDb(1)).toBeCloseTo(13.9, 1);
    expect(knifeEdgeLossDb(2.4)).toBeCloseTo(20.5, 1);
    expect(knifeEdgeLossDb(-0.78)).toBe(0);
    expect(knifeEdgeLossDb(-2)).toBe(0);
    // Just above the edge it starts from nothing, not from a step.
    expect(knifeEdgeLossDb(-0.7799)).toBeLessThan(0.01);
  });

  it("gives the free-space loss: 95.7 dB at 145 MHz over 10 km", () => {
    expect(freeSpaceLossDb(145, 10_000)).toBeCloseTo(95.7, 1);
    // Twice the distance, 6 dB more.
    expect(freeSpaceLossDb(145, 20_000) - freeSpaceLossDb(145, 10_000)).toBeCloseTo(6.02, 2);
  });

  it("adds no diffraction loss over a clear path high above flat ground", () => {
    const distances = rangeDistances(20_000);
    const loss = radioPathLossAlong({
      groundMeters: 0,
      aerialMeters: 1500,
      stationMeters: 1000,
      distances,
      heights: distances.map(() => 0),
      frequencyMHz: 145,
    });
    distances.forEach((d, i) => {
      expect(loss[i]).toBeCloseTo(freeSpaceLossDb(145, d), 9);
    });
  });

  it("behind a single sharp ridge gives the knife edge's loss for its ν, with the empirical term", () => {
    // Flat ground at 0 m (on a flat Earth, so the figures can be worked by hand), a 300 m spike at 5 km.
    const distances = rangeDistances(20_000);
    const ridge = distances.indexOf(5000);
    const heights = distances.map((_, i) => (i === ridge ? 300 : 0));
    const loss = radioPathLossAlong({
      groundMeters: 0,
      aerialMeters: 10,
      stationMeters: 2,
      distances,
      heights,
      frequencyMHz: 145,
      earthFactor: 1e9,
    });
    const at = distances.indexOf(15_000);
    // The ray from 10 m to 2 m at 15 km passes 5 km out at 10 − 8·5/15 = 7.33 m: the ridge stands 292.67 m above it.
    const lambda = 299.792458 / 145;
    const nu = (300 - (10 - (8 * 5) / 15)) * Math.sqrt((2 * 15_000) / (lambda * 5000 * 10_000));
    expect(nu).toBeCloseTo(4.99, 2);
    const edge = knifeEdgeLossDb(nu);
    expect(edge).toBeCloseTo(26.8, 1);
    const diffraction = loss[at]! - freeSpaceLossDb(145, 15_000);
    expect(diffraction).toBeCloseTo(edge + (1 - Math.exp(-edge / 6)) * (10 + 0.02 * 15), 6);
    expect(diffraction).toBeCloseTo(bullingtonLossDb(edge, 15_000), 6);
    // Within the empirical term: at least the knife edge, at most 10 + 0.02·d km more.
    expect(diffraction).toBeGreaterThanOrEqual(edge);
    expect(diffraction).toBeLessThanOrEqual(edge + 10.3);
  });

  it("never loses less when a ridge is raised", () => {
    const distances = rangeDistances(30_000);
    const ridge = distances.indexOf(8000);
    const behind = [distances.indexOf(12_000), distances.indexOf(20_000), distances.indexOf(30_000)];
    let before = behind.map(() => Number.NEGATIVE_INFINITY);
    for (let top = 0; top <= 600; top += 20) {
      const heights = distances.map(
        (d, i) => 50 + 20 * Math.sin(d / 900) + (Math.abs(i - ridge) <= 3 ? top * (1 - Math.abs(i - ridge) / 4) : 0),
      );
      const loss = radioPathLossAlong({ groundMeters: 60, aerialMeters: 5, stationMeters: 1.5, distances, heights, frequencyMHz: 433 });
      const now = behind.map((i) => loss[i]!);
      now.forEach((value, k) => {
        expect(value, `${top} m, sample ${behind[k]}`).toBeGreaterThanOrEqual(before[k]! - 1e-9);
      });
      before = now;
    }
  });

  it("grades the margin: strong at 20 dB, good at 10, weak at 0, none below", () => {
    expect(reachLevelOf(25)).toBe(3);
    expect(reachLevelOf(20)).toBe(3);
    expect(reachLevelOf(19.99)).toBe(2);
    expect(reachLevelOf(10)).toBe(2);
    expect(reachLevelOf(9.99)).toBe(1);
    expect(reachLevelOf(0)).toBe(1);
    expect(reachLevelOf(-0.01)).toBe(0);
  });

  it("reaches no further behind a ridge at a higher frequency, with the same budget", () => {
    const distances = rangeDistances(40_000);
    const heights = distances.map((d) => 100 + (d > 4000 && d < 5000 ? 250 : 0));
    const budget = { eirpDbm: 30, rxAerialDbi: 0, weakestDbm: -120 };
    const furthest = (frequencyMHz: number) => {
      const loss = radioPathLossAlong({ groundMeters: 100, aerialMeters: 2, stationMeters: 1.5, distances, heights, frequencyMHz });
      let last = 0;
      loss.forEach((value, i) => {
        if (budget.eirpDbm + budget.rxAerialDbi - value - budget.weakestDbm >= 0) last = distances[i]!;
      });
      return { last, loss };
    };
    const low = furthest(27);
    const high = furthest(868);
    expect(high.last).toBeLessThanOrEqual(low.last);
    // Behind the ridge the higher frequency loses more at every sample.
    distances.forEach((d, i) => {
      if (d > 5000) expect(high.loss[i]!).toBeGreaterThan(low.loss[i]!);
    });
  });

  it("ends a bearing at unknown ground", () => {
    const distances = rangeDistances(10_000);
    const heights = distances.map((d) => (d >= 3000 ? Number.NaN : 50));
    const loss = radioPathLossAlong({ groundMeters: 50, aerialMeters: 5, stationMeters: 1.5, distances, heights, frequencyMHz: 145 });
    distances.forEach((d, i) => {
      expect(Number.isNaN(loss[i]!), `${d} m`).toBe(d >= 3000);
    });
  });
});

describe("the fast walk against the plain method", () => {
  const radios = RANGE_RADIOS.map((radio) => radio.frequencyMHz);
  const agree = (input: Parameters<typeof referenceLoss>[0], label: string) => {
    const fast = radioPathLossAlong(input);
    const slow = referenceLoss(input);
    let worst = 0;
    slow.forEach((value, i) => {
      worst = Math.max(worst, Math.abs(fast[i]! - value));
    });
    expect(worst, label).toBeLessThan(0.1);
    return worst;
  };

  it("agrees on random rough ground, from low and high aerials, at every radio's frequency", () => {
    let worst = 0;
    for (let seed = 1; seed <= 12; seed += 1) {
      const { distances, heights, groundMeters } = roughProfile(seed, 25_000);
      for (const frequencyMHz of radios)
        for (const [aerialMeters, stationMeters] of [
          [1.5, 1.5],
          [10, 2],
          [300, 8],
        ] as const)
          worst = Math.max(
            worst,
            agree(
              { groundMeters, aerialMeters, stationMeters, distances, heights, frequencyMHz },
              `seed ${seed}, ${frequencyMHz} MHz, ${aerialMeters} m`,
            ),
          );
    }
    // Not just within 0.1 dB: the same sums in another order.
    expect(worst).toBeLessThan(1e-6);
  });

  it("agrees over flat ground, at sea level and on a plateau, past the horizon", () => {
    const distances = rangeDistances(50_000);
    for (const frequencyMHz of radios)
      for (const [ground, aerialMeters] of [
        [0, 10],
        [0, 1.5],
        [800, 30],
      ] as const)
        agree(
          { groundMeters: ground, aerialMeters, stationMeters: 1.5, distances, heights: distances.map(() => ground), frequencyMHz },
          `flat ${ground} m, ${frequencyMHz} MHz`,
        );
  });

  it("agrees over a single ridge, near and far, and with a summit for the aerial", () => {
    const distances = rangeDistances(40_000);
    for (const [from, to, top] of [
      [1500, 1600, 120],
      [6000, 7500, 300],
      [20_000, 20_500, 600],
    ] as const)
      for (const frequencyMHz of radios) {
        const heights = distances.map((d) => 100 + (d >= from && d <= to ? top : 0));
        agree(
          { groundMeters: 100, aerialMeters: 2, stationMeters: 1.5, distances, heights, frequencyMHz },
          `ridge at ${from} m, ${frequencyMHz} MHz`,
        );
      }
    // From a summit: slopes falling away, a valley, then hills.
    const summit = distances.map((d) => 900 - 0.08 * Math.min(d, 8000) + (d > 15_000 && d < 17_000 ? 500 : 0));
    for (const frequencyMHz of radios)
      agree(
        { groundMeters: 905, aerialMeters: 1.5, stationMeters: 1.5, distances, heights: summit, frequencyMHz },
        `summit, ${frequencyMHz} MHz`,
      );
  });
});

describe("the reach on every bearing", () => {
  /** Rough ground on a few bearings, as the range lays it out, with terrain running out half way along one. */
  function bearingsOf(count: number, meters: number) {
    const distances = Float64Array.from(rangeDistances(meters));
    const heights = new Float32Array(count * distances.length);
    for (let b = 0; b < count; b += 1) {
      const { heights: one } = roughProfile(100 + b, meters);
      heights.set(one, b * distances.length);
    }
    for (let i = 300; i < distances.length; i += 1) heights[2 * distances.length + i] = Number.NaN;
    return { distances, heights };
  }

  it("grades each sample from its loss, ends a bearing at unknown ground, and says the furthest and the shares", () => {
    const count = 6;
    const { distances, heights } = bearingsOf(count, 30_000);
    const radio = RANGE_RADIOS.find((entry) => entry.id === "uhf")!;
    const reach = radioReachOf({
      groundMeters: 230,
      aerialMeters: 10,
      stationMeters: 1.5,
      bearings: count,
      distances,
      heights,
      radio: "uhf",
    });
    const budget = radio.eirpDbm + radio.rxAerialDbi - radio.weakestDbm;
    for (let b = 0; b < count; b += 1) {
      const one = Array.from(heights.subarray(b * distances.length, (b + 1) * distances.length));
      const loss = radioPathLossAlong({
        groundMeters: 230,
        aerialMeters: 10,
        stationMeters: 1.5,
        distances,
        heights: one,
        frequencyMHz: radio.frequencyMHz,
      });
      let furthest = 0;
      for (let i = 0; i < distances.length; i += 1) {
        const level = Number.isNaN(loss[i]!) ? 0 : reachLevelOf(budget - loss[i]!);
        expect(reach.levels[b * distances.length + i], `bearing ${b}, ${distances[i]} m`).toBe(level);
        if (level > 0) furthest = distances[i]!;
      }
      expect(reach.furthestMeters[b]).toBe(furthest);
    }
    expect(reach.levels.subarray(2 * distances.length + 300, 3 * distances.length).every((level) => level === 0)).toBe(true);
    expect(reach.shares.map((share) => share.withinMeters)).toEqual([...RANGE_SHARE_WITHIN_METERS]);
    for (const share of reach.shares) {
      expect(share.share).not.toBeNull();
      expect(share.goodShare!).toBeLessThanOrEqual(share.share!);
    }
  });

  it("sends the levels as two bits a sample and reads them back", () => {
    const levels = Uint8Array.from({ length: 1001 }, (_, i) => (i * 7 + (i >> 3)) % 4);
    const text = encodeReachLevels(levels);
    expect(text.length).toBe(Math.ceil(Math.ceil(1001 / 4) / 3) * 4);
    expect(Array.from(decodeReachLevels(text, 1001))).toEqual(Array.from(levels));
    // The first sample is the lowest two bits of the first byte.
    expect(decodeReachLevels(encodeReachLevels([3, 0, 0, 0]), 4)).toEqual(Uint8Array.from([3, 0, 0, 0]));
    // 1, 2, 3, 0 is the byte 0b00111001 = 57: base64 "OQ==".
    expect(encodeReachLevels([1, 2, 3, 0])).toBe("OQ==");
  });

  it("leaves the line of sight as it was without a radio, and the same with one", () => {
    const { distances, heights } = bearingsOf(4, 20_000);
    const plain = viewshedOf({ groundMeters: 230, aerialMeters: 10, stationMeters: 1.5, bearings: 4, distances, heights });
    expect(plain).not.toHaveProperty("reach");
    const withRadio = viewshedOf({
      groundMeters: 230,
      aerialMeters: 10,
      stationMeters: 1.5,
      bearings: 4,
      distances,
      heights,
      radio: "vhf",
    });
    const { reach, ...sight } = withRadio;
    expect(sight).toEqual(plain);
    expect(reach!.levels).toHaveLength(4 * distances.length);
  });

  it("carries the reach on the range, read back by reachGrid, the line of sight unchanged; and none without terrain", () => {
    const distances = Float64Array.from(rangeDistances());
    const samples = distances.length;
    const heights = new Float32Array(RANGE_BEARINGS * samples);
    for (let b = 0; b < RANGE_BEARINGS; b += 1)
      for (let i = 0; i < samples; i += 1)
        heights[b * samples + i] = 100 + (b < 90 && distances[i]! > 3000 && distances[i]! < 3500 ? 400 : 0);
    const ground: RangeGround = { at: { lat: 53, lon: -4 }, groundMeters: 100, distances, heights, filled: samples, terrain: null };
    const plain = rangeFromGround(ground, ground.at, 10, 1.5);
    expect(plain.range).not.toHaveProperty("reach");
    expect(plain).not.toHaveProperty("levels");
    const shed = rangeFromGround(ground, ground.at, 10, 1.5, "vhf");
    const { reach, ...sight } = shed.range;
    expect(sight).toEqual(plain.range);
    expect(JSON.stringify(sight)).toBe(JSON.stringify(plain.range));
    expect(reach!.radio).toBe("vhf");
    expect(reach!.furthestMeters).toHaveLength(RANGE_BEARINGS);
    expect(reach!.typicalMeters).toBe(typicalRangeMeters(reach!.furthestMeters.map((furthestMeters) => ({ furthestMeters }))));
    const grid = reachGrid(shed.range)!;
    expect(grid.distances).toEqual(rangeGrid(shed.range).distances);
    for (const bearing of [0, 45, 300, 719])
      for (let index = 0; index < samples; index += 37) expect(grid.level(bearing, index)).toBe(shed.levels![bearing * samples + index]);
    // Over the flat ground it reaches past the line of sight's horizon; behind the ridge, less far than in the open.
    expect(reach!.furthestMeters[400]!).toBeGreaterThan(plain.range.bearings[400]!.furthestMeters);
    expect(reach!.furthestMeters[45]!).toBeLessThan(reach!.furthestMeters[400]!);
    expect(reachGrid(plain.range)).toBeNull();

    // Read only part of the way: the reach out to there, the same as the whole's.
    const part = rangeFromGround({ ...ground, filled: rangeDistances(25_000).length }, ground.at, 10, 1.5, "vhf");
    const partGrid = reachGrid(part.range)!;
    expect(partGrid.distances.length).toBe(rangeDistances(25_000).length);
    for (const bearing of [0, 45, 400])
      for (let index = 0; index < partGrid.distances.length; index += 11)
        expect(partGrid.level(bearing, index)).toBe(grid.level(bearing, index));

    const none = rangeFromGround(null, ground.at, 10, 1.5, "cb");
    expect(none.range.reach).toEqual({
      radio: "cb",
      levels: "",
      shares: RANGE_SHARE_WITHIN_METERS.map((withinMeters) => ({ withinMeters, share: null, goodShare: null })),
      furthestMeters: [],
      typicalMeters: null,
    });
  });
});
