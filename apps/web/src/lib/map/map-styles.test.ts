import type { MapSources } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { parseFoodImageId } from "@/features/layers/food-symbols";
import { floodZoneLayers, populationLayers, referenceLayers } from "@/features/layers/symbols";
import { OVERLAY_LAYERS, overlayLayers } from "@/features/maps/map/overlays";
import { walkLayers } from "@/features/maps/walk/walk-map";
import { repeaterLayers } from "@/features/repeaters/map/layers";
import { rangeLayers } from "@/features/repeaters/map/range";
import {
  contrastRatio,
  MAP_STYLE_IDS,
  MAP_STYLES,
  NIGHT_IMAGERY_PAINT,
  NIGHT_STYLE_NOTE,
  nightRed,
  overlayTheme,
  parseColour,
  readableAgainst,
  roadClassColour,
} from "./map-styles";
import { FALLBACK_NIGHT, FALLBACK_THEME } from "./palette";
import { PLACE_IMAGE_PREFIX, PLACE_NIGHT_IMAGE_PREFIX, parsePlaceImageId, placeImageId } from "./place-icons";
import { buildStyle, type StyleInput } from "./style";
import type { LayerSpecification } from "./style-types";

const area = [-3.4, 54.3, -2.6, 54.75] as [number, number, number, number];
const installed: MapSources = {
  hasTiles: true,
  hasTerrain: true,
  sources: {
    basemap: { type: "vector", tiles: ["/api/maps/tiles/{z}/{x}/{y}.mvt"], minzoom: 0, maxzoom: 15, bounds: area, attribution: "x" },
    terrain: {
      type: "raster-dem",
      tiles: ["/api/maps/terrain/{z}/{x}/{y}.webp"],
      minzoom: 0,
      maxzoom: 12,
      bounds: area,
      tileSize: 512,
      encoding: "terrarium",
      attribution: "y",
    },
  },
  glyphs: "/map-assets/fonts/{fontstack}/{range}.pbf",
  sprites: { light: "/map-assets/sprites/v4/light", dark: "/map-assets/sprites/v4/dark" },
  bounds: area,
  minZoom: 0,
  maxZoom: 15,
  attribution: "",
  attributions: [],
};

const input = (overrides: Partial<StyleInput> = {}): StyleInput => ({
  sources: installed,
  flavour: "light",
  theme: FALLBACK_THEME.light,
  hillshade: true,
  contours: true,
  origin: "http://outpost.local",
  cacheKey: "k",
  ...overrides,
});
const layer = (style: ReturnType<typeof buildStyle>, id: string) =>
  style.layers.find((each) => each.id === id) as LayerSpecification & {
    filter?: unknown;
    paint?: Record<string, unknown>;
    layout?: Record<string, unknown>;
  };
const paintOf = (style: ReturnType<typeof buildStyle>, id: string) => layer(style, id)?.paint ?? {};

describe("the standard map", () => {
  it("is drawn exactly as before when the standard style is chosen, in both themes and with nothing installed", () => {
    for (const flavour of ["light", "dark"] as const)
      for (const sources of [installed, undefined]) {
        const before = buildStyle(input({ flavour, theme: FALLBACK_THEME[flavour], sources }));
        expect(buildStyle(input({ flavour, theme: FALLBACK_THEME[flavour], sources, mapStyle: "standard" }))).toEqual(before);
        expect(buildStyle(input({ flavour, theme: FALLBACK_THEME[flavour], sources, mapStyle: "standard", roadNumbers: false }))).toEqual(
          before,
        );
      }
  });

  it("is the default and the first choice", () => {
    expect(MAP_STYLE_IDS[0]).toBe("standard");
    expect(MAP_STYLES.standard.label).toBe("Standard");
  });
});

describe("road numbers", () => {
  it("draw the tiles' ref in place of the shields that read fields the tiles lack, only when asked", () => {
    const without = buildStyle(input());
    expect(without.layers.map((each) => each.id)).not.toContain("road-numbers");
    const style = buildStyle(input({ roadNumbers: true }));
    const ids = style.layers.map((each) => each.id);
    expect(ids).not.toContain("roads_shields");
    expect(ids).toEqual(expect.arrayContaining(["road-numbers-shield", "road-numbers"]));
    // Everything else is as it was.
    expect(ids.filter((id) => !id.startsWith("road-numbers"))).toEqual(
      without.layers.map((each) => each.id).filter((id) => id !== "roads_shields"),
    );
    const numbers = layer(style, "road-numbers");
    expect(JSON.stringify(numbers.layout?.["text-field"])).toContain('["get","ref"]');
    expect(JSON.stringify(numbers.filter)).toContain('["has","ref"]');
    expect(JSON.stringify(numbers.filter)).toContain("secondary");
    expect(layer(style, "road-numbers-shield").layout?.["icon-image"]).toEqual(["concat", "generic_shield-", expect.anything(), "char"]);
  });
});

describe("the road map", () => {
  it("colours roads by class from kind_detail, links with their roads", () => {
    const colour = roadClassColour(
      { motorway: "#m", trunk: "#t", primary: "#p", secondary: "#s", tertiary: "#3", casing: "#c" },
      "#other",
    ) as unknown[];
    expect(colour.slice(0, 4)).toEqual(["match", ["get", "kind_detail"], ["motorway", "motorway_link"], "#m"]);
    const style = buildStyle(input({ mapStyle: "road" }));
    expect(JSON.stringify(paintOf(style, "roads_major")["line-color"])).toContain("trunk");
    expect(paintOf(style, "roads_highway_casing_late")["line-color"]).toMatch(/^#/);
  });

  it("has a UK atlas preset: motorways blue, primary routes green, A roads red, B roads orange", () => {
    const colour = JSON.stringify(paintOf(buildStyle(input({ mapStyle: "road-uk" })), "roads_major")["line-color"]);
    expect(colour).toContain('["motorway","motorway_link"],"#2f6bc0"');
    expect(colour).toContain('["trunk","trunk_link"],"#2c8a4c"');
    expect(colour).toContain('["primary","primary_link"],"#d23b32"');
    expect(colour).toContain('["secondary","secondary_link"],"#e8892b"');
  });

  it("switches road numbers on when chosen", () => {
    expect(MAP_STYLES.road.turnsOn?.roadNumbers).toBe(true);
    expect(MAP_STYLES["road-uk"].turnsOn?.roadNumbers).toBe(true);
  });
});

describe("the walking map", () => {
  it("draws paths and tracks dashed and switches on hill shading and contours", () => {
    const style = buildStyle(input({ mapStyle: "walking" }));
    const paths = layer(style, "walking-paths");
    expect(paths.paint?.["line-dasharray"]).toEqual([3, 1.6]);
    expect(JSON.stringify(paths.filter)).toContain('["==","kind","path"]');
    expect(JSON.stringify(layer(style, "roads_other").filter)).toContain('["==","kind","other"]');
    expect(MAP_STYLES.walking.turnsOn).toEqual({ hillshade: true, contours: true });
  });
});

describe("the high-contrast map", () => {
  it("is light whatever the app's theme, with heavier names", () => {
    const style = buildStyle(input({ mapStyle: "high-contrast", flavour: "dark", theme: FALLBACK_THEME.dark }));
    expect(style.sprite).toBe("http://outpost.local/map-assets/sprites/v4/light");
    expect(paintOf(style, "background")["background-color"]).toBe("#2f86d6");
    const names = layer(style, "places_locality");
    expect(JSON.stringify(names.layout?.["text-font"])).not.toContain("Noto Sans Regular");
  });
});

describe("the names on the map", () => {
  const coloursIn = (value: unknown): string[] =>
    typeof value === "string" ? (parseColour(value) ? [value] : []) : Array.isArray(value) ? value.flatMap(coloursIn) : [];

  it("are all at least 4.5:1 against their halo in every style but the night one, light and dark (WCAG 1.4.3)", () => {
    let checked = 0;
    for (const mapStyle of MAP_STYLE_IDS.filter((id) => id !== "night"))
      for (const flavour of ["light", "dark"] as const) {
        const style = buildStyle(input({ mapStyle, flavour, theme: FALLBACK_THEME[flavour], roadNumbers: true }));
        for (const each of style.layers) {
          if (each.type !== "symbol") continue;
          const paint = paintOf(style, each.id);
          const halo = coloursIn(paint["text-halo-color"])[0];
          if (!halo) continue;
          // A name drawn in its halo's own colour is not a name that shows (a case colour in the Protomaps styles).
          for (const text of coloursIn(paint["text-color"]).filter((colour) => colour.toLowerCase() !== halo.toLowerCase())) {
            expect(contrastRatio(text, halo), `${mapStyle} ${flavour} ${each.id} ${text} on ${halo}`).toBeGreaterThanOrEqual(4.5);
            checked += 1;
          }
        }
      }
    expect(checked).toBeGreaterThan(100);
  });

  it("keep their hue where they are darkened: water's names stay blue", () => {
    const style = buildStyle(input({ mapStyle: "standard" }));
    const [r, g, b] = parseColour(coloursIn(paintOf(style, "water_label_lakes")["text-color"])[0]!)!;
    expect(b).toBeGreaterThan(r!);
    expect(b).toBeGreaterThan(g!);
  });

  it("are left dim in the night style, which says so when chosen", () => {
    const style = buildStyle(input({ mapStyle: "night" }));
    const paint = paintOf(style, "water_label_lakes");
    expect(contrastRatio(coloursIn(paint["text-color"])[0]!, coloursIn(paint["text-halo-color"])[0]!)).toBeLessThan(4.5);
    expect(NIGHT_STYLE_NOTE).toMatch(/High contrast/);
    expect(MAP_STYLES.night.hint).toMatch(/dim on purpose/);
  });

  it("are mixed towards black on a light ground and white on a dark one, untouched when they already read", () => {
    expect(readableAgainst("#000000", "#ffffff")).toBe("#000000");
    expect(contrastRatio(readableAgainst("#728dd4", "#c5dcdf"), "#c5dcdf")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(readableAgainst("#2B5CEA", "#1c2224"), "#1c2224")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the night map", () => {
  it("is drawn in reds only, without the coloured place pictures", () => {
    const style = buildStyle(input({ mapStyle: "night", roadNumbers: true }));
    expect(style.sprite).toBe("http://outpost.local/map-assets/sprites/v4/dark");
    let colours = 0;
    for (const each of style.layers) {
      if (each.id.startsWith("o-")) continue;
      JSON.stringify((each as { paint?: unknown }).paint ?? {}, (_key, value) => {
        const parsed = typeof value === "string" ? parseColour(value) : null;
        if (parsed) {
          colours += 1;
          expect(parsed[1]).toBeLessThanOrEqual(22);
          expect(parsed[2]).toBe(0);
        }
        return value;
      });
      expect((each as { layout?: Record<string, unknown> }).layout?.["icon-image"]).toBeUndefined();
    }
    expect(colours).toBeGreaterThan(50);
    expect(MAP_STYLES.night.printable).toBe(false);
  });

  it("draws the typical-range circle as the lightest of the range's lines, so that it shows on the dark red land", () => {
    const theme = FALLBACK_THEME.light;
    const overlays = {
      sources: { "o-range": { type: "geojson", data: { type: "FeatureCollection", features: [] } } as never },
      layers: rangeLayers(theme),
    };
    const style = buildStyle(input({ mapStyle: "night", overlays }));
    const colourOf = (id: string) =>
      (style.layers.find((layer) => layer.id === id) as unknown as { paint: Record<string, string> }).paint["line-color"]!;
    const redness = (colour: string) => parseColour(colour)![0];
    expect(redness(colourOf("o-range-typical"))).toBeGreaterThan(redness(colourOf("o-range-edge")));
    expect(redness(colourOf("o-range-typical"))).toBeGreaterThan(redness(colourOf("o-range-ring")));
  });

  it("names saved places light on a dark halo, as the dark map under them, in the app's light theme too (outpost-6dsx)", () => {
    for (const flavour of ["light", "dark"] as const) {
      const theme = FALLBACK_THEME[flavour];
      const overlays = {
        sources: { "o-markers": { type: "geojson", data: { type: "FeatureCollection", features: [] } } as never },
        layers: overlayLayers(overlayTheme("night", flavour, theme)),
      };
      const style = buildStyle(input({ mapStyle: "night", flavour, theme, overlays }));
      const paint = (style.layers.find((layer) => layer.id === "o-markers-label") as unknown as { paint: Record<string, string> }).paint;
      // Lighter red words than their halo: in the light theme the names were dark red on bright red over a dark red map.
      expect(parseColour(paint["text-color"]!)![0], flavour).toBeGreaterThan(parseColour(paint["text-halo-color"]!)![0]);
    }
    // Every other style draws them in the theme's own colours.
    expect(overlayTheme("standard", "light", FALLBACK_THEME.light)).toBe(FALLBACK_THEME.light);
  });

  it("draws the range and the walk in the night reds their shading is painted in, the same in either theme", () => {
    for (const flavour of ["light", "dark"] as const) {
      const theme = { ...FALLBACK_THEME[flavour], night: FALLBACK_NIGHT };
      const overlays = {
        sources: {
          "o-range": { type: "geojson", data: { type: "FeatureCollection", features: [] } } as never,
          "o-walk": { type: "geojson", data: { type: "FeatureCollection", features: [] } } as never,
        },
        layers: [...rangeLayers(theme), ...walkLayers(theme)],
      };
      const style = buildStyle(input({ mapStyle: "night", flavour, theme, overlays }));
      const paintOf = (id: string) =>
        (style.layers.find((layer) => layer.id === id) as unknown as { paint: Record<string, unknown> }).paint;
      expect(paintOf("o-range-edge")["line-color"], flavour).toBe(FALLBACK_NIGHT.range);
      expect(paintOf("o-range-typical")["line-color"], flavour).toBe(FALLBACK_NIGHT.rangeTypical);
      const walkColours = style.layers
        .filter((layer) => layer.id.startsWith("o-walk"))
        .flatMap((layer) => Object.values((layer as { paint?: Record<string, unknown> }).paint ?? {}))
        .filter((value) => value === FALLBACK_NIGHT.walk);
      expect(walkColours.length, flavour).toBeGreaterThan(0);
    }
  });

  it("dims satellite imagery to grey, and leaves it as it is in the other styles", () => {
    const withImagery: MapSources = {
      ...installed,
      imagery: [
        { id: "world", name: "World", tiles: ["/api/maps/imagery/world/{z}/{x}/{y}"], minzoom: 0, maxzoom: 8, bounds: area },
      ] as never,
    };
    const imageryPaint = (mapStyle: StyleInput["mapStyle"]) =>
      (
        buildStyle(input({ sources: withImagery, satellite: true, mapStyle })).layers.find((layer) => layer.id === "imagery-world") as {
          paint: Record<string, unknown>;
        }
      ).paint;
    expect(imageryPaint("night")).toMatchObject(NIGHT_IMAGERY_PAINT);
    expect(imageryPaint("standard")["raster-brightness-max"]).toBeUndefined();
  });

  it("keeps a colour's lightness as a red", () => {
    expect(nightRed("#000000")).toBe("#120000");
    expect(nightRed("#ffffff")).toBe("#e61600");
    expect(nightRed("rgba(255, 255, 255, 0.5)")).toBe("rgba(230, 22, 0, 0.5)");
    expect(nightRed("kind")).toBe("kind");
  });

  it("draws the pins and tracks in the colours a person chose for them in red too, each as light as its own colour", () => {
    const overlays = {
      sources: { "o-markers": { type: "geojson", data: { type: "FeatureCollection", features: [] } } as never },
      layers: [
        {
          id: "o-markers",
          type: "circle",
          source: "o-markers",
          paint: { "circle-color": ["get", "color"], "circle-stroke-color": ["case", ["get", "first"], ["get", "color"], "#ffffff"] },
        },
      ] as never,
    };
    const paint = (mapStyle: StyleInput["mapStyle"]) =>
      (buildStyle(input({ mapStyle, overlays })).layers.find((layer) => layer.id === "o-markers") as { paint: Record<string, unknown> })
        .paint;
    // The day map keeps the person's colour; the night map makes it red, as `nightRed` would.
    expect(paint("standard")["circle-color"]).toEqual(["get", "color"]);
    for (const chosen of ["#1e88e5", "#43a047", "#fdd835", "#000000", "#ffffff"]) {
      expect(evaluate(paint("night")["circle-color"], { color: chosen }), chosen).toBe(nightRed(chosen));
      expect(evaluate(paint("night")["circle-stroke-color"], { color: chosen, first: true }), chosen).toBe(nightRed(chosen));
    }
    expect(evaluate(paint("night")["circle-stroke-color"], { color: "#1e88e5", first: false })).toBe(nightRed("#ffffff"));
  });

  it("draws nearby places, flood zones and the population grid in red too: their colours are in the data, as `colour`", () => {
    const theme = FALLBACK_THEME.light;
    const drawn = [...floodZoneLayers(), ...referenceLayers(theme), ...populationLayers()];
    const overlays = {
      sources: Object.fromEntries(
        [...new Set(drawn.map((one) => (one as { source: string }).source))].map((id) => [
          id,
          { type: "geojson", data: { type: "FeatureCollection", features: [] } },
        ]),
      ) as never,
      layers: drawn as never,
    };
    /** Every `["get", "colour"]` in a colour of the paint that is not made red: the day's colour drawn as it is. */
    const bare = (value: unknown, inRed = false): number => {
      if (!Array.isArray(value))
        return value && typeof value === "object" ? Object.values(value).reduce<number>((n, v) => n + bare(v, inRed), 0) : 0;
      if (value[0] === "get" && value[1] === "colour") return inRed ? 0 : 1;
      const red = inRed || value[0] === "to-color";
      return value.reduce<number>((n, item) => n + bare(item, red), 0);
    };
    const colours = (mapStyle: StyleInput["mapStyle"]) =>
      buildStyle(input({ mapStyle, overlays }))
        .layers.filter((one) => drawn.some((each) => each.id === one.id))
        .map((one) => {
          const paint = ("paint" in one ? one.paint : {}) as Record<string, unknown>;
          return bare(Object.fromEntries(Object.entries(paint).filter(([key]) => key.endsWith("-color"))));
        })
        .reduce((sum, count) => sum + count, 0);
    expect(colours("standard")).toBeGreaterThan(10);
    expect(colours("night")).toBe(0);
    // As light as its own colour, so that the layers stay told apart.
    const population = buildStyle(input({ mapStyle: "night", overlays })).layers.find((one) => one.id === "o-population-fill") as {
      paint: Record<string, unknown>;
    };
    for (const chosen of ["#00919f", "#d4517f", "#c8731a"])
      expect(evaluate(population.paint["fill-color"], { colour: chosen }), chosen).toBe(nightRed(chosen));
  });

  it("asks for the red pictures of food, water and fuel, and of repeaters, which are drawn in the page and cannot be painted", () => {
    const theme = FALLBACK_THEME.dark;
    const drawn = [...referenceLayers(theme), ...repeaterLayers(theme)];
    const overlays = {
      sources: {
        "o-reference": { type: "geojson", data: { type: "FeatureCollection", features: [] } },
        "o-repeaters": { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      } as never,
      layers: drawn as never,
    };
    const picture = (mapStyle: StyleInput["mapStyle"], id: string) =>
      JSON.stringify(
        (buildStyle(input({ mapStyle, overlays })).layers.find((one) => one.id === id) as { layout: Record<string, unknown> }).layout[
          "icon-image"
        ],
      );
    expect(picture("standard", "o-reference-food")).toContain('"food-"');
    expect(picture("night", "o-reference-food")).toContain('"foodnight-"');
    expect(parseFoodImageId("foodnight-baker-00919f-141a1c")).toEqual({
      kind: "food:baker",
      colour: "#00919f",
      page: "#141a1c",
      night: true,
    });
    // A repeater's picture names its colours: on the night map, its reds.
    expect(picture("standard", "o-repeaters-point")).toContain(theme.ink);
    const night = picture("night", "o-repeaters-point");
    expect(night).not.toContain(theme.ink);
    expect(night).toContain(nightRed(theme.ink));
  });

  it("asks for the red picture of a pin with an icon, which is drawn in the page and cannot be painted", () => {
    const theme = FALLBACK_THEME.light;
    const overlays = {
      sources: { "o-markers": { type: "geojson", data: { type: "FeatureCollection", features: [] } } as never },
      layers: overlayLayers(theme).filter((layer) => layer.id === OVERLAY_LAYERS.markerIcons) as never,
    };
    const picture = (mapStyle: StyleInput["mapStyle"]) =>
      (
        buildStyle(input({ mapStyle, overlays })).layers.find((layer) => layer.id === OVERLAY_LAYERS.markerIcons) as {
          layout: Record<string, unknown>;
        }
      ).layout["icon-image"] as unknown[];
    expect(picture("standard")[1]).toBe(PLACE_IMAGE_PREFIX);
    expect(picture("night")[1]).toBe(PLACE_NIGHT_IMAGE_PREFIX);
    // The name it asks for is one the pictures are drawn for, in red.
    expect(parsePlaceImageId(placeImageId("tent", "teal", "#141a1c").replace(PLACE_IMAGE_PREFIX, PLACE_NIGHT_IMAGE_PREFIX))).toEqual({
      icon: "tent",
      color: "teal",
      page: "#141a1c",
      night: true,
    });
  });
});

/**
 * Just enough of MapLibre's expressions to work out `nightRedExpression` for a feature, giving the colour as `nightRed`
 * writes it (the library is not loaded in these tests).
 */
function evaluate(expression: unknown, properties: Record<string, unknown>, scope: Record<string, unknown> = {}): unknown {
  if (!Array.isArray(expression)) return expression;
  const [op, ...args] = expression as [string, ...unknown[]];
  const at = (index: number) => evaluate(args[index], properties, scope);
  switch (op) {
    case "get":
      return properties[args[0] as string];
    case "case":
      for (let i = 0; i + 1 < args.length; i += 2) if (at(i)) return at(i + 1);
      return at(args.length - 1);
    case "let":
      return evaluate(args[2], properties, { ...scope, [args[0] as string]: at(1) });
    case "var":
      return scope[args[0] as string];
    case "to-color":
      return at(0) ?? at(1);
    case "to-rgba": {
      const [r, g, b, a] = parseColour(at(0) as string)!;
      return [r, g, b, a];
    }
    case "at":
      return (at(1) as unknown[])[at(0) as number];
    case "+":
      return args.reduce<number>((sum, _, index) => sum + (at(index) as number), 0);
    case "*":
      return (at(0) as number) * (at(1) as number);
    case "/":
      return (at(0) as number) / (at(1) as number);
    case "round":
      return Math.round(at(0) as number);
    case "rgba": {
      const [r, g, b, a] = [at(0), at(1), at(2), at(3)] as number[];
      return (a ?? 1) < 1
        ? `rgba(${r}, ${g}, ${b}, ${a})`
        : `#${[r, g, b].map((channel) => channel!.toString(16).padStart(2, "0")).join("")}`;
    }
    default:
      throw new Error(`not stood in for: ${op}`);
  }
}

describe("the low-ink map", () => {
  it("leaves land and water white, drawing the coast and shores as thin lines", () => {
    const style = buildStyle(input({ mapStyle: "low-ink", hillshade: false, contours: false }));
    expect(paintOf(style, "background")["background-color"]).toBe("#ffffff");
    expect(paintOf(style, "earth")["fill-color"]).toBe("#ffffff");
    expect(paintOf(style, "water")["fill-color"]).toBe("#ffffff");
    expect(style.layers.map((each) => each.id)).toEqual(expect.arrayContaining(["low-ink-coast", "low-ink-shore", "low-ink-world-coast"]));
    // No green woods or parks: every landuse fill is the land's white.
    expect(JSON.stringify(paintOf(style, "landuse_park")["fill-color"])).not.toMatch(/#(9cd3b4|a0d9a0)/);
  });
});

describe("parseColour", () => {
  it("reads hex and rgb colours and nothing else", () => {
    expect(parseColour("#abc")).toEqual([170, 187, 204, 1]);
    expect(parseColour("#0a0B0c")).toEqual([10, 11, 12, 1]);
    expect(parseColour("rgb(1, 2, 3)")).toEqual([1, 2, 3, 1]);
    expect(parseColour("Noto Sans Regular")).toBeNull();
  });
});
