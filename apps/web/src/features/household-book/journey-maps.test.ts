/**
 * The map of each journey in the household book: the offline map under the straight line
 * where an installed region covers it, the whole journey inside the picture with room for
 * its names, the words where there is no map, and a page for each journey on A4 and US
 * Letter. The off-screen map is stood in for (journey-map-fixture.ts); nothing is fetched.
 */
import {
  type BookFacts,
  type BookJourney,
  type BookJourneyRoute,
  type BookStop,
  DEFAULT_BOOK_ANSWERS,
  greatCirclePoint,
  type InstalledRegion,
  type MapSources,
} from "@outpost/shared";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { contentText, measureOf, renderPdf } from "@/lib/print-kit";
import { writeSample } from "@/lib/print-kit/samples";
import { type BookInputs, makeBook } from "./book";
import { gatherJourneyMaps, journeyRoutes, NO_MAP_DRAWN, NO_MAP_HERE, NO_MAP_INSTALLED, NO_MAP_TOO_MANY } from "./journey-gather";
import {
  JOURNEY_MAP_LEAST_HEIGHT,
  JOURNEY_MAP_USUAL_HEIGHT,
  JOURNEY_MAPS_MOST,
  journeyMapBbox,
  journeyMapFrame,
  journeyMapMostHeight,
  journeyMapSvg,
  shortName,
} from "./journey-map";
import { fixtureDraw } from "./journey-map-fixture";
import { routeDrawing } from "./route-drawing";

/** A made-up home on the made-up island the tests use, and places `east` and `north` kilometres from it. */
const HOME = { name: "Home", lat: 52.4, lon: -1.9, country: "GB" };
const KM_LON = 111.32 * Math.cos((HOME.lat * Math.PI) / 180);
const off = (east: number, north: number) => ({ lat: HOME.lat + north / 111.32, lon: HOME.lon + east / KM_LON });

function journey(id: string, name: string, to: { lat: number; lon: number }, nights: number, from = HOME): BookJourney {
  const dy = (to.lat - from.lat) * 111_320;
  const dx = (to.lon - from.lon) * 111_320 * Math.cos((from.lat * Math.PI) / 180);
  const distanceMeters = Math.round(Math.hypot(dx, dy));
  const stops: BookStop[] = Array.from({ length: nights }, (_, index) => {
    const share = (index + 1) / (nights + 1);
    const point = greatCirclePoint(from, to, share);
    return {
      day: index + 1,
      lat: point.lat,
      lon: point.lon,
      alongMeters: Math.round(distanceMeters * share),
      near: `Stop town ${index + 1}`,
      nearMeters: 2_500,
    };
  });
  return {
    destinationId: id,
    name,
    ...to,
    distanceMeters,
    bearingDegrees: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360,
    ground: null,
    walks: [
      { pace: "standard", hours: distanceMeters / 5000, days: nights + 1, stops },
      { pace: "slowest", hours: distanceMeters / 2500, days: nights * 2 + 1, stops: [] },
    ],
    towns: [{ name: "Halfway", ...greatCirclePoint(from, to, 0.5) }],
  };
}

const MEASURE = measureOf("a4");
const routeOf = (each: BookJourney, home = HOME) => ({
  home,
  journey: each,
  stops: each.walks[0]!.stops,
});

const WORLD: [number, number, number, number] = [-180, -85, 180, 85];
const region = (bounds: [number, number, number, number], maxZoom = 14): InstalledRegion =>
  ({ id: "r", tileType: "vector", bounds, minZoom: 0, maxZoom, available: true, status: "installed" }) as InstalledRegion;
const sources = {
  hasTiles: true,
  hasTerrain: false,
  sources: {
    basemap: { type: "vector", tiles: ["/api/maps/tiles/{z}/{x}/{y}.mvt"], minzoom: 0, maxzoom: 14, bounds: WORLD, attribution: "" },
  },
  glyphs: "/map-assets/fonts/{fontstack}/{range}.pbf",
  sprites: { light: "/map-assets/sprites/v4/light" },
  attributions: [
    { name: "OpenStreetMap", html: "© OpenStreetMap contributors", license: "ODbL", url: "https://www.openstreetmap.org/copyright" },
  ],
} as unknown as MapSources;
const mapInput = (regions: InstalledRegion[], over: Partial<MapSources> = {}) => ({
  sources: { ...sources, ...over } as MapSources,
  regions,
  cacheKey: "k",
  origin: "http://outpost.test",
});

/** The journeys the tests walk: a street away, a day east, far north, a long diagonal, and across the antimeridian. */
const NEAR = journey("d-near", "The allotment", off(0.6, 0.3), 0);
const EAST = journey("d-east", "Aunt Vesna's", off(42, 2), 1);
const NORTH = journey("d-north", "The bothy", off(4, 310), 6);
const FAR = journey("d-far", "Cousin Tam's", off(-520, 640), 9);

/** A journey with a route saved from home to its place: by road unless said, bowing `bow` km north of the line at its middle. */
function withRoute(each: BookJourney, bow = 6, mode: BookJourneyRoute["mode"] = "drive", name = "By the A420"): BookJourney {
  const middle = greatCirclePoint(HOME, each, 0.5);
  return {
    ...each,
    route: {
      id: `route-${each.destinationId}`,
      name,
      mode,
      distanceM: Math.round(each.distanceMeters * 1.3),
      durationS: 3_000,
      lines: [
        [
          [HOME.lon, HOME.lat],
          [middle.lon, middle.lat + bow / 111.32],
          [each.lon, each.lat],
        ],
      ],
    },
  };
}

describe("a journey's frame", () => {
  const FIJI = { name: "Home", lat: -17.8, lon: 178.4, country: "FJ" };
  const across = journey("d-across", "The other island", { lat: -16.9, lon: -179.6 }, 1, FIJI);
  const cases: Array<[string, BookJourney, typeof HOME]> = [
    ["a street away", NEAR, HOME],
    ["a day east", EAST, HOME],
    ["far north", NORTH, HOME],
    ["a long diagonal", FAR, HOME],
    ["across the antimeridian", across, FIJI],
  ];

  it.each(cases)("holds the whole journey, %s, well inside the picture at the full width of the text", (_name, each, home) => {
    for (const paper of ["a4", "letter"] as const) {
      const measure = measureOf(paper);
      const most = journeyMapMostHeight({ paper, first: false, nights: each.walks[0]!.stops.length, vehicles: 1 });
      const { size } = journeyMapFrame(routeOf(each, home), measure, most);
      expect(size.width).toBeGreaterThan(measure - 12);
      expect(size.width).toBeLessThanOrEqual(measure);
      expect(size.height).toBeGreaterThanOrEqual(JOURNEY_MAP_LEAST_HEIGHT - 4);
      expect(size.height).toBeLessThanOrEqual(most);
      const { frame, marks } = journeyMapSvg({ route: routeOf(each, home), map: null, measure, mostHeight: most });
      expect(marks.map((mark) => mark.what)).toEqual(["home", "end", ...each.walks[0]!.stops.map(() => "stop")]);
      // Every mark at least 14 points inside the frame: its disc and a line of lettering beside it are not cut.
      for (const mark of marks) {
        expect(mark.x, `${mark.what} x`).toBeGreaterThanOrEqual(frame.x + 14);
        expect(mark.x, `${mark.what} x`).toBeLessThanOrEqual(frame.x + frame.width - 14);
        expect(mark.y, `${mark.what} y`).toBeGreaterThanOrEqual(frame.y + 14);
        expect(mark.y, `${mark.what} y`).toBeLessThanOrEqual(frame.y + frame.height - 14);
      }
      // And the journey fills the picture one way or the other: it is not a speck in the middle.
      const [start, end] = marks;
      const filled = Math.max(Math.abs(end!.x - start!.x) / frame.width, Math.abs(end!.y - start!.y) / frame.height);
      if (each !== NEAR) expect(filled).toBeGreaterThan(0.6);
    }
  });

  it("gives a journey north a tall map and a journey east a lower one that still uses the page, and never less than about three kilometres across", () => {
    const most = journeyMapMostHeight({ paper: "a4", first: false, nights: 0, vehicles: 1 });
    expect(journeyMapFrame(routeOf(NORTH), MEASURE, most).size.height).toBeGreaterThan(most - 5);
    const east = journeyMapFrame(routeOf(EAST), MEASURE, most).size.height;
    expect(east).toBeGreaterThan(JOURNEY_MAP_USUAL_HEIGHT - 5);
    expect(east).toBeLessThanOrEqual(JOURNEY_MAP_USUAL_HEIGHT);
    // On a full page (the section's first, many nights), as low as the page asks.
    const full = journeyMapMostHeight({ paper: "letter", first: true, nights: 4, vehicles: 2 });
    expect(full).toBeLessThan(JOURNEY_MAP_USUAL_HEIGHT);
    expect(journeyMapFrame(routeOf(EAST), measureOf("letter"), full).size.height).toBeGreaterThan(full - 5);
    const { bbox } = journeyMapFrame(routeOf(NEAR), MEASURE, most);
    expect((bbox[2] - bbox[0]) * KM_LON).toBeGreaterThan(3);
  });

  it("puts each mark where the map has that position: on the cross of a picture placed by other arithmetic", () => {
    const most = journeyMapMostHeight({ paper: "a4", first: false, nights: 1, vehicles: 1 });
    const { size, frame } = journeyMapFrame(routeOf(EAST), MEASURE, most);
    const { marks, frame: box } = journeyMapSvg({ route: routeOf(EAST), map: null, measure: MEASURE, mostHeight: most });
    const mx = (lon: number) => (lon + 180) / 360;
    const my = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
    const scale = size.width / size.pixels.width;
    const world = 512 * 2 ** frame.zoom * scale;
    const expected = (point: { lat: number; lon: number }) => [
      box.x + box.width / 2 + (mx(point.lon) - mx(frame.center.lon)) * world,
      box.height / 2 + (my(point.lat) - my(frame.center.lat)) * world,
    ];
    for (const [index, point] of [HOME, EAST, ...EAST.walks[0]!.stops].entries()) {
      const [x, y] = expected(point);
      expect(marks[index]!.x).toBeCloseTo(x!, 3);
      expect(marks[index]!.y).toBeCloseTo(y!, 3);
    }
  });

  it("draws a saved route under the line, bold in ink, in the key, and takes in all of it", () => {
    const most = journeyMapMostHeight({ paper: "a4", first: false, nights: 1, vehicles: 1, routed: true });
    const plain = journeyMapSvg({ route: routeOf(EAST), map: null, measure: MEASURE, mostHeight: most });
    expect(plain.svg).not.toContain("data-route");
    expect(plain.svg).not.toContain("The saved route");
    // Bowed 30 km north of a line about 42 km long: the map is deeper to hold it.
    const routed = withRoute(EAST, 30);
    const drawn = journeyMapSvg({ route: routeOf(routed), map: null, measure: MEASURE, mostHeight: most });
    expect(drawn.svg).toContain('data-route="route-d-east"');
    expect(drawn.svg).toContain("The saved route");
    // Under the straight line, so the line stays on top.
    expect(drawn.svg.indexOf("data-route")).toBeLessThan(drawn.svg.indexOf("data-line"));
    const top = journeyMapBbox(routeOf(routed))[3];
    expect(top).toBeGreaterThan(greatCirclePoint(HOME, EAST, 0.5).lat + 30 / 111.32);
    expect(top).toBeGreaterThan(journeyMapBbox(routeOf(EAST))[3]);
  });

  it("leaves less height for the map on the first journey's page, for more nights and more vehicles, and on US Letter", () => {
    const base = { paper: "a4" as const, first: false, nights: 6, vehicles: 1 };
    const height = journeyMapMostHeight(base);
    expect(journeyMapMostHeight({ ...base, first: true })).toBeLessThan(height);
    expect(journeyMapMostHeight({ ...base, nights: 9 })).toBeLessThan(height);
    expect(journeyMapMostHeight({ ...base, vehicles: 4 })).toBeLessThan(height);
    expect(journeyMapMostHeight({ ...base, paper: "letter" })).toBeLessThan(height);
    expect(journeyMapMostHeight({ ...base, routed: true })).toBeLessThan(height);
    // A saved route's key and words come out of the map on the fullest page, to a little lower than the least.
    expect(journeyMapMostHeight({ paper: "letter", first: true, nights: 30, vehicles: 9, routed: true })).toBe(
      JOURNEY_MAP_LEAST_HEIGHT - 40,
    );
    expect(journeyMapMostHeight({ paper: "letter", first: true, nights: 30, vehicles: 9 })).toBe(JOURNEY_MAP_LEAST_HEIGHT);
  });
});

describe("the names on a journey's map", () => {
  const most = journeyMapMostHeight({ paper: "a4", first: false, nights: 0, vehicles: 1 });
  const inside = (name: string, each: BookJourney, home = HOME) => {
    const { frame, labels, svg } = journeyMapSvg({ route: routeOf(each, home), map: null, measure: MEASURE, mostHeight: most });
    for (const { box } of labels) {
      expect(box.x, name).toBeGreaterThanOrEqual(frame.x);
      expect(box.y, name).toBeGreaterThanOrEqual(frame.y);
      expect(box.x + box.width, name).toBeLessThanOrEqual(frame.x + frame.width);
      expect(box.y + box.height, name).toBeLessThanOrEqual(frame.y + frame.height);
    }
    const [a, b] = labels;
    const apart =
      a!.box.x + a!.box.width <= b!.box.x ||
      b!.box.x + b!.box.width <= a!.box.x ||
      a!.box.y + a!.box.height <= b!.box.y ||
      b!.box.y + b!.box.height <= a!.box.y;
    expect(apart, name).toBe(true);
    return { labels, svg };
  };

  it("names the start and the end, each inside the frame and clear of the other, whichever way the journey runs", () => {
    for (const each of [
      NEAR,
      EAST,
      NORTH,
      FAR,
      journey("d-west", "West Farm", off(-30, -1), 0),
      journey("d-south", "South Lodge", off(0, -80), 2),
    ]) {
      const { labels } = inside(each.name, each);
      expect(labels.map((label) => label.words)).toEqual(["Home", each.name]);
    }
  });

  it("cuts a very long name short on the map, at a word, and keeps a name of ordinary length whole", () => {
    const long = "Great-aunt Wilhelmina's smallholding beyond the reservoir at Upper Nethercombe";
    expect(shortName("Aunt Vesna's")).toBe("Aunt Vesna's");
    expect(shortName(long)).toBe("Great-aunt Wilhelmina's...");
    expect(shortName("Llanfairpwllgwyngyllgogerychwyrndrobwll")).toBe("Llanfairpwllgwyngyllgogerychwyr...");
    const home = { ...HOME, name: "The old schoolhouse at the top of Windmill Lane, by the pond" };
    const { labels } = inside("long", journey("d-long", long, off(42, 2), 0), home);
    expect(labels[0]!.words).toBe("The old schoolhouse at the top...");
    expect(labels[1]!.words).toBe("Great-aunt Wilhelmina's...");
  });

  it("keeps a name that reads right to left, whole, as words a search finds", () => {
    const { labels, svg } = inside("rtl", journey("d-rtl", "بيت جدتي", off(-25, 12), 0), { ...HOME, name: "הבית שלנו" });
    expect(labels.map((label) => label.words)).toEqual(["הבית שלנו", "بيت جدتي"]);
    expect(svg).toContain(">بيت جدتي</text>");
    expect(svg).toContain(">הבית שלנו</text>");
  });
});

describe("the offline map under a journey", () => {
  const answers = { ...DEFAULT_BOOK_ANSWERS, paper: "a4" as const, vehicles: [] };
  const facts = (journeys: BookJourney[]) => ({ home: HOME, journeys }) as Pick<BookFacts, "home" | "journeys">;

  it("is drawn for each journey at the frame the book prints it in, from the installed map's own style", async () => {
    const { draw, asked } = fixtureDraw([]);
    const routes = journeyRoutes(answers, facts([EAST, NORTH]));
    const got = await gatherJourneyMaps(routes, mapInput([region([-11, 49, 3, 61])]), MEASURE, draw);
    expect(got.missing).toEqual({});
    expect(Object.keys(got.maps)).toEqual(["d-east", "d-north"]);
    expect(asked).toHaveLength(2);
    for (const [index, each] of routes.entries()) {
      const { frame, size } = journeyMapFrame(each.route, MEASURE, each.mostHeight);
      expect(asked[index]!.frame).toEqual(frame);
      expect(asked[index]!.pixels).toEqual(size.pixels);
      const map = got.maps[each.route.journey.destinationId]!;
      expect(map.pieces).toHaveLength(1);
      expect(map.pieces[0]!.width).toBeCloseTo(size.width, 3);
      expect(map.pieces[0]!.height).toBeCloseTo(size.height, 3);
      expect(map.credits).toContain("OpenStreetMap");
      expect(map.uncovered).toBeNull();
      const { svg } = journeyMapSvg({ route: each.route, map, measure: MEASURE, mostHeight: each.mostHeight });
      expect(svg).toContain(`href="data:image/jpeg;base64,`);
      expect(svg).toContain(`data-line="${each.route.journey.destinationId}"`);
    }
  });

  it("draws nothing and says why on every journey when no offline map is installed", async () => {
    const { draw, asked } = fixtureDraw([]);
    const got = await gatherJourneyMaps(journeyRoutes(answers, facts([EAST, NORTH])), mapInput([], { hasTiles: false }), MEASURE, draw);
    expect(asked).toHaveLength(0);
    expect(got.maps).toEqual({});
    expect(got.missing).toEqual({ "d-east": NO_MAP_INSTALLED, "d-north": NO_MAP_INSTALLED });
    expect(NO_MAP_INSTALLED).toBe(
      "No offline map is installed on this Outpost, so there is no map under this journey. Add a region for this area under Maps, Offline maps, and make the book again for a map here.",
    );
  });

  it("draws the journeys a region covers and says which it does not", async () => {
    const { draw, asked } = fixtureDraw([]);
    // A region round home that reaches the day east, and not the north of the long journey.
    const local = region([-5, 52.1, -1.0, 55]);
    const got = await gatherJourneyMaps(journeyRoutes(answers, facts([EAST, FAR])), mapInput([local]), MEASURE, draw);
    expect(Object.keys(got.maps)).toEqual(["d-east", "d-far"]);
    expect(got.maps["d-east"]!.uncovered).toBeNull();
    // Mostly outside the region: drawn, and the caption says how much shows only coastlines.
    expect(got.maps["d-far"]!.uncovered).toMatch(
      /^About [6-9]\d% of this map's area has no offline map installed and shows only coastlines and borders\.$/,
    );
    expect(asked).toHaveLength(2);
    // Nowhere near: no map, and nothing asked of the off-screen map.
    const elsewhere = await gatherJourneyMaps(journeyRoutes(answers, facts([EAST])), mapInput([region([10, 40, 12, 42])]), MEASURE, draw);
    expect(elsewhere.maps).toEqual({});
    expect(elsewhere.missing).toEqual({ "d-east": NO_MAP_HERE });
    expect(asked).toHaveLength(2);
  });

  it("counts a region on the far side of the 180° meridian for a journey that crosses it", async () => {
    const { draw } = fixtureDraw([]);
    const fiji = { name: "Home", lat: -17.8, lon: 178.4, country: "FJ" };
    const across = journey("d-across", "The other island", { lat: -16.9, lon: -179.6 }, 0, fiji);
    const routes = journeyRoutes(answers, { home: fiji, journeys: [across] });
    // Two regions, one either side of the meridian, between them covering the picture.
    const got = await gatherJourneyMaps(routes, mapInput([region([170, -25, 180, -10]), region([-180, -25, -170, -10])]), MEASURE, draw);
    expect(got.missing).toEqual({});
    expect(got.maps["d-across"]!.uncovered).toBeNull();
  });

  it("says when the region is kept in less detail than the map's scale needs", async () => {
    const { draw } = fixtureDraw([]);
    const got = await gatherJourneyMaps(journeyRoutes(answers, facts([NEAR])), mapInput([region([-11, 49, 3, 61], 8)]), MEASURE, draw);
    expect(got.maps["d-near"]!.uncovered).toBe(
      "All of this map's area is drawn from a region kept in less detail than this scale needs (to zoom 8), so with fewer roads and names.",
    );
  });

  it("says so when this device cannot draw a map, and goes on to the next journey", async () => {
    let calls = 0;
    const { draw } = fixtureDraw([]);
    const got = await gatherJourneyMaps(
      journeyRoutes(answers, facts([EAST, NORTH])),
      mapInput([region(WORLD)]),
      MEASURE,
      async (...args) => {
        calls += 1;
        if (calls === 1) throw new Error("WebGL context lost");
        return draw(...args);
      },
    );
    expect(got.missing).toEqual({ "d-east": NO_MAP_DRAWN });
    expect(Object.keys(got.maps)).toEqual(["d-north"]);
  });

  it(`draws a map for the first ${JOURNEY_MAPS_MOST} journeys only, and says so on the rest`, async () => {
    const { draw, asked } = fixtureDraw([]);
    const many = Array.from({ length: JOURNEY_MAPS_MOST + 2 }, (_, index) =>
      journey(`d${index}`, `Place ${index + 1}`, off(10 + index * 3, index * 2 - 9), 0),
    );
    const got = await gatherJourneyMaps(journeyRoutes(answers, facts(many)), mapInput([region(WORLD)]), MEASURE, draw);
    expect(asked).toHaveLength(JOURNEY_MAPS_MOST);
    expect(Object.keys(got.maps)).toHaveLength(JOURNEY_MAPS_MOST);
    expect(got.missing).toEqual({ [`d${JOURNEY_MAPS_MOST}`]: NO_MAP_TOO_MANY, [`d${JOURNEY_MAPS_MOST + 1}`]: NO_MAP_TOO_MANY });
  });
});

// ── The pages ───────────────────────────────────────────────────────────────

const bookFacts = (journeys: BookJourney[], home: typeof HOME = HOME): BookFacts => ({
  home,
  help: [],
  keepAway: [],
  floodZones: null,
  planningZones: null,
  climate: null,
  terrain: false,
  journeys,
  notMeasured: [],
});

const bookInputs = (journeys: BookJourney[], over: Partial<BookInputs> = {}, paper: "a4" | "letter" = "a4", home = HOME): BookInputs => ({
  answers: {
    ...DEFAULT_BOOK_ANSWERS,
    householdName: "The Rowans",
    paper,
    sections: ["journeys"],
    notesPages: 0,
    destinations: journeys.map((each) => ({ id: each.destinationId, name: each.name, markerId: null, contactId: null, note: "" })),
    vehicles: [
      { id: "v1", name: "The van", rangeKm: 400, seats: 3, note: "" },
      { id: "v2", name: "The small car", rangeKm: 250, seats: 4, note: "" },
    ],
  },
  facts: bookFacts(journeys, home),
  household: null,
  outlook: null,
  missing: [],
  people: [],
  opened: new Map(),
  medicalContacts: {},
  plans: [],
  emergencyContacts: [],
  comms: null,
  markers: [],
  destinationContacts: {},
  entries: [],
  made: new Date(Date.UTC(2026, 11, 20)),
  today: "2026-12-20",
  previous: null,
  supplies: null,
  grab: null,
  repeaters: [],
  ...over,
});

/** The book of these journeys with the map drawn under each from the made-up picture, as the screen makes it. */
async function bookWithMaps(journeys: BookJourney[], paper: "a4" | "letter", regions: InstalledRegion[], home = HOME) {
  const inputs = bookInputs(journeys, {}, paper, home);
  const crosses = [home, ...journeys, ...journeys.flatMap((each) => each.walks[0]!.stops)];
  const drawn = await gatherJourneyMaps(
    journeyRoutes(inputs.answers, inputs.facts),
    mapInput(regions),
    measureOf(paper),
    fixtureDraw(crosses).draw,
  );
  return makeBook({ ...inputs, journeyMaps: drawn.maps, journeyMapsMissing: drawn.missing });
}

async function pagesOf(bytes: Uint8Array): Promise<string[]> {
  const pdf = await getDocument({ data: bytes.slice() }).promise;
  const pages: string[] = [];
  for (let number = 1; number <= pdf.numPages; number += 1)
    pages.push(
      (await (await pdf.getPage(number)).getTextContent()).items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " "),
    );
  return pages;
}

describe("a journey's page in the book", () => {
  it("has the map with the start and end named, the distance and direction, the stops and the map's credit", async () => {
    const book = await bookWithMaps([EAST], "a4", [region(WORLD)]);
    const words = contentText(book.document.content);
    expect(words).toContain("To Aunt Vesna's");
    expect(words).toMatch(/From Home: 42 km in a straight line, setting out E \(8\d°\)\./);
    expect(words).toContain("Map: Home to Aunt Vesna's");
    expect(words).toContain(
      "The straight line from Home to Aunt Vesna's on the offline map installed on this Outpost. It is not a route: the way on the ground is longer. Night stops: 1, ",
    );
    expect(words).toMatch(/Map: .*OpenStreetMap/);
    expect(words).toContain("At the fit pace, numbered on the map.");
    expect(words).toContain("Stop town 1 (2.5 km away)");
    expect(words).not.toContain("No map under this journey");
    expect(words).not.toContain("A drawing of the straight line");
    expect(book.summary.journeys).toEqual(["Aunt Vesna's: 42 km"]);
  });

  it("says plainly that there is no map and why, and still gives the drawing, the distance, the direction and the stops", () => {
    const book = makeBook(bookInputs([EAST], { journeyMaps: {}, journeyMapsMissing: { "d-east": NO_MAP_INSTALLED } }));
    const words = contentText(book.document.content);
    expect(words).toContain("No map under this journey");
    expect(words).toContain("No offline map is installed on this Outpost, so there is no map under this journey.");
    expect(words).toContain("Add a region for this area under Maps, Offline maps, and make the book again for a map here.");
    expect(words).toMatch(/From Home: 42 km in a straight line, setting out E/);
    expect(words).toContain(
      "A drawing of the straight line from home to Aunt Vesna's, with the night stops and towns near it. Night stops: 1, ",
    );
    expect(words).toContain("At the fit pace, numbered on the drawing.");
    expect(words).toContain("Halfway");
    expect(words).toContain("The roads are not known to Outpost.");
    expect(words).not.toContain("Map: Home to");
  });

  it("keys the saved route on the map, and gives it with how long it is and takes as the route by road", async () => {
    const book = await bookWithMaps([withRoute(EAST)], "a4", [region(WORLD)]);
    const words = contentText(book.document.content);
    expect(words).toContain("It is not a route: the way on the ground is longer. Night stops: 1, ");
    expect(words).toContain(
      "Your route by road is the one saved as “By the A420”: 55 km, about 50 min of driving with no stops. Keep a paper road map with this book, and agree a second route.",
    );
    expect(words).not.toContain("The roads are not known to Outpost.");
    // The summary the next book compares itself with is as it was.
    expect(book.summary.journeys).toEqual(["Aunt Vesna's: 42 km"]);
  });

  it("draws a saved walk on the drawing where there is no map, and keeps the roads' words for one not driven", () => {
    const book = makeBook(
      bookInputs([withRoute(EAST, 6, "walk", "Over the hill")], { journeyMaps: {}, journeyMapsMissing: { "d-east": NO_MAP_INSTALLED } }),
    );
    const words = contentText(book.document.content);
    expect(words).toContain(
      "with the night stops and towns near it. The bold line is the route saved as “Over the hill”: 55 km, about 50 min of walking with no stops.",
    );
    expect(words).toContain("The roads are not known to Outpost.");
    expect(words).not.toContain("Your route by road");
    const items = routeDrawing(routeOf(withRoute(EAST)), { x: 0, y: 0, width: 400, height: 260 });
    expect(items.filter((item) => item.kind === "line" && item.width === 2.4)).toHaveLength(2);
    expect(items.some((item) => item.kind === "text" && item.text.startsWith("Thin, the straight line; bold, the saved route"))).toBe(true);
    const plain = routeDrawing(routeOf(EAST), { x: 0, y: 0, width: 400, height: 260 });
    expect(plain.some((item) => item.kind === "text" && item.text === "A straight line, not a road: a drawing to use with a map")).toBe(
      true,
    );
  });

  it("is as it was, with the drawing and no words about a map, when no map was asked for", () => {
    const words = contentText(makeBook(bookInputs([EAST])).document.content);
    expect(words).toContain("A drawing of the straight line from home to Aunt Vesna's");
    expect(words).not.toContain("No map under this journey");
  });

  /** The journeys of the page tests: every direction, a street away to 800 km, up to nine nights, a long name and one that reads right to left. */
  const SEVEN = [
    EAST,
    NORTH,
    FAR,
    NEAR,
    journey("d-long", "Great-aunt Wilhelmina's smallholding beyond the reservoir at Upper Nethercombe", off(-70, -45), 3),
    journey("d-rtl", "بيت جدتي", off(-25, 12), 1),
    journey("d-south", "South Lodge", off(3, -160), 4),
  ];

  /** Each journey on one page and no more, in order from the section's first page, each page holding `also`. */
  function expectAPageEach(pages: string[], journeys: BookJourney[], also: string[]) {
    // The first journey shares the section's first page, with its numbered title and the note on how they are worked out.
    const first = pages.findIndex((page) => page.includes("How these are worked out"));
    expect(first).toBeGreaterThan(0);
    expect(pages[first]).toContain("Journeys");
    for (const [index, each] of journeys.entries()) {
      const page = pages[first + index]!;
      // pdf.js gives a right-to-left name in its own order: the heading's first word is enough.
      expect(page, each.name).toContain(each.destinationId === "d-rtl" ? "To " : `To ${each.name}`);
      expect(page, each.name).toContain("in a straight line, setting out");
      expect(page, each.name).toContain("Hours walking");
      expect(page, each.name).toContain("The roads are not known to Outpost.");
      // The last line of the page's own words: nothing of it ran over.
      expect(page, each.name).toContain("The small car: about 250 km");
      for (const words of also) expect(page, each.name).toContain(words);
      // The footer, with the book's name and the page's number.
      expect(page, each.name).toMatch(/The Rowans: household book \d+ Made 20 December 2026/);
    }
    expect(pages[first + journeys.length] ?? "").not.toContain("The roads are not known to Outpost.");
    expect(pages.filter((page) => page.includes("The roads are not known to Outpost."))).toHaveLength(journeys.length);
  }

  it.each(["a4", "letter"] as const)(
    "keeps every journey on a page of its own on %s, map, tables and vehicles together, with long and right-to-left names",
    async (paper) => {
      const book = await bookWithMaps(SEVEN, paper, [region([-11, 49, 3, 61])]);
      const printed = await renderPdf(book.document);
      writeSample(`journey-maps-${paper}`, printed.bytes);
      const file = new TextDecoder("latin1").decode(printed.bytes);
      expect(file.match(/\/Subtype \/Image/g)?.length).toBe(SEVEN.length);
      expectAPageEach(await pagesOf(printed.bytes), SEVEN, [
        "Where you are going",
        "along the middle of the map",
        "on the offline map installed on this Outpost",
      ]);
    },
    120_000,
  );

  it.each(["a4", "letter"] as const)(
    "keeps every journey on a page of its own on %s with no map installed, the words saying so on each",
    async (paper) => {
      const inputs = bookInputs(SEVEN, {}, paper);
      const drawn = await gatherJourneyMaps(
        journeyRoutes(inputs.answers, inputs.facts),
        mapInput([], { hasTiles: false }),
        measureOf(paper),
      );
      const printed = await renderPdf(makeBook({ ...inputs, journeyMaps: drawn.maps, journeyMapsMissing: drawn.missing }).document);
      writeSample(`journey-maps-no-map-${paper}`, printed.bytes);
      expect(new TextDecoder("latin1").decode(printed.bytes)).not.toContain("/Subtype /Image");
      expectAPageEach(await pagesOf(printed.bytes), SEVEN, [
        "No map under this journey",
        "No offline map is installed on this Outpost",
        "A straight line, not a road: a drawing to use with a map",
      ]);
    },
    120_000,
  );

  it("keeps every journey with a saved route on a page of its own on US Letter, the route's key and words with it", async () => {
    const routed = SEVEN.map((each) =>
      withRoute(each, Math.max(1, each.distanceMeters / 8000), "drive", "The long way round by the coast road"),
    );
    const book = await bookWithMaps(routed, "letter", [region([-11, 49, 3, 61])]);
    const printed = await renderPdf(book.document);
    writeSample("journey-maps-routes-letter", printed.bytes);
    const pages = await pagesOf(printed.bytes);
    const first = pages.findIndex((page) => page.includes("How these are worked out"));
    for (const [index, each] of routed.entries()) {
      const page = pages[first + index]!;
      expect(page, each.name).toContain(each.destinationId === "d-rtl" ? "To " : `To ${each.name}`);
      expect(page, each.name).toContain("The saved route");
      expect(page, each.name).toContain("Your route by road is the one saved as");
      expect(page, each.name).toContain("The small car: about 250 km");
    }
    expect(pages.filter((page) => page.includes("Your route by road is the one saved as"))).toHaveLength(routed.length);
  }, 120_000);

  it.runIf(process.env.OUTPOST_PRINT_SAMPLES)(
    "writes a sample to look at: a region that covers only some of the journeys",
    async () => {
      const some = await bookWithMaps([EAST, FAR, NEAR], "a4", [region([-2.4, 52.1, -1.0, 52.7])]);
      writeSample("journey-maps-part-covered-a4", (await renderPdf(some.document)).bytes);
    },
    120_000,
  );
});
