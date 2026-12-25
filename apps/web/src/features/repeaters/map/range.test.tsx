import { RANGE_DEFAULT_AERIAL_METERS, RANGE_RADIOS, rangeGrid, reachGrid, type SightRange, type SightRangeReach } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapEngine } from "@/features/maps/map/engine";
import { rangeFileDescription, rangeShapes } from "@/features/maps/radio/range-files";
import { discPaths, discReach, discReachPaths, reachVerdict, shadingDiffers } from "@/features/maps/radio/range-why";
import {
  aerialOf,
  chosenSurroundingsWords,
  DEFAULT_RANGE_PREFS,
  drawnRange,
  formatReach,
  formatShare,
  furthestOf,
  isReachDrawn,
  migrateRangePrefs,
  RANGE_KEY,
  RANGE_MOST,
  RANGE_SHADE_OPACITY,
  REACH_RAMP_DEPTH,
  REACH_RAMP_OPACITY,
  REACH_SHADE_DEPTHS,
  radioAssumptions,
  rangeBounds,
  rangeData,
  rangeEdges,
  rangeFitBounds,
  rangeLayers,
  rangeShade,
  rangesData,
  reachMarginAt,
  reachMarginField,
  reachPromiseWords,
  reachRampColour,
  reachRampPosition,
  reachSurroundingsWords,
  readRange,
  repeaterRadio,
  ringsFor,
  SIGHT_SHADE_DEPTH,
  SURROUNDINGS_CHOICES,
  shadesOf,
  strongestShade,
} from "./range";
import { rangeFixture } from "./range-fixture";
import { RangeKey, REACH_RAMP_GRADIENT } from "./range-key";
import { useRepeaterRange } from "./use-repeater-range";

const AT = { lat: 57, lon: -3.4 };
const range = (coverage: SightRange["coverage"], rule: Parameters<typeof rangeFixture>[1] = {}, at = AT) =>
  rangeFixture(coverage, rule, at);
/** Hemmed in by nearer slopes, open down one glen: in sight to 900 m, and to 31 km along a gap 1.5° wide to the north-east. */
const glen = () =>
  range("terrain", { seen: (bearing, meters) => meters <= 900 || (bearing >= 44.5 && bearing <= 45.5 && meters <= 31_000) });

describe("the estimate in words", () => {
  it("rounds a reach no finer than it is good for, with miles beside it, and a share as a person says it", () => {
    expect(formatReach(18_085)).toBe("18 km (11 mi)");
    expect(formatReach(4_300)).toBe("4.5 km (2.5 mi)");
    expect(formatReach(430)).toBe("400 m");
    expect(formatReach(100_000)).toBe("100 km (62 mi)");
    expect([0, 0.004, 0.12, 0.996].map(formatShare)).toEqual(["none", "under 1%", "12%", "all"]);
  });

  it("uses the listed aerial height, or the one assumed on this device where the list gives none", () => {
    expect(aerialOf(25, DEFAULT_RANGE_PREFS)).toEqual({ meters: 25, listed: true });
    expect(aerialOf(null, DEFAULT_RANGE_PREFS)).toEqual({ meters: RANGE_DEFAULT_AERIAL_METERS, listed: false });
    expect(RANGE_DEFAULT_AERIAL_METERS).toBe(10);
  });

  it("says the share in sight near and further out, and the furthest with its direction, not where most bearings end", () => {
    const reading = readRange(glen());
    expect(reading.title).toMatch(/^In sight: \d+% of the ground within 10 km, (under 1%|\d+%) within 25 km\.$/);
    // Typical is the median over the bearings: 900 m on all but the few down the glen, which do not pull it out.
    expect(reading.furthest).toBe("Typical range about 900 m; furthest 31 km to the north-east, through a gap about 2° wide.");
    expect(reading.typicalMeans).toMatch(/^Typical is the middle of the furthest ground in sight/);
    expect(reading.short).toMatch(/^\d+% in sight within 10 km, typical 900 m, furthest 31 km north-east$/);
    expect(reading.needsTerrain).toBe(false);
    expect(furthestOf(glen())).toMatchObject({ meters: 31_000, bearingDeg: 44.5, widthDeg: 1.5 });

    const open = readRange(range("terrain"));
    expect(open.title).toBe("In sight: all of the ground within 10 km, 52% within 25 km.");
    expect(open.furthest).toBe("Typical range about 18 km; furthest 18 km to the north.");
    expect(open.short).toBe("All in sight within 10 km, typical 18 km, furthest 18 km north");
    expect(readRange(range("partial")).short).toBe("All in sight within 10 km, typical 18 km, furthest 18 km north, terrain partial");
    // Nothing in sight on most bearings: typical is nothing, and it says so rather than "about 0 m".
    const pit = readRange(range("terrain", { seen: (bearing, meters) => bearing < 90 && meters <= 5_000 }));
    expect(pit.furthest).toBe("In most directions no ground is in sight; furthest 5 km to the north.");
    expect(pit.typicalMeans).toBeNull();
    // With no terrain there is no typical range to give.
    expect(readRange(range("none")).typicalMeans).toBeNull();
  });

  it("keeps the station and assumed height from what an earlier version stored, and takes a range that was on as none chosen", () => {
    expect(migrateRangePrefs({ on: true, station: "roof", assumedAerial: 20 })).toEqual({
      chosen: [],
      station: "roof",
      assumedAerial: 20,
      reach: true,
      among: "map",
    });
    // Before the map could be read: houses or a town are kept as chosen, open ground becomes the map's own.
    const before = { chosen: ["r1"], station: "handheld", assumedAerial: 10, reach: true };
    expect(migrateRangePrefs({ ...before, surroundings: "open" })).toEqual({ ...before, among: "map" });
    expect(migrateRangePrefs({ ...before, surroundings: "urban" })).toEqual({ ...before, among: "urban" });
    expect(migrateRangePrefs({ ...before, surroundings: "suburban" })).toEqual({ ...before, among: "suburban" });
    // Open ground chosen since stays chosen.
    expect(migrateRangePrefs({ ...before, among: "open" })).toEqual({ ...before, among: "open" });
    expect(migrateRangePrefs({ on: false, station: "nonsense", assumedAerial: -1 })).toEqual(DEFAULT_RANGE_PREFS);
    expect(migrateRangePrefs(null)).toEqual(DEFAULT_RANGE_PREFS);
    // Stored before the reach could be chosen: kept whole, and opened as the reach.
    expect(migrateRangePrefs({ chosen: ["a", "b"], station: "car", assumedAerial: 12 })).toEqual({
      chosen: ["a", "b"],
      station: "car",
      assumedAerial: 12,
      reach: true,
      among: "map",
    });
    expect(migrateRangePrefs({ chosen: ["a"], station: "car", assumedAerial: 12, reach: false })).toEqual({
      chosen: ["a"],
      station: "car",
      assumedAerial: 12,
      reach: false,
      among: "map",
    });
    const present = { chosen: ["a"], station: "car", assumedAerial: 12, reach: true, among: "urban" };
    expect(migrateRangePrefs(present)).toEqual(present);
  });

  it("chooses the handheld by the band of the repeater's output, and none for another band or line of sight chosen", () => {
    expect(repeaterRadio({ outputHz: 145_725_000 }, { reach: true })).toBe("vhf");
    expect(repeaterRadio({ outputHz: 433_200_000 }, { reach: true })).toBe("uhf");
    expect(repeaterRadio({ outputHz: 1_297_500_000 }, { reach: true })).toBeNull();
    expect(repeaterRadio({ outputHz: 29_620_000 }, { reach: true })).toBeNull();
    expect(repeaterRadio({ outputHz: 145_725_000 }, { reach: false })).toBeNull();
    expect(repeaterRadio({}, { reach: true })).toBeNull();
  });
});

describe("the estimate on the map", () => {
  it("shades the ground in sight as one picture, clear where it is hidden, in the range's colour", () => {
    const picture = rangeShade(glen(), "#13905a", 200)!;
    const alpha = (x: number, y: number) => picture.pixels[(y * picture.width + x) * 4 + 3]!;
    const middle = Math.floor(picture.width / 2);
    // The aerial's own ground is in sight; the ground just beyond the slopes is clear.
    // At its 55% on the map: the picture is laid at 80%, the deepest a radio's reach goes.
    expect(alpha(middle, middle)).toBe(Math.round(255 * SIGHT_SHADE_DEPTH));
    expect(SIGHT_SHADE_DEPTH * RANGE_SHADE_OPACITY).toBeCloseTo(0.55);
    expect(Array.from(picture.pixels.slice((middle * picture.width + middle) * 4, (middle * picture.width + middle) * 4 + 3))).toEqual([
      0x13, 0x90, 0x5a,
    ]);
    expect(alpha(middle - 40, middle)).toBe(0);
    // Along the glen to the north-east, 20 km out, the ground is shaded.
    const out = Math.round((middle * 20) / 31.3);
    const glenPixels = [-1, 0, 1].map((step) =>
      alpha(middle + Math.round(out * Math.SQRT1_2) + step, middle - Math.round(out * Math.SQRT1_2)),
    );
    expect(Math.max(...glenPixels)).toBeGreaterThan(0);
    // The picture covers the box the map is fitted to.
    const [west, south, east, north] = rangeBounds(glen());
    expect(picture.coordinates).toEqual([
      [west, north],
      [east, north],
      [east, south],
      [west, south],
    ]);
    // Nothing to shade with no terrain: the plain circle is a shape.
    expect(rangeShade(range("none"), "#13905a")).toBeNull();
  });

  it("draws rings at 10, 25, 50 and 100 km out to the first beyond the ground in sight, each written once, and no spiky outline", () => {
    const data = rangeData(glen(), "QZ3RNG");
    const rings = data.features.filter((feature) => feature.properties.kind === "ring");
    expect(rings).toHaveLength(3);
    expect(
      data.features
        .filter((feature) => feature.properties.kind === "ring" && feature.properties.label !== undefined)
        .map((feature) => feature.properties.label),
    ).toEqual(["10 km", "25 km", "50 km"]);
    expect(rings.every((ring) => ring.properties.name === "QZ3RNG" && ring.properties.dashed === false)).toBe(true);
    // No spiky outline joining the furthest ground on each bearing.
    expect(data.features.some((feature) => feature.properties.kind === "edge")).toBe(false);
    const layers = rangeLayers({ ink: "#000", inkMuted: "#4d595e", page: "#fff", range: "#13905a", rangeTypical: "#a3229a" } as never);
    const paintOf = (id: string) => (layers.find((layer) => layer.id === id) as { paint: Record<string, unknown> }).paint;
    expect(paintOf("o-range-edge")["line-color"]).toBe("#13905a");
    // The rings are grey; the typical range is dashed in a hue of its own.
    expect(paintOf("o-range-ring")["line-color"]).toBe("#4d595e");
    expect(paintOf("o-range-typical")["line-color"]).toBe("#a3229a");
    expect(paintOf("o-range-typical")["line-dasharray"]).toBeDefined();
    // The typical range: one circle at the median of the furthest ground on each bearing, written once.
    const typical = data.features.filter((feature) => feature.properties.kind === "typical");
    expect(typical).toHaveLength(1);
    expect(
      data.features.filter((feature) => feature.properties.kind === "typical-label").map((feature) => feature.properties.label),
    ).toEqual(["Typical 900 m"]);
    // With no terrain: a washed, dashed circle at the smooth-Earth horizon.
    const none = rangeData(range("none"));
    expect(none.features.map((feature) => feature.properties.kind)).toEqual(["area", "ring"]);
    expect(none.features[1]!.properties.dashed).toBe(true);
  });

  it("is fitted round nine tenths of the ground in sight, not round one far glen", () => {
    const bearing0 = (bearing: number) => bearing === 0;
    // In sight to 8 km all round, and along a gap half a degree wide to 40 km.
    const wide = range("terrain", { seen: (bearing, meters) => meters <= 8_000 || (bearing >= 90 && bearing <= 90.5 && meters <= 40_000) });
    const half = (box: number[]) => ((box[3]! - box[1]!) / 2) * (Math.PI / 180) * 6_371_008.8;
    expect(half(rangeBounds(wide))).toBeCloseTo(40_000, -2);
    // π r² = 0.9 × (π × 8² + the gap's 6.7 km²): about 7.7 km.
    expect(half(rangeFitBounds(wide)) / 1000).toBeCloseTo(7.7, 0);
    // Never closer than 1.5 km unless that is all there is, nor further than the furthest ground in sight.
    expect(
      half(rangeFitBounds(range("terrain", { seen: (_bearing, meters) => meters <= 1_000 || (bearing0(_bearing) && meters <= 9_000) }))),
    ).toBeCloseTo(1_500, -2);
    const small = range("terrain", { seen: (_bearing, meters) => meters <= 300 });
    expect(rangeFitBounds(small)).toEqual(rangeBounds(small));
    expect(rangeFitBounds(range("none"))).toEqual(rangeBounds(range("none")));
  });

  it("edges the ground in sight with a line traced where it meets hidden ground, round the patch and along the glen", () => {
    const data = rangeData(glen(), "QZ3RNG");
    const edges = data.features.filter((feature) => feature.properties.kind === "seen-edge");
    expect(edges).toHaveLength(1);
    expect(edges[0]!.properties.name).toBe("QZ3RNG");
    const lines = (edges[0]!.geometry as { coordinates: Array<Array<[number, number]>> }).coordinates;
    expect(lines.length).toBeGreaterThan(20);
    const DEG = Math.PI / 180;
    for (const [lon, lat] of lines.flat()) {
      const dy = (lat - AT.lat) * DEG * 6_371_008.8;
      const dx = (lon - AT.lon) * DEG * 6_371_008.8 * Math.cos(AT.lat * DEG);
      const meters = Math.hypot(dx, dy);
      const bearing = (Math.atan2(dx, dy) / DEG + 360) % 360;
      // On the patch's edge 900 m out, or along the glen to the north-east and its end 31 km out: within a square or two.
      const onPatch = Math.abs(meters - 900) < 250;
      const onGlen = bearing > 43 && bearing < 47 && meters < 31_300;
      expect(onPatch || onGlen, `${meters.toFixed(0)} m at ${bearing.toFixed(1)}°`).toBe(true);
    }
    // All round the patch: some edge in every quarter.
    for (const quarter of [0, 90, 180, 270]) {
      const inQuarter = lines.flat().some(([lon, lat]) => {
        const bearing = (Math.atan2((lon - AT.lon) * Math.cos(AT.lat * DEG), lat - AT.lat) / DEG + 360) % 360;
        return bearing >= quarter && bearing < quarter + 90;
      });
      expect(inQuarter).toBe(true);
    }
    // Nothing to edge with no terrain: the dashed circle is the line.
    expect(rangeData(range("none")).features.some((feature) => feature.properties.kind === "seen-edge")).toBe(false);
  });

  it("stops the rings at the first beyond the furthest ground in sight", () => {
    expect(ringsFor(31_000)).toEqual([10_000, 25_000, 50_000]);
    expect(ringsFor(25_000)).toEqual([10_000, 25_000]);
    expect(ringsFor(4_000)).toEqual([10_000]);
    expect(ringsFor(0)).toEqual([10_000]);
    expect(ringsFor(60_000)).toEqual([10_000, 25_000, 50_000, 100_000]);
    const kinds = (seenTo: number) =>
      rangeData(range("terrain", { seen: (_bearing, meters) => meters <= seenTo }))
        .features.filter((feature) => feature.properties.kind === "ring" && feature.properties.label !== undefined)
        .map((feature) => feature.properties.label);
    expect(kinds(12_000)).toEqual(["10 km", "25 km"]);
    // The why view's disc reaches as far as the last ring, not always to 100 km.
    expect(discReach(glen())).toBe(50_000);
    expect(discReach(range("terrain", { seen: (_bearing, meters) => meters <= 3_000 }))).toBe(10_000);
  });

  it("draws the disc of the why view from the same answer, with the ground not known told apart", () => {
    const answer = range("partial", { unknownFrom: (bearing) => (bearing < 90 ? 20_000 : 60_000) });
    const paths = discPaths(answer, rangeGrid(answer));
    expect(paths.seen.length).toBeGreaterThan(0);
    expect(paths.unknown.length).toBeGreaterThan(0);
    expect(discPaths(range("terrain"), rangeGrid(range("terrain"))).unknown).toBe("");
  });

  it("says when the cross-section and the shading disagree at the place looked at, and why", () => {
    const answer = glen();
    const grid = rangeGrid(answer);
    // 900 m north: the shading's last reading in sight; a cross-section read more finely that finds it hidden is told apart.
    expect(shadingDiffers(answer, grid, { bearingDeg: 0, meters: 880 }, "blocked")).toBe(
      "The shading says it is in sight: it is read every 10 m along bearings 0.5° apart, this cross-section more finely, so at the edge of a shaded patch the two can differ by a reading.",
    );
    expect(shadingDiffers(answer, grid, { bearingDeg: 0, meters: 2_000 }, "clear")).toMatch(
      /^The shading says it is hidden: it is read every 10 m along bearings 0.5° apart/,
    );
    // Where they agree, or where the cross-section cannot say, nothing more is said.
    expect(shadingDiffers(answer, grid, { bearingDeg: 0, meters: 880 }, "clear")).toBeNull();
    expect(shadingDiffers(answer, grid, { bearingDeg: 0, meters: 2_000 }, "blocked")).toBeNull();
    expect(shadingDiffers(answer, grid, { bearingDeg: 0, meters: 2_000 }, "incomplete")).toBeNull();
  });
});

describe("a radio's reach, drawn and said as the ground in sight is", () => {
  /**
   * In sight to 900 m all round; a made-up reach beside it: strong to 2 km, good to 5 km, weak to 12 km, and down one
   * glen to the north-east weak to 31 km. Every figure is the test's own, not the model's.
   */
  const reachLevel = (bearing: number, meters: number): 0 | 1 | 2 | 3 =>
    meters <= 2_000 ? 3 : meters <= 5_000 ? 2 : meters <= 12_000 || (bearing >= 44.5 && bearing <= 45.5 && meters <= 31_000) ? 1 : 0;
  const reached = (radio: "vhf" | "pmr446" = "vhf") =>
    range("terrain", { seen: (_bearing, meters) => meters <= 900, reach: { radio, level: reachLevel } });

  it("draws the reach in the place of the ground in sight, the same view for the same answer, and line of sight as it was", () => {
    const answer = reached();
    const view = drawnRange(answer);
    expect(drawnRange(answer)).toBe(view);
    expect(drawnRange(view)).toBe(view);
    expect(isReachDrawn(view)).toBe(true);
    expect(isReachDrawn(answer)).toBe(false);
    // What is drawn follows the reach given: its furthest, its typical range, its shares.
    expect(view.bearings.map((bearing) => bearing.furthestMeters)).toEqual(answer.reach!.furthestMeters);
    expect(view.typicalMeters).toBe(answer.reach!.typicalMeters);
    expect(view.shares.map((share) => share.share)).toEqual(answer.reach!.shares.map((share) => share.share));
    expect(
      rangeGrid(view).seen(
        0,
        rangeGrid(view).distances.findIndex((meters) => meters >= 11_000),
      ),
    ).toBe(true);
    // The rings go out to the first beyond the furthest reach, not the furthest ground in sight.
    const labels = (one: SightRange) =>
      rangeData(one)
        .features.filter((feature) => feature.properties.kind === "ring" && feature.properties.label !== undefined)
        .map((feature) => feature.properties.label);
    expect(labels(answer)).toEqual(["10 km"]);
    expect(labels(view)).toEqual(["10 km", "25 km", "50 km"]);
    expect(
      rangeData(view)
        .features.filter((feature) => feature.properties.kind === "typical-label")
        .map((feature) => feature.properties.label),
    ).toEqual(["Usual reach 12 km"]);
    // One edge, round the outside of the reach: none of it 3 km out, inside the reach, where strong meets good.
    const edges = rangeEdges(view, 160);
    const near = edges.flat().filter(([lon, lat]) => {
      const dy = (lat - AT.lat) * 111_195;
      const dx = (lon - AT.lon) * 111_195 * Math.cos(AT.lat * (Math.PI / 180));
      return Math.hypot(dx, dy) < 10_000;
    });
    expect(near).toEqual([]);
    expect(edges.length).toBeGreaterThan(0);
    // Marked as a reach's, so the map draws it as a hairline under which the three depths read; line of sight's is not.
    const edgeOf = (drawn: SightRange) => rangeData(drawn).features.find((feature) => feature.properties.kind === "seen-edge")!;
    expect(edgeOf(view).properties.reach).toBe(true);
    expect(edgeOf(answer).properties.reach).toBeUndefined();
    // The map is fitted round the reach.
    const width = (box: number[]) => box[2]! - box[0]!;
    expect(width(rangeFitBounds(view))).toBeGreaterThan(width(rangeFitBounds(answer)));
    // A range with no reach, and one with no terrain, are drawn as they are.
    const plain = range("terrain");
    expect(drawnRange(plain)).toBe(plain);
    const none = range("none", { reach: { radio: "vhf", level: reachLevel } });
    expect(drawnRange(none)).toBe(none);
  });

  /** The picture's pixel due west of the aerial, at the distance given: its four bytes. */
  const westOf = (drawn: SightRange, picture: ReturnType<typeof rangeShade>) => {
    const box = rangeBounds(drawn);
    const middle = Math.floor(picture!.width / 2);
    const metersPerPixel = ((box[3]! - box[1]!) * 111_195) / picture!.height;
    return (meters: number) => {
      const offset = (Math.floor(picture!.height / 2) * picture!.width + middle - Math.round(meters / metersPerPixel)) * 4;
      return Array.from(picture!.pixels.slice(offset, offset + 4));
    };
  };
  /** A ramp of the test's own: black to full red in seven even stops, so the red byte says where along it a colour is. */
  const REDS = [0, 42, 85, 128, 170, 213, 255];
  const RAMP = REDS.map((red) => `#${red.toString(16).padStart(2, "0")}0000`);
  /** The ramp's red at a margin in dB, worked out here: 0 dB the first stop, 30 dB or more the last, even between. */
  const redAt = (marginDb: number) => {
    const at = (Math.max(0, Math.min(30, marginDb)) / 30) * 6;
    const low = Math.min(5, Math.floor(at));
    return REDS[low]! + (REDS[low + 1]! - REDS[low]!) * (at - low);
  };
  const alphaOfRamp = Math.round(255 * REACH_RAMP_DEPTH);

  it("in one colour, with no ramp (the night style), shades each strength at its own depth, strong deepest, out of reach clear", () => {
    const drawn = drawnRange(reached());
    const picture = rangeShade(drawn, "#13905a", 400, null)!;
    const at = westOf(drawn, picture);
    const [strong, good, weak, none] = [1_000, 3_500, 8_000, 20_000].map(at);
    expect(strong).toEqual([0x13, 0x90, 0x5a, Math.round(255 * REACH_SHADE_DEPTHS[3])]);
    expect(good).toEqual([0x13, 0x90, 0x5a, Math.round(255 * REACH_SHADE_DEPTHS[2])]);
    expect(weak).toEqual([0x13, 0x90, 0x5a, Math.round(255 * REACH_SHADE_DEPTHS[1])]);
    expect(none![3]).toBe(0);
    // Each depth well apart from the next: told apart by lightness, not by hue.
    expect(REACH_SHADE_DEPTHS[3] / REACH_SHADE_DEPTHS[2]).toBeGreaterThanOrEqual(1.5);
    expect(REACH_SHADE_DEPTHS[2] / REACH_SHADE_DEPTHS[1]).toBeGreaterThanOrEqual(1.5);
  });

  it("colours the reach by its margin along the ramp, at one opacity, out of reach clear", () => {
    // Rings of one margin each: 40 dB to 3 km, 16.5 to 6 km, 1.5 to 9 km, out of reach beyond. Each is the middle of a
    // 3 dB step all through its ring, so the colour there is the ramp's at that margin. To the north it reaches 12 km.
    const margin = (bearing: number, meters: number) =>
      meters <= 3_000 ? 40 : meters <= 6_000 ? 16.5 : meters <= 9_000 || (bearing < 10 && meters <= 12_000) ? 1.5 : -5;
    const drawn = drawnRange(range("terrain", { seen: (_bearing, meters) => meters <= 900, reach: { radio: "vhf", margin } }));
    const picture = rangeShade(drawn, "#13905a", 400, RAMP)!;
    const at = westOf(drawn, picture);
    const [strong, good, weak, none] = [1_500, 4_500, 7_500, 10_500].map(at);
    // 40 dB is past the ramp's top: its last colour. 16.5 dB is 55% of the way along; 1.5 dB 5%.
    expect(strong).toEqual([255, 0, 0, alphaOfRamp]);
    expect(good![0]).toBeCloseTo(redAt(16.5), -0.5);
    expect(good!.slice(1)).toEqual([0, 0, alphaOfRamp]);
    expect(weak![0]).toBeCloseTo(redAt(1.5), -0.5);
    expect(none![3]).toBe(0);
    // One opacity for every strength, the colour alone telling them apart: 60% on the map, under the ground in sight's 55%
    // laid in the same picture.
    expect(REACH_RAMP_OPACITY).toBe(0.6);
    expect(REACH_RAMP_DEPTH * RANGE_SHADE_OPACITY).toBeCloseTo(0.6);
    // Line of sight is never drawn with the ramp: the ground in sight in the range's colour as before.
    const sight = rangeShade(glen(), "#13905a", 200, RAMP)!;
    const middle = (Math.floor(sight.height / 2) * sight.width + Math.floor(sight.width / 2)) * 4;
    expect(Array.from(sight.pixels.slice(middle, middle + 4))).toEqual([0x13, 0x90, 0x5a, Math.round(255 * SIGHT_SHADE_DEPTH)]);
  });

  it("runs smoothly from step to step of the margin, not in bands", () => {
    // The margin falling evenly from 30 dB at the aerial to nothing 30 km out: ten steps of 3 dB along the way.
    const margin = (_bearing: number, meters: number) => 30 - meters / 1000;
    const drawn = drawnRange(range("terrain", { seen: (_bearing, meters) => meters <= 900, reach: { radio: "vhf", margin } }));
    const picture = rangeShade(drawn, "#13905a", 600, RAMP)!;
    const at = westOf(drawn, picture);
    const reds: number[] = [];
    for (let meters = 2_000; meters <= 27_000; meters += 100) reds.push(at(meters)[0]!);
    // Never lighter further out, never a jump: one step of 3 dB is 25 of the red byte, and no two places 100 m apart
    // differ by more than a fifth of that.
    let worst = 0;
    for (let i = 1; i < reds.length; i += 1) {
      expect(reds[i]!, `${2_000 + i * 100} m`).toBeLessThanOrEqual(reds[i - 1]! + 1);
      worst = Math.max(worst, Math.abs(reds[i]! - reds[i - 1]!));
    }
    expect(worst).toBeLessThanOrEqual(5);
    // And it follows the margin: within half a step of the ramp's colour there all along.
    for (let meters = 3_000; meters <= 27_000; meters += 3_000)
      expect(Math.abs(at(meters)[0]! - redAt(30 - meters / 1000))).toBeLessThanOrEqual(13);
  });

  it("blends between two bearings of different margins, so the colour runs across them too", () => {
    // 6 dB on one side of due west, 24 dB on the other: half way between them, the colour between the two.
    const margin = (bearing: number, meters: number) => (meters > 9_000 ? -5 : bearing < 270 ? 6 : 24);
    const drawn = drawnRange(range("terrain", { seen: (_bearing, meters) => meters <= 900, reach: { radio: "vhf", margin } }));
    const grid = reachGrid(drawn)!;
    const field = reachMarginField(drawn, grid);
    const marginAt = (bearing: number) => reachMarginAt(drawn, grid, field, bearing, 6_000)!;
    // Bearings are 0.5° apart: 269.5° is the last at 6 dB, 270° the first at 24 dB.
    expect(marginAt(269.5)).toEqual({ reached: 1, marginDb: 6 });
    expect(marginAt(270)).toEqual({ reached: 1, marginDb: 24 });
    expect(marginAt(269.75).marginDb).toBeCloseTo(15, 1);
    expect(marginAt(269.625).marginDb).toBeCloseTo(10.5, 1);
    // Beyond the reach, nothing.
    expect(reachMarginAt(drawn, grid, field, 269.75, 9_200)).toBeNull();
  });

  it("draws an answer kept from before the margins from its levels, at the ramp's colour for the middle of each strength", () => {
    const drawn = drawnRange(reached());
    expect(drawn.reach!.margins).toBeUndefined();
    const picture = rangeShade(drawn, "#13905a", 400, RAMP)!;
    const at = westOf(drawn, picture);
    // Strong to 2 km, good to 5 km, weak to 12 km: the middle of each is 25, 15 and 5 dB.
    const [strong, good, weak, none] = [1_000, 3_500, 8_000, 20_000].map(at);
    expect(strong![0]).toBeCloseTo(redAt(25), -0.5);
    expect(good![0]).toBeCloseTo(redAt(15), -0.5);
    expect(weak![0]).toBeCloseTo(redAt(5), -0.5);
    for (const pixel of [strong, good, weak]) expect(pixel!.slice(1)).toEqual([0, 0, alphaOfRamp]);
    expect(none![3]).toBe(0);
  });

  it("edges the reach with a neutral hairline, the ground in sight with its full edge as before", () => {
    const layers = rangeLayers({ ink: "#000", inkMuted: "#4d595e", page: "#fff", range: "#13905a", rangeTypical: "#a3229a" } as never);
    const layer = (id: string) => layers.find((one) => one.id === id) as { paint: Record<string, unknown>; filter: unknown };
    expect(layer("o-range-reach-edge").paint).toEqual({ "line-color": "#4d595e", "line-width": 0.75, "line-opacity": 0.5 });
    expect(layer("o-range-edge").paint).toEqual({ "line-color": "#13905a", "line-width": 2 });
    expect(layer("o-range-edge-casing").paint["line-opacity"]).toBe(0.75);
    // Each edge drawn by one layer only: the reach's by its hairline, line of sight's by its edge and casing.
    expect(JSON.stringify(layer("o-range-edge").filter)).toContain('["!",["boolean",["get","reach"],false]]');
    expect(JSON.stringify(layer("o-range-reach-edge").filter)).not.toContain('"!"');
  });

  it("says the reach in the words of line of sight, naming the radio", () => {
    const reading = readRange(drawnRange(reached()), "here");
    expect(reading.title).toMatch(
      /^Within reach of a 2 m handheld: (all|\d+%) of the ground within 10 km \(\d+% at good or strong\), (under 1%|\d+%) within 25 km\.$/,
    );
    expect(reading.furthest).toBe("Usually reaches about 12 km; furthest 31 km to the north-east, through a gap about 2° wide.");
    expect(reading.typicalMeans).toMatch(/^The usual reach is how far out at least half of all directions are still within reach/);
    // What the shading promises and where the surroundings came from, as the answer says.
    expect(reading.promise).toBe(
      "Shaded where it should get through at about 9 places in 10; at the others a few steps may find it. Buildings and woods are counted where the installed map shows them.",
    );
    expect(readRange(range("terrain")).promise).toBeNull();
    expect(reading.short).toMatch(/^2 m handheld: (all|\d+%) in reach within 10 km, usually 12 km, furthest 31 km north-east$/);
    expect(readRange(drawnRange(reached("pmr446"))).short).toMatch(/^PMR446: /);
    // The answer itself, with its reach, is still line of sight in words: only what is drawn is said as reach.
    expect(readRange(reached()).title).toMatch(/^In sight: /);
    expect(radioAssumptions(RANGE_RADIOS[0])).toBe(
      "145 MHz, 5 W, its own short aerial, held at the head; the same kind of set at both ends",
    );
  });

  it("where the terrain runs out before the radio does, says the usual reach is at least that far and draws no circle there", () => {
    // Terrain to 5.5 km on more than half the bearings, still in reach there; out to 30 km on the rest, in reach to 12 km.
    const cut = (bearing: number) => (bearing < 200 ? 5_500 : 30_000);
    const answer = range("partial", {
      seen: (_bearing, meters) => meters <= 900,
      unknownFrom: cut,
      reach: { radio: "uhf", level: reachLevel },
    });
    const view = drawnRange(answer);
    expect(view.typicalMeters).toBeGreaterThan(5_000);
    expect(view.typicalMeters).toBeLessThan(5_500);
    const reading = readRange(view, "repeater");
    expect(reading.furthest).toMatch(/^Usually reaches at least 5\.\d km, where the terrain held runs out; furthest 12 km to the /);
    expect(reading.short).toMatch(/, usually at least 5\.\d km \(terrain runs out\), furthest 12 km .*, terrain partial$/);
    const kinds = (one: SightRange) => rangeData(one).features.map((feature) => feature.properties.kind);
    expect(kinds(view)).not.toContain("typical");
    expect(kinds(view)).not.toContain("typical-label");
    // The GPX and KML files leave the circle out as the map does.
    expect(rangeShapes(view)?.typical).toBeNull();
    // Line of sight over the same ground says the same of its typical range.
    const sight = readRange(range("partial", { unknownFrom: cut }));
    expect(sight.furthest).toMatch(/^Typical range at least 5\.\d km, where the terrain held runs out; furthest 18 km to the /);
    expect(sight.short).toMatch(/typical at least 5\.\d km \(terrain runs out\)/);
    expect(kinds(range("partial", { unknownFrom: cut }))).not.toContain("typical");
    // Terrain that runs out well beyond where the radio stops changes nothing: the usual reach is the radio's own.
    const far = drawnRange(
      range("partial", {
        seen: (_bearing, meters) => meters <= 900,
        unknownFrom: () => 30_000,
        reach: { radio: "uhf", level: reachLevel },
      }),
    );
    expect(readRange(far).furthest).toMatch(/^Usually reaches about 12 km;/);
    expect(rangeData(far).features.filter((feature) => feature.properties.kind === "typical-label")).toHaveLength(1);
  });

  it("says a share within 10 km is of the ground held when the terrain runs out sooner, so its parts never disagree (outpost-cpo8)", () => {
    // In reach as far as the terrain goes, and the terrain held to 2 km all round: as a range read short of its terrain
    // was answered, "all in reach within 10 km" beside "furthest 2 km".
    const short = drawnRange(range("partial", { seen: () => true, unknownFrom: () => 2_050, reach: { radio: "vhf", level: () => 3 } }));
    const reading = readRange(short, "repeater");
    expect(reading.short).toMatch(
      /^2 m handheld: all of the ground held within 10 km in reach, usually at least 2 km \(terrain runs out\), furthest 2 km \S+, terrain partial$/,
    );
    expect(reading.title).toBe(
      "Within reach of a 2 m handheld: all of the ground held within 10 km (all at good or strong), all of the ground held within 25 km.",
    );
    const sight = readRange(range("partial", { seen: () => true, unknownFrom: () => 2_050 }));
    expect(sight.short).toMatch(
      /^All of the ground held within 10 km in sight, typical at least 2 km \(terrain runs out\), furthest 2 km /,
    );
    expect(sight.title).toBe("In sight: all of the ground held within 10 km, all of the ground held within 25 km.");

    // Whatever the distance the terrain runs out at, a share said of all the ground within 10 km comes only with terrain
    // held beyond 10 km on every bearing, and then "all" in reach within 10 km has the furthest at 10 km or more.
    for (const cutAt of [1_000, 2_050, 5_500, 9_950, 10_050, 18_000, 30_000]) {
      for (const reach of [undefined, { radio: "vhf" as const, level: () => 3 as const }]) {
        const one = readRange(drawnRange(range("partial", { seen: () => true, unknownFrom: () => cutAt, ...(reach ? { reach } : {}) })));
        const sharesAll = /(^|: )all (in sight|in reach) within 10 km/i.test(one.short);
        const held = /held within 10 km/.test(one.short);
        expect(held, `${cutAt} m: ${one.short}`).toBe(cutAt <= 10_000);
        if (sharesAll) expect(Number(/furthest (\d+) km/.exec(one.short)?.[1]), `${cutAt} m: ${one.short}`).toBeGreaterThanOrEqual(10);
      }
    }
  });

  it("in the why view, says what the reach says where the cross-section looks, never against the shading", () => {
    const answer = reached();
    // 3 km north: hidden from the aerial (in sight only to 900 m), but within good reach.
    expect(reachVerdict(answer, { bearingDeg: 0, meters: 3_000 }, "blocked")).toBe(
      "Out of sight, but a 2 m handheld should still reach here: good.",
    );
    expect(reachVerdict(answer, { bearingDeg: 0, meters: 8_000 }, "blocked")).toBe(
      "Out of sight, but a 2 m handheld should still reach here: weak.",
    );
    expect(reachVerdict(answer, { bearingDeg: 0, meters: 20_000 }, "blocked")).toBe("Out of reach of a 2 m handheld too.");
    expect(reachVerdict(answer, { bearingDeg: 0, meters: 500 }, "clear")).toBe("A 2 m handheld should reach here: strong.");
    expect(reachVerdict(answer, { bearingDeg: 0, meters: 20_000 }, "clear")).toMatch(/^In sight, but out of reach of a 2 m handheld/);
    // Where the cross-section cannot say, or there is no reach, nothing is added.
    expect(reachVerdict(answer, { bearingDeg: 0, meters: 3_000 }, "incomplete")).toBeNull();
    expect(reachVerdict(glen(), { bearingDeg: 0, meters: 3_000 }, "blocked")).toBeNull();
  });

  it("is keyed by a bar of the ramp, weakest at the left, each strength named where it begins with a few words, then the typical range and the rings", () => {
    render(<RangeKey typical reach />);
    const bar = screen.getByTestId("reach-bar");
    expect(bar).toHaveAttribute("aria-hidden");
    // Drawn from the same tokens as the map, in order.
    expect(bar.style.background).toBe(REACH_RAMP_GRADIENT);
    expect(REACH_RAMP_GRADIENT).toBe(
      "linear-gradient(to right, var(--map-reach-1), var(--map-reach-2), var(--map-reach-3), var(--map-reach-4), var(--map-reach-5), var(--map-reach-6), var(--map-reach-7))",
    );
    // A third of the bar each, as the map spreads 0 to 30 dB: weak from 0, good from 10, strong from 20.
    const strengths = screen.getByRole("list", { name: "Strength, weakest first" });
    expect(Array.from(strengths.querySelectorAll("li")).map((item) => item.textContent)).toEqual([
      "Weakmay be scratchy; a few steps can lose it",
      "Goodshould be clear",
      "Strongclear, with room to spare",
    ]);
    expect(strengths.className).toContain("grid-cols-3");
    const key = screen.getByRole("list", { name: "What the map shows" });
    expect(Array.from(key.children).map((item) => item.textContent)).toEqual([
      "Weakmay be scratchy; a few steps can lose itGoodshould be clearStrongclear, with room to spare",
      "Usual reach",
      "Distance rings",
    ]);
  });

  it("beside a point's range, keys the repeaters' ranges as the edges they are then drawn as, not by colours that are the point's (outpost-6dsx)", () => {
    render(<RangeKey typical reach outlined />);
    expect(screen.queryByTestId("reach-bar")).toBeNull();
    const key = screen.getByRole("list", { name: "What the map shows" });
    expect(Array.from(key.children).map((item) => item.textContent)).toEqual(["Edge of the reach", "Usual reach", "Distance rings"]);
  });

  it("without a reach, keys the ground in sight as before", () => {
    render(<RangeKey typical={false} />);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["In sight", "Distance rings"]);
  });
});

// ── The switch in each repeater's card ──────────────────────────────────────

const engine = { setOverlay: vi.fn(), fitBounds: vi.fn(), setShades: vi.fn() };
const CM23 = 1_297_500_000;
const fetched = vi.fn();
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

interface Held {
  id: string;
  callsign: string;
  lat: number;
  lon: number;
  antennaMeters: number | null;
  outputHz?: number;
}
/** The repeaters the server holds: r1 is QZ3RNG at AT, r2 to r9 are QZ3RN2 to QZ3RN9 further north. */
let held: Record<string, Held> = {};
/** How the server answers for an outline; by default, terrain all round at the place asked about. */
let answerRange: (at: { lat: number; lon: number }, query: URLSearchParams) => Promise<Response> = (at) => json(range("terrain", {}, at));

function server(input: RequestInfo | URL) {
  const url = new URL(String(input), "http://outpost.test");
  if (url.pathname === "/api/maps/sight-range") {
    const [lat, lon] = url.searchParams.get("at")!.split(",").map(Number);
    return answerRange({ lat: lat!, lon: lon! }, url.searchParams);
  }
  const one = /^\/api\/repeaters\/([^/]+)$/.exec(url.pathname);
  if (one) {
    const repeater = held[one[1]!];
    return repeater ? json({ repeater, list: null }) : json({ error: { code: "not_found", message: "No such repeater." } }, 404);
  }
  return json({ error: { code: "not_found", message: "Not here." } }, 404);
}

/** The outlines asked of the server, as their places. */
const asked = () =>
  fetched.mock.calls
    .map(([input]) => new URL(String(input), "http://outpost.test"))
    .filter((url) => url.pathname === "/api/maps/sight-range");
const overlay = () => engine.setOverlay.mock.calls.at(-1)?.[1] ?? { features: [] };
/** The callsigns written along the outlines on the map now. */
const labelled = () =>
  [
    ...new Set(
      overlay()
        .features.filter((feature: { properties: { kind: string } }) => feature.properties.kind === "ring")
        .map((feature: { properties: { name: string } }) => feature.properties.name),
    ),
  ].sort();

function Harness({ open: first, visible, onOpenOffline }: { open: string | null; visible: boolean; onOpenOffline?: () => void }) {
  const [open, setOpen] = useState(first);
  const range = useRepeaterRange({
    engine: engine as unknown as MapEngine,
    visible,
    repeater: open ? held[open]! : null,
    onOpenOffline,
    onClose: () => setOpen(null),
  });
  return (
    <div>
      {Object.keys(held).map((id) => (
        <button key={id} type="button" onClick={() => setOpen(id)}>
          Open {held[id]!.callsign}
        </button>
      ))}
      <button type="button" onClick={() => setOpen(null)}>
        Close the card
      </button>
      {range.notice}
      {open ? (
        <div data-testid="card">
          {range.folded ?? (
            <>
              {range.foldButton}
              {range.control}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** A wide screen unless asked for a phone. QZ3RNG's card is open unless asked otherwise. */
function show(
  antennaMeters: number | null = 15,
  onOpenOffline = vi.fn(),
  phone = false,
  { open = "r1" as string | null, visible = true } = {},
) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) => ({ matches: !phone, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
  );
  held.r1!.antennaMeters = antennaMeters;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <Harness open={open} visible={visible} onOpenOffline={onOpenOffline} />
    </QueryClientProvider>,
  );
  return { onOpenOffline, view };
}

/** Once an outline is drawn the card is folded to one line; this opens it out again. */
async function unfold() {
  await userEvent.click(await screen.findByRole("button", { name: "Show the details" }));
}

const drawn = () => engine.setOverlay.mock.calls.filter(([, data]) => data.features.length > 0);
const stored = () => JSON.parse(localStorage.getItem(RANGE_KEY) ?? "null");

beforeEach(() => {
  localStorage.clear();
  engine.setOverlay.mockClear();
  engine.fitBounds.mockClear();
  held = {
    // On 23 cm, which no handheld is modelled for: line of sight only, as every repeater's range was before.
    r1: { id: "r1", callsign: "QZ3RNG", ...AT, antennaMeters: 15, outputHz: CM23 },
    ...Object.fromEntries(
      Array.from({ length: 8 }, (_, index) => [
        `r${index + 2}`,
        { id: `r${index + 2}`, callsign: `QZ3RN${index + 2}`, lat: 57.2 + index * 0.1, lon: -3.4, antennaMeters: 20, outputHz: CM23 },
      ]),
    ),
  };
  answerRange = (at) => json(range("terrain", {}, at));
  fetched.mockReset();
  fetched.mockImplementation(server);
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the estimated range switch", () => {
  it("is off at first, and then asks nothing and draws nothing", () => {
    show();
    expect(screen.getByRole("switch", { name: "Estimated range" })).not.toBeChecked();
    expect(fetched).not.toHaveBeenCalled();
    expect(drawn()).toEqual([]);
  });

  it("says it is working, then draws the outline from terrain and says what it rests on", async () => {
    let answer: (value: Response) => void = () => {};
    answerRange = () => new Promise<Response>((resolve) => (answer = resolve));
    show(15);
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    expect(screen.getByText("Working out the range from the terrain")).toBeInTheDocument();
    // Remembered on this device, for this repeater.
    expect(stored()).toMatchObject({ chosen: ["r1"], station: "handheld" });
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(asked()[0]!.pathname).toBe("/api/maps/sight-range");
    expect(Object.fromEntries(asked()[0]!.searchParams)).toEqual({ at: "57.00000,-3.40000", aerial: "15", station: "1.5" });
    // The heights and the limit are said, the listed height as listed.
    expect(
      screen.getByText(
        /Line of sight only: no handheld is modelled for the 23 cm band\. Repeater aerial 15 m above the ground, as listed\. Handheld 1\.5 m: held at head height\. Out to 100 km/,
      ),
    ).toBeInTheDocument();

    answer(await json(range("terrain")));
    // Drawn, the card folds to one line and the outline is brought into view.
    await unfold();
    expect(screen.getByText(/^In sight: all of the ground within 10 km, 52% within 25 km\.$/)).toBeInTheDocument();
    expect(screen.getByText("Typical range about 18 km; furthest 18 km to the north.")).toBeInTheDocument();
    expect(labelled()).toEqual(["QZ3RNG"]);
    await waitFor(() => expect(engine.fitBounds).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: "Get terrain in Offline maps" })).toBeNull();
    // What it is not, behind one disclosure.
    await userEvent.click(screen.getByText("What this is, and is not"));
    expect(
      screen.getByText(/It takes no account of transmitter power, aerial gain or pattern, frequency, buildings and trees/),
    ).toBeVisible();
    expect(
      screen.getByText(
        /Ground read along 720 bearings, 0.5° apart: every 10 m out to 2 km, every 50 m to 25 km, every 100 m to 50 km and every 250 m to 100 km/,
      ),
    ).toBeVisible();

    // Another station asks again, with its own height: once, though the card and the map both want it.
    await userEvent.click(screen.getByRole("radio", { name: "Roof aerial" }));
    await waitFor(() => expect(asked()).toHaveLength(2));
    expect(asked()[1]!.searchParams.get("station")).toBe("8");
    // Switched off: the outline goes.
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    expect(overlay().features).toEqual([]);
    expect(stored().chosen).toEqual([]);
  });

  it("with no terrain says it is the smooth-Earth horizon and where terrain is got, and uses the assumed aerial height", async () => {
    answerRange = () => json(range("none"));
    const { onOpenOffline } = show(null);
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    await unfold();
    expect(screen.getByText("Without terrain: the smooth-Earth radio horizon, about 18 km (11 mi).")).toBeInTheDocument();
    expect(screen.getByText(/assumed: its list gives no height/)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Repeater aerial" })).toHaveValue("10");
    expect(asked()[0]!.searchParams.get("aerial")).toBe("10");
    expect(screen.getByText("No terrain is held here, so it is a plain circle.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Get terrain in Offline maps" }));
    expect(onOpenOffline).toHaveBeenCalled();
  });

  it("with part of the area's terrain says more may be in sight beyond", async () => {
    answerRange = () => json(range("partial", { unknownFrom: (bearing) => (bearing < 30 ? 9000 : 30_000) }));
    show();
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    await unfold();
    expect(screen.getByText(/Terrain covers only part of the area within 100 km \(62 mi\)\.$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Get terrain in Offline maps" })).toBeInTheDocument();
    // The fuller account is behind the disclosure.
    await userEvent.click(screen.getByText("What this is, and is not"));
    expect(
      screen.getByText(
        "Terrain is held for only part of the area within 100 km (62 mi). On 60 of 720 bearings it runs out while the ground is still in sight, so more may be in sight beyond.",
      ),
    ).toBeVisible();
  });

  it("says when it could not be worked out, and tries again", async () => {
    answerRange = () => json({ error: { code: "internal", message: "Something went wrong." } }, 500);
    show();
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    expect(await screen.findByText("The range could not be worked out")).toBeInTheDocument();
    answerRange = (at) => json(range("terrain", {}, at));
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await unfold();
    expect(screen.getByText(/^In sight: all of the ground within 10 km, 52% within 25 km\.$/)).toBeInTheDocument();
    expect(screen.getByText("Typical range about 18 km; furthest 18 km to the north.")).toBeInTheDocument();
  });

  it("folds the card to one line once the outline is drawn, on a phone as on a wide screen, and unfolds it again", async () => {
    show(15, vi.fn(), true);
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    const folded = await screen.findByRole("region", { name: "QZ3RNG: estimated range" });
    expect(folded).toHaveTextContent(/QZ3RNG\s*All in sight within 10 km, typical 18 km, furthest 18 km north$/);
    expect(screen.queryByRole("radio", { name: "Handheld" })).toBeNull();
    await waitFor(() => expect(engine.fitBounds).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole("button", { name: "Show the details" }));
    expect(screen.getByRole("radio", { name: "Handheld" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(screen.getByRole("region", { name: "QZ3RNG: estimated range" })).toBeInTheDocument();
    // Switched off from the folded card: the card opens out again and the outline goes.
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    expect(screen.getByRole("switch", { name: "Estimated range" })).not.toBeChecked();
    expect(screen.queryByRole("region", { name: "QZ3RNG: estimated range" })).toBeNull();
    expect(overlay().features).toEqual([]);
  });
});

describe("ranges chosen repeater by repeater", () => {
  it("switches on for one repeater only, keeps each outline after its card closes, and labels each", async () => {
    show();
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    await screen.findByRole("region", { name: "QZ3RNG: estimated range" });
    await waitFor(() => expect(engine.fitBounds).toHaveBeenCalledTimes(1));

    // Another repeater's switch is its own, and off.
    await userEvent.click(screen.getByRole("button", { name: "Open QZ3RN2" }));
    expect(screen.getByRole("switch", { name: "Estimated range" })).not.toBeChecked();
    expect(labelled()).toEqual(["QZ3RNG"]);
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    await screen.findByRole("region", { name: "QZ3RN2: estimated range" });
    await waitFor(() => expect(labelled()).toEqual(["QZ3RN2", "QZ3RNG"]));
    // The map is fitted to the one just switched on, not to both.
    await waitFor(() => expect(engine.fitBounds).toHaveBeenCalledTimes(2));
    const [south, , north] = [engine.fitBounds.mock.calls[1]![0][1], 0, engine.fitBounds.mock.calls[1]![0][3]];
    expect((south + north) / 2).toBeCloseTo(57.2, 1);
    expect(stored().chosen).toEqual(["r1", "r2"]);

    // Closed, both stay; each was asked of the server once.
    await userEvent.click(screen.getByRole("button", { name: "Close the card" }));
    expect(labelled()).toEqual(["QZ3RN2", "QZ3RNG"]);
    expect(asked()).toHaveLength(2);

    // The first opened again shows its switch on, and switched off there it goes alone.
    await userEvent.click(screen.getByRole("button", { name: "Open QZ3RNG" }));
    expect(screen.getByRole("switch", { name: "Estimated range" })).toBeChecked();
    expect(screen.getByText("2 ranges are shown on the map: QZ3RNG and QZ3RN2.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    expect(labelled()).toEqual(["QZ3RN2"]);
    expect(screen.queryByText(/ranges are shown on the map/)).toBeNull();
  });

  it("is remembered on this device: drawn again with no card open, each asked once, as they come", async () => {
    localStorage.setItem(RANGE_KEY, JSON.stringify({ chosen: ["r1", "r3"], station: "car", assumedAerial: 10 }));
    let late: (value: Response) => void = () => {};
    answerRange = (at) => (at.lat > 57.2 ? new Promise<Response>((resolve) => (late = resolve)) : json(range("terrain", {}, at)));
    show(15, vi.fn(), false, { open: null });
    // The one answered first is drawn without waiting for the other.
    await waitFor(() => expect(labelled()).toEqual(["QZ3RNG"]));
    late(await json(range("terrain", {}, { lat: 57.3, lon: -3.4 })));
    await waitFor(() => expect(labelled()).toEqual(["QZ3RN3", "QZ3RNG"]));
    expect(asked()).toHaveLength(2);
    expect(asked().every((url) => url.searchParams.get("station") === "2")).toBe(true);
    // Nothing is fitted or folded for ranges that were already on.
    expect(engine.fitBounds).not.toHaveBeenCalled();
  });

  it("with no card open, says over the map whose ranges are drawn, gives their key, and hides them", async () => {
    localStorage.setItem(RANGE_KEY, JSON.stringify({ chosen: ["r1", "r3"], station: "handheld", assumedAerial: 10 }));
    show(15, vi.fn(), false, { open: null });
    const notice = await screen.findByRole("region", { name: "Estimated ranges shown" });
    await waitFor(() => expect(notice).toHaveTextContent(/^Estimated ranges: QZ3RNG and QZ3RN3/));
    expect(screen.queryByRole("list", { name: "What the map shows" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Key" }));
    expect(screen.getByRole("list", { name: "What the map shows" })).toHaveTextContent(/In sight.*Typical range.*Distance rings/);
    // A card open says it all itself: the line gives way to it.
    await userEvent.click(screen.getByRole("button", { name: "Open QZ3RNG" }));
    expect(screen.queryByRole("region", { name: "Estimated ranges shown" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Close the card" }));
    await userEvent.click(screen.getByRole("button", { name: "Hide the estimated ranges" }));
    expect(overlay().features).toEqual([]);
    expect(stored().chosen).toEqual([]);
    expect(screen.queryByRole("region", { name: "Estimated ranges shown" })).toBeNull();
  });

  it("migrates what an earlier version stored: the station and height kept, nothing chosen", async () => {
    localStorage.setItem(RANGE_KEY, JSON.stringify({ on: true, station: "roof", assumedAerial: 20 }));
    show(null);
    expect(screen.getByRole("switch", { name: "Estimated range" })).not.toBeChecked();
    expect(fetched).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(Object.fromEntries(asked()[0]!.searchParams)).toMatchObject({ aerial: "20", station: "8" });
    expect(stored()).toEqual({ chosen: ["r1"], station: "roof", assumedAerial: 20, reach: true, among: "map" });
  });

  it(`shows at most ${RANGE_MOST}, says so rather than refusing quietly, and hides them all`, async () => {
    const eight = Array.from({ length: RANGE_MOST }, (_, index) => `r${index + 2}`);
    localStorage.setItem(RANGE_KEY, JSON.stringify({ chosen: eight, station: "handheld", assumedAerial: 10 }));
    show();
    await waitFor(() => expect(labelled()).toHaveLength(RANGE_MOST));
    expect(screen.getByText(new RegExp(`^${RANGE_MOST} ranges are shown on the map: QZ3RN2, QZ3RN3`))).toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    expect(screen.getByRole("switch", { name: "Estimated range" })).not.toBeChecked();
    expect(
      screen.getByText(
        `${RANGE_MOST} ranges are shown, as many as can be at once. Switch one off in its card, or hide them all, to show this one.`,
      ),
    ).toBeInTheDocument();
    expect(stored().chosen).toEqual(eight);

    await userEvent.click(screen.getByRole("button", { name: "Hide all ranges" }));
    expect(overlay().features).toEqual([]);
    expect(stored().chosen).toEqual([]);
    expect(screen.queryByRole("button", { name: "Hide all ranges" })).toBeNull();
    // With room again, this one switches on.
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    await waitFor(() => expect(labelled()).toEqual(["QZ3RNG"]));
  });

  it("drops quietly a chosen repeater that is no longer held", async () => {
    localStorage.setItem(RANGE_KEY, JSON.stringify({ chosen: ["gone", "r1"], station: "handheld", assumedAerial: 10 }));
    show(15, vi.fn(), false, { open: null });
    await waitFor(() => expect(labelled()).toEqual(["QZ3RNG"]));
    await waitFor(() => expect(stored().chosen).toEqual(["r1"]));
    expect(asked()).toHaveLength(1);
  });

  it("asks nothing while none is chosen, or while the map's repeaters are off", () => {
    show(15, vi.fn(), false, { open: null });
    expect(fetched).not.toHaveBeenCalled();
    localStorage.setItem(RANGE_KEY, JSON.stringify({ chosen: ["r1"], station: "handheld", assumedAerial: 10 }));
    show(15, vi.fn(), false, { open: null, visible: false });
    expect(fetched).not.toHaveBeenCalled();
    expect(drawn()).toEqual([]);
  });
});

// ── A handheld's reach into a repeater ──────────────────────────────────────

/** An answer with a handheld's reach into the repeater, as the server gives it with `far=repeater`: made-up margins. */
const intoRepeater = (at: { lat: number; lon: number }, radio: "vhf" | "uhf", margin: (bearing: number, meters: number) => number) => {
  const answer = range("terrain", { reach: { radio, margin } }, at);
  return { ...answer, reach: { ...answer.reach!, far: "repeater" as const } };
};
/** Strong near the aerial, weaker further out, out of reach beyond 15 km. */
const falling = (_bearing: number, meters: number) => 30 - meters / 500;

describe("a handheld's reach into a repeater", () => {
  beforeEach(() => {
    held.r1!.outputHz = 145_725_000;
    held.r2!.outputHz = 433_200_000;
    answerRange = (at, query) =>
      json(query.get("radio") ? intoRepeater(at, query.get("radio") as "vhf", falling) : range("terrain", {}, at));
  });

  it("asks for the handheld of the repeater's band, into the repeater, and draws and says the reach", async () => {
    show(15);
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(Object.fromEntries(asked()[0]!.searchParams)).toEqual({
      at: "57.00000,-3.40000",
      aerial: "15",
      station: "1.5",
      radio: "vhf",
      far: "repeater",
    });
    await unfold();
    // What it shows, in plain words, and what is assumed.
    expect(
      screen.getByText(
        /^Where a 2 m handheld should get into QZ3RNG\. 145 MHz, 5 W, its own short aerial, held at the head; at the repeater/,
      ),
    ).toBeVisible();
    expect(screen.getByText(/^A 2 m handheld should get into it from all of the ground within 10 km/)).toBeVisible();
    expect(screen.getByText(/^Usually reaches about 15 km/)).toBeVisible();
    expect(
      screen.getByText(/^Shaded where it should get through at about 9 places in 10; .* counted where the installed map shows them\.$/),
    ).toBeVisible();
    // The key is the reach's: the bar, and the strengths named.
    expect(screen.getByTestId("reach-bar")).toBeInTheDocument();
    expect(screen.getAllByRole("list", { name: "Strength, weakest first" })[0]).toHaveTextContent(/Weak.*Good.*Strong/);
    expect(screen.getByRole("radio", { name: "A handheld's reach" })).toHaveAttribute("aria-checked", "true");
    // The rings and the typical circle are the reach's: its typical range, not the ground in sight's 18 km.
    expect(
      overlay()
        .features.filter((feature: { properties: { kind: string } }) => feature.properties.kind === "typical-label")
        .map((feature: { properties: { label: string } }) => feature.properties.label),
    ).toEqual(["Usual reach 15 km"]);
    await userEvent.click(screen.getByText("What this is, and is not"));
    expect(screen.getByText(/At the repeater an aerial a little better than a handheld's is assumed \(3 dBi\)/)).toBeVisible();
  });

  it("asks a 70 cm repeater for the 70 cm handheld, and leaves another band to line of sight, saying why", async () => {
    show(15, vi.fn(), false, { open: "r2" });
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(asked()[0]!.searchParams.get("radio")).toBe("uhf");
    expect(asked()[0]!.searchParams.get("far")).toBe("repeater");
    await userEvent.click(screen.getByRole("button", { name: "Open QZ3RN3" }));
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    await waitFor(() => expect(asked()).toHaveLength(2));
    expect(asked()[1]!.searchParams.has("radio")).toBe(false);
    expect(asked()[1]!.searchParams.has("far")).toBe(false);
    await unfold();
    expect(screen.getByText(/^Line of sight only: no handheld is modelled for the 23 cm band\./)).toBeVisible();
    expect(screen.queryByTestId("reach-bar")).toBeNull();
  });

  it("offers line of sight only instead, remembered, and the reach again", async () => {
    show(15);
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    await unfold();
    await userEvent.click(screen.getByRole("radio", { name: "Line of sight only" }));
    await waitFor(() => expect(asked()).toHaveLength(2));
    expect(asked()[1]!.searchParams.has("radio")).toBe(false);
    expect(stored().reach).toBe(false);
    expect(await screen.findByText(/^In sight: all of the ground within 10 km/)).toBeVisible();
    expect(screen.getByText(/^Line of sight only\. Repeater aerial 15 m/)).toBeVisible();
    expect(screen.queryByTestId("reach-bar")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "A handheld's reach" }));
    expect(stored().reach).toBe(true);
    expect(await screen.findByText(/^A 2 m handheld should get into it/)).toBeVisible();
  });

  it("opens what was stored before the choice as the reach, the repeaters chosen kept", async () => {
    localStorage.setItem(RANGE_KEY, JSON.stringify({ chosen: ["r1"], station: "handheld", assumedAerial: 10 }));
    show(15, vi.fn(), false, { open: null });
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(asked()[0]!.searchParams.get("far")).toBe("repeater");
    await waitFor(() => expect(labelled()).toEqual(["QZ3RNG"]));
  });

  it("draws an answer with no reach in it as line of sight, as before, and says the server gave line of sight only", async () => {
    answerRange = (at) => json(range("terrain", {}, at));
    show(15);
    await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
    await unfold();
    expect(screen.getByText(/^In sight: all of the ground within 10 km, 52% within 25 km\.$/)).toBeVisible();
    expect(screen.getByText(/This Outpost's server worked out line of sight only/)).toBeVisible();
    expect(screen.queryByTestId("reach-bar")).toBeNull();
  });

  it("with several chosen names them, and says the strongest is drawn where they overlap", async () => {
    localStorage.setItem(RANGE_KEY, JSON.stringify({ chosen: ["r1", "r2"], station: "handheld", assumedAerial: 10, reach: true }));
    show(15);
    await waitFor(() => expect(labelled()).toEqual(["QZ3RN2", "QZ3RNG"]));
    expect(
      await screen.findByText(
        "2 ranges are shown on the map: QZ3RNG and QZ3RN2. Where their reaches overlap, the colour is the strongest of them.",
      ),
    ).toBeInTheDocument();
  });
});

describe("several reaches drawn as one picture", () => {
  const REDS = [0, 42, 85, 128, 170, 213, 255];
  const RAMP = REDS.map((red) => `#${red.toString(16).padStart(2, "0")}0000`);
  /** Two repeaters at one place: one strong to the west and weak to the east, the other the other way round. */
  const west = drawnRange(intoRepeater(AT, "vhf", (bearing, meters) => (meters > 12_000 ? -1 : bearing > 180 ? 26 : 4)));
  const east = drawnRange(intoRepeater(AT, "uhf", (bearing, meters) => (meters > 12_000 ? -1 : bearing > 180 ? 4 : 26)));
  /** The picture's pixel the given metres due east (or west, negative) of the aerial: its four bytes. */
  const along = (picture: NonNullable<ReturnType<typeof strongestShade>>, meters: number) => {
    const box = rangeBounds(west);
    const middle = Math.floor(picture.width / 2);
    const metersPerPixel = ((box[3]! - box[1]!) * 111_195) / picture.height;
    const offset = (Math.floor(picture.height / 2) * picture.width + middle + Math.round(meters / metersPerPixel)) * 4;
    return Array.from(picture.pixels.slice(offset, offset + 4));
  };

  it("takes the strongest at each place, along the ramp", () => {
    const together = strongestShade([west, east], "#13905a", 400, RAMP)!;
    const strong = (pixel: number[]) => pixel[0]!;
    // Strong both ways: the west's strength to the west, the east's to the east; each alone is weak on its other side.
    expect(strong(along(together, -6_000))).toBeGreaterThan(190);
    expect(strong(along(together, 6_000))).toBeGreaterThan(190);
    const alone = strongestShade([west], "#13905a", 400, RAMP)!;
    expect(strong(along(alone, 6_000))).toBeLessThan(60);
    expect(along(together, 6_000)[3]).toBe(Math.round(255 * REACH_RAMP_DEPTH));
  });

  it("in one colour (the night style), the deepest strength at each place", () => {
    const together = strongestShade([west, east], "#13905a", 400, null)!;
    expect(along(together, 6_000)).toEqual([0x13, 0x90, 0x5a, Math.round(255 * REACH_SHADE_DEPTHS[3])]);
    expect(along(together, -6_000)).toEqual([0x13, 0x90, 0x5a, Math.round(255 * REACH_SHADE_DEPTHS[3])]);
  });

  it("paints the repeaters' reaches together and every other range apart", () => {
    const sight = range("terrain", {}, { lat: 57.3, lon: -3.4 });
    const point = drawnRange(range("terrain", { reach: { radio: "vhf", margin: falling } }, { lat: 57.5, lon: -3.4 }));
    const pictures = shadesOf([{ range: west }, { range: sight }, { range: east }, { range: point }], "#13905a", RAMP, () => 200);
    expect(pictures.map(({ of }) => of.map((one) => one.range))).toEqual([[west, east], [sight], [point]]);
  });

  it("with a point's range on the map, shades only it: the repeaters' ranges are left as outlines, each circle named", () => {
    const point = drawnRange(range("terrain", { reach: { radio: "vhf", margin: falling } }, { lat: 57.5, lon: -3.4 }));
    const drawn = [
      { range: west, name: "QZ3WST" },
      { range: east, name: "QZ3EST" },
      { range: point, name: "Estimated range", point: true },
    ];
    const pictures = shadesOf(drawn, "#13905a", RAMP, () => 200);
    expect(pictures.map(({ of }) => of.map((one) => one.range))).toEqual([[point]]);
    // Their edges and circles stay, each circle named for whose it is, so that three are told apart.
    const features = rangesData(drawn).features;
    expect(new Set(features.filter((one) => one.properties.kind === "seen-edge").map((one) => one.properties.name))).toEqual(
      new Set(["QZ3WST", "QZ3EST", "Estimated range"]),
    );
    expect(features.filter((one) => one.properties.kind === "typical-label").map((one) => one.properties.label)).toEqual([
      expect.stringMatching(/^QZ3WST: usual reach \d+(\.\d)? km$/),
      expect.stringMatching(/^QZ3EST: usual reach \d+(\.\d)? km$/),
      expect.stringMatching(/^From here: usual reach \d+(\.\d)? km$/),
    ]);
    // The rings' distances too: "10 km" twice said nothing of whose ring was whose.
    expect(
      features.filter((one) => one.properties.kind === "ring" && one.properties.label !== undefined && one.properties.name === "QZ3EST")[0]
        ?.properties.label,
    ).toMatch(/^QZ3EST: \d+ km$/);
    // One range alone is named by its card: its circle says only what it is.
    expect(
      rangesData([{ range: west, name: "QZ3WST" }]).features.find((one) => one.properties.kind === "typical-label")?.properties.label,
    ).toMatch(/^Usual reach /);
    expect(
      rangesData([{ range: west, name: "QZ3WST" }]).features.find(
        (one) => one.properties.kind === "ring" && one.properties.label !== undefined,
      )?.properties.label,
    ).toMatch(/^\d+ km$/);
  });
});

describe("the why view's disc, with a reach", () => {
  const REDS = [0, 42, 85, 128, 170, 213, 255];
  const RAMP = REDS.map((red) => `#${red.toString(16).padStart(2, "0")}0000`);
  /** Strong (26 dB) to the east, weak (4 dB) to the west, out of reach past 12 km. */
  const halves = (bearing: number, meters: number) => (meters > 12_000 ? -1 : bearing < 180 ? 26 : 4);
  const view = drawnRange(intoRepeater(AT, "vhf", halves));

  it("colours the reach along the ramp by its margin, as the map does, and edges its outside", () => {
    const { paths, outline } = discReachPaths(view, RAMP);
    expect(outline).not.toBe("");
    const margins = paths.map((path) => path.marginDb);
    // Each colour is the ramp's at the margin it stands for, in the map's own sums.
    for (const path of paths) {
      const [red, green, blue] = reachRampColour(RAMP, reachRampPosition(path.marginDb));
      expect(path.fill).toBe(`rgb(${red}, ${green}, ${blue})`);
    }
    // The strong half near 26 dB, the weak half near 4 dB.
    expect(margins.some((margin) => margin >= 23 && margin <= 29)).toBe(true);
    expect(margins.some((margin) => margin >= 1 && margin <= 7)).toBe(true);
    const strongest = paths.find((path) => path.marginDb >= 23)!;
    expect(Number(/rgb\((\d+)/.exec(strongest.fill)![1])).toBeGreaterThan(190);
  });

  it("in one colour (the night style), each strength at the map's depth", () => {
    const { paths } = discReachPaths(view, null, undefined, "#c81300");
    expect(paths.every((path) => path.fill === "#c81300")).toBe(true);
    const depths = paths.map((path) => path.opacity);
    expect(depths).toContain(RANGE_SHADE_OPACITY * REACH_SHADE_DEPTHS[1]);
    expect(depths).toContain(RANGE_SHADE_OPACITY * REACH_SHADE_DEPTHS[3]);
  });

  it("has nothing to draw for an answer with no reach: line of sight is drawn as before", () => {
    expect(discReachPaths(range("terrain"), RAMP)).toEqual({ paths: [], outline: "" });
  });

  it("says a handheld's way into the repeater in the words for the place looked at", () => {
    const answer = intoRepeater(AT, "vhf", halves);
    expect(reachVerdict(answer, { bearingDeg: 90, meters: 5_000 }, "blocked")).toBe(
      "Out of sight, but a 2 m handheld here should still get into the repeater: strong.",
    );
    expect(reachVerdict(answer, { bearingDeg: 90, meters: 20_000 }, "blocked")).toBe(
      "A 2 m handheld here would not get into the repeater either.",
    );
    expect(reachVerdict(answer, { bearingDeg: 270, meters: 5_000 }, "clear")).toBe(
      "A 2 m handheld here should get into the repeater: weak.",
    );
  });
});

describe("where a reach's surroundings came from", () => {
  const reached = range("terrain", { reach: { radio: "vhf", margin: falling } });
  const said = (reach: Partial<SightRangeReach>, aerial?: string) => reachSurroundingsWords({ ...reached.reach!, ...reach }, aerial);

  it("is said as the answer says it: the installed map, a choice by hand, or nowhere; and what is promised", () => {
    expect(said({ clutter: "map" })).toBe("Buildings and woods are counted where the installed map shows them");
    expect(said({ clutter: "map", aerialIn: "open" })).toBe("Buildings and woods are counted where the installed map shows them");
    expect(said({ clutter: "map", aerialIn: "suburban" })).toBe(
      "Buildings and woods are counted where the installed map shows them; your aerial is among houses",
    );
    expect(said({ clutter: "map", aerialIn: "trees" }, "the repeater's aerial")).toMatch(/; the repeater's aerial is among trees$/);
    expect(said({ clutter: "hand", surroundings: "urban", aerialIn: "urban" })).toBe(
      "Worked out with a town's buildings everywhere, as chosen",
    );
    expect(said({ clutter: "hand", surroundings: "suburban" })).toBe("Worked out with houses or trees everywhere, as chosen");
    expect(said({ clutter: "hand", surroundings: "open" })).toBe(
      "Worked out over open ground everywhere, as chosen: buildings and trees are not counted",
    );
    // No map installed, or worked out on a phone away from its Outpost.
    expect(said({ clutter: "none" })).toBe(
      "No map is held for here, so buildings and trees are not counted: among them it reaches less far",
    );
    // An answer kept from before the map could be read says nothing of it, nor of places.
    expect(said({ clutter: undefined })).toBeNull();
    expect(reachSurroundingsWords(undefined)).toBeNull();
    expect(reachPromiseWords({ ...reached.reach!, places: undefined })).toBeNull();
    expect(reachPromiseWords(reached.reach)).toMatch(/^Shaded where it should get through at about 9 places in 10/);
    // While an answer is worked out, a choice by hand is said from the choice; the map's own waits for the answer.
    expect(chosenSurroundingsWords("map")).toBeNull();
    expect(chosenSurroundingsWords("urban")).toBe("Worked out with a town's buildings everywhere, as chosen");
    expect(SURROUNDINGS_CHOICES.map(({ label }) => label)).toEqual(["From the map", "Open ground", "Houses or trees", "Town"]);
  });

  it("is in the files' description, with what the shading promises", () => {
    const input = { range: drawnRange(reached), name: "Hill", aerialMeters: 10, station: "handheld, 1.5 m" };
    expect(rangeFileDescription(input)).toContain(
      "would reach, for an aerial 10 m above the ground and the other station (handheld, 1.5 m). Shaded where it should get through at about 9 places in 10; at the others a few steps may find it. Buildings and woods are counted where the installed map shows them. An estimate from the radio's usual figures, not a measurement",
    );
    const town = drawnRange({ ...reached, reach: { ...reached.reach!, clutter: "hand", surroundings: "urban" } });
    expect(rangeFileDescription({ ...input, range: town })).toContain("Worked out with a town's buildings everywhere, as chosen.");
    const bare = drawnRange({ ...reached, reach: { ...reached.reach!, clutter: "none" } });
    expect(rangeFileDescription({ ...input, range: bare })).toContain("No map is held for here, so buildings and trees are not counted");
  });

  it("says CB is the roughest of the estimates, and what is assumed at a repeater", () => {
    expect(radioAssumptions(RANGE_RADIOS.find((radio) => radio.id === "cb")!)).toMatch(/The roughest of these estimates$/);
    expect(radioAssumptions(RANGE_RADIOS[0])).toBe(
      "145 MHz, 5 W, its own short aerial, held at the head; the same kind of set at both ends",
    );
    expect(radioAssumptions(RANGE_RADIOS[0], "repeater")).toMatch(/\(3 dBi\) at the height listed$/);
  });

  describe("on a repeater's card", () => {
    beforeEach(() => {
      held.r1!.outputHz = 145_725_000;
      answerRange = (at, query) => {
        if (!query.get("radio")) return json(range("terrain", {}, at));
        const answer = intoRepeater(at, query.get("radio") as "vhf", falling);
        const surroundings = query.get("surroundings") as "urban" | null;
        return json(surroundings ? { ...answer, reach: { ...answer.reach, clutter: "hand", surroundings } } : answer);
      };
    });

    it("is offered with the reach, from the map until chosen, asked and remembered, and said in the card", async () => {
      show(15);
      await userEvent.click(screen.getByRole("switch", { name: "Estimated range" }));
      await unfold();
      const choice = screen.getByRole("combobox", { name: "Surroundings" });
      expect(choice).toHaveTextContent("From the map");
      // From the map nothing is asked for: the server reads its own.
      expect(asked().at(-1)!.searchParams.has("surroundings")).toBe(false);
      expect(screen.getAllByText(/Buildings and woods are counted where the installed map shows them/).length).toBeGreaterThan(0);
      await userEvent.click(choice);
      await userEvent.click(await screen.findByRole("option", { name: "Town" }));
      await waitFor(() => expect(asked().at(-1)!.searchParams.get("surroundings")).toBe("urban"));
      expect(asked().at(-1)!.searchParams.get("far")).toBe("repeater");
      expect(stored().among).toBe("urban");
      expect((await screen.findAllByText(/Worked out with a town's buildings everywhere, as chosen\./)).length).toBeGreaterThan(0);
      // Open ground is a choice too, and is asked for by name.
      await userEvent.click(screen.getByRole("combobox", { name: "Surroundings" }));
      await userEvent.click(await screen.findByRole("option", { name: "Open ground" }));
      await waitFor(() => expect(asked().at(-1)!.searchParams.get("surroundings")).toBe("open"));
      // Line of sight only has none to offer.
      await userEvent.click(screen.getByRole("radio", { name: "Line of sight only" }));
      expect(screen.queryByRole("combobox", { name: "Surroundings" })).toBeNull();
      await waitFor(() => expect(asked().at(-1)!.searchParams.has("surroundings")).toBe(false));
    });
  });
});
