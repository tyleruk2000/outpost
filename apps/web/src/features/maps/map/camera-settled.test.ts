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

describe("a fit", () => {
  function fitting(width: number, height: number) {
    const { engine, map, fire } = engineOverFakeMap();
    const canvas = Object.assign(document.createElement("canvas"), {});
    Object.defineProperty(canvas, "clientWidth", { value: width });
    Object.defineProperty(canvas, "clientHeight", { value: height });
    const fitBounds = vi.fn();
    Object.assign(map, { getCanvas: () => canvas, fitBounds });
    return { engine, fitBounds, fire };
  }
  const box = [6, 45, 7, 46] as [number, number, number, number];

  it("on a wide screen stays clear of the search box and the readout as well as what the camera keeps", () => {
    const { engine, fitBounds } = fitting(1100, 800);
    engine.setPadding({ top: 16, right: 108, bottom: 0, left: 0 }, false, 0, 0, { top: 64, bottom: 128 });
    engine.fitBounds(box);
    const { padding } = fitBounds.mock.calls[0]![1] as { padding: { top: number; bottom: number } };
    expect(padding.top).toBeGreaterThanOrEqual(64 + 16);
    expect(padding.bottom).toBeGreaterThanOrEqual(128 + 16);
    // And what is fitted has its middle where the camera's centre is, the middle of the clear map, where the cross is.
    expect(padding.top - 16).toBe(padding.bottom - 0);
  });

  it("in little room keeps at least a mark's reach round what it fits, so a place's disc at an end is not cut", () => {
    const { engine, fitBounds } = fitting(390, 300);
    engine.setPadding({ top: 120, right: 0, bottom: 100, left: 0 }, false, 0, 56);
    engine.fitBounds(box);
    const { padding } = fitBounds.mock.calls[0]![1] as { padding: { top: number; bottom: number } };
    // 80 px are left between the bar and the sheet: an eighth of it (10 px) is less than a saved place's disc and ring.
    expect(padding.top).toBeGreaterThanOrEqual(120 + 16);
    expect(padding.bottom).toBeGreaterThanOrEqual(100 + 16);
  });

  it("keeps a measured card's room at the foot in place of the camera's, which counts a sheet the card has replaced (outpost-co2e)", () => {
    // A 320 by 568 phone: the camera keeps the lowered sheet, the readout and a fifth for a card (286 px), but the card
    // that has come up in the sheet's place, with the credits over it, takes 160 px from the foot.
    const { engine, fitBounds } = fitting(320, 514);
    engine.setPadding({ top: 66, right: 0, bottom: 286, left: 0 }, false, 41, 56);
    engine.fitBounds(box, { keepClear: { top: 0 }, dockedBottom: 160 });
    const { padding } = fitBounds.mock.calls[0]![1] as { padding: { top: number; bottom: number } };
    // The card's room and the same margin as at the top, not the camera's room for the sheet.
    expect(padding.bottom - 160).toBe(padding.top - 66);
    expect(padding.bottom - 160).toBeGreaterThanOrEqual(16);
    // A card's room measured elsewhere (a repeater's, above it) is still kept with the camera's own.
    engine.fitBounds(box, { keepClear: { bottom: 160 } });
    const kept = fitBounds.mock.calls[1]![1] as { padding: { bottom: number } };
    expect(kept.padding.bottom).toBeGreaterThanOrEqual(286);
  });

  it("is made again when the map changes size, until something else moves the map (outpost-dz4h)", () => {
    const { engine, fitBounds, fire } = fitting(390, 500);
    engine.setPadding({ top: 120, right: 0, bottom: 100, left: 0 }, false, 0, 56);
    engine.fitBounds(box, { maxZoom: 12 });
    // Directions' bar grows a row once a stop is added: the map is shorter, and the route is fitted into it again.
    fire("resize");
    expect(fitBounds).toHaveBeenCalledTimes(2);
    expect(fitBounds.mock.calls[1]![0]).toEqual([
      [6, 45],
      [7, 46],
    ]);
    expect(fitBounds.mock.calls[1]![1]).toMatchObject({ maxZoom: 12, animate: false });
    // Moved by a finger, the map is the person's: a resize leaves it where they put it.
    fire("movestart", { originalEvent: {} });
    fire("resize");
    expect(fitBounds).toHaveBeenCalledTimes(2);
    // And after a fly to somewhere else.
    engine.fitBounds(box);
    Object.assign((engine as unknown as { map: object }).map, { flyTo: vi.fn() });
    engine.flyTo({ lat: 45.5, lon: 6.5 });
    fire("resize");
    expect(fitBounds).toHaveBeenCalledTimes(3);
  });
});
