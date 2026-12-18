/** The estimated range as GPX and KML for other map apps: well-formed, closed, longitude and latitude the right way round. */
import { destinationPoint, haversineMeters, RANGE_BEARINGS, rangeDistances } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { drawnRange } from "@/features/repeaters/map/range";
import { rangeFixture } from "@/features/repeaters/map/range-fixture";
import { costInUnits } from "../../../../../server/test/work-cost";
import {
  pointInRing,
  type Ring,
  rangeFileName,
  rangeFiles,
  rangeGpx,
  rangeKml,
  rangeShapes,
  ringArea,
  SEEN_MAX_CORNERS,
  SEEN_MIN_SQUARE_METERS,
  seenPolygons,
} from "./range-files";

// Far from the equator and west of Greenwich, so a swapped pair would be off Africa's coast, not a rounding away.
const AT = { lat: 57, lon: -3.4 };
const input = (range = rangeFixture("terrain"), name = "Estimated range") => ({
  range,
  name,
  aerialMeters: range.aerialMeters,
  station: "handheld, 1.5 m",
});

function parse(text: string): Document {
  const document = new DOMParser().parseFromString(text, "application/xml");
  expect(document.getElementsByTagName("parsererror")).toHaveLength(0);
  return document;
}

/** [lon, lat] pairs from a KML coordinates element. */
const kmlPairs = (element: Element) =>
  element
    .textContent!.trim()
    .split(/\s+/)
    .map((pair) => pair.split(",").map(Number) as [number, number]);

describe("the range outline as files", () => {
  it("follows the furthest ground in sight on each bearing, one corner each, closed", () => {
    // In sight to 18 km to the north half, 6 km to the south.
    const range = rangeFixture("terrain", { seen: (bearing, meters) => meters <= (bearing < 90 || bearing >= 270 ? 18_000 : 6_000) });
    const shapes = rangeShapes(range)!;
    expect(shapes.outline).toHaveLength(range.bearings.length + 1);
    expect(shapes.outline.at(-1)).toEqual(shapes.outline[0]);
    const north = shapes.outline[0]!;
    const south = shapes.outline[range.bearings.length / 2]!;
    expect(haversineMeters(AT.lat, AT.lon, north[1], north[0])).toBeCloseTo(range.bearings[0]!.furthestMeters, -2);
    expect(north[1]).toBeGreaterThan(AT.lat);
    expect(south[1]).toBeLessThan(AT.lat);
    expect(haversineMeters(AT.lat, AT.lon, south[1], south[0])).toBeLessThan(7_000);
    expect(shapes.typical!.ring.at(-1)).toEqual(shapes.typical!.ring[0]);
  });

  it("writes GPX 1.1 that parses, with the point, and each ring a closed track with latitude and longitude in their own attributes", () => {
    const gpx = parse(rangeGpx(input(rangeFixture("terrain"), "Hill <top> & mast"))!);
    expect(gpx.documentElement.namespaceURI).toBe("http://www.topografix.com/GPX/1/1");
    const point = gpx.getElementsByTagName("wpt")[0]!;
    expect(Number(point.getAttribute("lat"))).toBe(AT.lat);
    expect(Number(point.getAttribute("lon"))).toBe(AT.lon);
    expect(point.getElementsByTagName("name")[0]!.textContent).toBe("Hill <top> & mast");
    const tracks = [...gpx.getElementsByTagName("trk")];
    expect(tracks.map((track) => track.getElementsByTagName("name")[0]!.textContent)).toEqual([
      "Ground in sight",
      "Furthest ground in sight",
      expect.stringMatching(/^Typical range, /),
    ]);
    for (const track of tracks.slice(1)) {
      const points = [...track.getElementsByTagName("trkpt")].map((trkpt) => [
        Number(trkpt.getAttribute("lat")),
        Number(trkpt.getAttribute("lon")),
      ]);
      expect(points.length).toBeGreaterThan(3);
      expect(points.at(-1)).toEqual(points[0]);
      for (const [lat, lon] of points) {
        expect(Math.abs(lat! - AT.lat)).toBeLessThan(0.5);
        expect(Math.abs(lon! - AT.lon)).toBeLessThan(0.5);
      }
    }
    expect(gpx.getElementsByTagName("desc")[0]!.textContent).toMatch(/line of sight only.*with holes where nearer ground hides it/i);
  });

  it("writes KML 2.2 that parses, the outline a closed polygon with longitude before latitude", () => {
    const kml = parse(rangeKml(input())!);
    expect(kml.documentElement.namespaceURI).toBe("http://www.opengis.net/kml/2.2");
    const [lon, lat] = kmlPairs(kml.querySelector("Point > coordinates")!)[0]!;
    expect([lon, lat]).toEqual([AT.lon, AT.lat]);
    const ring = kmlPairs(kml.querySelector("Polygon outerBoundaryIs LinearRing coordinates")!);
    expect(ring.length).toBeGreaterThanOrEqual(4);
    expect(ring.at(-1)).toEqual(ring[0]);
    for (const [x, y] of ring) {
      expect(Math.abs(x - AT.lon)).toBeLessThan(0.5);
      expect(Math.abs(y - AT.lat)).toBeLessThan(0.5);
    }
    const typical = kmlPairs(kml.querySelector("LineString > coordinates")!);
    expect(typical.at(-1)).toEqual(typical[0]);
  });

  it("with no terrain, is the smooth-Earth horizon as a plain circle and says so", () => {
    const range = rangeFixture("none");
    const kml = rangeKml(input(range))!;
    expect(kml).toContain("<name>Smooth-Earth radio horizon</name>");
    expect(kml).toContain("No terrain was held here");
    const ring = kmlPairs(parse(kml).querySelector("LinearRing > coordinates")!);
    expect(ring.at(-1)).toEqual(ring[0]);
    for (const [x, y] of ring.slice(0, -1)) expect(haversineMeters(AT.lat, AT.lon, y, x)).toBeCloseTo(range.horizonMeters, -1);
    expect(parse(rangeGpx(input(range))!).getElementsByTagName("trk")).toHaveLength(1);
    expect(seenPolygons(range)).toEqual([]);
    expect(kml).not.toContain("Ground in sight");
  });

  it("has nothing to give when no ground is in sight", () => {
    const range = rangeFixture("terrain", { seen: () => false });
    expect(rangeShapes(range)).toBeNull();
    expect(rangeGpx(input(range))).toBeNull();
    expect(rangeKml(input(range))).toBeNull();
  });

  it("is named for the range", () => {
    expect(rangeFileName("Estimated range", "kml")).toBe("Estimated range.kml");
    expect(rangeFileName("Cairn / mast?", "gpx")).toBe("Cairn mast.gpx");
    expect(rangeFileName("???", "gpx")).toBe("Estimated range.gpx");
  });
});

/**
 * A viewshed with what a real one has: ground in sight all round near the aerial with a hidden hollow in it, a ridge
 * in sight further out to the east, a gap to the south-west joined to the disc, and a patch that wraps across north.
 */
function patchyRule(bearing: number, meters: number): boolean {
  return (
    (meters <= 5_000 && !(bearing >= 90 && bearing < 100 && meters >= 2_000 && meters <= 3_000)) ||
    (bearing >= 30 && bearing < 120 && meters >= 8_000 && meters <= 12_000) ||
    (bearing >= 200 && bearing < 210 && meters <= 20_000) ||
    ((bearing >= 350 || bearing < 10) && meters >= 15_000 && meters <= 16_000)
  );
}
const patchy = () => rangeFixture("terrain", { seen: patchyRule });

/** Whether a point is in the ground in sight the polygons give: in an outer ring and in none of its holes. */
const inPolygons = (polygons: ReturnType<typeof seenPolygons>, point: [number, number]) =>
  polygons.some((polygon) => pointInRing(point, polygon.outer) && !polygon.holes.some((hole) => pointInRing(point, hole)));

/** A ring as the formats ask: closed, at least four positions, none repeated but the last, longitude then latitude. */
function expectValidRing(ring: Ring) {
  expect(ring.length).toBeGreaterThanOrEqual(4);
  expect(ring.at(-1)).toEqual(ring[0]);
  const corners = ring.slice(0, -1).map(([x, y]) => `${x},${y}`);
  expect(new Set(corners).size, "no ring touches or crosses itself at a corner").toBe(corners.length);
  for (const [x, y] of ring) {
    expect(Math.abs(x - AT.lon)).toBeLessThan(0.5);
    expect(Math.abs(y - AT.lat)).toBeLessThan(0.5);
  }
}

describe("the ground in sight as polygons", () => {
  it("covers exactly the readings in sight, the hollow left out as a hole", () => {
    const range = patchy();
    const polygons = seenPolygons(range);
    // The disc with its hollow and the gap, the ridge, and the patch across north.
    expect(polygons).toHaveLength(3);
    expect(polygons.map((polygon) => polygon.holes.length).sort()).toEqual([0, 0, 1]);
    const distances = rangeDistances();
    let checked = 0;
    for (let bearing = 0; bearing < RANGE_BEARINGS; bearing += 7)
      for (let index = 3; index < distances.length; index += 11) {
        const bearingDeg = (bearing * 360) / RANGE_BEARINGS;
        const meters = distances[index]!;
        if (meters > 25_000) continue;
        const at = destinationPoint(AT, bearingDeg, meters);
        expect(inPolygons(polygons, [at.lon, at.lat]), `${bearingDeg}° ${meters} m`).toBe(patchyRule(bearingDeg, meters));
        checked += 1;
      }
    expect(checked).toBeGreaterThan(1000);
  });

  it("winds outer rings anticlockwise and holes clockwise, closed, each hole inside its own patch", () => {
    for (const polygon of seenPolygons(patchy())) {
      expectValidRing(polygon.outer);
      expect(ringArea(polygon.outer)).toBeGreaterThan(0);
      for (const hole of polygon.holes) {
        expectValidRing(hole);
        expect(ringArea(hole)).toBeLessThan(0);
        for (const corner of hole) expect(pointInRing(corner, polygon.outer)).toBe(true);
      }
    }
  });

  it("is one disc with no hole where all is in sight out to a distance", () => {
    const polygons = seenPolygons(rangeFixture("terrain"));
    expect(polygons).toHaveLength(1);
    expect(polygons[0]!.holes).toEqual([]);
    for (const [x, y] of polygons[0]!.outer) expect(haversineMeters(AT.lat, AT.lon, y, x)).toBeCloseTo(18_000, -2);
  });

  it("goes in the KML as filled polygons with their holes, longitude before latitude", () => {
    const range = patchy();
    const kml = parse(rangeKml(input(range))!);
    const placemark = [...kml.getElementsByTagName("Placemark")].find(
      (each) => each.getElementsByTagName("name")[0]?.textContent === "Ground in sight",
    )!;
    expect(placemark.getElementsByTagName("styleUrl")[0]!.textContent).toBe("#seen");
    const polygons = [...placemark.getElementsByTagName("Polygon")];
    const expected = seenPolygons(range);
    expect(polygons).toHaveLength(expected.length);
    polygons.forEach((polygon, index) => {
      const outer = kmlPairs(polygon.querySelector("outerBoundaryIs coordinates")!);
      expect(outer).toEqual(expected[index]!.outer);
      expectValidRing(outer);
      expect(ringArea(outer)).toBeGreaterThan(0);
      const holes = [...polygon.querySelectorAll("innerBoundaryIs coordinates")].map(kmlPairs);
      expect(holes).toEqual(expected[index]!.holes);
      for (const hole of holes) expect(ringArea(hole)).toBeLessThan(0);
    });
    expect(kml.querySelector('Style[id="seen"] PolyStyle color')!.textContent).toBe("8c5a9013");
  });

  it("goes in the GPX as one track, a closed segment for each ring, latitude and longitude in their own attributes", () => {
    const range = patchy();
    const gpx = parse(rangeGpx(input(range))!);
    const track = [...gpx.getElementsByTagName("trk")].find(
      (each) => each.getElementsByTagName("name")[0]!.textContent === "Ground in sight",
    )!;
    const segments = [...track.getElementsByTagName("trkseg")].map((segment) =>
      [...segment.getElementsByTagName("trkpt")].map((point): [number, number] => [
        Number(point.getAttribute("lon")),
        Number(point.getAttribute("lat")),
      ]),
    );
    expect(segments).toEqual(seenPolygons(range).flatMap((polygon) => [polygon.outer, ...polygon.holes]));
    for (const segment of segments) expectValidRing(segment);
  });
});

/**
 * A deterministic speckle out to 30 km: blocks `across` bearings wide and `deep` metres deep, `share` in 100 in sight.
 * (2, 100, 40) makes over ten thousand patches before any are left out, about what a desktop took 19 s over.
 */
const speckleRule = (across: number, deep: number, share: number) => (bearing: number, meters: number) => {
  if (meters > 30_000) return false;
  const b = Math.floor((bearing * 2) / across);
  const m = Math.floor(meters / deep);
  let hash = (b * 73_856_093) ^ (m * 19_349_663);
  hash = Math.imul(hash ^ (hash >>> 13), 1_274_126_177);
  return ((hash ^ (hash >>> 16)) >>> 0) % 100 < share;
};

/**
 * What making both files of that speckle may cost, in calibration units. It costs about 110 (80 to 140 as measured,
 * on a machine busy with other work); traced once for each file with every patch kept, as it was when a page took
 * 19 s over it, it cost over 800.
 */
const SPECKLE_BUDGET_UNITS = 450;

/** Square metres in a ring near the test's point, from its area in degrees. */
const squareMeters = (ring: Ring) => Math.abs(ringArea(ring)) * 0.5 * 111_320 * 111_320 * Math.cos((AT.lat * Math.PI) / 180);

describe("the range files for broken ground", () => {
  it("are made quickly from a speckled viewshed, of a sensible size, with nothing under the smallest patch kept", () => {
    const range = rangeFixture("terrain", { seen: speckleRule(2, 100, 40) });
    // Measured in units of a calibration loop run beside it, in this thread's CPU time (the server tests'
    // `work-cost.ts`), not in milliseconds: "under 3 s" judged the machine, and one busy with other work took 3.8 s
    // over a third of a second's work. What it costs here is printed as the test runs.
    // Made once, as before: the test's own limit is on the clock, and the work is a third of a second each time.
    let files!: NonNullable<ReturnType<typeof rangeFiles>>;
    const cost = costInUnits(() => {
      files = rangeFiles(input(range))!;
    }, 1);
    console.info(
      `range files of a speckled viewshed: ${cost.units.toFixed(0)} units (${cost.ms.toFixed(0)} ms; a unit ${cost.unitMs.toFixed(1)} ms)`,
    );
    expect(cost.units).toBeLessThan(SPECKLE_BUDGET_UNITS);
    expect(files.gpx.length).toBeLessThan(2_000_000);
    expect(files.kml.length).toBeLessThan(1_000_000);
    expect(files.gpx).toBe(rangeGpx(input(range)));
    expect(files.kml).toBe(rangeKml(input(range)));
    expect(files.trackPoints).toBeGreaterThan(1_000);
    // Very broken ground keeps its largest patches within the most corners, and the files say what went.
    expect(files.trackPoints).toBeLessThan(SEEN_MAX_CORNERS + 1_500);
    expect(files.gpx).toMatch(
      /patches and holes under [\d.]+ ha are left out, \d+% of the ground in sight, and edges simplified to within 5 m/,
    );
    const polygons = seenPolygons(range);
    expect(polygons.length).toBeGreaterThan(50);
    for (const polygon of polygons) {
      expect(squareMeters(polygon.outer)).toBeGreaterThanOrEqual(SEEN_MIN_SQUARE_METERS * 0.9);
      expectValidRing(polygon.outer);
      for (const hole of polygon.holes) {
        expect(squareMeters(hole)).toBeGreaterThanOrEqual(SEEN_MIN_SQUARE_METERS * 0.9);
        expectValidRing(hole);
      }
    }
  });

  it("splits a ring that would pass through the aerial twice: hidden wedges reaching in to it", () => {
    // Hidden from the aerial out to 3 km in two narrow wedges, in sight beyond them: one patch, whose inner edge runs in
    // to the aerial along each wedge.
    const wedges = (bearing: number, meters: number) =>
      meters <= 5_000 && !(meters < 3_000 && ((bearing >= 10 && bearing < 13) || (bearing >= 100 && bearing < 103)));
    const polygons = seenPolygons(rangeFixture("terrain", { seen: wedges }));
    expect(polygons).toHaveLength(1);
    for (const polygon of polygons) {
      expectValidRing(polygon.outer);
      for (const hole of polygon.holes) expectValidRing(hole);
    }
    const hidden = destinationPoint(AT, 11.5, 1_500);
    expect(inPolygons(polygons, [hidden.lon, hidden.lat])).toBe(false);
    const open = destinationPoint(AT, 50, 3_000);
    expect(inPolygons(polygons, [open.lon, open.lat])).toBe(true);
  });
});

describe("the files of a radio's reach", () => {
  // In sight to 2 km; a made-up reach, weak or better to 9 km all round.
  const answer = () =>
    rangeFixture("terrain", {
      seen: (_bearing, meters) => meters <= 2_000,
      reach: { radio: "cb", level: (_bearing, meters) => (meters <= 3_000 ? 3 : meters <= 9_000 ? 1 : 0) },
    });

  it("hold the ground within reach, weak or better, as the map draws it, and say which radio", () => {
    const reached = answer();
    const files = rangeFiles(input(drawnRange(reached)))!;
    const gpx = parse(files.gpx);
    const names = Array.from(gpx.getElementsByTagName("name")).map((name) => name.textContent);
    expect(names).toContain("Within reach of a CB");
    expect(names).toContain("Furthest reach");
    expect(gpx.getElementsByTagName("desc")[0]!.textContent).toMatch(
      /^Estimated radio range from Outpost: where a CB \(27 MHz, .*\) would reach, .*not graded by strength/,
    );
    // The patch reaches out to the reach, not to the 2 km in sight.
    const out = destinationPoint(AT, 90, 7_000);
    expect(inPolygons(seenPolygons(drawnRange(reached)), [out.lon, out.lat])).toBe(true);
    expect(inPolygons(seenPolygons(reached), [out.lon, out.lat])).toBe(false);
    // The answer itself, as before: line of sight, and said so.
    const sight = parse(rangeFiles(input(reached))!.kml);
    expect(Array.from(sight.getElementsByTagName("name")).map((name) => name.textContent)).toContain("Ground in sight");
    expect(sight.getElementsByTagName("description")[0]!.textContent).toMatch(/line of sight only/);
  });
});
