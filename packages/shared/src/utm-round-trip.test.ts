/**
 * What Outpost writes as MGRS or UTM it can read back, to the same place. A seeded sweep of points weighted to where
 * the grids have edges: zone and band edges, the equator, south-west Norway (32V), Svalbard (31X to 37X) and the
 * polar caps (UPS), in both hemispheres, with a share of points anywhere.
 */
import { describe, expect, it } from "vitest";
import { seededRandom } from "./morse/drills.ts";
import { formatMgrs, formatUtm, parseMgrs, parseUtmReadings } from "./utm.ts";

const DEG = Math.PI / 180;
/** Metres between two points, near enough for a metre or two (an equirectangular step on a sphere). */
function metresApart(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  let dLon = Math.abs(a.lon - b.lon);
  if (dLon > 180) dLon = 360 - dLon;
  const x = dLon * DEG * Math.cos(((a.lat + b.lat) / 2) * DEG);
  const y = (a.lat - b.lat) * DEG;
  return Math.hypot(x, y) * 6_371_008.8;
}

function points(count: number, seed: number): Array<{ lat: number; lon: number }> {
  const random = seededRandom(seed);
  const between = (low: number, high: number) => low + random() * (high - low);
  /** Within a hair to a few hundred metres of an edge, either side. */
  const near = (edge: number) => edge + (random() < 0.5 ? -1 : 1) * 10 ** between(-7, -2);
  const out: Array<{ lat: number; lon: number }> = [];
  const wrap = (lon: number) => (lon >= 180 ? lon - 360 : lon < -180 ? lon + 360 : lon);
  while (out.length < count) {
    const kind = random();
    let lat: number;
    let lon: number;
    if (kind < 0.2) {
      // A zone edge, at any latitude UTM covers.
      lat = between(-80, 84);
      lon = wrap(near(-180 + 6 * Math.floor(random() * 60)));
    } else if (kind < 0.45) {
      // A band edge, at any longitude, both hemispheres.
      lat = near(-80 + 8 * Math.floor(random() * 20));
      lon = between(-180, 180);
    } else if (kind < 0.55) {
      // The equator.
      lat = near(0);
      lon = between(-180, 180);
    } else if (kind < 0.65) {
      // South-west Norway's zone 32V and its edges at 3° and 12° E.
      lat = random() < 0.5 ? between(56, 64) : near(random() < 0.5 ? 56 : 64);
      lon = random() < 0.5 ? between(0, 15) : near(random() < 0.5 ? 3 : 12);
    } else if (kind < 0.75) {
      // Svalbard's zones 31X to 37X and their edges at 9°, 21°, 33° and 42° E.
      lat = random() < 0.5 ? between(72, 84) : near(random() < 0.5 ? 72 : 84);
      lon = random() < 0.5 ? between(0, 45) : near([0, 9, 21, 33, 42][Math.floor(random() * 5)]!);
    } else if (kind < 0.85) {
      // The polar caps, and the edges where UTM gives way to UPS.
      lat = random() < 0.5 ? between(84, 90) : between(-90, -80);
      if (random() < 0.4) lat = near(lat > 0 ? 84 : -80);
      lon = between(-180, 180);
    } else {
      lat = between(-90, 90);
      lon = between(-180, 180);
    }
    if (lat > 90 || lat < -90) continue;
    out.push({ lat, lon });
  }
  return out;
}

describe("grid references read back", () => {
  const sample = points(40_000, 20261224);

  it("reads back every MGRS reference it writes, to within a metre or two", () => {
    const failures: string[] = [];
    for (const point of sample) {
      const text = formatMgrs(point.lat, point.lon, 5);
      if (!text) continue;
      const read = parseMgrs(text);
      if (!read || metresApart(read, point) > 2)
        failures.push(`${point.lat},${point.lon} ${text} -> ${read ? `${read.lat},${read.lon}` : "null"}`);
    }
    expect(failures.slice(0, 5)).toEqual([]);
  });

  it("reads back every UTM or UPS position it writes, to within a metre", () => {
    const failures: string[] = [];
    for (const point of sample) {
      const text = formatUtm(point.lat, point.lon);
      if (!text) continue;
      const readings = parseUtmReadings(text);
      if (!readings.some((reading) => metresApart(reading, point) <= 1.5))
        failures.push(`${point.lat},${point.lon} ${text} -> ${readings.map((reading) => `${reading.lat},${reading.lon}`).join(" ")}`);
    }
    expect(failures.slice(0, 5)).toEqual([]);
  });

  it("reads a reference just north of 64° S, off the zone's central meridian", () => {
    const text = formatMgrs(-63.9999, 107.85)!;
    expect(text).toBe("48E XP 39364 99880");
    const read = parseMgrs(text)!;
    expect(metresApart(read, { lat: -63.9999, lon: 107.85 })).toBeLessThan(2);
  });

  it("reads a UTM northing of exactly 10 000 000, written for a point a hair south of the equator", () => {
    const text = formatUtm(-1e-7, -97.3)!;
    expect(text).toMatch(/ 10000000$/);
    expect(parseUtmReadings(text).some((reading) => metresApart(reading, { lat: -1e-7, lon: -97.3 }) < 1.5)).toBe(true);
    // Past 10 000 000 is not on the Earth's southern half.
    expect(parseUtmReadings("15M 244443 10000001")).toEqual([]);
  });
});
