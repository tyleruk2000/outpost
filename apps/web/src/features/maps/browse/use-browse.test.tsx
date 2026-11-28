/** A picked thing's card gives way to what is taken up next, and a saved road route's line goes with its card. */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useBrowse, usePickedGivesWay } from "./use-browse";

function setUp(busy: boolean, onRoadGone = vi.fn()) {
  return renderHook(
    ({ busy: now }) => {
      const browse = useBrowse();
      usePickedGivesWay(browse, now, onRoadGone);
      return browse;
    },
    { initialProps: { busy } },
  );
}

describe("a picked thing", () => {
  it("gives way when something is taken up", () => {
    const { result, rerender } = setUp(false);
    act(() => result.current.pick({ kind: "place", id: "p1" }));
    expect(result.current.picked).toEqual({ kind: "place", id: "p1" });
    rerender({ busy: true });
    expect(result.current.picked).toBeNull();
  });

  it("says what gave way, so that a route's line picked out with its card is put back", () => {
    const onGiveWay = vi.fn();
    const { result, rerender } = renderHook(
      ({ busy }) => {
        const browse = useBrowse();
        usePickedGivesWay(browse, busy, () => {}, onGiveWay);
        return browse;
      },
      { initialProps: { busy: false } },
    );
    act(() => result.current.pick({ kind: "track", id: "t1" }));
    rerender({ busy: true });
    expect(onGiveWay).toHaveBeenCalledWith({ kind: "track", id: "t1" });
  });

  it("takes a saved road route's line with its card, once, and only for a road route", () => {
    const onRoadGone = vi.fn();
    const { result } = setUp(false, onRoadGone);
    act(() => result.current.pick({ kind: "track", id: "t1" }));
    act(() => result.current.unpick());
    expect(onRoadGone).not.toHaveBeenCalled();
    act(() => result.current.pick({ kind: "road", id: "r1" }));
    act(() => result.current.unpick());
    expect(onRoadGone).toHaveBeenCalledTimes(1);
  });
});
