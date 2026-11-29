/** What the map draws for routes by road: a saved route's page or card over Directions, and Directions again after. */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CHANNEL_TRIP } from "../road-route/test-route";
import { roadLine, useShownLines } from "./shown-line";

const REIMS = { name: "Reims", lat: 49.27, lon: 4.06, from: "place" as const };
const OTHER = { ...CHANNEL_TRIP, plannedAt: CHANNEL_TRIP.plannedAt + 1 };

describe("the line drawn for routes by road", () => {
  it("draws a saved route while its page or card has it, and Directions' route again once it is closed", () => {
    const { result } = renderHook(() => useShownLines());
    act(() => result.current.showPlanned(CHANNEL_TRIP, null));
    expect(roadLine({ ...result.current, active: true, points: [REIMS, REIMS] })).toEqual({ route: CHANNEL_TRIP, selected: null });
    // A saved route's page opened: its line, not Directions'.
    act(() => result.current.showSaved(OTHER, 2));
    expect(roadLine({ ...result.current, active: true, points: [REIMS, REIMS] })).toEqual({ route: OTHER, selected: 2 });
    // "← Routes": the page takes its line off, and Directions' comes back without being planned again.
    act(() => result.current.showSaved(null, null));
    expect(roadLine({ ...result.current, active: true, points: [REIMS, REIMS] })).toEqual({ route: CHANNEL_TRIP, selected: null });
  });

  it("draws the ends while Directions has no route yet, and nothing of Directions once it has ended", () => {
    const { result } = renderHook(() => useShownLines());
    expect(roadLine({ ...result.current, active: true, points: [REIMS, null] })).toEqual({ ends: [REIMS, null] });
    act(() => result.current.showPlanned(CHANNEL_TRIP, null));
    expect(roadLine({ ...result.current, active: false, points: [REIMS, REIMS] })).toBeNull();
  });
});
