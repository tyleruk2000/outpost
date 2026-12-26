/**
 * "Estimated radio range from here": the repeaters' estimate for any point, from the long-press and right-click menu.
 * Every figure here is made up for the test, the radio's reach too: what is drawn and said follows the answer given,
 * whatever the model's numbers come to.
 */
import type { RangeRadioId, SightRange, SightRangeEvent, TerrainProfile } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rangeFixture } from "@/features/repeaters/map/range-fixture";
import { api } from "@/lib/api";
import type { MapEngine } from "../map/engine";
import { ContextMenu } from "../map-chrome";
import {
  DEFAULT_POINT_RANGE_PREFS,
  migratePointRangePrefs,
  type PointRange,
  pointRangePath,
  readPointRangePath,
  usePointRange,
} from "./point-range";
import { downloadText, rangeFiles } from "./range-files";

vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), lines: vi.fn() },
  errorMessage: (error: unknown) => String(error),
  ApiError: class extends Error {},
}));
vi.mock("./range-files", async (actual) => {
  const real = await actual<typeof import("./range-files")>();
  return { ...real, rangeFiles: vi.fn(real.rangeFiles), downloadText: vi.fn() };
});
const asked = vi.mocked(api.get);
/** The range is asked a line at a time. */
const streamed = vi.mocked(api.lines);
const rangeCalls = () => streamed.mock.calls.filter(([path]) => path === "/api/maps/sight-range");

/**
 * In sight to 18 km on the eastern half of the compass and to 6 km on the western; along any path, a valley. Asked with
 * a radio (and `withReach`, as a server that knows radios), its reach: strong to 10 km, good to 20 km, weak to 40 km on
 * the eastern half and to 25 km on the western.
 */
let withReach = true;
function rangeAt(coverage: SightRange["coverage"], query?: Record<string, unknown>) {
  const [lat, lon] = String(query?.at).split(",").map(Number) as [number, number];
  const radio = withReach ? (query?.radio as RangeRadioId | undefined) : undefined;
  return rangeFixture(
    coverage,
    {
      seen: (bearing, meters) => meters <= (bearing < 180 ? 18_000 : 6_000),
      groundMeters: 978,
      ...(radio
        ? {
            reach: {
              radio,
              level: (bearing: number, meters: number) =>
                meters <= 10_000 ? 3 : meters <= 20_000 ? 2 : meters <= (bearing < 180 ? 40_000 : 25_000) ? 1 : 0,
            },
          }
        : {}),
    },
    { lat, lon },
    { aerialMeters: Number(query?.aerial), stationMeters: Number(query?.station) },
  );
}
const PREFS = "outpost.maps.pointRange";
/** Line of sight only, remembered here: the range exactly as it was before a radio could be chosen. */
const lineOfSightOnly = () => localStorage.setItem(PREFS, JSON.stringify({ aerial: 1.5, station: "handheld", radio: null }));

/**
 * The server's lines for a range: how long the last took, the share done, the range to 25 km, then the whole. With
 * `hold`, it stops after the part and waits until it is given up (what the server does while it reads the far ground).
 */
function lines(coverage: SightRange["coverage"], options: { hold?: (query: Record<string, unknown>) => boolean } = {}) {
  return async (_path: string, query: Record<string, unknown> | undefined, onLine: (line: never) => void, signal?: AbortSignal) => {
    const range = rangeAt(coverage, query);
    const say = (line: SightRangeEvent) => onLine(line as never);
    say({ type: "start", done: 0, expectMs: 2100 });
    say({ type: "progress", done: 0.07 });
    if (options.hold?.(query ?? {})) {
      say({ type: "part", done: 0.32, range: { ...range, maxMeters: 25_000 } });
      await new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("Given up", "AbortError"))));
    }
    say({ type: "end", done: 1, range });
  };
}

/** The repeaters this Outpost holds, for the count inside the range; none unless a test says. */
let repeatersHeld: Array<{ id: string; callsign: string; outputHz: number; lat: number; lon: number }> = [];
function answer(coverage: SightRange["coverage"]) {
  streamed.mockImplementation(lines(coverage) as never);
  return (path: string, query?: Record<string, unknown>) => {
    if (path === "/api/repeaters/overview")
      return Promise.resolve({ lists: [], ownCount: 0, total: repeatersHeld.length, withPosition: repeatersHeld.length }) as never;
    if (path === "/api/repeaters")
      return Promise.resolve({ total: repeatersHeld.length, withoutPosition: 0, repeaters: repeatersHeld }) as never;
    if (path === "/api/maps/terrain-profile") {
      // A valley between the two ends: the line of sight passes over it.
      const heights = Array.from({ length: 101 }, (_, i) => 900 + (78 * Math.abs(i - 50)) / 50);
      return Promise.resolve({
        distanceMeters: 20_000,
        stepMeters: 200,
        heights,
        coverage: "terrain",
        gaps: [],
      } as unknown as TerrainProfile) as never;
    }
    return Promise.resolve(rangeAt(coverage, query)) as never;
  };
}

const fitBounds = vi.fn();
const engine = { fitBounds } as unknown as MapEngine;
let latest: PointRange;
function Harness({ onReady, docked = false }: { onReady?: () => void; docked?: boolean }) {
  latest = usePointRange({ engine, where: (position) => `${position.lat.toFixed(5)}, ${position.lon.toFixed(5)}` });
  useEffect(() => onReady?.(), [onReady]);
  // On a phone a card in the sheet's place is at the foot of the map, under the credits (map-furniture.tsx).
  if (docked)
    return (
      <div data-testid="foot-block">
        <div className="outpost-furniture-dock">{latest.card}</div>
      </div>
    );
  return <div>{latest.card}</div>;
}
/** The card starts folded to two lines; this opens it out. */
const unfold = () => fireEvent.click(screen.getByRole("button", { name: "Show the details" }));
const show = (docked = false) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness docked={docked} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  asked.mockReset();
  streamed.mockReset();
  fitBounds.mockReset();
  localStorage.clear();
  repeatersHeld = [];
  withReach = true;
  // Line of sight only unless a test says otherwise: what follows held before radios, and must hold still.
  lineOfSightOnly();
});
afterEach(() => vi.useRealTimers());

describe("an estimated radio range from any point", () => {
  it("counts the repeaters held that stand inside the range, from the range already worked out", async () => {
    // One 0.1° north (about 11 km: in sight on the eastern half's edge, bearing 0), one 0.3° west (about 19 km: out of sight).
    repeatersHeld = [
      { id: "r1", callsign: "GB3IN", outputHz: 145_750_000, lat: 54.5542, lon: -3.2116 },
      { id: "r2", callsign: "GB3OUT", outputHz: 145_650_000, lat: 54.4542, lon: -3.5116 },
    ];
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: { lat: 54.4542, lon: -3.2116 }, name: "Scafell Pike" }));
    // Folded, the card stays two lines and asks nothing about repeaters.
    await waitFor(() => expect(latest.outline).not.toBeNull());
    expect(asked.mock.calls.filter(([path]) => String(path).startsWith("/api/repeaters"))).toHaveLength(0);
    unfold();
    expect(await screen.findByRole("button", { name: "1 repeater inside this range" })).toBeInTheDocument();
    // Asked of this Outpost's own list, out to the furthest ground in sight (18 km) and no further; the range is not asked again.
    const listCall = asked.mock.calls.find(([path]) => path === "/api/repeaters")!;
    expect(listCall[1]).toMatchObject({ near: "54.45420,-3.21160", withinKm: 18, hideOffAir: "1" });
    expect(rangeCalls()).toHaveLength(1);
  });

  it("asks nothing, and shows nothing, until it is chosen", async () => {
    show();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(asked).not.toHaveBeenCalled();
    expect(latest.card).toBeNull();
    expect(latest.outline).toBeNull();
    expect(streamed).not.toHaveBeenCalled();
  });

  it("works out the range from the point with a handheld at both ends, says it in the repeaters' words, and brings it into view", async () => {
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: { lat: 54.4542, lon: -3.2116 }, name: "Scafell Pike" }));
    expect(screen.getByRole("heading", { name: "Estimated radio range" })).toBeInTheDocument();
    // Folded to the answer in a few words, so that the shading has the map; opened out with one press.
    expect(await screen.findByText(/^\d+% in sight within 10 km/)).toBeInTheDocument();
    unfold();
    expect(streamed).toHaveBeenCalledWith(
      "/api/maps/sight-range",
      { at: "54.45420,-3.21160", aerial: "1.5", station: "1.5" },
      expect.any(Function),
      expect.anything(),
    );
    expect(await screen.findByText(/^In sight: \d+% of the ground within 10 km, \d+% within 25 km\.$/)).toBeInTheDocument();
    expect(screen.getByText(/From “Scafell Pike”, 54\.45420, -3\.21160, ground 978 m above sea level/)).toBeInTheDocument();
    // Short until asked: the heights and what the estimate is are a press away.
    expect(screen.queryByLabelText("Your aerial")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Heights and details: your aerial 1\.5 m, handheld at the other end$/ }));
    expect(screen.getByText(/Line of sight only\. Your aerial 1\.5 m above the ground here/)).toBeInTheDocument();
    expect(screen.getByText(/It is an estimate, not a promise/)).toBeInTheDocument();
    expect(screen.getByText(/It is not a circle, because a hill blocks one side and not another/)).toBeInTheDocument();
    // Drawn with the repeaters' outlines, named; and brought into view once.
    await waitFor(() => expect(latest.outline?.name).toBe("Scafell Pike"));
    await waitFor(() => expect(fitBounds).toHaveBeenCalledTimes(1));
  });

  it("fits the reach below the keys over the top of the map, which the camera does not keep clear (outpost-6dsx)", async () => {
    const map = document.createElement("div");
    map.className = "outpost-map";
    const keys = document.createElement("div");
    keys.className = "outpost-furniture-notice";
    map.append(keys);
    document.body.append(map);
    const box = (top: number, height: number) => ({
      top,
      bottom: top + height,
      height,
      left: 0,
      right: 390,
      width: 390,
      x: 0,
      y: top,
      toJSON() {},
    });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue(box(0, 700) as DOMRect);
    vi.spyOn(keys, "getBoundingClientRect").mockReturnValue(box(72, 120) as DOMRect);
    try {
      asked.mockImplementation(answer("terrain"));
      show();
      act(() => latest.start({ position: { lat: 54.4542, lon: -3.2116 }, name: "Scafell Pike" }));
      await waitFor(() => expect(fitBounds).toHaveBeenCalledTimes(1));
      expect(fitBounds.mock.calls[0]![1]).toMatchObject({ keepClear: { top: 200 } });
    } finally {
      map.remove();
    }
  });

  it("on a phone fits the reach above the card in the sheet's place and its credits, not above a sheet it has put away (outpost-co2e)", async () => {
    const map = document.createElement("div");
    map.className = "outpost-map";
    document.body.append(map);
    const box = (top: number, height: number) => ({
      top,
      bottom: top + height,
      height,
      left: 0,
      right: 320,
      width: 320,
      x: 0,
      y: top,
      toJSON() {},
    });
    vi.spyOn(map, "getBoundingClientRect").mockReturnValue(box(0, 514) as DOMRect);
    try {
      asked.mockImplementation(answer("terrain"));
      show(true);
      vi.spyOn(screen.getByTestId("foot-block"), "getBoundingClientRect").mockReturnValue(box(360, 154) as DOMRect);
      act(() => latest.start({ position: { lat: 54.4542, lon: -3.2116 }, name: "Scafell Pike" }));
      await waitFor(() => expect(fitBounds).toHaveBeenCalledTimes(1));
      expect(fitBounds.mock.calls[0]![1]).toMatchObject({ keepClear: { bottom: 514 - 360 + 8 } });
    } finally {
      map.remove();
    }
  });

  it("makes its files only when a download is pressed, says it is preparing them, and can be stopped", async () => {
    vi.mocked(rangeFiles).mockClear();
    vi.mocked(downloadText).mockClear();
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: { lat: 54.4542, lon: -3.2116 }, name: "Scafell Pike" }));
    await screen.findByText(/^\d+% in sight within 10 km/);
    unfold();
    const gpx = await screen.findByRole("button", { name: "Download the range as GPX" });
    // Drawn and said, and no file made yet: broken ground takes a while to trace, and only a press asks for it.
    expect(rangeFiles).not.toHaveBeenCalled();
    fireEvent.click(gpx);
    expect(screen.getByText("Preparing the file…")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Preparing the file…")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(downloadText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Download the range as KML" }));
    await waitFor(() => expect(downloadText).toHaveBeenCalledTimes(1));
    expect(vi.mocked(downloadText).mock.calls[0]![0]).toBe("Scafell Pike.kml");
    expect(vi.mocked(downloadText).mock.calls[0]![1]).toContain("<name>Ground in sight</name>");
    expect(rangeFiles).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole("button", { name: "Download the range as GPX" })).toBeInTheDocument());
  });

  it("asks again for a mast and a roof aerial at the other end, and remembers them", async () => {
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: { lat: 54.4542, lon: -3.2116 } }));
    unfold();
    await screen.findByText(/^In sight: /);
    fireEvent.click(screen.getByRole("button", { name: /^Heights and details/ }));
    fireEvent.change(screen.getByLabelText("Your aerial"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("radio", { name: "Roof aerial" }));
    await waitFor(() =>
      expect(streamed).toHaveBeenLastCalledWith(
        "/api/maps/sight-range",
        { at: "54.45420,-3.21160", aerial: "10", station: "8" },
        expect.any(Function),
        expect.anything(),
      ),
    );
    expect(JSON.parse(localStorage.getItem("outpost.maps.pointRange")!)).toEqual({
      aerial: 10,
      station: "roof",
      radio: null,
      among: "map",
    });
  });

  it("with no terrain here, says so and how far the plain horizon is, rather than a circle that looks like an answer", async () => {
    asked.mockImplementation(answer("none"));
    show();
    act(() => latest.start({ position: { lat: -33.9, lon: 18.4 } }));
    unfold();
    expect(await screen.findByText(/^Without terrain: the smooth-Earth radio horizon, about/)).toBeInTheDocument();
    expect(screen.getByText("No terrain is held here, so it is a plain circle.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Heights and details/ }));
    expect(screen.getByText(/No terrain is held here, so the circle is drawn as if the ground were flat all round/)).toBeInTheDocument();
  });

  it("says the furthest ground in sight and its direction, and shows why along a direction chosen on the disc", async () => {
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: { lat: 54.4542, lon: -3.2116 } }));
    unfold();
    expect(await screen.findByText("Typical range about 12 km; furthest 18 km to the north.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Why this shape: look along one direction" }));
    const disc = screen.getByRole("slider", { name: /^Direction to look along/ });
    // It starts along the furthest ground in sight, and asks for the ground along it.
    expect(disc).toHaveAttribute("aria-valuetext", "north (0°), 18 km (11 mi) out");
    await waitFor(() => expect(asked).toHaveBeenCalledWith("/api/maps/terrain-profile", expect.anything(), expect.anything()));
    expect(await screen.findByText("The ground north of the aerial, seen from the side")).toBeInTheDocument();
    expect(screen.getByText(/In sight: nothing stands in the way\./)).toBeInTheDocument();
    // Turned with the keys: a quarter of the way round is east.
    for (let turn = 0; turn < 4; turn += 1) fireEvent.keyDown(disc, { key: "PageDown" });
    expect(disc).toHaveAttribute("aria-valuetext", "east (90°), 18 km (11 mi) out");
    expect(screen.getByText("Ground in sight from the aerial")).toBeInTheDocument();
  });

  it("is put away by its close button", async () => {
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: { lat: 54.4542, lon: -3.2116 } }));
    // From the folded card as well as the open one.
    await screen.findByText(/in sight within 10 km/);
    fireEvent.click(screen.getByRole("button", { name: "Stop showing this range" }));
    await waitFor(() => expect(latest.card).toBeNull());
    expect(latest.outline).toBeNull();
  });
});

describe("an estimated radio range and Escape on a wide screen (outpost-6dsx)", () => {
  it("is put away by Escape, folded and open alike, as its close button does", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: { lat: 54.4542, lon: -3.2116 } }));
    await screen.findByText(/in sight within 10 km/);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(latest.card).toBeNull());

    act(() => latest.start({ position: { lat: 54.4542, lon: -3.2116 } }));
    await screen.findByText(/in sight within 10 km/);
    unfold();
    await screen.findByRole("button", { name: "Show less" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(latest.card).toBeNull());
  });
});

describe("while the range is worked out", () => {
  const SCAFELL = { lat: 54.4542, lon: -3.2116 };
  const openHeights = () => {
    unfold();
    fireEvent.click(screen.getByRole("button", { name: /^Heights and details/ }));
  };

  it("shows how far along it is and how long the last took here, and draws the near ground first", async () => {
    asked.mockImplementation(answer("terrain"));
    streamed.mockImplementation(lines("terrain", { hold: () => true }) as never);
    show();
    act(() => latest.start({ position: SCAFELL }));
    unfold();
    const bar = await screen.findByRole("progressbar", { name: "Working out the range" });
    await waitFor(() => expect(bar).toHaveAttribute("aria-valuenow", "32"));
    // The ground in sight out to 25 km is on the map before the rest is known, and the card says so.
    expect(latest.outline?.range.maxMeters).toBe(25_000);
    expect(latest.outline?.dim).toBe(false);
    expect(screen.getByText("The ground in sight out to 25 km is drawn; working out the ground further out.")).toBeInTheDocument();
    // Said politely, in the region the answer will be read out from.
    expect(screen.getByText(/out to 25 km is drawn/).closest("[aria-live]")).toHaveAttribute("aria-live", "polite");
  });

  it("before anything is drawn, says what it is doing and about how long it took here last time", async () => {
    asked.mockImplementation(answer("terrain"));
    streamed.mockImplementation((async (_path: string, _query: unknown, onLine: (line: never) => void, signal?: AbortSignal) => {
      onLine({ type: "start", done: 0, expectMs: 2100 } as never);
      await new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("Given up", "AbortError"))));
    }) as never);
    show();
    act(() => latest.start({ position: SCAFELL }));
    expect(await screen.findByText("Working out the range, about 2 s")).toBeInTheDocument();
    unfold();
    expect(screen.getByText("Working out the range from the ground's shape, about 2 s on this Outpost.")).toBeInTheDocument();
    expect(latest.outline).toBeNull();
  });

  it("asks once for heights stepped through quickly, not once for each", async () => {
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: SCAFELL }));
    await screen.findByText(/in sight within 10 km/);
    openHeights();
    const field = screen.getByLabelText("Your aerial");
    for (const value of ["1", "1.5", "5", "10"]) fireEvent.change(field, { target: { value } });
    fireEvent.click(screen.getByRole("radio", { name: "Car" }));
    await waitFor(() => expect(rangeCalls()).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(rangeCalls().map(([, query]) => query)).toEqual([
      { at: "54.45420,-3.21160", aerial: "1.5", station: "1.5" },
      { at: "54.45420,-3.21160", aerial: "10", station: "2" },
    ]);
  });

  it("keeps the last answer on the map, faded, while other heights are worked out, and gives up what is no longer wanted", async () => {
    asked.mockImplementation(answer("terrain"));
    const signals: AbortSignal[] = [];
    const held = lines("terrain", { hold: (query) => query.aerial !== "1.5" });
    streamed.mockImplementation(((path: string, query: Record<string, unknown>, onLine: never, signal: AbortSignal) => {
      signals.push(signal);
      return held(path, query, onLine, signal);
    }) as never);
    show();
    act(() => latest.start({ position: SCAFELL }));
    await screen.findByText(/in sight within 10 km/);
    const first = latest.outline!;
    expect(first.dim).toBe(false);
    openHeights();
    // Asked for 10 m: the answer is held back, as a far read would be.
    streamed.mockImplementationOnce(((_path: string, _query: Record<string, unknown>, onLine: never, signal: AbortSignal) => {
      signals.push(signal);
      return (async () => {
        (onLine as (line: SightRangeEvent) => void)({ type: "start", done: 0, expectMs: 2100 });
        await new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("Given up", "AbortError"))));
      })();
    }) as never);
    fireEvent.change(screen.getByLabelText("Your aerial"), { target: { value: "10" } });
    await waitFor(() => expect(rangeCalls()).toHaveLength(2));
    // Never a blank map: the last answer stays, faded, and the card says why.
    await waitFor(() => expect(latest.outline?.dim).toBe(true));
    expect(latest.outline?.range).toBe(first.range);
    expect(await screen.findByText(/The last answer stays on the map, faded, until this one is ready\./)).toBeInTheDocument();
    // Changed again before it came: the question for 10 m is given up, so the server stops working on it.
    fireEvent.change(screen.getByLabelText("Your aerial"), { target: { value: "1.5" } });
    await waitFor(() => expect(signals[1]!.aborted).toBe(true));
    await waitFor(() => expect(latest.outline?.dim).toBe(false));
  });
});

describe("a shared estimated range", () => {
  it("is an address with the point, the name, both heights and the radio, read back as it was", () => {
    const at = { position: { lat: 54.4542, lon: -3.2116 }, name: "Scafell Pike" };
    const path = pointRangePath(at, { aerial: 10, station: "roof", radio: "uhf", among: "map" });
    expect(path).toBe("/maps?lat=54.45420&lon=-3.21160&z=12&range=10&station=roof&radio=uhf&name=Scafell+Pike");
    expect(readPointRangePath(new URL(path, "http://outpost.local").searchParams)).toEqual({
      ...at,
      heights: { aerial: 10, station: "roof", radio: "uhf", among: "map" },
    });
    // Line of sight only is a link as every link was before a radio could be chosen.
    const sight = pointRangePath(at, { aerial: 10, station: "roof", radio: null, among: "map" });
    expect(sight).toBe("/maps?lat=54.45420&lon=-3.21160&z=12&range=10&station=roof&name=Scafell+Pike");
    expect(readPointRangePath(new URL(sight, "http://outpost.local").searchParams)?.heights).toEqual({
      aerial: 10,
      station: "roof",
      radio: null,
      among: "map",
    });
    // Surroundings chosen by hand go with the radio, open ground among them, and come back as they went.
    for (const among of ["urban", "open"] as const) {
      const chosen = pointRangePath(at, { aerial: 10, station: "roof", radio: "uhf", among });
      expect(chosen).toBe(`/maps?lat=54.45420&lon=-3.21160&z=12&range=10&station=roof&radio=uhf&surroundings=${among}&name=Scafell+Pike`);
      expect(readPointRangePath(new URL(chosen, "http://outpost.local").searchParams)?.heights).toEqual({
        aerial: 10,
        station: "roof",
        radio: "uhf",
        among,
      });
    }
    // With line of sight only they mean nothing, and are left out.
    expect(pointRangePath(at, { aerial: 10, station: "roof", radio: null, among: "urban" })).toBe(sight);
  });

  it("is not read from a plain camera link or from heights or a radio that cannot be; a link from before is line of sight only", () => {
    const read = (query: string) => readPointRangePath(new URLSearchParams(query));
    expect(read("lat=54.4&lon=-3.2&z=12")).toBeNull();
    expect(read("lat=54.4&lon=-3.2&range=-1")).toBeNull();
    expect(read("lat=54.4&lon=-3.2&range=1.5&station=boat")).toBeNull();
    expect(read("lat=54.4&lon=-3.2&range=1.5&radio=wifi")).toBeNull();
    expect(read("lon=-3.2&range=1.5")).toBeNull();
    expect(read("lat=54.4&lon=-3.2&range=1.5&radio=vhf&surroundings=forest")).toBeNull();
    expect(read("lat=54.4&lon=-3.2&range=1.5")?.heights).toEqual({ aerial: 1.5, station: "handheld", radio: null, among: "map" });
    // A link that names no surroundings (every link from before they could be chosen) takes them from the map.
    expect(read("lat=54.4&lon=-3.2&range=1.5&radio=meshtastic")?.heights).toEqual({
      aerial: 1.5,
      station: "handheld",
      radio: "meshtastic",
      among: "map",
    });
    // One that names open ground still opens, as that choice.
    expect(read("lat=54.4&lon=-3.2&range=1.5&radio=vhf&surroundings=open")?.heights).toEqual({
      aerial: 1.5,
      station: "handheld",
      radio: "vhf",
      among: "open",
    });
  });

  it("opened, is worked out with the heights it came with, and its QR code holds them", async () => {
    asked.mockImplementation(answer("terrain"));
    show();
    act(() =>
      latest.start({
        position: { lat: 54.4542, lon: -3.2116 },
        heights: { aerial: 10, station: "car", radio: null, among: "map" },
      }),
    );
    await screen.findByText(/^\d+% in sight within 10 km/);
    expect(streamed).toHaveBeenCalledWith(
      "/api/maps/sight-range",
      { at: "54.45420,-3.21160", aerial: "10", station: "2" },
      expect.any(Function),
      expect.anything(),
    );
    // Not first with the heights remembered here: the phone asks once.
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(rangeCalls()).toHaveLength(1);
    // Remembered here as the heights now in use, as any change of them is.
    expect(JSON.parse(localStorage.getItem("outpost.maps.pointRange")!)).toEqual({
      aerial: 10,
      station: "car",
      radio: null,
      among: "map",
    });
  });

  it("opened from a link with a radio, asks for that radio's reach at once", async () => {
    localStorage.clear();
    asked.mockImplementation(answer("terrain"));
    show();
    act(() =>
      latest.start({
        position: { lat: 54.4542, lon: -3.2116 },
        heights: { aerial: 10, station: "car", radio: "pmr446", among: "map" },
      }),
    );
    expect(await screen.findByText(/^PMR446: (all|\d+%) in reach within 10 km/)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(rangeCalls().map(([, query]) => query)).toEqual([{ at: "54.45420,-3.21160", aerial: "10", station: "2", radio: "pmr446" }]);
  });
});

describe("what is remembered of a point's range", () => {
  it("keeps the heights stored before a radio could be chosen, and takes the 2 m handheld as the radio", () => {
    expect(migratePointRangePrefs({ aerial: 10, station: "roof" })).toEqual({
      aerial: 10,
      station: "roof",
      radio: "vhf",
      among: "map",
    });
    expect(migratePointRangePrefs(null)).toEqual(DEFAULT_POINT_RANGE_PREFS);
    expect(DEFAULT_POINT_RANGE_PREFS).toEqual({ aerial: 1.5, station: "handheld", radio: "vhf", among: "map" });
    expect(migratePointRangePrefs({ aerial: -4, station: "boat", radio: "wifi" })).toEqual(DEFAULT_POINT_RANGE_PREFS);
    // Line of sight only, once chosen, is kept as chosen; stored before surroundings could be chosen, the map's own.
    const before = { aerial: 5, station: "car", radio: null };
    expect(migratePointRangePrefs(before)).toEqual({ ...before, among: "map" });
    expect(migratePointRangePrefs({ ...before, radio: "cb" })).toEqual({ ...before, radio: "cb", among: "map" });
    // Stored before the map could be read: houses or a town are kept as chosen, open ground becomes the map's own.
    expect(migratePointRangePrefs({ ...before, radio: "uhf", surroundings: "suburban" })).toEqual({
      ...before,
      radio: "uhf",
      among: "suburban",
    });
    expect(migratePointRangePrefs({ ...before, radio: "uhf", surroundings: "urban" })).toEqual({ ...before, radio: "uhf", among: "urban" });
    expect(migratePointRangePrefs({ ...before, radio: "uhf", among: "map" })).toEqual({ ...before, radio: "uhf", among: "map" });
    // Open ground chosen since stays chosen.
    const present = { aerial: 5, station: "car", radio: "uhf", among: "open" };
    expect(migratePointRangePrefs(present)).toEqual(present);
  });

  it("opens with the heights stored before, asked with the 2 m handheld", async () => {
    localStorage.setItem(PREFS, JSON.stringify({ aerial: 10, station: "roof" }));
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: { lat: 54.4542, lon: -3.2116 } }));
    await screen.findByText(/^2 m handheld: /);
    expect(rangeCalls()[0]![1]).toEqual({ at: "54.45420,-3.21160", aerial: "10", station: "8", radio: "vhf" });
    // From the map: no surroundings asked, the server reads its own.
    expect(rangeCalls()[0]![1]).not.toHaveProperty("surroundings");
  });
});

describe("a radio's reach from a point", () => {
  const SCAFELL = { lat: 54.4542, lon: -3.2116 };
  beforeEach(() => localStorage.clear());
  const openDetails = () => {
    unfold();
    fireEvent.click(screen.getByRole("button", { name: /^Heights and details/ }));
  };
  const chooseRadio = async (name: string) => {
    fireEvent.click(screen.getByRole("combobox", { name: "Radio" }));
    fireEvent.click(await screen.findByRole("option", { name }));
  };

  it("offers the surroundings only with a radio, from the map until chosen, asks with a choice, remembers it, and says where they came from", async () => {
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: SCAFELL }));
    await screen.findByText(/^2 m handheld: /);
    openDetails();
    const surroundings = screen.getByRole("combobox", { name: "Surroundings" });
    expect(surroundings).toHaveTextContent("From the map");
    expect(screen.getByText(/^From the map counts houses, works and woods where the installed map shows them/)).toBeInTheDocument();
    // What the shading promises and where the surroundings came from, as the answer says, beside the answer.
    expect(
      screen.getByText(
        "Shaded where it should get through at about 9 places in 10; at the others a few steps may find it. Buildings and woods are counted where the installed map shows them.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(surroundings);
    fireEvent.click(await screen.findByRole("option", { name: "Houses or trees" }));
    await waitFor(() =>
      expect(rangeCalls().at(-1)![1]).toEqual({
        at: "54.45420,-3.21160",
        aerial: "1.5",
        station: "1.5",
        radio: "vhf",
        surroundings: "suburban",
      }),
    );
    expect(JSON.parse(localStorage.getItem(PREFS)!).among).toBe("suburban");
    expect(screen.getAllByText(/Worked out with houses or trees everywhere, as chosen\./).length).toBeGreaterThan(0);
    // Open ground is a choice like the others, asked for by name.
    fireEvent.click(screen.getByRole("combobox", { name: "Surroundings" }));
    fireEvent.click(await screen.findByRole("option", { name: "Open ground" }));
    await waitFor(() => expect(rangeCalls().at(-1)![1]).toMatchObject({ radio: "vhf", surroundings: "open" }));
    // Line of sight only has no surroundings to choose.
    await chooseRadio("Line of sight only");
    expect(screen.queryByRole("combobox", { name: "Surroundings" })).toBeNull();
    await waitFor(() => expect(rangeCalls().at(-1)![1]).toEqual({ at: "54.45420,-3.21160", aerial: "1.5", station: "1.5" }));
    expect(screen.queryByText(/as chosen/)).toBeNull();
  });

  it("is asked for a 2 m handheld unless told otherwise, and says the reach in the words of line of sight, naming the radio", async () => {
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: SCAFELL, name: "Scafell Pike" }));
    // Folded: the radio named, then the reach in a few words.
    expect(
      await screen.findByText(/^2 m handheld: (all|\d+%) in reach within 10 km, usually \d+ km, furthest 40 km north/),
    ).toBeInTheDocument();
    expect(streamed).toHaveBeenCalledWith(
      "/api/maps/sight-range",
      { at: "54.45420,-3.21160", aerial: "1.5", station: "1.5", radio: "vhf" },
      expect.any(Function),
      expect.anything(),
    );
    unfold();
    expect(
      screen.getByText(
        /^Within reach of a 2 m handheld: (all|\d+%) of the ground within 10 km \((all|\d+%) at good or strong\), (all|\d+%) within 25 km\.$/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Usually reaches about \d+ km; furthest 40 km to the north\.$/)).toBeInTheDocument();
    expect(screen.getByText(/^The usual reach is how far out at least half of all directions/)).toBeInTheDocument();
    // The key is a bar of the ramp the map colours the reach by, the three strengths named along it weakest first with a
    // few words each; then the typical range and the rings.
    expect(screen.getByTestId("reach-bar")).toBeInTheDocument();
    const strengths = screen.getByRole("list", { name: "Strength, weakest first" });
    expect(Array.from(strengths.querySelectorAll("li")).map((item) => item.textContent)).toEqual([
      "Weakmay be scratchy; a few steps can lose it",
      "Goodshould be clear",
      "Strongclear, with room to spare",
    ]);
    const key = screen.getByRole("list", { name: "What the map shows" });
    expect(
      Array.from(key.children)
        .map((item) => item.textContent)
        .slice(1),
    ).toEqual(["Usual reach", "Distance rings"]);
    // The map draws the reach: its furthest on each bearing, its typical range, and its shading graded.
    await waitFor(() => expect(latest.outline?.range.reach?.radio).toBe("vhf"));
    expect(latest.outline!.range.bearings[0]!.furthestMeters).toBe(40_000);
    expect(latest.outline!.range.typicalMeters).toBe(latest.outline!.range.reach!.typicalMeters);

    // The radio, its figures in one plain line, and an honest word on what the estimate is.
    fireEvent.click(
      screen.getByRole("button", { name: /^Heights and details: 2 m handheld, your aerial 1\.5 m, handheld at the other end$/ }),
    );
    expect(screen.getByRole("combobox", { name: "Radio" })).toHaveTextContent("2 m handheld");
    expect(screen.getByText("145 MHz, 5 W, its own short aerial, held at the head; the same kind of set at both ends")).toBeInTheDocument();
    expect(screen.getByText(/^2 m handheld\. Your aerial 1\.5 m above the ground here/)).toBeInTheDocument();
    expect(
      screen.getByText(
        /It is an estimate, not a measurement: from the radio's usual figures, the terrain, and the houses, works and woods the installed map shows\. The shading is where it should get through at about 9 places in 10\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/It takes no account of power, the band/)).toBeNull();
  });

  it("asks again with the radio chosen, and with line of sight only asks and says just what it did before", async () => {
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: SCAFELL }));
    await screen.findByText(/^2 m handheld: /);
    openDetails();
    await chooseRadio("PMR446");
    await waitFor(() =>
      expect(rangeCalls().at(-1)![1]).toEqual({ at: "54.45420,-3.21160", aerial: "1.5", station: "1.5", radio: "pmr446" }),
    );
    expect(await screen.findByText(/^Within reach of a PMR446: /)).toBeInTheDocument();
    expect(screen.getByText(/^446 MHz, .*; the same kind of set at both ends$/)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(PREFS)!)).toEqual({ aerial: 1.5, station: "handheld", radio: "pmr446", among: "map" });

    await chooseRadio("Line of sight only");
    await waitFor(() => expect(rangeCalls().at(-1)![1]).toEqual({ at: "54.45420,-3.21160", aerial: "1.5", station: "1.5" }));
    expect(await screen.findByText(/^In sight: \d+% of the ground within 10 km, \d+% within 25 km\.$/)).toBeInTheDocument();
    expect(screen.getByText(/^Line of sight only\. Your aerial 1\.5 m/)).toBeInTheDocument();
    expect(screen.getByText(/It takes no account of power, the band/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "What the map shows" })).toHaveTextContent(/^In sight/);
    await waitFor(() => expect(latest.outline?.range.reach).toBeUndefined());
    expect(latest.outline!.range.bearings[0]!.furthestMeters).toBe(18_000);
    expect(JSON.parse(localStorage.getItem(PREFS)!)).toEqual({ aerial: 1.5, station: "handheld", radio: null, among: "map" });
  });

  it("from a server that knows no radio, falls back to line of sight without an error, and says why", async () => {
    withReach = false;
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: SCAFELL }));
    expect(await screen.findByText(/^\d+% in sight within 10 km/)).toBeInTheDocument();
    openDetails();
    expect(screen.getByText(/^In sight: /)).toBeInTheDocument();
    expect(screen.getByText(/This Outpost's server worked out line of sight only, so that is what is shown\./)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("draws the reach out to 25 km first, and says so", async () => {
    asked.mockImplementation(answer("terrain"));
    streamed.mockImplementation(lines("terrain", { hold: () => true }) as never);
    show();
    act(() => latest.start({ position: SCAFELL }));
    unfold();
    expect(await screen.findByText("The reach out to 25 km is drawn; working out the ground further out.")).toBeInTheDocument();
    expect(latest.outline?.range.maxMeters).toBe(25_000);
    expect(latest.outline?.range.reach?.radio).toBe("vhf");
  });

  it("makes its files of the ground within reach, and says which radio", async () => {
    vi.mocked(downloadText).mockClear();
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: SCAFELL, name: "Scafell Pike" }));
    await screen.findByText(/^2 m handheld: /);
    unfold();
    fireEvent.click(await screen.findByRole("button", { name: "Download the range as KML" }));
    await waitFor(() => expect(downloadText).toHaveBeenCalledTimes(1));
    const kml = vi.mocked(downloadText).mock.calls[0]![1];
    expect(kml).toContain("<name>Within reach of a 2 m handheld</name>");
    expect(kml).toContain("<name>Furthest reach</name>");
    expect(kml).toMatch(/where a 2 m handheld \(145 MHz, .*\) would reach/);
    expect(kml).toContain("not graded by strength");
  });

  it("in the why view, draws the reach as the map does, keys it as the map does, and says what the reach says there", async () => {
    asked.mockImplementation(answer("terrain"));
    show();
    act(() => latest.start({ position: SCAFELL }));
    await screen.findByText(/^2 m handheld: /);
    unfold();
    const typical = /^Usually reaches about (\d+ km);/.exec(screen.getByText(/^Usually reaches about/).textContent!)![1];
    fireEvent.click(screen.getByRole("button", { name: "Why this shape: look along one direction" }));
    expect(
      screen.getByText(/the ground a 2 m handheld here should reach is coloured by strength, as on the map, out to/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/line of sight only/)).toBeNull();
    // The disc is the reach's, and its key the map's: the bar, the strengths, out of reach, and the reach's typical range.
    expect(screen.getByTestId("disc-reach").querySelectorAll("path[data-margin]").length).toBeGreaterThan(1);
    const key = screen.getByRole("list", { name: "What the disc shows" });
    expect(within(key).getByTestId("disc-reach-key")).toHaveTextContent(/^WeakGoodStrong$/);
    expect(key).toHaveTextContent("Out of reach");
    expect(key).toHaveTextContent(`Usual reach, ${typical}`);
    expect(key).not.toHaveTextContent("In sight");
    // Along the line of sight's furthest (north, 18 km), in sight, and within the radio's good reach.
    expect(await screen.findByText(/In sight: nothing stands in the way\. A 2 m handheld should reach here: good\./)).toBeInTheDocument();
  });
});

describe("the map's menu at a point", () => {
  it("offers the estimated radio range from there", () => {
    const onRange = vi.fn();
    render(
      <ContextMenu
        point={{ x: 100, y: 100 }}
        bounds={{ width: 800, height: 600 }}
        coordinates="54.45420, -3.21160"
        onSave={() => {}}
        onMeasure={() => {}}
        onDraw={() => {}}
        onSun={() => {}}
        onRange={onRange}
        onClose={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Estimated radio range from here" }));
    expect(onRange).toHaveBeenCalledTimes(1);
  });
});
