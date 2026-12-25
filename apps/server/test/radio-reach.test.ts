/**
 * Where a named radio would still reach (`radio-reach.ts`): the losses against figures worked by hand, the fast walk
 * against a plain reading of ITU-R P.526-15 §4.5.4 (delta-Bullington), and the reach as the range carries it.
 */
import {
  bullingtonLossDb,
  CLUTTER_NEAR_METERS,
  CLUTTER_OPEN,
  CLUTTER_SUBURBAN,
  decodeReachLevels,
  decodeReachMargins,
  EARTH_RADIUS_METERS,
  type ElevationSampler,
  encodeReachLevels,
  encodeReachMargins,
  freeSpaceLossDb,
  isReachFarEnd,
  isReachSurroundings,
  knifeEdgeLossDb,
  noiseRiseDb,
  RANGE_BEARINGS,
  RANGE_RADIOS,
  RANGE_SHARE_WITHIN_METERS,
  type RangeGround,
  REACH_MARGIN_STEP_DB,
  REACH_MARGINS_DB,
  REPEATER_END,
  radioPathLossAlong,
  radioPathLossPartsAlong,
  radioReachOf,
  rangeDistances,
  rangeFromGround,
  rangeGrid,
  reachBudgetDb,
  reachBudgets,
  reachGrid,
  reachLevelOf,
  reachMarginDb,
  reachMarginStep,
  readRangeGround,
  repeaterReachRadio,
  smoothEarthLossDb,
  typicalRangeMeters,
  viewshedOf,
} from "@outpost/shared";
import { describe, expect, it } from "vitest";

const K = 4 / 3;

/**
 * Bullington (P.526-15 §4.5.1) as written, for one station over every point between: heights in metres, distances in
 * km, the Earth's curve as 500·Ce·di·(d−di), the empirical term included.
 */
function referenceBullington(hts: number, hrs: number, di: number[], hi: number[], d: number, ce: number, lambda: number): number {
  let luc = 0;
  if (di.length > 0) {
    const lifted = (i: number) => hi[i]! + 500 * ce * di[i]! * (d - di[i]!);
    let stim = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < di.length; i += 1) stim = Math.max(stim, (lifted(i) - hts) / di[i]!);
    const str = (hrs - hts) / d;
    // P.526 says strictly less; a ray that just grazes is taken as in sight, as the viewshed takes it, since the
    // horizons would then meet nowhere (0/0).
    if (stim <= str) {
      let numax = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < di.length; i += 1) {
        const nu = (lifted(i) - (hts * (d - di[i]!) + hrs * di[i]!) / d) * Math.sqrt((0.002 * d) / (lambda * di[i]! * (d - di[i]!)));
        numax = Math.max(numax, nu);
      }
      luc = knifeEdgeLossDb(numax);
    } else {
      let srim = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < di.length; i += 1) srim = Math.max(srim, (lifted(i) - hrs) / (d - di[i]!));
      const db = (hrs - hts + srim * d) / (stim + srim);
      const nub = (hts + stim * db - (hts * (d - db) + hrs * db) / d) * Math.sqrt((0.002 * d) / (lambda * db * (d - db)));
      luc = knifeEdgeLossDb(nub);
    }
  }
  return luc + (1 - Math.exp(-luc / 6)) * (10 + 0.02 * d);
}

/** P.452-17 §4.2.2.1, the first term over average ground, vertical polarisation: a and d in km, h in m, f in GHz. */
function referenceFirstTerm(a: number, d: number, hte: number, hre: number, f: number): number {
  const kh = 0.036 * (a * f) ** (-1 / 3) * ((22 - 1) ** 2 + ((18 * 0.003) / f) ** 2) ** -0.25;
  const k = kh * (22 ** 2 + ((18 * 0.003) / f) ** 2) ** 0.5;
  const beta = (1 + 1.6 * k ** 2 + 0.67 * k ** 4) / (1 + 4.5 * k ** 2 + 1.53 * k ** 4);
  const x = 21.88 * beta * (f / a ** 2) ** (1 / 3) * d;
  const fx = x >= 1.6 ? 11 + 10 * Math.log10(x) - 17.6 * x : -20 * Math.log10(x) - 5.6488 * x ** 1.425;
  const g = (h: number) => {
    const y = 0.9575 * beta * (f ** 2 / a) ** (1 / 3) * h;
    const b = beta * y;
    const value = b > 2 ? 17.6 * (b - 1.1) ** 0.5 - 5 * Math.log10(b - 1.1) - 8 : 20 * Math.log10(b + 0.1 * b ** 3);
    return Math.max(value, 2 + 20 * Math.log10(k));
  };
  return -fx - g(hte) - g(hre);
}

/** P.452-17 §4.2.2, the spherical-Earth loss, in its own units. */
function referenceSphere(d: number, hte: number, hre: number, f: number, ae: number, lambda: number): number {
  const dlos = Math.sqrt(2 * ae) * (Math.sqrt(0.001 * hte) + Math.sqrt(0.001 * hre));
  if (d >= dlos) return referenceFirstTerm(ae, d, hte, hre, f);
  const c = (hte - hre) / (hte + hre);
  const m = (250 * d ** 2) / (ae * (hte + hre));
  // With one aerial at the ground the arccos's argument can pass -1 by a little: held to its range.
  const cosine = Math.min(1, Math.max(-1, ((3 * c) / 2) * Math.sqrt((3 * m) / (m + 1) ** 3)));
  const b = 2 * Math.sqrt((m + 1) / (3 * m)) * Math.cos(Math.PI / 3 + (1 / 3) * Math.acos(cosine));
  // With an aerial at the ground the closest point is that end, b = -1, which rounding can put just past it.
  const dse1 = (d / 2) * (1 + Math.max(-1, Math.min(1, b)));
  const dse2 = d - dse1;
  const hse = ((hte - (500 * dse1 ** 2) / ae) * dse2 + (hre - (500 * dse2 ** 2) / ae) * dse1) / d;
  const hreq = 17.456 * Math.sqrt((dse1 * dse2 * lambda) / d);
  if (hse > hreq) return 0;
  const aem = 500 * (d / (Math.sqrt(hte) + Math.sqrt(hre))) ** 2;
  const ldft = referenceFirstTerm(aem, d, hte, hre, f);
  // An aerial at the ground: the path grazes the Earth there, clearance and clearance asked for both nothing.
  if (hreq <= 0) return Math.max(ldft, 0);
  return ldft < 0 ? 0 : (1 - hse / hreq) * ldft;
}

/**
 * The delta-Bullington loss of P.526-15 §4.5.4 (P.452-17 §4.2.3) plus free space, one station at a time over every
 * point between, as written, with the smooth Earth fitted as P.452 Attachment 2 §5.1.6 fits it. O(n²) along a
 * profile, and plain enough to check by eye.
 */
/** How near either aerial the clutter comes: the model's own figure, on purpose (`CLUTTER_NEAR_METERS`). */
const NEAR = CLUTTER_NEAR_METERS;

function referenceLoss(input: {
  groundMeters: number;
  aerialMeters: number;
  stationMeters: number;
  distances: number[];
  heights: number[];
  frequencyMHz: number;
  earthFactor?: number;
  /** What stands on the ground at each distance, in metres, and at the aerial: as `radioPathLossPartsAlong` takes them. */
  clutterMeters?: number[];
  aerialClutterMeters?: number;
}): number[] {
  const ae = ((input.earthFactor ?? K) * EARTH_RADIUS_METERS) / 1000;
  const ce = 1 / ae;
  const lambda = 299.792458 / input.frequencyMHz;
  const standing = input.clutterMeters ?? input.distances.map(() => 0);
  const atAerial = input.aerialClutterMeters ?? 0;
  // P.1812-8 as written: both aerials at their own heights on the bare ground.
  const hts = input.groundMeters + input.aerialMeters;
  const cluttered = input.clutterMeters !== undefined || atAerial > 0;
  /** The bare ground `meters` out, between the samples either side (the aerial's ground being the first of them). */
  const groundAt = (meters: number) => {
    const k = input.distances.findIndex((each) => each >= meters);
    const x0 = k === 0 ? 0 : input.distances[k - 1]!;
    const h0 = k === 0 ? input.groundMeters : input.heights[k - 1]!;
    return h0 + ((input.heights[k]! - h0) * (meters - x0)) / (input.distances[k]! - x0);
  };
  const out: number[] = [];
  for (let j = 0; j < input.distances.length; j += 1) {
    if (Number.isNaN(input.heights[j]!)) break;
    const d = input.distances[j]! / 1000;
    const hrs = input.heights[j]! + input.stationMeters;
    const di = input.distances.slice(0, j).map((meters) => meters / 1000);
    const hi = input.heights.slice(0, j);
    // Bullington over the ground with what stands on it (P.1812-8 eq. 1d), none of it within `NEAR` of either aerial,
    // and a point at just `NEAR` from an aerial that stands in clutter where no sample lies there; the smooth Earth
    // below is fitted to the ground alone (P.1812-8 Attachment 1 §5.6).
    const D = input.distances[j]!;
    const gx = [...di];
    const gi = hi.map((height, i) => height + (input.distances[i]! >= NEAR && D - input.distances[i]! >= NEAR ? standing[i]! : 0));
    if (cluttered && D >= 2 * NEAR) {
      const sampleAt = (meters: number) => input.distances.some((each) => Math.abs(each - meters) < 1e-6);
      if (atAerial > 0 && !sampleAt(NEAR)) {
        gx.push(NEAR / 1000);
        gi.push(groundAt(NEAR) + atAerial);
      }
      if (standing[j]! > 0 && !sampleAt(D - NEAR)) {
        gx.push((D - NEAR) / 1000);
        gi.push(groundAt(D - NEAR) + standing[j]!);
      }
    }
    const lbulla = referenceBullington(hts, hrs, gx, gi, d, ce, lambda);

    // The smooth Earth, fitted over the whole profile from the aerial's ground to the station's.
    const xs = [0, ...di, d];
    const hs = [input.groundMeters, ...hi, input.heights[j]!];
    let v1 = 0;
    let v2 = 0;
    for (let i = 1; i < xs.length; i += 1) {
      v1 += (xs[i]! - xs[i - 1]!) * (hs[i]! + hs[i - 1]!);
      v2 += (xs[i]! - xs[i - 1]!) * (hs[i]! * (2 * xs[i]! + xs[i - 1]!) + hs[i - 1]! * (xs[i]! + 2 * xs[i - 1]!));
    }
    const hst = (2 * v1 * d - v2) / d ** 2;
    const hsr = (v2 - v1 * d) / d ** 2;
    let hobs = Number.NEGATIVE_INFINITY;
    let aobt = Number.NEGATIVE_INFINITY;
    let aobr = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < di.length; i += 1) {
      const H = hi[i]! - (hts * (d - di[i]!) + hrs * di[i]!) / d;
      hobs = Math.max(hobs, H);
      aobt = Math.max(aobt, H / di[i]!);
      aobr = Math.max(aobr, H / (d - di[i]!));
    }
    let hstp = hst;
    let hsrp = hsr;
    if (hobs > 0) {
      hstp = hst - (hobs * aobt) / (aobt + aobr);
      hsrp = hsr - (hobs * aobr) / (aobt + aobr);
    }
    const hstd = Math.min(hstp, input.groundMeters);
    const hsrd = Math.min(hsrp, input.heights[j]!);
    const htsp = hts - hstd;
    const hrsp = hrs - hsrd;
    const zeros = di.map(() => 0);
    const lbulls = referenceBullington(htsp, hrsp, di, zeros, d, ce, lambda);
    const ldsph = referenceSphere(d, htsp, hrsp, input.frequencyMHz / 1000, ae, lambda);
    out.push(32.45 + 20 * Math.log10(input.frequencyMHz) + 20 * Math.log10(d) + lbulla + Math.max(ldsph - lbulls, 0));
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

  it("over flat ground with low aerials loses about what the plane-Earth formula gives, past the horizon", () => {
    // Both aerials at 1.5 m, 145 MHz: the smooth-Earth horizon is 10.1 km away.
    const distances = rangeDistances(40_000);
    const loss = radioPathLossAlong({
      groundMeters: 0,
      aerialMeters: 1.5,
      stationMeters: 1.5,
      distances,
      heights: distances.map(() => 0),
      frequencyMHz: 145,
    });
    const planeEarth = (meters: number) => 40 * Math.log10(meters) - 20 * Math.log10(1.5 * 1.5);
    for (const meters of [10_000, 20_000])
      expect(Math.abs(loss[distances.indexOf(meters)]! - planeEarth(meters)), `${meters} m`).toBeLessThan(3);
    // Further past the horizon the Earth's curve costs more than flat ground would.
    for (const meters of [30_000, 40_000]) expect(loss[distances.indexOf(meters)]!, `${meters} m`).toBeGreaterThan(planeEarth(meters));
    // The first term of the spherical-Earth loss: 65 dB at 20 km over a smooth Earth, about 154 + 13 dB in all.
    expect(smoothEarthLossDb(20_000, 1.5, 1.5, 145)).toBeCloseTo(65, 0);
    expect(loss[distances.indexOf(20_000)]!).toBeCloseTo(166.7, 0);
  });

  it("reads ground below sea level as the sea, so terrain that carries the sea floor does not lift the reach (outpost-io5n)", async () => {
    // Terrain that holds depths, as Terrarium tiles from some sources do: an aerial on a boat over 200 m of water, the
    // sea floor everywhere round it. Read as the sea at 0 m, both the sight and the radio's reach are the sea's.
    const at = { lat: 50.5, lon: -4.5 };
    const sampler = (depth: number): ElevationSampler => ({
      sample: async (positions) => positions.map(() => depth),
      sampleWithCells: async (positions) => ({ heights: positions.map(() => depth), cells: positions.map(() => 30) }),
      sampleGrid: async (lons) => ({ heights: new Float32Array(lons.length).fill(depth), finestCellMeters: 30, coarsestCellMeters: 30 }),
    });
    const ground = (depth: number) => readRangeGround(sampler(depth), { maxzoom: 12 }, at);
    const deep = (await ground(-200))!;
    expect(deep.groundMeters).toBe(0);
    expect(deep.heights.every((h) => h === 0)).toBe(true);
    const range = (read: RangeGround) => rangeFromGround(read, at, 1.5, 1.5, "vhf");
    const sea = range((await ground(0))!);
    const floor = range(deep);
    expect(floor.range.seen).toBe(sea.range.seen);
    expect(floor.range.reach).toEqual(sea.range.reach);
    // Unknown ground stays unknown.
    expect((await readRangeGround(sampler(Number.NaN), { maxzoom: 12 }, at))?.heights.every(Number.isNaN)).toBe(true);
  });

  it("guards the smooth-Earth part's edge cases: an aerial at the ground, a station one sample out, a high aerial", () => {
    for (const [hte, hre, meters] of [
      [0, 0, 10],
      [0, 1.5, 10],
      [0, 0, 50_000],
      [1.5, 0, 3000],
      [1000, 1.5, 10],
      [1000, 1000, 100_000],
    ] as const)
      for (const radio of RANGE_RADIOS) {
        const value = smoothEarthLossDb(meters, hte, hre, radio.frequencyMHz);
        expect(Number.isFinite(value), `${hte} m, ${hre} m, ${meters} m, ${radio.id}`).toBe(true);
        expect(value).toBeGreaterThanOrEqual(-50);
      }
    const distances = rangeDistances(5000);
    for (const radio of RANGE_RADIOS) {
      const loss = radioPathLossAlong({
        groundMeters: 0,
        aerialMeters: 0,
        stationMeters: 0,
        distances,
        heights: distances.map(() => 0),
        frequencyMHz: radio.frequencyMHz,
      });
      expect(loss.every((value) => Number.isFinite(value))).toBe(true);
    }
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
    const { loss, bullington } = radioPathLossPartsAlong({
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
    const diffraction = bullington[at]!;
    // On a flat Earth the smooth-Earth part adds nothing past what Bullington finds.
    expect(loss[at]! - freeSpaceLossDb(145, 15_000)).toBeCloseTo(diffraction, 6);
    expect(diffraction).toBeCloseTo(edge + (1 - Math.exp(-edge / 6)) * (10 + 0.02 * 15), 6);
    expect(diffraction).toBeCloseTo(bullingtonLossDb(edge, 15_000), 6);
    // Within the empirical term: at least the knife edge, at most 10 + 0.02·d km more.
    expect(diffraction).toBeGreaterThanOrEqual(edge);
    expect(diffraction).toBeLessThanOrEqual(edge + 10.3);
  });

  it("loses more behind a ridge as it is raised: Bullington's part always, the whole from no ridge to a high one", () => {
    const distances = rangeDistances(30_000);
    const ridge = distances.indexOf(8000);
    const behind = [distances.indexOf(12_000), distances.indexOf(20_000), distances.indexOf(30_000)];
    let before = behind.map(() => Number.NEGATIVE_INFINITY);
    let beforeWhole = behind.map(() => Number.NEGATIVE_INFINITY);
    const first: number[] = [];
    for (let top = 0; top <= 600; top += 20) {
      const heights = distances.map(
        (d, i) => 50 + 20 * Math.sin(d / 900) + (Math.abs(i - ridge) <= 3 ? top * (1 - Math.abs(i - ridge) / 4) : 0),
      );
      const { loss, bullington } = radioPathLossPartsAlong({
        groundMeters: 60,
        aerialMeters: 5,
        stationMeters: 1.5,
        distances,
        heights,
        frequencyMHz: 433,
      });
      const now = behind.map((i) => bullington[i]!);
      const whole = behind.map((i) => loss[i]!);
      if (first.length === 0) first.push(...whole);
      now.forEach((value, k) => {
        expect(value, `${top} m, sample ${behind[k]}`).toBeGreaterThanOrEqual(before[k]! - 1e-9);
      });
      // Not so the whole: a higher ridge lifts the aerials above the smooth Earth fitted under it, so the smooth Earth's
      // part falls as Bullington's rises, by as much as 20 dB on the way up (P.526 §4.5.4 does this as written).
      before = now;
      beforeWhole = whole;
    }
    beforeWhole.forEach((value, k) => {
      expect(value, `sample ${behind[k]}`).toBeGreaterThan(first[k]!);
    });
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

  it("agrees with buildings and trees on the ground: over random rough ground, in patches, and at either end", () => {
    let worst = 0;
    for (let seed = 1; seed <= 6; seed += 1) {
      const { distances, heights, groundMeters } = roughProfile(seed, 12_000);
      const random = seeded(900 + seed);
      // Patches a few hundred metres long of houses (10 m), of town or wood (15 m), and of nothing.
      let kind = 0;
      const clutterMeters = distances.map((_, i) => {
        if (i % 23 === 0) kind = Math.floor(random() * 3);
        return [0, 10, 15][kind]!;
      });
      for (const frequencyMHz of [27, 145, 868])
        for (const [aerialMeters, stationMeters, aerialClutterMeters] of [
          [1.5, 1.5, 10],
          [1.5, 1.5, 0],
          [12, 2, 15],
          [30, 20, 10],
        ] as const) {
          const input = { groundMeters, aerialMeters, stationMeters, distances, heights, frequencyMHz, clutterMeters, aerialClutterMeters };
          const fast = radioPathLossPartsAlong(input).loss;
          referenceLoss(input).forEach((value, i) => {
            worst = Math.max(worst, Math.abs(fast[i]! - value));
          });
        }
    }
    expect(worst).toBeLessThan(1e-6);
  });

  it("agrees with buildings and trees however far apart the ground is read: every 13.5, 30, 50, 100 and 250 m", () => {
    let worst = 0;
    for (const [spacing, seed] of [
      [13.5, 21],
      [30, 22],
      [50, 23],
      [100, 24],
      [250, 25],
    ] as const) {
      const random = seeded(seed);
      const distances = Array.from({ length: 160 }, (_, i) => (i + 1) * spacing);
      const heights = distances.map((d) => 120 + 60 * Math.sin(d / 2100 + seed) + 25 * Math.sin(d / 370) + 8 * random());
      let kind = 0;
      const clutterMeters = distances.map((_, i) => {
        if (i % 7 === 0) kind = Math.floor(random() * 3);
        return [0, 10, 15][kind]!;
      });
      for (const frequencyMHz of [145, 868])
        for (const [aerialMeters, stationMeters, aerialClutterMeters] of [
          [1.5, 1.5, 10],
          [1.5, 1.5, 0],
          [30, 2, 15],
        ] as const) {
          const input = {
            groundMeters: heights[0]! + 3,
            aerialMeters,
            stationMeters,
            distances,
            heights,
            frequencyMHz,
            clutterMeters,
            aerialClutterMeters,
          };
          const fast = radioPathLossPartsAlong(input).loss;
          referenceLoss(input).forEach((value, i) => {
            worst = Math.max(worst, Math.abs(fast[i]! - value));
          });
        }
    }
    expect(worst).toBeLessThan(1e-6);
  });

  it("agrees over flat ground, at sea level and on a plateau, past the horizon", () => {
    const distances = rangeDistances(50_000);
    for (const frequencyMHz of radios)
      for (const [ground, aerialMeters] of [
        [0, 10],
        [0, 1.5],
        [0, 0],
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
    // What the path may lose over open ground: the radio's budget less the allowance for 9 places in 10.
    const budget = reachBudgets({ radio, aerialMeters: 10, aerialKind: CLUTTER_OPEN }).budgets[CLUTTER_OPEN]!;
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
        const step = Number.isNaN(loss[i]!) ? 0 : reachMarginStep(budget - loss[i]!);
        expect(reach.margins[b * distances.length + i], `bearing ${b}, ${distances[i]} m`).toBe(step);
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

  /** Whether a level and a margin's step could both be true of one margin: the step's span meets the level's. */
  const agrees = (level: number, step: number) => {
    if (level === 0 || step === 0) return level === 0 && step === 0;
    const from = (step - 1) * REACH_MARGIN_STEP_DB;
    const to = step === 15 ? Number.POSITIVE_INFINITY : step * REACH_MARGIN_STEP_DB;
    const levelFrom = REACH_MARGINS_DB[level - 1]!;
    const levelTo = level === 3 ? Number.POSITIVE_INFINITY : REACH_MARGINS_DB[level]!;
    return from < levelTo && levelFrom < to;
  };

  it("keeps the margin in steps of 3 dB that agree with the levels at and either side of every threshold", () => {
    expect(reachMarginStep(-0.01)).toBe(0);
    expect(reachMarginStep(Number.NaN)).toBe(0);
    expect(reachMarginStep(0)).toBe(1);
    expect(reachMarginStep(2.99)).toBe(1);
    expect(reachMarginStep(3)).toBe(2);
    expect(reachMarginStep(41.9)).toBe(14);
    expect(reachMarginStep(42)).toBe(15);
    expect(reachMarginStep(400)).toBe(15);
    for (const threshold of [...REACH_MARGINS_DB, 30, 42])
      for (const margin of [threshold - 1e-9, threshold, threshold + 1e-9, threshold - 1.5, threshold + 1.5]) {
        const level = reachLevelOf(margin);
        const step = reachMarginStep(margin);
        expect(agrees(level, step), `${margin} dB`).toBe(true);
        // The margin drawn for it is within both the step and the level.
        const drawn = reachMarginDb(level, step);
        if (level === 0) expect(drawn).toBeNull();
        else expect(reachLevelOf(drawn!), `${margin} dB drawn at ${drawn}`).toBe(level);
      }
    // With no margins, the middle of each level.
    expect([1, 2, 3].map((level) => reachMarginDb(level, 0))).toEqual([5, 15, 25]);
  });

  it("gives margins that agree with the levels at every sample over random rough ground", () => {
    for (const radio of RANGE_RADIOS) {
      const { distances, heights } = bearingsOf(5, 30_000);
      for (const aerialMeters of [2, 30]) {
        const reach = radioReachOf({
          groundMeters: 230,
          aerialMeters,
          stationMeters: 1.5,
          bearings: 5,
          distances,
          heights,
          radio: radio.id,
        });
        expect(reach.margins).toHaveLength(reach.levels.length);
        let disagree = 0;
        const seen = new Set<number>();
        reach.levels.forEach((level, i) => {
          seen.add(reach.margins[i]!);
          if (!agrees(level, reach.margins[i]!)) disagree += 1;
        });
        expect(disagree, `${radio.id} at ${aerialMeters} m`).toBe(0);
        // Graded finely, not three steps: more than three steps are used.
        expect(seen.size, `${radio.id} at ${aerialMeters} m`).toBeGreaterThan(4);
      }
    }
  });

  it("sends the margins as four bits a sample and reads them back", () => {
    const steps = Uint8Array.from({ length: 1001 }, (_, i) => (i * 7 + (i >> 3)) % 16);
    const text = encodeReachMargins(steps);
    expect(text.length).toBe(Math.ceil(Math.ceil(1001 / 2) / 3) * 4);
    expect(Array.from(decodeReachMargins(text, 1001))).toEqual(Array.from(steps));
    // The first sample is the low nibble of the first byte: 15, 0 is the byte 0x0f, 1, 2 is 0x21: base64 "DyE=".
    expect(encodeReachMargins([15, 0, 1, 2])).toBe("DyE=");
    expect(decodeReachMargins("", 3)).toEqual(new Uint8Array(3));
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
    // How far it usually gets: the last distance out at which half the directions or more are still within reach.
    const within = (index: number) => {
      let count = 0;
      for (let b = 0; b < RANGE_BEARINGS; b += 1) if (shed.levels![b * samples + index]! > 0) count += 1;
      return count;
    };
    const usual = Array.from(distances).indexOf(reach!.typicalMeters!);
    expect(usual).toBeGreaterThan(0);
    expect(within(usual) * 2).toBeGreaterThanOrEqual(RANGE_BEARINGS);
    for (let index = usual + 1; index < samples; index += 1)
      expect(within(index) * 2, `${distances[index]} m`).toBeLessThan(RANGE_BEARINGS);
    // One far hilltop on each bearing does not set it, as it sets the median of the furthest.
    expect(reach!.typicalMeters!).toBeLessThanOrEqual(
      typicalRangeMeters(reach!.furthestMeters.map((furthestMeters) => ({ furthestMeters })))!,
    );
    expect(reach!.clutter).toBe("none");
    expect(reach!.places).toBe(0.9);
    const grid = reachGrid(shed.range)!;
    expect(grid.distances).toEqual(rangeGrid(shed.range).distances);
    expect(reach!.marginStepDb).toBe(3);
    expect(grid.hasMargins).toBe(true);
    expect(shed.margins).toHaveLength(RANGE_BEARINGS * samples);
    for (const bearing of [0, 45, 300, 719])
      for (let index = 0; index < samples; index += 37) {
        expect(grid.level(bearing, index)).toBe(shed.levels![bearing * samples + index]);
        expect(grid.margin(bearing, index)).toBe(shed.margins![bearing * samples + index]);
      }
    expect(grid.margin(0, -1)).toBe(0);
    expect(grid.margin(0, samples)).toBe(0);
    // An answer kept from before the margins were given: read as none, the levels as they were.
    const { margins: _margins, marginStepDb: _step, ...older } = reach!;
    const olderGrid = reachGrid({ ...shed.range, reach: older })!;
    expect(olderGrid.hasMargins).toBe(false);
    expect(olderGrid.margin(45, 100)).toBe(0);
    expect(olderGrid.level(45, 100)).toBe(grid.level(45, 100));
    // Over the flat ground it ends short of the smooth-Earth horizon, here 18 km: a handheld held at the head has not
    // the power to get that far at 9 places in 10. Just behind the ridge it is weaker than in the open at the same
    // distance (further out, the ridge's crest stands in for a high aerial, and it reaches further).
    expect(reach!.furthestMeters[400]!).toBeGreaterThan(6000);
    expect(reach!.furthestMeters[400]!).toBeLessThan(plain.range.bearings[400]!.furthestMeters);
    const justBehind = rangeDistances().indexOf(4000);
    expect(shed.levels![45 * samples + justBehind]!).toBeLessThan(shed.levels![400 * samples + justBehind]!);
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
      clutter: "none",
      places: 0.9,
      levels: "",
      margins: "",
      marginStepDb: 3,
      shares: RANGE_SHARE_WITHIN_METERS.map((withinMeters) => ({ withinMeters, share: null, goodShare: null })),
      furthestMeters: [],
      typicalMeters: null,
    });
  });
});

describe("a handheld's reach into a repeater", () => {
  it("has a repeater's aerial at the far end: 9 dB more on 2 m, 6 dB on 70 cm, less the noise it hears", () => {
    const vhf = RANGE_RADIOS.find((radio) => radio.id === "vhf")!;
    const uhf = RANGE_RADIOS.find((radio) => radio.id === "uhf")!;
    expect(REPEATER_END.gainDbi).toBe(3);
    // A handheld's aerial against the head hears little of the noise outside: 0.3 dB of it on 2 m in the country.
    expect(vhf.eirpDbm + vhf.rxAerialDbi - vhf.sensitivityDbm - reachBudgetDb(vhf)).toBeCloseTo(0.3, 1);
    // The repeater's 3 dBi in place of the handheld's −9.2 dBi is 12.2 dB, of which the noise it then hears takes 1.7:
    // 2.0 dB of noise, as a lossless aerial hears it, less the handheld's 0.3.
    expect(reachBudgetDb(vhf, "repeater") - reachBudgetDb(vhf)).toBeCloseTo(10.5, 1);
    expect(reachBudgetDb(uhf, "repeater") - reachBudgetDb(uhf)).toBeCloseTo(6.5, 1);
    // In a town the repeater hears more noise, and the handheld gets in less far.
    expect(reachBudgetDb(vhf, "repeater", "city")).toBeLessThan(reachBudgetDb(vhf, "repeater", "rural") - 3.5);
    expect(isReachFarEnd("repeater")).toBe(true);
    expect(isReachFarEnd("satellite")).toBe(false);
  });

  it("counts a gain above 0 dBi as gathering no more of the noise from all round than a lossless aerial (outpost-4re0)", () => {
    // P.372's f_a is the noise a lossless aerial hears; directivity does not raise noise that comes from everywhere.
    for (const place of ["rural", "residential", "city"] as const)
      for (const frequencyMHz of [145, 433]) {
        expect(noiseRiseDb(frequencyMHz, place, 3, 7), `${place}, ${frequencyMHz} MHz`).toBeCloseTo(
          noiseRiseDb(frequencyMHz, place, 0, 7),
          9,
        );
        expect(noiseRiseDb(frequencyMHz, place, 6, 7)).toBeCloseTo(noiseRiseDb(frequencyMHz, place, 0, 7), 9);
      }
    // At 145 MHz with a 7 dB receiver: 2.03, 3.14 and 5.98 dB, as the review worked them out at 0 dBi.
    expect(noiseRiseDb(145, "rural", 3, 7)).toBeCloseTo(2.03, 2);
    expect(noiseRiseDb(145, "residential", 3, 7)).toBeCloseTo(3.14, 2);
    expect(noiseRiseDb(145, "city", 3, 7)).toBeCloseTo(5.98, 2);
    // A lossy aerial still hears that much less of it.
    expect(noiseRiseDb(145, "rural", -9.2, 7)).toBeLessThan(0.4);
  });

  it("chooses the handheld by the repeater's band, and none for a band with no handheld", () => {
    expect(repeaterReachRadio("2m")).toBe("vhf");
    expect(repeaterReachRadio("70cm")).toBe("uhf");
    for (const band of ["10m", "6m", "4m", "23cm", "other"]) expect(repeaterReachRadio(band), band).toBeNull();
  });

  it("over flat ground reaches no less far, with every margin higher, and says what is at the far end", () => {
    const distances = Float64Array.from(rangeDistances());
    const samples = distances.length;
    const heights = new Float32Array(RANGE_BEARINGS * samples).fill(60);
    const ground: RangeGround = { at: { lat: 53, lon: -4 }, groundMeters: 60, distances, heights, filled: samples, terrain: null };
    const handheld = rangeFromGround(ground, ground.at, 15, 1.5, "vhf");
    const repeater = rangeFromGround(ground, ground.at, 15, 1.5, "vhf", { far: "repeater" });
    // The line of sight is the same; only the reach says what is at the far end.
    const { reach: into, ...sight } = repeater.range;
    const { reach: between, ...handheldSight } = handheld.range;
    expect(sight).toEqual(handheldSight);
    expect(between).not.toHaveProperty("far");
    expect(into!.far).toBe("repeater");
    expect(into!.radio).toBe("vhf");
    // On flat ground every bearing is the same: 9 dB further on, the reach goes further out.
    expect(into!.typicalMeters!).toBeGreaterThan(between!.typicalMeters!);
    for (let b = 0; b < RANGE_BEARINGS; b += 97) expect(into!.furthestMeters[b]!).toBeGreaterThanOrEqual(between!.furthestMeters[b]!);
    let higher = 0;
    for (let i = 0; i < samples; i += 1) {
      const before = handheld.margins![i]!;
      const after = repeater.margins![i]!;
      expect(repeater.levels![i]!, `${distances[i]} m`).toBeGreaterThanOrEqual(handheld.levels![i]!);
      expect(after, `${distances[i]} m`).toBeGreaterThanOrEqual(before);
      // 9.1 dB is three steps of 3, or four where the margin was within 0.1 dB of the next, short of the top step.
      if (before > 0 && before <= 11) {
        expect(after, `${distances[i]} m`).toBeGreaterThanOrEqual(before + 3);
        expect(after, `${distances[i]} m`).toBeLessThanOrEqual(before + 4);
      }
      if (after > before) higher += 1;
    }
    expect(higher).toBeGreaterThan(100);
    // A far end without a radio says nothing: the line of sight alone, as before.
    expect(rangeFromGround(ground, ground.at, 15, 1.5, undefined, { far: "repeater" }).range).toEqual(
      rangeFromGround(ground, ground.at, 15, 1.5).range,
    );
    expect(rangeFromGround(null, ground.at, 15, 1.5, "vhf", { far: "repeater" }).range.reach!.far).toBe("repeater");
  });
});

describe("what stands on the ground", () => {
  it("knows the surroundings that can be chosen by hand", () => {
    expect(isReachSurroundings("open")).toBe(true);
    expect(isReachSurroundings("urban")).toBe(true);
    expect(isReachSurroundings("forest")).toBe(false);
  });

  /** Rolling ground: hills a few hundred metres apart, so that some ground is out of sight and the reach bends. */
  const rolling = (): RangeGround => {
    const distances = Float64Array.from(rangeDistances());
    const samples = distances.length;
    const heights = new Float32Array(RANGE_BEARINGS * samples);
    for (let b = 0; b < RANGE_BEARINGS; b += 1)
      for (let i = 0; i < samples; i += 1) heights[b * samples + i] = 80 + 40 * Math.sin(distances[i]! / 1_700 + b / 30);
    return { at: { lat: 53, lon: -4 }, groundMeters: 80, distances, heights, filled: samples, terrain: null };
  };

  it("with no map read is open ground, and says none was known; chosen as open is the same reach, and says it was chosen", () => {
    const ground = rolling();
    const none = rangeFromGround(ground, ground.at, 15, 1.5, "vhf");
    expect(none.range.reach!.clutter).toBe("none");
    expect(none.range.reach).not.toHaveProperty("surroundings");
    expect(none.range.reach).not.toHaveProperty("aerialIn");
    const open = rangeFromGround(ground, ground.at, 15, 1.5, "vhf", { surroundings: "open" });
    expect(open.range.reach).toEqual({ ...none.range.reach!, clutter: "hand", surroundings: "open", aerialIn: "open" });
    // Without a radio it says nothing at all.
    expect(rangeFromGround(ground, ground.at, 15, 1.5, undefined, { surroundings: "urban" }).range).toEqual(
      rangeFromGround(ground, ground.at, 15, 1.5).range,
    );
  });

  it("chosen by hand, is everywhere: the reach never grows, the line of sight is as it was, and the answer says so", () => {
    const ground = rolling();
    const open = rangeFromGround(ground, ground.at, 15, 1.5, "vhf", { far: "repeater" });
    for (const surroundings of ["suburban", "urban"] as const) {
      const less = rangeFromGround(ground, ground.at, 15, 1.5, "vhf", { far: "repeater", surroundings });
      const { reach, ...sight } = less.range;
      const { reach: openReach, ...openSight } = open.range;
      expect(sight).toEqual(openSight);
      expect(reach!.far).toBe("repeater");
      expect(reach!.clutter).toBe("hand");
      expect(reach!.surroundings).toBe(surroundings);
      // A repeater's aerial at 15 m is taken as clear of the roofs, so it is not said to stand among them.
      expect(reach).not.toHaveProperty("aerialIn");
      expect(reach!.typicalMeters!).toBeLessThan(openReach!.typicalMeters!);
      expect(reach!.furthestMeters.filter((meters, b) => meters > openReach!.furthestMeters[b]!)).toEqual([]);
      reach!.shares.forEach((share, r) => {
        expect(share.share!).toBeLessThanOrEqual(openReach!.shares[r]!.share!);
        expect(share.goodShare!).toBeLessThanOrEqual(openReach!.shares[r]!.goodShare!);
      });
      let higher = 0;
      for (let i = 0; i < less.levels!.length; i += 1)
        if (less.levels![i]! > open.levels![i]! || less.margins![i]! > open.margins![i]!) higher += 1;
      expect(higher).toBe(0);
    }
    // Between two handhelds both stand in it, and a town takes more than houses.
    const town = rangeFromGround(ground, ground.at, 1.5, 1.5, "vhf", { surroundings: "urban" }).range.reach!;
    const houses = rangeFromGround(ground, ground.at, 1.5, 1.5, "vhf", { surroundings: "suburban" }).range.reach!;
    expect(town.aerialIn).toBe("urban");
    expect(town.typicalMeters!).toBeLessThanOrEqual(houses.typicalMeters!);
    expect(houses.typicalMeters!).toBeLessThan(rangeFromGround(ground, ground.at, 1.5, 1.5, "vhf").range.reach!.typicalMeters!);
  });

  it("read from the map, is place by place: houses on half the bearings shorten those and leave the others as they were", () => {
    const ground = rolling();
    const samples = ground.distances.length;
    const codes = new Uint8Array(RANGE_BEARINGS * samples);
    codes.fill(CLUTTER_SUBURBAN, 0, (RANGE_BEARINGS / 2) * samples);
    const mapped = rangeFromGround({ ...ground, clutter: { codes, aerial: CLUTTER_OPEN } }, ground.at, 1.5, 1.5, "uhf");
    const open = rangeFromGround(ground, ground.at, 1.5, 1.5, "uhf");
    expect(mapped.range.reach!.clutter).toBe("map");
    expect(mapped.range.reach!.aerialIn).toBe("open");
    expect(mapped.range.reach).not.toHaveProperty("surroundings");
    const half = (RANGE_BEARINGS / 2) * samples;
    expect(Array.from(mapped.levels!.subarray(half))).toEqual(Array.from(open.levels!.subarray(half)));
    let lower = 0;
    for (let i = 0; i < half; i += 1) {
      expect(mapped.levels![i]!).toBeLessThanOrEqual(open.levels![i]!);
      if (mapped.levels![i]! < open.levels![i]!) lower += 1;
    }
    expect(lower).toBeGreaterThan(half / 20);
    // The aerial's own spot among houses is said, and costs only the noise heard there: what is in front of the aerial
    // is what the map shows from 50 m out on each bearing, which the open bearings here have none of.
    const among = rangeFromGround({ ...ground, clutter: { codes, aerial: CLUTTER_SUBURBAN } }, ground.at, 1.5, 1.5, "uhf");
    expect(among.range.reach!.aerialIn).toBe("suburban");
    expect(among.range.reach!.typicalMeters!).toBeLessThanOrEqual(mapped.range.reach!.typicalMeters!);
    for (let i = 0; i < among.levels!.length; i += 97) expect(among.levels![i]!).toBeLessThanOrEqual(mapped.levels![i]!);
    // A choice by hand wins over the map's: open ground everywhere is the reach with no clutter at all.
    const byHand = rangeFromGround({ ...ground, clutter: { codes, aerial: CLUTTER_SUBURBAN } }, ground.at, 1.5, 1.5, "uhf", {
      surroundings: "open",
    });
    expect(Array.from(byHand.levels!)).toEqual(Array.from(open.levels!));
    // Read only part of the way out, the clutter goes with the ground.
    const filled = rangeDistances(25_000).length;
    const part = rangeFromGround({ ...ground, filled, clutter: { codes, aerial: CLUTTER_OPEN } }, ground.at, 1.5, 1.5, "uhf");
    for (const bearing of [0, 200, 500])
      for (let index = 0; index < filled; index += 13)
        expect(part.levels![bearing * filled + index]).toBe(mapped.levels![bearing * samples + index]);
  });
});
