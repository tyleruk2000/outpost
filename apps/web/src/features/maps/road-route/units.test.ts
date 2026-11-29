/**
 * A saved road route is kept as it was planned, in the units of that day; it opens in the units the person uses now
 * (outpost-immx).
 */
import type { RoadRouteResult, StreetsRouteResult } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { CHANNEL_TRIP } from "./test-route";
import { distancesInUnits, routeInUnits } from "./words";

describe("a route said in the units chosen later", () => {
  it("writes each distance again, and leaves the rest of the words as they were", () => {
    expect(distancesInUnits("heading north, 87 km, 52 min, then local roads, 2.5 km to the end", "miles")).toBe(
      "heading north, 54 miles, 52 min, then local roads, 1.6 miles to the end",
    );
    expect(distancesInUnits("1,204 km in all", "miles")).toBe("748 miles in all");
    expect(distancesInUnits("1 mile, then 54 miles", "km")).toBe("1.6 km, then 87 km");
    expect(distancesInUnits("Join the A26 at junction 15", "miles")).toBe("Join the A26 at junction 15");
    expect(distancesInUnits("87 km", "km")).toBe("87 km");
  });

  it("opens a route saved in kilometres in miles, its lines, warnings and totals, and is the same route otherwise", () => {
    const saved: RoadRouteResult = {
      ...CHANNEL_TRIP,
      request: { ...CHANNEL_TRIP.request, units: "km" },
      warnings: ["The start is 3.2 km in a straight line from the nearest main road."],
    };
    const shown = routeInUnits(saved, "miles");
    expect(shown.request.units).toBe("miles");
    expect(shown.warnings).toEqual(["The start is 2 miles in a straight line from the nearest main road."]);
    for (const [index, leg] of shown.legs.entries()) {
      expect(leg.detail).not.toMatch(/\d km\b/);
      expect(leg.distanceM).toBe(saved.legs[index]!.distanceM);
    }
    expect(shown.legs.some((leg) => / miles?\b/.test(leg.detail))).toBe(true);
    expect(shown.geometry).toBe(saved.geometry);
    // Already in the units chosen: the very same route.
    expect(routeInUnits(saved, "km")).toBe(saved);
  });

  it("does the same for a drive door to door, whose main-roads part is a route of its own", () => {
    const road: RoadRouteResult = { ...CHANNEL_TRIP, request: { ...CHANNEL_TRIP.request, units: "km" } };
    const door = {
      mode: "drive-door",
      spine: "main-roads",
      road,
      start: null,
      end: null,
      streets: null,
      warnings: ["Walking part 1.5 km"],
      request: { units: "km" },
    } as unknown as StreetsRouteResult;
    const shown = routeInUnits(door, "miles");
    expect(shown.request.units).toBe("miles");
    expect(shown.warnings).toEqual(["Walking part 0.9 miles"]);
    expect(shown.road?.request.units).toBe("miles");
  });
});
