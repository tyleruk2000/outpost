/**
 * A press on the map while a point is chosen with the cross moves the map so that the cross is on it (part 5): gliding,
 * or at once with reduced motion, and told as the person's own move, so that a place moved with the cross follows it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { pressMovesCross } from "../task/task";

vi.mock("maplibre-gl", () => ({ default: {}, addProtocol: vi.fn(), setWorkerUrl: vi.fn() }));
vi.mock("maplibre-gl/dist/maplibre-gl-worker.mjs?url", () => ({ default: "" }));

const { MapEngine } = await import("./engine");

function engineWith(reduced: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: reduced && query.includes("reduce"), media: query }));
  const container = document.createElement("div");
  const map = { easeTo: vi.fn(), jumpTo: vi.fn(), once: vi.fn(), isMoving: () => false, getContainer: () => container };
  const engine = Object.create(MapEngine.prototype) as InstanceType<typeof MapEngine>;
  Object.assign(engine, { map });
  return { engine, map };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("pressing the map to move the cross", () => {
  it("glides the pressed point under the cross, as the person's own move, once it is not the first tap of two", () => {
    vi.useFakeTimers();
    const { engine, map } = engineWith(false);
    engine.moveCrossTo({ lat: 45.9, lon: 6.87 });
    expect(map.easeTo).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(map.easeTo).toHaveBeenCalledWith({ center: [6.87, 45.9], duration: 200 }, { originalEvent: expect.anything() });
    expect(map.jumpTo).not.toHaveBeenCalled();
  });

  it("goes there at once when motion is reduced", () => {
    vi.useFakeTimers();
    const { engine, map } = engineWith(true);
    engine.moveCrossTo({ lat: 45.9, lon: 6.87 });
    vi.advanceTimersByTime(300);
    expect(map.jumpTo).toHaveBeenCalledWith({ center: [6.87, 45.9] }, { originalEvent: expect.anything() });
    expect(map.easeTo).not.toHaveBeenCalled();
  });

  it("does not move for a double tap, which zooms: the second tap cancels the first", () => {
    vi.useFakeTimers();
    const { engine, map } = engineWith(false);
    engine.moveCrossTo({ lat: 45.9, lon: 6.87 });
    vi.advanceTimersByTime(150);
    engine.moveCrossTo({ lat: 45.9, lon: 6.87 });
    vi.advanceTimersByTime(1000);
    expect(map.easeTo).not.toHaveBeenCalled();
    // Taps far enough apart are two presses, each moving the cross.
    vi.advanceTimersByTime(1000);
    engine.moveCrossTo({ lat: 45.8, lon: 6.8 });
    vi.advanceTimersByTime(300);
    expect(map.easeTo).toHaveBeenCalledTimes(1);
  });

  it("carries a waiting press out at once when the point under the cross is taken (Use this point straight after)", () => {
    vi.useFakeTimers();
    const { engine, map } = engineWith(false);
    let centre = { lng: 6.8, lat: 45.8 };
    Object.assign(map, {
      getCenter: () => centre,
      jumpTo: vi.fn(({ center }: { center: [number, number] }) => {
        centre = { lng: center[0], lat: center[1] };
      }),
    });
    engine.moveCrossTo({ lat: 45.9, lon: 6.87 });
    vi.advanceTimersByTime(100);
    expect(engine.settledCenter()).toEqual({ lat: 45.9, lon: expect.closeTo(6.87, 6) });
    expect(map.jumpTo).toHaveBeenCalledWith({ center: [6.87, 45.9] }, { originalEvent: expect.anything() });
    // Carried out once: the timer has nothing left to do.
    vi.advanceTimersByTime(1000);
    expect(map.easeTo).not.toHaveBeenCalled();
    // With nothing waiting, it is the centre as it is.
    expect(engine.settledCenter()).toEqual({ lat: 45.9, lon: expect.closeTo(6.87, 6) });
    expect(map.jumpTo).toHaveBeenCalledTimes(1);
  });

  it("takes the point pressed while the map is still gliding there, not a centre on the way", () => {
    vi.useFakeTimers();
    const { engine, map } = engineWith(false);
    let centre = { lng: 6.8, lat: 45.8 };
    const ended: (() => void)[] = [];
    Object.assign(map, {
      getCenter: () => centre,
      once: (_name: "moveend", handler: () => void) => ended.push(handler),
      easeTo: vi.fn(() => {
        // Part of the way there when Use this point is pressed.
        centre = { lng: 6.83, lat: 45.85 };
      }),
      jumpTo: vi.fn(({ center }: { center: [number, number] }) => {
        centre = { lng: center[0], lat: center[1] };
      }),
    });
    engine.moveCrossTo({ lat: 45.9, lon: 6.87 });
    vi.advanceTimersByTime(300);
    expect(map.easeTo).toHaveBeenCalled();
    expect(engine.settledCenter()).toEqual({ lat: 45.9, lon: expect.closeTo(6.87, 6) });
    // A glide that has ended (or a drag stopped it) leaves the centre to be taken as it is.
    engine.moveCrossTo({ lat: 45.9, lon: 6.87 });
    vi.advanceTimersByTime(1000);
    for (const handler of ended.splice(0)) handler();
    centre = { lng: 6.7, lat: 45.7 };
    expect(engine.settledCenter()).toEqual({ lat: 45.7, lon: expect.closeTo(6.7, 6) });
  });

  it("is what a press does while Directions or a place is choosing with the cross, and only then", () => {
    expect(pressMovesCross("directions", true, false)).toBe(true);
    expect(pressMovesCross("directions", false, false)).toBe(false);
    expect(pressMovesCross("place", false, true)).toBe(true);
    expect(pressMovesCross("place", false, false)).toBe(false);
    // Measure, Draw and Line of sight take a press as a point; browsing opens what was pressed.
    for (const task of ["measure", "draw", "sight", null] as const) expect(pressMovesCross(task, true, true)).toBe(false);
  });
});
