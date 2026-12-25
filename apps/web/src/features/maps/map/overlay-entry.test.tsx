/**
 * The lists of what other parts of Outpost put on the map (overlay-list.ts and its screen and print halves) are the one thing to change to add an
 * overlay. A made-up entry is put in a list here, and the map's style, the printed map, the Layers sheet and the
 * screen's hooks each have to pick it up with nothing else said; and with nothing listed that the map did not
 * always have, the layers keep the order they always had.
 */
import { render, renderHook, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { FALLBACK_THEME } from "@/lib/map/palette";
import { PRINT_OVERLAYS } from "../print/overlays";
import { type AnyMapOverlay, layersAt, mapOverlay } from "./overlay-entry";
import { MAP_OVERLAYS } from "./overlay-list";
import {
  type MapOverlayContext,
  mapOverlayPrint,
  mapOverlayScreen,
  onMapOf,
  overlayCardOf,
  overlayLayerRows,
  overlaySwitchesOf,
  printEntriesOf,
  useOverlayStage,
} from "./overlay-screen";
import { MAP_OVERLAY_SCREENS } from "./overlay-screen-list";
import { overlayLayers, overlaySources } from "./overlays";

const theme = FALLBACK_THEME.light;

const dummy = mapOverlay({
  id: "dummy",
  sources: [{ id: "o-dummy", options: { cluster: true } }],
  layers: {
    things: () => [{ id: "o-dummy-dot", type: "circle", source: "o-dummy" }],
    homes: () => [{ id: "o-dummy-name", type: "symbol", source: "o-dummy" }],
  },
});
const dummyScreen = mapOverlayScreen(dummy, {
  layerRows: (onMap: { count: number }) => <p>{onMap.count} dummies</p>,
  stage: "after-reach",
  useOnMap: ({ engine }) => ({ count: engine ? 2 : 0 }),
});
const dummyPrint = mapOverlayPrint(dummy, { print: [{ id: "dummy", label: "Dummies", initially: () => false, apply: () => undefined }] });
const listed: AnyMapOverlay[] = [...MAP_OVERLAYS, dummy];

test("a listed overlay's source is in the map's style, with what it asks for the source", () => {
  expect(overlaySources({}, listed)["o-dummy"]).toMatchObject({ type: "geojson", cluster: true });
  expect(Object.keys(overlaySources({}, listed))).toEqual([...Object.keys(overlaySources({})), "o-dummy"]);
});

test("a listed overlay's layers stand at the places it names, and the map's own keep their order round them", () => {
  const before = overlayLayers(theme).map((layer) => layer.id);
  const after = overlayLayers(theme, listed).map((layer) => layer.id);
  expect(after.filter((id) => !id.startsWith("o-dummy"))).toEqual(before);
  // "things" is under a line-of-sight path; "homes" is over saved places and under the point on a route's profile.
  expect(after.indexOf("o-dummy-dot")).toBeGreaterThan(after.indexOf("o-measure-labels"));
  expect(after.indexOf("o-dummy-dot")).toBeLessThan(after.indexOf("o-location-accuracy"));
  expect(after.indexOf("o-dummy-name")).toBe(after.indexOf("o-profile-point") - 1);
  expect(layersAt(listed, "ground", theme).filter((layer) => layer.id.startsWith("o-dummy"))).toEqual([]);
});

test("the map's layers are the ones it always had, in the order it always had them", () => {
  // The whole stack, by id. A layer that moves, appears or goes changes what is drawn over what: change this list
  // only when that is meant.
  expect(overlayLayers(theme).map((layer) => layer.id)).toMatchInlineSnapshot(`
    [
      "o-population-fill",
      "o-reference-flood-fill",
      "o-reference-flood-edge-3",
      "o-reference-flood-edge-2",
      "o-grey-line-shade",
      "o-grey-line-hatch",
      "o-propagation-cells",
      "o-propagation-cell-lines",
      "o-propagation-area",
      "o-propagation-none",
      "o-propagation-selected-casing",
      "o-propagation-selected",
      "o-propagation-point",
      "o-propagation-point-label",
      "o-nuclear-plume",
      "o-nuclear-plume-casing",
      "o-nuclear-plume-edge",
      "o-nuclear-zone-blast",
      "o-nuclear-zone-thermal",
      "o-nuclear-zone-radiation",
      "o-nuclear-zone-fireball",
      "o-nuclear-zone-crater",
      "o-nuclear-casing-blast",
      "o-nuclear-casing-thermal",
      "o-nuclear-casing-radiation",
      "o-nuclear-casing-fireball",
      "o-nuclear-casing-crater",
      "o-nuclear-ring-blast",
      "o-nuclear-ring-thermal",
      "o-nuclear-ring-radiation",
      "o-nuclear-ring-fireball",
      "o-nuclear-ring-crater",
      "o-nuclear-labels",
      "o-nuclear-zero",
      "o-nuclear-zero-letter",
      "o-grey-line-twilight",
      "o-grey-line-casing",
      "o-grey-line-line",
      "o-grey-line-sun",
      "o-grey-line-sun-label",
      "o-grid-fine",
      "o-grid-coarse",
      "o-grid-label",
      "o-utm-line",
      "o-utm-edge",
      "o-utm-figure",
      "o-utm-zone",
      "o-magnetic-casing",
      "o-magnetic-line",
      "o-coverage-line",
      "o-coverage-label",
      "o-box-fill",
      "o-box-line",
      "o-tracks-area",
      "o-tracks-casing",
      "o-tracks-line",
      "o-tracks-hit",
      "o-track-ends",
      "o-track-ends-label",
      "o-road-route-casing",
      "o-road-route-road",
      "o-road-route-street",
      "o-road-route-crossing-gap",
      "o-road-route-crossing",
      "o-road-route-point",
      "o-road-route-point-label",
      "o-measure-casing",
      "o-measure-line",
      "o-measure-points",
      "o-measure-labels",
      "o-reach-fill",
      "o-reach-casing",
      "o-reach-line-0",
      "o-reach-line-1",
      "o-reach-line-2",
      "o-reach-label",
      "o-reach-point",
      "o-walk-casing",
      "o-walk-ring",
      "o-walk-label",
      "o-range-area",
      "o-range-edge-casing",
      "o-range-edge",
      "o-range-reach-edge",
      "o-range-casing",
      "o-range-ring",
      "o-range-ring-dashed",
      "o-range-typical-casing",
      "o-range-typical",
      "o-range-label",
      "o-range-typical-label",
      "o-repeaters-within",
      "o-repeaters-cell",
      "o-repeaters-cell-label",
      "o-repeaters-point",
      "o-repeaters-label",
      "o-reference-area-fill",
      "o-reference-route-line",
      "o-reference-row-line",
      "o-reference-area-line",
      "o-reference-area-dashed",
      "o-reference-cell",
      "o-reference-cell-label",
      "o-reference-selected",
      "o-reference-point",
      "o-reference-food",
      "o-reference-point-letter",
      "o-reference-label",
      "o-heard-trail-line",
      "o-heard-trail-point",
      "o-heard-range-line",
      "o-heard-range-compare",
      "o-heard-range-point",
      "o-heard-mesh-count",
      "o-heard-mesh-edge",
      "o-heard-mesh-point",
      "o-heard-aprs-count",
      "o-heard-aprs-edge",
      "o-heard-aprs-point",
      "o-heard-adsb-count",
      "o-heard-adsb-edge",
      "o-heard-adsb-point",
      "o-heard-ais-count",
      "o-heard-ais-edge",
      "o-heard-ais-point",
      "o-heard-pinned-point",
      "o-heard-mesh-count-number",
      "o-heard-mesh-count-label",
      "o-heard-mesh-label",
      "o-heard-aprs-count-number",
      "o-heard-aprs-count-label",
      "o-heard-aprs-label",
      "o-heard-adsb-count-number",
      "o-heard-adsb-count-label",
      "o-heard-adsb-label",
      "o-heard-ais-count-number",
      "o-heard-ais-count-label",
      "o-heard-ais-label",
      "o-heard-pinned-label",
      "o-satellites-footprint",
      "o-satellites-footprint-edge",
      "o-satellites-track",
      "o-satellites-pass",
      "o-satellites-point",
      "o-satellites-label",
      "o-relay-leg-casing",
      "o-relay-leg",
      "o-relay-point",
      "o-relay-label",
      "o-sight-casing",
      "o-sight-line",
      "o-sight-mark",
      "o-sight-mark-label",
      "o-sight-ends",
      "o-sight-ends-label",
      "o-sight-scrub",
      "o-resection-triangle",
      "o-resection-triangle-edge",
      "o-resection-casing",
      "o-resection-line",
      "o-resection-landmark",
      "o-resection-landmark-letter",
      "o-resection-fix",
      "o-celnav-ellipse",
      "o-celnav-ellipse-edge",
      "o-celnav-casing",
      "o-celnav-line",
      "o-celnav-line-label",
      "o-celnav-dr",
      "o-celnav-fix",
      "o-repeaters-selected",
      "o-repeaters-open-point",
      "o-repeaters-open-label",
      "o-recording-casing",
      "o-recording-line",
      "o-recording-head",
      "o-location-accuracy",
      "o-location-dot",
      "o-markers-favourite",
      "o-markers",
      "o-markers-label",
      "o-markers-icon",
      "o-markers-favourite-label",
      "o-households-here-ring",
      "o-households-here-dot",
      "o-households-label",
      "o-profile-point",
      "o-draw-casing",
      "o-draw-line",
      "o-draw-middles",
      "o-draw-points-small",
      "o-draw-points",
      "o-draw-label",
    ]
  `);
  expect(Object.keys(overlaySources({})).sort()).toMatchInlineSnapshot(`
    [
      "o-box",
      "o-celnav",
      "o-coverage",
      "o-draw",
      "o-grey-line",
      "o-grid",
      "o-heard-adsb",
      "o-heard-ais",
      "o-heard-aprs",
      "o-heard-mesh",
      "o-heard-pinned",
      "o-heard-range",
      "o-heard-trail",
      "o-households",
      "o-location",
      "o-magnetic",
      "o-markers",
      "o-measure",
      "o-nuclear",
      "o-population",
      "o-profile",
      "o-propagation",
      "o-range",
      "o-reach",
      "o-recording",
      "o-reference",
      "o-relay",
      "o-repeaters",
      "o-resection",
      "o-road-route",
      "o-satellites",
      "o-sight",
      "o-track-ends",
      "o-tracks",
      "o-utm",
      "o-walk",
    ]
  `);
});

test("a listed overlay's tick boxes follow the map's own on a printed map", () => {
  expect(printEntriesOf([dummyPrint], "end").map((entry) => entry.id)).toContain("dummy");
  expect(printEntriesOf([dummyPrint], "ranges").map((entry) => entry.id)).not.toContain("dummy");
  expect(PRINT_OVERLAYS.map((entry) => entry.id)).toMatchInlineSnapshot(`
    [
      "names",
      "contours",
      "hillshade",
      "satellite",
      "road-numbers",
      "routes",
      "road-route",
      "places",
      "graticule",
      "utm-grid",
      "locator-grid",
      "grey-line",
      "repeaters",
      "radio-range",
      "reach",
      "walk",
      "reference",
      "heard",
      "households",
    ]
  `);
});

test("a listed overlay's hook is called at its stage only, and its rows are given what it returned", () => {
  const use = vi.fn(dummyScreen.useOnMap!);
  const list = [{ ...dummyScreen, useOnMap: use }];
  const context = { engine: {} } as MapOverlayContext;
  const { result } = renderHook(() => {
    const results = new Map<string, unknown>();
    useOverlayStage(list, "before-range", context, results);
    const early = results.size;
    useOverlayStage(list, "after-reach", context, results);
    useOverlayStage(list, "after-links", context, results);
    useOverlayStage(list, "late", context, results);
    useOverlayStage(list, "last", context, results);
    return { results, early };
  });
  expect(result.current.early).toBe(0);
  expect(use).toHaveBeenCalledTimes(1);
  expect(onMapOf(result.current.results, dummyScreen)).toEqual({ count: 2 });
  render(<div>{overlayLayerRows(list, result.current.results)}</div>);
  expect(screen.getByText("2 dummies")).toBeInTheDocument();
  expect(() => onMapOf(new Map(), dummyScreen)).toThrow(/not in the list/);
});

test("rows at the foot of the Layers sheet follow those at its head, whatever their place in the list", () => {
  const foot = mapOverlayScreen(mapOverlay({ id: "foot", sources: [] }), { layerRows: () => <p>At the foot</p>, rowsAt: "foot" });
  const head = mapOverlayScreen(mapOverlay({ id: "head", sources: [] }), { layerRows: () => <p>At the head</p> });
  const results = new Map<string, unknown>([
    ["foot", undefined],
    ["head", undefined],
  ]);
  render(<div data-testid="rows">{overlayLayerRows([foot, head], results)}</div>);
  expect([...screen.getByTestId("rows").children].map((row) => row.textContent)).toEqual(["At the head", "At the foot"]);
});

test("the card over the map is the first open at the front, then behind, and the cards keep the order they always had", () => {
  const behind = mapOverlayScreen(mapOverlay({ id: "behind", sources: [] }), {
    card: (open: boolean) => (open ? "behind" : null),
    cardAt: "behind",
  });
  const front = mapOverlayScreen(mapOverlay({ id: "front", sources: [] }), { card: (open: boolean) => (open ? "front" : null) });
  const open = (both: boolean) =>
    new Map<string, unknown>([
      ["behind", true],
      ["front", both],
    ]);
  expect(overlayCardOf([behind, front], open(true))).toBe("front");
  expect(overlayCardOf([behind, front], open(false))).toBe("behind");
  expect(overlayCardOf([front], new Map([["front", false]]))).toBeNull();
  // The listed overlays' cards, tried in the order the screen always tried them: lines of position, anything heard, a
  // receiver's range, a repeater, a record.
  const results = new Map<string, unknown>(
    Object.entries({
      celnav: { card: "celnav" },
      heard: { card: "heard", rangeCard: "range" },
      repeaters: { card: "repeaters" },
      reference: { card: "reference" },
      // A portable household's card, none open here (households/home.test.tsx opens one).
      households: { open: null, close: () => {} },
    }),
  );
  const order: unknown[] = [];
  for (let card = overlayCardOf(MAP_OVERLAY_SCREENS, results); card !== null; card = overlayCardOf(MAP_OVERLAY_SCREENS, results)) {
    order.push(card);
    for (const result of results.values() as Iterable<Record<string, unknown>>)
      for (const key of Object.keys(result)) if (result[key] === card) result[key] = null;
  }
  expect(order).toEqual(["celnav", "heard", "range", "repeaters", "reference"]);
});

test("a listed overlay's switches are among the map's buttons, set from what its hook returned", () => {
  const setOn = vi.fn();
  const switches = overlaySwitchesOf(MAP_OVERLAY_SCREENS, new Map([["repeaters", { on: true, setOn }]]));
  expect(switches.map(({ id, label, on }) => ({ id, label, on }))).toEqual([{ id: "repeaters", label: "Repeaters", on: true }]);
  switches[0]!.set(false);
  expect(setOn).toHaveBeenCalledWith(false);
});
