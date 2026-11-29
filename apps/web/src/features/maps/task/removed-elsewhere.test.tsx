/**
 * A place or a route removed on another device while its form is open here (the change arriving as a live event):
 * what was typed is kept, as a new one, and the person is told plainly, rather than Save failing every time.
 */
import type { MarkerDto, TrackDto } from "@outpost/shared";
import { renderHook } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { startEdit } from "../lib/route-edit";
import { draftOf, type PlaceDraft } from "../panels/places";
import type { RouteDraft } from "../panels/route-editor";
import { useRemovedElsewhere } from "./removed-elsewhere";

const toast = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: Object.assign(toast, { error: vi.fn(), success: vi.fn() }) }));

const HUT = { id: "m1", name: "Hut", note: "", color: "teal", icon: "pin", isFavorite: false, lat: 51, lon: -1 } as MarkerDto;
const RIDGE = { id: "t1", name: "Ridge", color: "red" } as TrackDto;

function useScreen(markers: MarkerDto[] | undefined, tracks: TrackDto[] | undefined, deletingHere?: string) {
  const [draft, setDraft] = useState<PlaceDraft | null>({ ...draftOf(HUT), note: "Key under the stone" });
  const [routeDraft, setRouteDraft] = useState<RouteDraft | null>({
    trackId: "t1",
    name: "Ridge",
    color: "red",
    edit: startEdit([
      { lat: 51, lon: -1 },
      { lat: 51.1, lon: -1.1 },
    ]),
    selected: null,
  });
  useRemovedElsewhere({ draft, setDraft, markers, routeDraft, setRouteDraft, tracks, deletingHere });
  return { draft, routeDraft };
}

describe("a thing removed elsewhere while its form is open", () => {
  it("keeps the place's changes as a new place, and says so", () => {
    toast.mockClear();
    const { result, rerender } = renderHook(({ markers }) => useScreen(markers, [RIDGE]), {
      initialProps: { markers: [HUT] as MarkerDto[] | undefined },
    });
    expect(result.current.draft?.id).toBe("m1");
    // Asked again (a reconnect, a household switched): not yet known, nothing is changed.
    rerender({ markers: undefined });
    expect(result.current.draft?.id).toBe("m1");
    rerender({ markers: [] });
    expect(result.current.draft).toMatchObject({ id: undefined, name: "Hut", note: "Key under the stone" });
    expect(toast).toHaveBeenCalledWith("“Hut” was removed on another device. Save keeps it as a new place.");
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("says nothing of a place deleted here, from its own form", () => {
    toast.mockClear();
    const { result, rerender } = renderHook(({ markers }) => useScreen(markers, [RIDGE], "m1"), {
      initialProps: { markers: [HUT] as MarkerDto[] | undefined },
    });
    rerender({ markers: [] });
    expect(result.current.draft?.id).toBe("m1");
    expect(toast).not.toHaveBeenCalled();
  });

  it("keeps a reshaped route's points as a new route, and says so", () => {
    toast.mockClear();
    const { result, rerender } = renderHook(({ tracks }) => useScreen([HUT], tracks), {
      initialProps: { tracks: [RIDGE] as TrackDto[] | undefined },
    });
    rerender({ tracks: [] });
    expect(result.current.routeDraft).toMatchObject({ trackId: undefined, name: "Ridge" });
    expect(result.current.routeDraft?.edit.points).toHaveLength(2);
    expect(toast).toHaveBeenCalledWith("“Ridge” was removed on another device. Save keeps it as a new route.");
  });
});
