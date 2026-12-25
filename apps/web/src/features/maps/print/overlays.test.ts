import type { Bbox, InstalledRegion, MapSources, MarkerDto, TrackDto, TrackWithGeometryDto } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { rememberHeard } from "@/features/heard/heard";
import { drawnRange, setRangesShown } from "@/features/repeaters/map/range";
import { rangeFixture } from "@/features/repeaters/map/range-fixture";
import { graticule } from "@/lib/map/graticule";
import { FALLBACK_THEME } from "@/lib/map/palette";
import { boxAtScale, frameOfBox } from "@/lib/map/scale";
import { BASE_LAYER_IDS, SOURCE_IDS } from "@/lib/map/style";
import { pageGeometry } from "@/lib/pdf/paper";
import { setMapMoment } from "../grey-line/time";
import { creditsFor } from "../map-footer";
import { printedAddress, printedCredits } from "./credits";
import { overlayOn, PRINT_OVERLAYS, type PrintContext, type PrintOverlay, type PrintSelection, partsOn, printStyle } from "./overlays";

const a4 = pageGeometry("a4", "portrait");
const bbox = boxAtScale({ lat: 54.5, lon: -3.1 }, 25_000, a4.mapPixels);
const WORLD: Bbox = [-180, -85, 180, 85];

const ATTRIBUTIONS = [
  {
    name: "Protomaps, OpenStreetMap",
    html: '<a href="https://protomaps.com">Protomaps</a> © <a href="https://openstreetmap.org">OpenStreetMap</a>',
    license: "ODbL 1.0",
    url: "https://www.openstreetmap.org/copyright",
  },
  {
    name: "Mapterhorn",
    html: '© <a href="https://mapterhorn.com/attribution">Mapterhorn</a>',
    license: "Various",
    url: "https://mapterhorn.com/attribution",
  },
];

const sources: MapSources = {
  hasTiles: true,
  hasTerrain: true,
  sources: {
    basemap: { type: "vector", tiles: ["/api/maps/tiles/{z}/{x}/{y}.mvt"], minzoom: 0, maxzoom: 14, bounds: WORLD, attribution: "" },
    terrain: {
      type: "raster-dem",
      tiles: ["/api/maps/terrain/{z}/{x}/{y}.webp"],
      minzoom: 0,
      maxzoom: 12,
      bounds: WORLD,
      tileSize: 512,
      encoding: "terrarium",
      attribution: "",
    },
  },
  glyphs: "/map-assets/fonts/{fontstack}/{range}.pbf",
  sprites: { light: "/map-assets/sprites/v4/light" },
  bounds: WORLD,
  minZoom: 0,
  maxZoom: 14,
  attribution: "",
  attributions: ATTRIBUTIONS,
};

const region = (tileType: "vector" | "terrain", maxZoom: number): InstalledRegion => ({
  id: tileType,
  regionId: null,
  name: tileType,
  tileType,
  bounds: WORLD,
  minZoom: 0,
  maxZoom,
  sizeBytes: 1,
  sourceBuild: null,
  installedAt: 1,
  locationId: "l",
  locationName: "Internal storage",
  available: true,
  status: "installed",
});

const marker = (id: string, lat: number, lon: number): MarkerDto => ({
  id,
  name: id,
  note: "",
  lat,
  lon,
  color: "teal",
  icon: "pin",
  isFavorite: false,
  noteId: null,
  createdAt: 0,
  updatedAt: 0,
});

const track = (id: string, bounds: Bbox): TrackDto => ({
  id,
  name: `Route ${id}`,
  description: "",
  color: "red",
  sourceFilename: null,
  distanceMeters: 1,
  ascentMeters: null,
  pointCount: 2,
  bounds,
  createdAt: 0,
  updatedAt: 0,
});
const lines = (item: TrackDto): TrackWithGeometryDto => ({
  ...item,
  geojson: {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: [
            [item.bounds![0], item.bounds![1]],
            [item.bounds![2], item.bounds![3]],
          ],
        },
      },
    ],
  },
});

const here = track("a", [-3.11, 54.49, -3.09, 54.51]);
const hidden = track("b", [-3.12, 54.495, -3.1, 54.505]);
const elsewhere = track("c", [10, 10, 11, 11]);

function context(change: Partial<PrintContext> = {}): PrintContext {
  return {
    bbox,
    zoom: frameOfBox(bbox, a4.mapPixels).zoom,
    theme: FALLBACK_THEME.light,
    sources,
    regions: [region("vector", 14), region("terrain", 12)],
    markers: [marker("in", 54.5, -3.1), marker("out", 10, 10)],
    tracks: [here, hidden, elsewhere],
    geometries: [lines(here), lines(hidden)],
    graticule: graticule(bbox, a4.map, "dms"),
    live: { hillshade: true, contours: false, hiddenTracks: ["b"] },
    ...change,
  };
}

const nothing: PrintSelection = { overlays: {}, parts: {} };
const base = { origin: "http://outpost.test", cacheKey: "k" };
const overlay = (id: string) => PRINT_OVERLAYS.find((item) => item.id === id)!;
const layerIds = (style: { layers: Array<{ id: string }> }) => style.layers.map((layer) => layer.id);
const data = (style: ReturnType<typeof printStyle>["style"], source: string) =>
  (style.sources[source] as unknown as { data: { features: Array<{ properties: Record<string, unknown> }> } }).data.features;

describe("what can be put on a printed map", () => {
  it("starts from what the map on screen shows", () => {
    const on = (id: string) => overlayOn(overlay(id), context(), nothing);
    expect(on("names")).toBe(true);
    expect(on("hillshade")).toBe(true);
    expect(on("contours")).toBe(false);
    expect(on("routes")).toBe(true);
    expect(on("places")).toBe(true);
    expect(on("graticule")).toBe(false);
    // Only the route showing on screen starts ticked; the hidden one is offered, the distant one is not.
    expect(overlay("routes").parts!(context())).toEqual([
      { id: "a", label: "Route a", initially: true },
      { id: "b", label: "Route b", initially: false },
    ]);
    expect([...partsOn(overlay("routes"), context(), nothing)]).toEqual(["a"]);
  });

  it("says why something cannot be drawn, and leaves it off whatever is ticked", () => {
    const flat = context({ regions: [region("vector", 14)] });
    expect(overlay("contours").unavailable!(flat)).toBe("No terrain is downloaded, so there is nothing to draw this from.");
    expect(overlayOn(overlay("contours"), flat, { overlays: { contours: true }, parts: {} })).toBe(false);

    const far: PrintContext = { ...context(), zoom: 7.5 };
    // Contour lines start at zoom 9, which at 54.5°N is 40,075,016.686 × cos 54.5° / (512 × 2⁹) = 88.77 m to a map
    // pixel, and a map pixel is 0.0254 / 120 m of paper: 1:419,000.
    expect(overlay("contours").unavailable!(far)).toBe(
      "Not drawn at this scale: there would be too many to read. They appear from about 1:419,000.",
    );
    expect(overlay("hillshade").unavailable!(far)).toBeUndefined();

    expect(overlay("routes").unavailable!(context({ tracks: [elsewhere] }))).toBe(
      "None of your drawn or recorded routes crosses this area.",
    );
    // Not "no routes": a route from Directions has a tick box of its own.
    expect(overlay("routes").unavailable!(context({ tracks: [] }))).toBe("You have no drawn or recorded routes yet.");
    expect(overlay("places").unavailable!(context({ markers: [marker("out", 10, 10)] }))).toBe(
      "None of your saved places is in this area.",
    );
    expect(overlay("places").hint!(context())).toBe("1 place in this area.");
    expect(overlay("contours").hint!(context())).toMatch(/^Every 20 m, heavier and with its height every 100 m\./);
  });

  it("builds a light style with only what is ticked switched on", () => {
    const { style, usesTerrain } = printStyle(context(), nothing, PRINT_OVERLAYS, base);
    expect(style.name).toBe("Outpost light");
    expect(usesTerrain).toBe(true);
    expect(layerIds(style)).toContain(BASE_LAYER_IDS.hillshade);
    expect(layerIds(style)).not.toContain(BASE_LAYER_IDS.contourLines);
    expect(layerIds(style)).not.toContain("print-graticule");
    // The saved place on the page and the route showing on screen; nothing else is given any data.
    expect(data(style, "o-markers").map((feature) => feature.properties.id)).toEqual(["in"]);
    expect(data(style, "o-tracks").map((feature) => feature.properties.id)).toEqual(["a"]);
    for (const empty of ["o-box", "o-measure", "o-draw", "o-location", "o-coverage", "o-profile"]) expect(data(style, empty)).toEqual([]);
    // No route is "selected" on paper.
    expect(data(style, "o-tracks")[0]!.properties.selected).toBe(false);
  });

  it("follows the ticks", () => {
    const selection: PrintSelection = {
      overlays: { names: false, hillshade: false, contours: true, places: false, graticule: true },
      parts: { routes: { a: false, b: true } },
    };
    const { style, usesTerrain } = printStyle(context(), selection, PRINT_OVERLAYS, base);
    expect(usesTerrain).toBe(true);
    expect(layerIds(style)).not.toContain(BASE_LAYER_IDS.hillshade);
    expect(layerIds(style)).toEqual(expect.arrayContaining([BASE_LAYER_IDS.contourLines, BASE_LAYER_IDS.contourLabels, "print-graticule"]));
    expect(data(style, "o-markers")).toEqual([]);
    expect(data(style, "o-tracks").map((feature) => feature.properties.id)).toEqual(["b"]);
    // No names from the basemap; the heights on contour lines are not place names and stay.
    const named = style.layers.filter((layer) => layer.type === "symbol" && layer.source === SOURCE_IDS.basemap);
    expect(named).toEqual([]);
    // One line across the map for every tick round its edge.
    const ticks = context().graticule;
    expect(data(style, "print-graticule")).toHaveLength(ticks.longitudes.length + ticks.latitudes.length);

    const plain = printStyle(context(), { overlays: { hillshade: false }, parts: {} }, PRINT_OVERLAYS, base);
    expect(plain.usesTerrain).toBe(false);
  });

  it("draws the page in the chosen style, the standard map when none is chosen", () => {
    expect(printStyle(context(), nothing, PRINT_OVERLAYS, { ...base, mapStyle: "standard" }).style).toEqual(
      printStyle(context(), nothing, PRINT_OVERLAYS, base).style,
    );
    const lowInk = printStyle(context(), nothing, PRINT_OVERLAYS, { ...base, mapStyle: "low-ink" }).style;
    expect(lowInk.name).toBe("Outpost low-ink");
    expect(layerIds(lowInk)).toContain("low-ink-coast");
  });

  it("draws road numbers when ticked, as the map on screen has them, even with names left out", () => {
    expect(overlayOn(overlay("road-numbers"), context(), nothing)).toBe(false);
    const live = context({ live: { hillshade: true, contours: false, hiddenTracks: [], roadNumbers: true } });
    expect(overlayOn(overlay("road-numbers"), live, nothing)).toBe(true);
    const { style } = printStyle(live, { overlays: { names: false }, parts: {} }, PRINT_OVERLAYS, base);
    expect(layerIds(style)).toEqual(expect.arrayContaining(["road-numbers", "road-numbers-shield"]));
    expect(layerIds(style)).not.toContain("places_locality");
  });

  it("lines the edge of the page so that no name is cut by it, above every other layer", () => {
    const { style } = printStyle(context(), nothing, PRINT_OVERLAYS, base);
    const last = style.layers[style.layers.length - 1]!;
    expect(last).toMatchObject({ id: "print-edge", type: "symbol", paint: { "text-opacity": 0 } });
    const marks = (style.sources["print-edge"] as unknown as { data: { features: Array<{ geometry: { coordinates: [number, number] } }> } })
      .data.features;
    // Every mark is outside the map, and they go all the way round: 12 px apart along 2 × (896 + 1,188) px of edge.
    expect(marks.length).toBeGreaterThan(340);
    for (const mark of marks) {
      const [lon, lat] = mark.geometry.coordinates;
      expect(lon < bbox[0] || lon > bbox[2] || lat < bbox[1] || lat > bbox[3]).toBe(true);
    }
  });

  it("takes a new overlay as one more entry in the list", () => {
    const grid: PrintOverlay = {
      id: "grid",
      label: "Grid squares",
      initially: () => true,
      apply: (draft, { bbox: [west, south, east] }) => {
        draft.sources.grid = {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: [
                [west, south],
                [east, south],
              ],
            },
          } as never,
        };
        draft.layers.push({ id: "grid-lines", type: "line", source: "grid", paint: { "line-color": "#000000" } });
      },
    };
    const { style } = printStyle(context(), nothing, [...PRINT_OVERLAYS, grid], base);
    expect(style.sources.grid).toBeDefined();
    // Drawn above the map's own overlays, and under the invisible guard along the edge.
    expect(layerIds(style).indexOf("grid-lines")).toBeGreaterThan(layerIds(style).indexOf("o-markers-label"));
    expect(layerIds(style).indexOf("grid-lines")).toBe(style.layers.length - 2);
  });
});

describe("the Maidenhead grid on a printed page", () => {
  it("is offered, starts as the map on screen has it, and draws the cells of the page with the map's own grid layers", () => {
    const grid = overlay("locator-grid");
    expect(grid.label).toBe("Maidenhead grid squares");
    localStorage.removeItem("outpost.maps.locatorGrid");
    expect(grid.initially(context())).toBe(false);
    localStorage.setItem("outpost.maps.locatorGrid", "true");
    expect(grid.initially(context())).toBe(true);
    localStorage.removeItem("outpost.maps.locatorGrid");
    expect(grid.hint?.(context())).toMatch(/^(Fields|Squares|Subsquares|Extended squares) at this scale/);

    const off = printStyle(context(), nothing, PRINT_OVERLAYS, base);
    const on = printStyle(context(), { overlays: { "locator-grid": true }, parts: {} }, PRINT_OVERLAYS, base);
    const cells = (style: typeof on.style) => (style.sources["o-grid"] as { data: { features: unknown[] } }).data.features.length;
    expect(cells(off.style)).toBe(0);
    expect(cells(on.style)).toBeGreaterThan(0);
    expect(layerIds(on.style)).toContain("o-grid-label");
    // It is drawn from arithmetic, not from terrain, so it adds no credit of its own.
    expect(on.usesTerrain).toBe(off.usesTerrain);
  });
});

describe("an estimated radio range on a printed page", () => {
  it("is offered only while one is on the map, and draws its grey rings only as far as the range reaches, and its typical range", () => {
    const radio = overlay("radio-range");
    setRangesShown([]);
    expect(radio.unavailable!(context())).toBe("No estimated radio range is showing on the map.");
    // In sight to 31 km on one bearing in four, to 6 km on the rest.
    const range = rangeFixture(
      "terrain",
      { seen: (bearing, meters) => meters <= (bearing < 90 ? 31_000 : 6_000) },
      { lat: 54.5, lon: -3.1 },
    );
    setRangesShown([{ range, name: "QZ3RNG" }]);
    try {
      expect(radio.unavailable!(context())).toBeUndefined();
      expect(radio.initially(context())).toBe(true);
      const { style, notes } = printStyle(context(), nothing, PRINT_OVERLAYS, base);
      const features = data(style, "o-range");
      expect(
        features
          .filter((feature) => feature.properties.kind === "ring" && feature.properties.label !== undefined)
          .map((feature) => feature.properties.label),
      ).toEqual(["10 km", "25 km", "50 km"]);
      expect(features.filter((feature) => feature.properties.kind === "typical-label").map((feature) => feature.properties.label)).toEqual([
        "Typical 6 km",
      ]);
      expect(layerIds(style)).toContain("o-range-typical");
      expect(notes.some((note) => note.startsWith("Estimated radio range:"))).toBe(true);
    } finally {
      setRangesShown([]);
    }
  });

  it("with a radio's reach, draws what the screen draws and says it is the reach of that radio, graded by strength", () => {
    const radio = overlay("radio-range");
    // In sight to 6 km; a made-up reach to 31 km on one bearing in four and to 12 km on the rest, strong near the point.
    const answer = rangeFixture(
      "terrain",
      {
        seen: (_bearing, meters) => meters <= 6_000,
        reach: { radio: "uhf", level: (bearing, meters) => (meters <= 3_000 ? 3 : meters <= (bearing < 90 ? 31_000 : 12_000) ? 1 : 0) },
      },
      { lat: 54.5, lon: -3.1 },
    );
    const shown = drawnRange(answer);
    // A repeater's range beside it stays line of sight.
    setRangesShown([
      { range: shown, name: "Scafell Pike", point: true },
      { range: rangeFixture("terrain", {}, { lat: 54.6, lon: -3.0 }), name: "QZ3RNG" },
    ]);
    try {
      const { style, notes } = printStyle(context(), nothing, PRINT_OVERLAYS, base);
      const labels = (kind: string) =>
        data(style, "o-range")
          .filter((feature) => feature.properties.kind === kind && feature.properties.name === "Scafell Pike")
          .map((feature) => feature.properties.label);
      // The rings out to the first beyond the furthest reach, and the usual reach, named for whose it is beside another.
      expect(labels("ring")).toEqual(["From Scafell Pike: 10 km", "From Scafell Pike: 25 km", "From Scafell Pike: 50 km"]);
      expect(labels("typical-label")).toEqual(["From Scafell Pike: usual reach 12 km"]);
      expect(notes.filter((note) => note.startsWith("Estimated radio range: line of sight only"))).toHaveLength(1);
      const reach = notes.find((note) => note.startsWith("Estimated radio range of a 70 cm handheld:"));
      expect(reach).toMatch(
        /Shaded by strength from violet, weak \(may be scratchy; a few steps can lose it\), through blue and cyan to green, good, and yellow, orange and red, strong; clear ground is out of reach\./,
      );
      expect(reach).toMatch(/an estimate from the radio's usual figures/);
      expect(reach).toMatch(/The dashed circle is the usual reach, how far out at least half of all directions are still within reach/);
      // With only the reach on the map, nothing is said of line of sight.
      setRangesShown([{ range: shown, name: "Scafell Pike" }]);
      expect(printStyle(context(), nothing, PRINT_OVERLAYS, base).notes.some((note) => note.includes("line of sight only"))).toBe(false);
      expect(radio.unavailable!(context())).toBeUndefined();
      // What the shading promises and where the surroundings came from, as the answer says, each once.
      const said = () =>
        printStyle(context(), nothing, PRINT_OVERLAYS, base).notes.filter(
          (note) => /9 places in 10|map|as chosen/.test(note) && !note.startsWith("Estimated"),
        );
      expect(said()).toEqual([
        "Shaded where it should get through at about 9 places in 10; at the others a few steps may find it.",
        "Buildings and woods are counted where the installed map shows them.",
      ]);
      const town = drawnRange({ ...answer, reach: { ...answer.reach!, clutter: "hand", surroundings: "urban" } });
      setRangesShown([{ range: town, name: "Scafell Pike" }]);
      expect(said()).toEqual([
        "Shaded where it should get through at about 9 places in 10; at the others a few steps may find it.",
        "Worked out with a town's buildings everywhere, as chosen.",
      ]);
      // No map held (none installed, or worked out on a phone away from its Outpost): said, so the page is not read as more.
      const bare = drawnRange({ ...answer, reach: { ...answer.reach!, clutter: "none" } });
      setRangesShown([{ range: bare, name: "Scafell Pike" }]);
      expect(printStyle(context(), nothing, PRINT_OVERLAYS, base).notes).toContain(
        "No map is held for here, so buildings and trees are not counted: among them it reaches less far.",
      );
    } finally {
      setRangesShown([]);
    }
  });
});

describe("the grey line on a printed page", () => {
  it("starts as the map on screen has it, is drawn for the moment shown there, and says which on the page", () => {
    const greyLine = overlay("grey-line");
    expect(greyLine.label).toBe("Grey line (day and night)");
    localStorage.removeItem("outpost.maps.greyLine");
    expect(greyLine.initially(context())).toBe(false);
    localStorage.setItem("outpost.maps.greyLine", "true");
    expect(greyLine.initially(context())).toBe(true);
    localStorage.removeItem("outpost.maps.greyLine");

    setMapMoment(Date.UTC(2026, 5, 21, 3, 30, 40));
    try {
      const off = printStyle(context(), nothing, PRINT_OVERLAYS, base);
      const on = printStyle(context(), { overlays: { "grey-line": true }, parts: {} }, PRINT_OVERLAYS, base);
      expect(data(off.style, "o-grey-line")).toHaveLength(0);
      expect(off.notes).toEqual([]);
      expect(data(on.style, "o-grey-line").filter((feature) => feature.properties.kind === "shade")).toHaveLength(4);
      expect(layerIds(on.style)).toContain("o-grey-line-line");
      expect(on.notes).toEqual([
        "Day and night are drawn for 03:30 UTC on Sunday 21 June 2026. The line is where the Sun rises or sets; the shading deepens at 6°, 12° and 18° below the horizon.",
      ]);
      expect(greyLine.hint?.(context())).toContain("03:30 UTC on Sunday 21 June 2026");
    } finally {
      setMapMoment(null);
    }
  });
});

/** A feature collection of points and lines, as an overlay source holds it on screen. */
const collection = (...features: Array<{ properties: Record<string, unknown>; coordinates: number[] | number[][] }>) => ({
  type: "FeatureCollection" as const,
  features: features.map(({ properties, coordinates }) => ({
    type: "Feature" as const,
    properties,
    geometry:
      typeof coordinates[0] === "number"
        ? { type: "Point" as const, coordinates: coordinates as number[] }
        : { type: "LineString" as const, coordinates: coordinates as number[][] },
  })),
});
const showing = (sources: Record<string, ReturnType<typeof collection>>): Partial<PrintContext> => ({
  onScreen: (source) => sources[source] as never,
});

describe("what the map on screen shows, copied onto paper", () => {
  it("prints the route from Directions, its line and its start, stops and end, with no leg picked out", () => {
    // Saved from Directions: no drawn or recorded route at all.
    const route = collection(
      {
        properties: { kind: "street", selected: true },
        coordinates: [
          [-3.11, 54.49],
          [-3.1, 54.5],
          [-3.09, 54.51],
        ],
      },
      { properties: { kind: "point", role: "start", label: "Start" }, coordinates: [-3.11, 54.49] },
      { properties: { kind: "point", role: "via", label: "Via 1" }, coordinates: [-3.1, 54.5] },
      { properties: { kind: "point", role: "end", label: "End" }, coordinates: [-3.09, 54.51] },
    );
    const withRoute = context({ tracks: [], ...showing({ "o-road-route": route }) });
    const entry = overlay("road-route");
    expect(entry.label).toBe("Route from Directions");
    expect(entry.unavailable!(withRoute)).toBeUndefined();
    expect(overlayOn(entry, withRoute, nothing)).toBe(true);
    const { style } = printStyle(withRoute, nothing, PRINT_OVERLAYS, base);
    const drawn = data(style, "o-road-route");
    expect(drawn.map((feature) => feature.properties.kind)).toEqual(["street", "point", "point", "point"]);
    expect(drawn[0]!.properties.selected).toBe(false);
    expect(layerIds(style)).toContain("o-road-route-street");

    // Only its ends, before a route is found, or a route elsewhere: nothing to print, and said so.
    const ends = collection({ properties: { kind: "point", role: "start", label: "Start" }, coordinates: [-3.1, 54.5] });
    expect(entry.unavailable!(context(showing({ "o-road-route": ends })))).toBe("No route from Directions is showing on the map here.");
    const far = collection({
      properties: { kind: "street", selected: false },
      coordinates: [
        [10, 10],
        [11, 11],
      ],
    });
    expect(entry.unavailable!(context(showing({ "o-road-route": far })))).toBe("No route from Directions is showing on the map here.");
    expect(data(printStyle(context(), nothing, PRINT_OVERLAYS, base).style, "o-road-route")).toEqual([]);
  });

  it("prints the repeaters on the page with their band key, without the ring round the one that is open", () => {
    const repeaters = collection(
      {
        properties: { kind: "point", callsign: "GB3PR", detail: "GB3PR\n145.700", shape: "circle", offAir: false },
        coordinates: [-3.1, 54.5],
      },
      { properties: { kind: "point", callsign: "GB3FAR", detail: "GB3FAR", shape: "square", offAir: false }, coordinates: [10, 10] },
      { properties: { kind: "selected" }, coordinates: [-3.1, 54.5] },
    );
    const here = context(showing({ "o-repeaters": repeaters }));
    const entry = overlay("repeaters");
    expect(entry.label).toBe("Repeaters");
    expect(overlayOn(entry, here, nothing)).toBe(true);
    expect(entry.hint!(here)).toBe("1 repeater as the map shows them now, each with its callsign and frequency.");
    const { style, notes } = printStyle(here, nothing, PRINT_OVERLAYS, base);
    expect(data(style, "o-repeaters").map((feature) => feature.properties.callsign)).toEqual(["GB3PR"]);
    expect(notes.join(" ")).toMatch(/^Repeaters: the mark's shape is the band \(circle 2 m, square 70 cm/);
    expect(overlay("repeaters").unavailable!(context())).toBe("No repeaters are showing on the map here.");
  });

  it("prints nearby places in the light theme's colours whatever the screen shows, with a key in words", () => {
    const places = collection(
      // As the dark theme colours them on screen.
      { properties: { kind: "point", layer: "shelters", colour: "#1f9aa8", letter: "", name: "Neuadd" }, coordinates: [-3.1, 54.5] },
      { properties: { kind: "point", layer: "hospitals", colour: "#d76390", letter: "H", name: "Ysbyty" }, coordinates: [-3.105, 54.505] },
      { properties: { kind: "selected" }, coordinates: [-3.1, 54.5] },
    );
    const here = context(showing({ "o-reference": places }));
    const entry = overlay("reference");
    expect(entry.label).toBe("Nearby places");
    expect(overlayOn(entry, here, nothing)).toBe(true);
    expect(entry.hint!(here)).toBe("Shelters and assembly points, hospitals: as the map shows them now, with a key.");
    const { style, notes } = printStyle(here, nothing, PRINT_OVERLAYS, base);
    expect(data(style, "o-reference").map((feature) => feature.properties.colour)).toEqual(["#00919f", "#d4517f"]);
    expect(notes.join(" ")).toContain("Nearby places as the map showed them: Shelters and assembly points (teal), Hospitals (pink).");
    expect(entry.unavailable!(context())).toBe("No nearby places or other layers are showing on the map here.");
  });

  it("prints each station heard on its own, named and aged, never gathered into a count that paper cannot open", () => {
    const stations = collection(
      { properties: { source: "aprs", id: "a", label: "QZ1AA\n5 min ago", fade: 1, pinned: false }, coordinates: [-3.1, 54.5] },
      { properties: { source: "aprs", id: "b", label: "QZ1BB\n9 min ago", fade: 1, pinned: false }, coordinates: [-3.1001, 54.5001] },
    );
    rememberHeard("o-heard-aprs", stations as never);
    try {
      const entry = overlay("heard");
      expect(overlayOn(entry, context(), nothing)).toBe(true);
      const { style } = printStyle(context(), nothing, PRINT_OVERLAYS, base);
      // On screen the source gathers marks into counts when zoomed out (HEARD_CLUSTER); on paper it never does.
      expect((style.sources["o-heard-aprs"] as { cluster?: boolean }).cluster).not.toBe(true);
      expect(data(style, "o-heard-aprs").map((feature) => feature.properties.id)).toEqual(["a", "b"]);
    } finally {
      rememberHeard("o-heard-aprs", { type: "FeatureCollection", features: [] });
    }
  });

  it("prints households named at their homes", () => {
    const homes = collection(
      { properties: { kind: "place", current: true, label: "Tŷ Prawf" }, coordinates: [-3.1, 54.5] },
      { properties: { kind: "here", current: false, label: "Fan\n3 h ago" }, coordinates: [-3.095, 54.502] },
    );
    const here = context(showing({ "o-households": homes }));
    const entry = overlay("households");
    expect(overlayOn(entry, here, nothing)).toBe(true);
    expect(entry.hint!(here)).toBe("2 households, named at their home.");
    const { style, notes } = printStyle(here, nothing, PRINT_OVERLAYS, base);
    expect(data(style, "o-households").map((feature) => feature.properties.label)).toEqual(["Tŷ Prawf", "Fan\n3 h ago"]);
    expect(layerIds(style)).toContain("o-households-label");
    expect(notes.join(" ")).toMatch(/^Households: each named at its home; a ringed dot is where a portable household last said it was/);
    expect(entry.unavailable!(context())).toBe("No household's home is marked on the map here.");
  });
});

describe("the credits as printed", () => {
  it("are the ones the map on screen shows, each with the address to look it up at", () => {
    const withTerrain = printedCredits(creditsFor(ATTRIBUTIONS, { hasTiles: true, terrain: true }), ATTRIBUTIONS);
    expect(withTerrain).toBe(
      "Protomaps © OpenStreetMap, openstreetmap.org/copyright · © Mapterhorn, mapterhorn.com/attribution · Outlines: Natural Earth, naturalearthdata.com",
    );
    // Terrain is credited only while something is drawn from it.
    const without = printedCredits(creditsFor(ATTRIBUTIONS, { hasTiles: true, terrain: false }), ATTRIBUTIONS);
    expect(without).toBe("Protomaps © OpenStreetMap, openstreetmap.org/copyright · Outlines: Natural Earth, naturalearthdata.com");
    // With nothing installed the outline map is still credited.
    expect(printedCredits(creditsFor([], { hasTiles: false, terrain: false }), [])).toBe("Natural Earth, naturalearthdata.com");
  });

  it("writes an address the way it is read on paper", () => {
    expect(printedAddress("https://www.openstreetmap.org/copyright")).toBe("openstreetmap.org/copyright");
    expect(printedAddress("http://example.org/")).toBe("example.org");
  });
});
