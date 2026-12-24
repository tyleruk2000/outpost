/**
 * `data-map-camera` on the map's element (TM-9): "moving" from the start of a move, "settled" a turn after the last one
 * has ended with none still owed. The end-to-end tests wait for it in place of a sleep.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("maplibre-gl", () => ({ default: {}, addProtocol: vi.fn(), setWorkerUrl: vi.fn() }));
vi.mock("maplibre-gl/dist/maplibre-gl-worker.mjs?url", () => ({ default: "" }));

const { MapEngine } = await import("./engine");

type Handler = (event?: unknown) => void;

/** An engine over a stand-in for MapLibre that is moving while `moving` says so, with its events fired by hand. */
function engineOverFakeMap() {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query }));
  const container = document.createElement("div");
  container.dataset.mapCamera = "settled";
  const handlers = new Map<string, Handler[]>();
  const once = new Map<string, Handler[]>();
  const state = { moving: false };
  const fire = (type: string, event: unknown = {}) => {
    for (const handler of handlers.get(type) ?? []) handler(event);
    const waiting = once.get(type) ?? [];
    once.delete(type);
    for (const handler of waiting) handler(event);
  };
  const map = {
    getContainer: () => container,
    getCanvas: () => document.createElement("canvas"),
    on: (type: string, handler: Handler) => handlers.set(type, [...(handlers.get(type) ?? []), handler]),
    once: (type: string, handler: Handler) => once.set(type, [...(once.get(type) ?? []), handler]),
    isMoving: () => state.moving,
    getBounds: () => ({
      toArray: () => [
        [6, 45],
        [7, 46],
      ],
    }),
    getCenter: () => ({ lng: 6.8, lat: 45.8 }),
    getZoom: () => 12,
    jumpTo: vi.fn(() => {
      fire("movestart");
      fire("moveend");
    }),
    easeTo: vi.fn(() => {
      state.moving = true;
      fire("movestart");
    }),
  };
  const engine = Object.create(MapEngine.prototype) as InstanceType<typeof MapEngine>;
  Object.assign(engine, { map, listeners: new Map(), destroyed: false, pressTarget: null, gliding: null, lastPress: 0, cameraOwed: 0 });
  (engine as unknown as { bind: () => void }).bind();
  const end = () => {
    state.moving = false;
    fire("moveend");
  };
  return { engine, container, state, fire, end, map };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the map's camera settled", () => {
  it("is moving from the start of a move, and settled a turn after it ends", () => {
    vi.useFakeTimers();
    const { container, state, fire, end } = engineOverFakeMap();
    state.moving = true;
    fire("movestart");
    expect(container.dataset.mapCamera).toBe("moving");
    end();
    // Not in the same turn: a fit stopped for the next fit ends before the next one starts.
    expect(container.dataset.mapCamera).toBe("moving");
    vi.advanceTimersByTime(0);
    expect(container.dataset.mapCamera).toBe("settled");
  });

  it("stays moving when the next move starts straight after the end of one (a fit that follows a fit)", () => {
    vi.useFakeTimers();
    const { container, state, fire, end } = engineOverFakeMap();
    state.moving = true;
    fire("movestart");
    end();
    state.moving = true;
    fire("movestart");
    vi.advanceTimersByTime(10);
    expect(container.dataset.mapCamera).toBe("moving");
    end();
    vi.advanceTimersByTime(0);
    expect(container.dataset.mapCamera).toBe("settled");
  });

  it("stays moving while a press waits to move the cross, and settles once the glide it makes has ended", () => {
    vi.useFakeTimers();
    const { engine, container, end, map } = engineOverFakeMap();
    engine.moveCrossTo({ lat: 45.9, lon: 6.87 });
    expect(container.dataset.mapCamera).toBe("moving");
    vi.advanceTimersByTime(300);
    expect(map.easeTo).toHaveBeenCalled();
    expect(container.dataset.mapCamera).toBe("moving");
    end();
    vi.advanceTimersByTime(0);
    expect(container.dataset.mapCamera).toBe("settled");
  });

  it("settles again when the second tap of a double tap takes back the move the first one owed", () => {
    vi.useFakeTimers();
    const { engine, container, map } = engineOverFakeMap();
    engine.moveCrossTo({ lat: 45.9, lon: 6.87 });
    vi.advanceTimersByTime(100);
    engine.moveCrossTo({ lat: 45.9, lon: 6.87 });
    vi.advanceTimersByTime(0);
    expect(container.dataset.mapCamera).toBe("settled");
    vi.advanceTimersByTime(1000);
    expect(map.easeTo).not.toHaveBeenCalled();
  });

  it("stays moving while new padding waits for a fly to end, and settles once the slide it then makes has ended", () => {
    vi.useFakeTimers();
    const { engine, container, state, fire, end, map } = engineOverFakeMap();
    // The first padding held is put on at once (a jump), with nothing owed.
    engine.setPadding({ top: 0, right: 0, bottom: 100, left: 0 }, true);
    vi.advanceTimersByTime(0);
    expect(container.dataset.mapCamera).toBe("settled");
    state.moving = true;
    fire("movestart");
    engine.setPadding({ top: 0, right: 0, bottom: 200, left: 0 }, true);
    end();
    vi.advanceTimersByTime(0);
    // The fly has ended and the slide to the new padding has begun in its place.
    expect(map.easeTo).toHaveBeenCalledTimes(1);
    expect(container.dataset.mapCamera).toBe("moving");
    end();
    vi.advanceTimersByTime(0);
    expect(container.dataset.mapCamera).toBe("settled");
  });
});
