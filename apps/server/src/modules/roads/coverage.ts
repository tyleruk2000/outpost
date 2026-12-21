/**
 * Which countries a route needs: the country of each point and of the straight lines
 * between them, sampled every few kilometres over the country outlines (countries.ts), and
 * whether each has roads kept. Local and quick: no network is read into memory and nothing
 * is asked of anyone, so the route screen can say "France has no roads yet" before a person
 * presses Plan route.
 *
 * A point counts for the country whose kept roads actually hold it (reach-cells.ts), before
 * the outlines are asked: an enclave, or an area a provider's extract holds that the outlines
 * give another country, is covered by the file that has its roads.
 */
import type { RoadCoverageCountry, RoadCoverageResponse, RoadMissingCountry, RoadNetworkBuilding, RoadNetworkDto } from "@outpost/shared";
import { countryOf } from "../../core/geo/countries.ts";
import { countryOfPoint, inNorthernIreland } from "./countries.ts";
import { meters } from "./graph.ts";
import { countryByFiles, type ReachCells, reachWithin } from "./reach-cells.ts";

/** Between samples along a line: small enough to see the narrowest sea crossings (Dover to Calais is 33 km). */
const STEP_M = 5_000;
/** At most this many samples a line, so a line across a continent stays quick. */
const MOST_SAMPLES = 600;
/** How far a route's point may be from a network's roads and still be within them (`holds`). */
const WITHIN_M = 25_000;
/** How far a point may lie outside a network's box, in degrees, and still count as in it (outlines are a few km out). */
const BOX_SLACK = 0.15;

export interface Sample {
  lat: number;
  lon: number;
  country: string | null;
  /** Which line between points (0 is the first to the second); -1 for a point itself. */
  segment: number;
}

interface LatLon {
  lat: number;
  lon: number;
}

/** Which country's roads a point needs: the outlines' answer unless told otherwise (`countryByFiles`). */
export type CountryAt = (lat: number, lon: number) => string | null;

/** The points and the samples between each and the next, in route order. */
export function samplesAlong(
  points: readonly LatLon[],
  countryAt: CountryAt = countryOfPoint,
): { samples: Sample[]; pointCountries: Array<string | null>; seaCrossing: boolean } {
  const pointCountries = points.map((p) => countryAt(p.lat, p.lon));
  const samples: Sample[] = [];
  let seaCrossing = false;
  points.forEach((point, index) => {
    samples.push({ lat: point.lat, lon: point.lon, country: pointCountries[index]!, segment: -1 });
    const next = points[index + 1];
    if (!next) return;
    const steps = Math.min(MOST_SAMPLES, Math.max(2, Math.ceil(meters(point.lat, point.lon, next.lat, next.lon) / STEP_M)));
    let landBefore = pointCountries[index] !== null;
    let sea = false;
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      const lat = point.lat + (next.lat - point.lat) * t;
      const lon = point.lon + (next.lon - point.lon) * t;
      const country = countryAt(lat, lon);
      samples.push({ lat, lon, country, segment: index });
      if (country === null) sea = true;
      else {
        // Water with land on both sides of it: a crossing.
        if (sea && landBefore) seaCrossing = true;
        landBefore = true;
        sea = false;
      }
    }
    if (sea && landBefore && pointCountries[index + 1] !== null) seaCrossing = true;
  });
  return { samples, pointCountries, seaCrossing };
}

/**
 * A country only the straight line passes over (no point is in it) counts when the line
 * spends this many samples in it (40 km), or a quarter of a short line: a corner clipped
 * (Geneva, on a line from London to Chamonix) is one the roads most likely go round.
 */
const WAY_ONLY_SAMPLES = 8;

/** The countries in route order, each once: every point's own, and those the lines between run through for more than a corner. */
export function countriesInOrder(samples: readonly Sample[]): string[] {
  const own = new Set(samples.filter((s) => s.segment === -1 && s.country).map((s) => s.country!));
  const perSegment = new Map<number, number>();
  const inSegment = new Map<string, number>();
  for (const s of samples) {
    if (s.segment < 0) continue;
    perSegment.set(s.segment, (perSegment.get(s.segment) ?? 0) + 1);
    if (s.country) inSegment.set(`${s.segment}:${s.country}`, (inSegment.get(`${s.segment}:${s.country}`) ?? 0) + 1);
  }
  const counts = (s: Sample) => {
    if (!s.country) return false;
    if (own.has(s.country) || s.segment < 0) return true;
    const n = inSegment.get(`${s.segment}:${s.country}`) ?? 0;
    return n >= WAY_ONLY_SAMPLES || n >= (perSegment.get(s.segment) ?? 0) / 4;
  };
  const out: string[] = [];
  for (const sample of samples) if (counts(sample) && !out.includes(sample.country!)) out.push(sample.country!);
  return out;
}

export const countryName = (code: string) => countryOf(code)?.name ?? code;

export function missingCountry(code: string, regionOf: (code: string) => string | null): RoadMissingCountry {
  return { code, name: countryName(code), regionId: regionOf(code) };
}

const inBox = (box: [number, number, number, number], lat: number, lon: number) =>
  lon >= box[0] - BOX_SLACK && lon <= box[2] + BOX_SLACK && lat >= box[1] - BOX_SLACK && lat <= box[3] + BOX_SLACK;

type CoverageNetwork = Pick<RoadNetworkDto, "name" | "country" | "bbox" | "available" | "dataDate"> & {
  northernIreland?: boolean;
  /** Where its roads are, when known (reach-cells.ts). */
  cells?: ReachCells | null;
  /** Made from Geofabrik's region for its whole country (service.ts), not from a part of it or a person's own file. */
  whole?: boolean;
};

/**
 * Whether a kept network holds a route's point of its country, or the point is outside it (a
 * "part" of the country is kept). Nearness to a main road says nothing by itself: a main-roads
 * network has wide gaps (Ben Macdui is about 15 km from one, Cape Wrath and Knoydart 10 to 16 km;
 * St Kilda 65 km out to sea).
 * - The whole country's own file (Geofabrik's region for the country) holds every point the
 *   outlines give the country, however far from a road (St Kilda). Northern Ireland is asked
 *   only of the networks that reach it, as before.
 * - Any other (a part of a country, a person's own file) holds a point within WITHIN_M of its
 *   roads: beyond a part's edge is farther (Dumfries is 35 km from England's roads, Edinburgh
 *   77 km). One that cannot say where its roads are holds what is in its box, or, with no box,
 *   the whole country.
 */
function holds(network: CoverageNetwork, lat: number, lon: number): boolean {
  if (network.whole) return true;
  if (network.cells) return reachWithin(network.cells, lat, lon, WITHIN_M);
  return !network.bbox || inBox(network.bbox, lat, lon);
}

/** The country whose kept roads hold a point, else the outlines' answer (`countryByFiles`). */
export function countryAmong(networks: readonly CoverageNetwork[]): CountryAt {
  const files = networks.filter((n) => n.available).map((n) => ({ country: n.country, cells: n.cells ?? null }));
  return (lat, lon) => countryByFiles(lat, lon, countryOfPoint(lat, lon), files);
}

/** Coverage of a route's points: the country of each, and each country it touches with where its roads stand. */
export function coverageOf(
  points: readonly LatLon[],
  networks: readonly CoverageNetwork[],
  building: readonly RoadNetworkBuilding[],
  regionOf: (code: string) => string | null,
): RoadCoverageResponse {
  const { samples, pointCountries, seaCrossing } = samplesAlong(points, countryAmong(networks));
  // Northern Ireland's roads are in a network whose junctions reach it (the United Kingdom's, Ireland and Northern Ireland's), never in Great Britain's.
  const reachingNi = networks.filter((n) => n.available && n.northernIreland);
  const countries: RoadCoverageCountry[] = countriesInOrder(samples).map((code) => {
    const ownKept = networks.filter((n) => n.country === code && n.available);
    // Another country's roads that reach Northern Ireland (Ireland's) count for the United Kingdom only where the route is there.
    const inUlster = code === "GB" && samples.some((s) => s.segment === -1 && s.country === code && inNorthernIreland(s.lat, s.lon));
    const kept = inUlster ? [...new Set([...ownKept, ...reachingNi])] : ownKept;
    const onItsWay = building.find((b) => b.country === code && b.phase !== "failed") ?? null;
    const failed = building.find((b) => b.country === code && b.phase === "failed") ?? null;
    const dates = kept.map((n) => n.dataDate).filter((d): d is string => Boolean(d));
    const base = { code, name: countryName(code), regionId: regionOf(code), dataDate: dates.sort()[0] ?? null };
    if (onItsWay) return { ...base, state: "downloading", parts: [], progress: onItsWay };
    if (kept.length === 0) return { ...base, state: "missing", parts: [], progress: failed };
    // Kept, but does what is kept hold the points in it (`holds`)? Points only: the road between may well go round a part not kept.
    const covering = (s: Sample) => (code === "GB" && inNorthernIreland(s.lat, s.lon) ? reachingNi : ownKept);
    const outside = samples.some((s) => s.segment === -1 && s.country === code && !covering(s).some((n) => holds(n, s.lat, s.lon)));
    if (outside) return { ...base, state: "part", parts: kept.map((n) => n.name), progress: failed };
    // The United Kingdom's roads kept for Great Britain alone, and no point of the route in Northern Ireland: say Great Britain.
    const name = code === "GB" && reachingNi.length === 0 ? "Great Britain" : base.name;
    return { ...base, name, state: "ready", parts: [], progress: null };
  });
  return { points: pointCountries.map((country) => ({ country })), countries, seaCrossing };
}
