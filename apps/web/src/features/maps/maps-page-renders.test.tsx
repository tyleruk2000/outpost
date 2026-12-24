/**
 * How often the Maps screen renders for a fixed run of actions (CQ-1). The screen's state is grouped into a few hooks;
 * grouping must not make a change in one group render more than it did before. The map engine is a stand-in that
 * does nothing, and every request is answered by a fake server, so this measures React's work only.
 */

import type { MapSources } from "@outpost/shared";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/misc";
import { fakeServer, installBrowserStubs, renderScreen } from "@/features/downloads/test-support";
import type { LatLon } from "@/lib/map/geo";
import { ThemeProvider } from "@/lib/theme";

const counts = vi.hoisted(() => ({ page: 0, host: 0, commits: 0 }));
const maps = vi.hoisted(() => ({ engines: [] as Array<{ emit: (type: string, event: unknown) => void }> }));

vi.mock("./map/engine", () => {
  class MapUnsupportedError extends Error {}
  /** A map that draws nothing: what the screen asks of it is answered with nothing, except where an answer is read. */
  class MapEngine {
    private readonly listeners = new Map<string, Set<(event: unknown) => void>>();
    private centre: LatLon = { lat: 54.5, lon: -3.2 };
    constructor() {
      maps.engines.push(this);
      // biome-ignore lint/correctness/noConstructorReturn: unknown calls are answered with nothing
      return new Proxy(this, {
        get(target, key, receiver) {
          if (key in target) return Reflect.get(target, key, receiver);
          return () => undefined;
        },
      });
    }
    on(type: string, listener: (event: unknown) => void) {
      const set = this.listeners.get(type) ?? new Set();
      this.listeners.set(type, set);
      set.add(listener);
      return () => set.delete(listener);
    }
    emit(type: string, event: unknown) {
      for (const listener of this.listeners.get(type) ?? []) listener(event);
    }
    getCenter() {
      return this.centre;
    }
    settledCenter() {
      return this.centre;
    }
    getZoom() {
      return 10;
    }
    getView() {
      return { ...this.centre, zoom: 10, bearing: 0, pitch: 0 };
    }
    getBounds() {
      return [-3.4, 54.4, -3.0, 54.6];
    }
    project() {
      return { x: 100, y: 100 };
    }
    centrePoint() {
      return { x: 100, y: 100 };
    }
    renderedAt() {
      return [];
    }
    isInView() {
      return true;
    }
  }
  return { MapEngine, MapUnsupportedError };
});

// Each render of the screen calls the engine's hook once; each render of the part that holds the map draws its status.
vi.mock("./use-map-engine", async (original) => {
  const real = await original<typeof import("./use-map-engine")>();
  return {
    ...real,
    useMapEngine: (...args: Parameters<typeof real.useMapEngine>) => {
      counts.page += 1;
      return real.useMapEngine(...args);
    },
  };
});
vi.mock("./map-notices", async (original) => {
  const real = await original<typeof import("./map-notices")>();
  return {
    ...real,
    MapStatusNotice: (props: Parameters<typeof real.MapStatusNotice>[0]) => {
      counts.host += 1;
      return real.MapStatusNotice(props);
    },
  };
});

const { default: MapsPage } = await import("./maps-page");

/** A screen of this width. */
function screenOf(desktop: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("min-width") ? desktop : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })) as unknown as typeof window.matchMedia;
}

/** One region of map tiles installed, no terrain. */
const SOURCES: MapSources = {
  hasTiles: true,
  hasTerrain: false,
  sources: {},
  glyphs: "/map-assets/fonts/{fontstack}/{range}.pbf",
  sprites: {},
  bounds: [-4, 54, -2, 55],
  minZoom: 0,
  maxZoom: 14,
  attribution: "",
  attributions: [],
};

/**
 * Lets what an action set going (answers, timers of a few frames) come to rest: at least `ms`, then until nothing has
 * rendered for 300 ms, so that a slow machine counts each render in the step that caused it.
 */
async function settle(ms = 300) {
  await act(() => new Promise((resolve) => setTimeout(resolve, ms)));
  for (let quiet = false; !quiet; ) {
    const before = counts.commits;
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    quiet = counts.commits === before;
  }
}

/** Renders of the screen, of the part that holds the map, and commits of the whole tree, for each step since the last. */
type Counts = { page: number; host: number; commits: number };
const steps: Record<string, Counts> = {};
function mark(step: string) {
  steps[step] = { page: counts.page, host: counts.host, commits: counts.commits };
  counts.page = 0;
  counts.host = 0;
  counts.commits = 0;
}

/**
 * The fixed run: open the screen, switch a layer, open and close the sheet (the panel on a wide screen), take up a tool
 * and put it down, and save a place at a point from the map's menu.
 */
async function run(desktop: boolean) {
  screenOf(desktop);
  const user = userEvent.setup();
  renderScreen(
    <ThemeProvider>
      <TooltipProvider>
        <Profiler id="maps" onRender={() => (counts.commits += 1)}>
          <MapsPage />
        </Profiler>
      </TooltipProvider>
    </ThemeProvider>,
    "/maps",
  );
  await waitFor(() => expect(maps.engines).toHaveLength(1));
  await settle(1000);
  mark("open");

  await user.click(screen.getByRole("button", { name: /^Layers/ }));
  await user.click(screen.getByRole("switch", { name: "Road numbers" }));
  if (desktop) await user.keyboard("{Escape}");
  else await user.click(screen.getByRole("button", { name: "Done" }));
  await settle();
  mark("layer");

  if (desktop) {
    await user.click(screen.getByRole("button", { name: "Hide this panel" }));
    await settle();
    await user.click(screen.getByRole("button", { name: "Show places, routes and offline maps" }));
  } else {
    await user.click(screen.getByRole("button", { name: /^Places/ }));
    await settle();
    await user.click(screen.getByRole("button", { name: /^Panel height: full/ }));
  }
  await settle();
  mark("sheet");

  await user.click(screen.getByRole("button", { name: /^Tools/ }));
  await settle();
  await user.click(screen.getByRole("button", { name: /^Measure a distance/ }));
  await settle();
  await user.keyboard("{Escape}");
  await settle();
  mark("tool");

  act(() => maps.engines[0]!.emit("context", { position: { lat: 54.51, lon: -3.21 }, point: { x: 120, y: 140 }, hit: null }));
  await settle();
  await user.click(screen.getByRole("menuitem", { name: "Save a place here" }));
  await settle();
  mark("pin");
  return { ...steps };
}

const original = window.matchMedia;
beforeEach(() => {
  installBrowserStubs();
  counts.page = 0;
  counts.host = 0;
  counts.commits = 0;
  maps.engines.length = 0;
  for (const step of Object.keys(steps)) delete steps[step];
  fakeServer({ "GET /api/maps/sources": SOURCES, "GET /api/maps/markers": { markers: [] }, "GET /api/maps/tracks": { tracks: [] } });
});
afterEach(() => {
  window.matchMedia = original;
});

/**
 * The most each step rendered on 24 December 2026, before the screen's state was grouped (CQ-1), over eight runs of each.
 * The answers and timers of opening the screen and of a click land in one render or the next, so a step can come in one
 * under these, never over.
 */
const MOST: Record<"phone" | "wide", Record<string, Counts>> = {
  phone: {
    open: { page: 7, host: 6, commits: 8 },
    layer: { page: 5, host: 4, commits: 12 },
    sheet: { page: 4, host: 2, commits: 4 },
    tool: { page: 8, host: 8, commits: 17 },
    pin: { page: 4, host: 4, commits: 7 },
  },
  wide: {
    open: { page: 8, host: 6, commits: 8 },
    layer: { page: 5, host: 4, commits: 12 },
    sheet: { page: 4, host: 4, commits: 4 },
    tool: { page: 6, host: 5, commits: 15 },
    pin: { page: 4, host: 3, commits: 6 },
  },
};

/** Each step rendered no more than its most: the counts are in the message when one did. */
function expectAtMost(counted: Record<string, Counts>, most: Record<string, Counts>) {
  // MAPS_RENDER_COUNTS=1 (with vitest --silent=false) prints what was counted, to measure again after a change.
  if (process.env.MAPS_RENDER_COUNTS) console.log(JSON.stringify(counted));
  expect(Object.keys(counted)).toEqual(Object.keys(most));
  for (const [step, limit] of Object.entries(most)) {
    const at = counted[step]!;
    const over = (Object.keys(limit) as Array<keyof Counts>).filter((key) => at[key] > limit[key]);
    expect(over, `${step}: ${JSON.stringify(at)}, at most ${JSON.stringify(limit)}`).toEqual([]);
  }
}

describe("how often the Maps screen renders", () => {
  it("on a phone, no more than before its state was grouped", async () => {
    expectAtMost(await run(false), MOST.phone);
  }, 60_000);

  it("on a wide screen, no more than before its state was grouped", async () => {
    expectAtMost(await run(true), MOST.wide);
  }, 60_000);
});
