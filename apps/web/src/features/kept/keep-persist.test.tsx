/**
 * The browser's answer to "keep what is stored for Outpost" is said in the section being kept from, beside the
 * progress and its Stop, not in a toast over them (outpost-sywc).
 */
import type { MapAreaSize, MapOverview, MapSources } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapEngine } from "@/features/maps/map/engine";
import { api } from "@/lib/api";
import { installFakeCaches } from "./fake-caches";
import { KeepAreaSection } from "./keep-controls";

vi.mock("./area", async (original) => ({
  ...(await original<typeof import("./area")>()),
  startArea: vi.fn(async () => ({ id: "a1" })),
}));

const sources = {
  hasTiles: true,
  hasTerrain: false,
  sources: { basemap: { minzoom: 0, maxzoom: 15, bounds: [-180, -85, 180, 85] } },
  attributions: [],
} as unknown as MapSources;
const overview = { regions: [], places: [], counts: { markers: 0, tracks: 0, places: 0 } } as unknown as MapOverview;
const size = { map: { tiles: 40, bytes: 80e3, minZoom: 0, maxZoom: 14 }, terrain: null, totalBytes: 80e3 } as unknown as MapAreaSize;
const engine = {
  getBounds: () => [-3.2, 54.3, -3.0, 54.7],
  getViewBoxes: () => [[-3.2, 54.3, -3.0, 54.7]],
  getClearBounds: () => [-3.2, 54.3, -3.0, 54.7],
  setBox: vi.fn(),
  fitBounds: vi.fn(),
} as unknown as MapEngine;

let restore: () => void;
let granted: boolean;
beforeEach(() => {
  restore = installFakeCaches().restore;
  granted = false;
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: { estimate: async () => ({ quota: 4e9, usage: 1e8 }), persisted: async () => false, persist: async () => granted },
  });
  vi.spyOn(api, "get").mockImplementation(async (path: string) => {
    if (path === "/api/maps/sources") return sources as never;
    if (path === "/api/maps/overview") return overview as never;
    if (path === "/api/maps/area-size") return size as never;
    throw new Error(`not expected: ${path}`);
  });
});
afterEach(() => {
  restore();
  vi.restoreAllMocks();
});

async function keepAnArea() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <KeepAreaSection engine={engine} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Measure the area in view" }));
  await userEvent.click(await screen.findByRole("button", { name: "Keep this area" }));
  return screen.getByRole("region", { name: /Map areas on this/ });
}

describe("the browser's answer about keeping what is stored", () => {
  it("is said in the section when it may clear it, with no toast over the progress", async () => {
    const shown = vi.spyOn(toast, "message");
    const plain = vi.spyOn(toast, "success");
    const section = await keepAnArea();
    expect(
      await within(section).findByText(/This browser did not agree to keep what is stored for Outpost when it is short of room/),
    ).toBeInTheDocument();
    expect(shown).not.toHaveBeenCalled();
    expect(plain).not.toHaveBeenCalled();
  });

  it("is said in the section when it agrees", async () => {
    granted = true;
    const plain = vi.spyOn(toast, "success");
    const section = await keepAnArea();
    expect(
      await within(section).findByText(/This browser will keep what is stored for Outpost when it is short of room/),
    ).toBeInTheDocument();
    expect(plain).not.toHaveBeenCalled();
  });
});
