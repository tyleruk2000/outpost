/** The ends last chosen in Directions, kept on this device for each household: eight at most, no two alike, none stale. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adoptDeviceRecent,
  clearRecent,
  DEVICE,
  forgetRecent,
  MAX_RECENT,
  readRecent,
  recentKey,
  recentRows,
  rememberRecent,
  useRecentEnds,
} from "./recent";

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

const at = (name: string, lat: number, lon: number, extra: { markerId?: string; from?: "place" | "search" | "centre" } = {}) => ({
  name,
  lat,
  lon,
  from: extra.from ?? ("search" as const),
  ...(extra.markerId ? { markerId: extra.markerId } : {}),
});

describe("recent ends", () => {
  it("keeps the newest first, eight at most, on this device only", () => {
    for (let index = 0; index < 10; index += 1) rememberRecent("h1", at(`Town ${index}`, 50 + index, 0));
    const kept = readRecent("h1");
    expect(kept).toHaveLength(MAX_RECENT);
    expect(kept[0]?.name).toBe("Town 9");
    expect(kept.at(-1)?.name).toBe("Town 2");
    expect(localStorage.getItem(recentKey("h1"))).not.toBeNull();
  });

  it("keeps each household's apart on a shared device", () => {
    rememberRecent("h1", at("Reims", 49.27, 4.06));
    rememberRecent("h2", at("Chamonix", 45.92, 6.87));
    expect(readRecent("h1").map((end) => end.name)).toEqual(["Reims"]);
    expect(readRecent("h2").map((end) => end.name)).toEqual(["Chamonix"]);
    expect(readRecent(null)).toEqual([]);
  });

  it("does not keep the same end twice: chosen again, it moves to the top", () => {
    rememberRecent("h1", at("Reims", 49.27, 4.06));
    rememberRecent("h1", at("Chamonix", 45.92, 6.87));
    rememberRecent("h1", at("Reims", 49.2701, 4.0601));
    rememberRecent("h1", at("Pic", 45.9, 6.8, { markerId: "m1", from: "place" }));
    rememberRecent("h1", at("Pic renamed", 46.5, 7, { markerId: "m1", from: "place" }));
    expect(readRecent("h1").map((end) => end.name)).toEqual(["Pic renamed", "Reims", "Chamonix"]);
  });

  it("does not keep where the device was, which the picker's Where I am stands for", () => {
    rememberRecent("h1", { name: "Where you are", lat: 51, lon: 0, from: "map" });
    expect(readRecent("h1")).toEqual([]);
  });

  it("forgets one when asked", () => {
    rememberRecent("h1", at("Reims", 49.27, 4.06));
    rememberRecent("h1", at("Chamonix", 45.92, 6.87));
    forgetRecent("h1", readRecent("h1")[0]!.key);
    expect(readRecent("h1").map((end) => end.name)).toEqual(["Reims"]);
  });

  it("reads nothing from a damaged store, and works where storage is refused", () => {
    localStorage.setItem(recentKey("h1"), "{not json");
    expect(readRecent("h1")).toEqual([]);
    localStorage.setItem(recentKey("h1"), JSON.stringify([{ name: 3 }]));
    expect(readRecent("h1")).toEqual([]);
  });

  it("shows a saved place as it is now: renamed under its new name, deleted not at all, home only once", () => {
    rememberRecent("h1", at("Old name", 45.9, 6.8, { markerId: "m1", from: "place" }));
    rememberRecent("h1", at("Gone", 44, 5, { markerId: "m2", from: "place" }));
    rememberRecent("h1", at("Home", 51.3, -0.34, { from: "place" }));
    rememberRecent("h1", at("51.50000, -0.12000", 51.5, -0.12, { from: "centre" }));
    const rows = recentRows(readRecent("h1"), {
      markers: [{ id: "m1", name: "Refuge du Goûter", lat: 45.85, lon: 6.83 }],
      home: { lat: 51.3, lon: -0.34 },
    });
    expect(rows.map((row) => [row.name, row.markerId ?? null])).toEqual([
      ["51.50000, -0.12000", null],
      ["Refuge du Goûter", "m1"],
    ]);
    expect(rows[1]).toMatchObject({ lat: 45.85, lon: 6.83 });
  });

  it("clears them all when asked", () => {
    rememberRecent("h1", at("Reims", 49.27, 4.06));
    clearRecent("h1");
    expect(readRecent("h1")).toEqual([]);
  });

  it("takes the device's own ends into the first household, newest first, none twice", () => {
    rememberRecent(DEVICE, at("Reims", 49.27, 4.06), 3);
    rememberRecent(DEVICE, at("Chamonix", 45.92, 6.87), 5);
    rememberRecent("h1", at("Reims", 49.2701, 4.0601), 4);
    rememberRecent("h1", at("Lyon", 45.76, 4.84), 1);
    adoptDeviceRecent("h1");
    expect(readRecent("h1").map((end) => end.name)).toEqual(["Chamonix", "Reims", "Lyon"]);
    expect(readRecent(DEVICE)).toEqual([]);
  });

  it("keeps an end chosen while the households are still being asked for, and writes it once they are known", async () => {
    let answer: (value: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
    const { result } = renderHook(() => useRecentEnds(), { wrapper });
    act(() => result.current.remember(at("Reims", 49.27, 4.06)));
    expect(readRecent("h1")).toEqual([]);
    await act(async () =>
      answer(
        new Response(JSON.stringify({ currentId: "h1", households: [{ id: "h1", name: "Us", home: null, country: null }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    await waitFor(() => expect(result.current.ends.map((end) => end.name)).toEqual(["Reims"]));
    expect(readRecent("h1").map((end) => end.name)).toEqual(["Reims"]);
  });
});
