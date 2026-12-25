/** Offline maps on Maps, for a view across the 180° meridian (outpost-chj7). */
import type { Bbox, InstalledRegion, MapOverview } from "@outpost/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { viewBoxes } from "@/lib/map/geo";
import { fakeServer, renderScreen } from "../../downloads/test-support";
import type { MapEngine } from "../map/engine";
import { addAreaLink, areaNameAt, OfflinePanel } from "./offline";

const region = (over: Partial<InstalledRegion>): InstalledRegion => ({
  id: "r1",
  regionId: null,
  name: "Fiji",
  tileType: "vector",
  bounds: [176, -21, 180, -12],
  minZoom: 0,
  maxZoom: 14,
  sizeBytes: 50_000_000,
  sourceBuild: null,
  installedAt: 1,
  locationId: "loc1",
  locationName: "Internal storage",
  available: true,
  status: "installed",
  ...over,
});

/** A map showing `bounds` as MapLibre gives them: not wrapped, so over Fiji the east edge is past 180. */
const engineShowing = (bounds: Bbox) =>
  ({ getBounds: () => bounds, getViewBoxes: () => viewBoxes(bounds), on: () => () => {}, setBox: () => {} }) as unknown as MapEngine;

function panel(bounds: Bbox, regions: InstalledRegion[]) {
  fakeServer({ "GET /api/downloads": { downloads: [] } });
  const overview = {
    data: { regions, places: [], counts: { markers: 0, tracks: 0, places: 0 } },
    isPending: false,
    isError: false,
  } as unknown as UseQueryResult<MapOverview>;
  renderScreen(
    <OfflinePanel overview={overview} engine={engineShowing(bounds)} intent={null} onIntentHandled={() => {}} onNeedMap={() => {}} />,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("Offline maps for a view across the 180° meridian", () => {
  it("lists the maps on both sides of it as covering the view", () => {
    panel([177, -19, 183, -16], [region({}), region({ id: "r2", name: "Tonga and Samoa", bounds: [-180, -22, -170, -12] })]);
    const covers = within(screen.getByRole("region", { name: "What covers this view" }));
    expect(covers.getByText("Fiji")).toBeInTheDocument();
    expect(covers.getByText("Tonga and Samoa")).toBeInTheDocument();
  });

  it("says why the view cannot be added as one area", () => {
    panel([177, -19, 183, -16], [region({})]);
    expect(screen.getByRole("button", { name: "Keep a map of this view" })).toBeDisabled();
    expect(screen.getByText(/Move the map off the 180° meridian to add the view/)).toBeInTheDocument();
    expect(screen.queryByText(/Zoom in to add the view/)).toBeNull();
  });

  it("still adds a view on one side of it", () => {
    panel([177, -19, 179.5, -16], [region({})]);
    expect(screen.getByRole("button", { name: "Keep a map of this view" })).toBeEnabled();
  });
});

describe("the name an area kept arrives with", () => {
  it("says where it is, so that two are told apart, rather than each This view", () => {
    expect(areaNameAt([-4.2, 52.8, -3.8, 53.1])).toBe("Area at 52.95° N, 4.00° W");
    expect(areaNameAt([150, -34, 151.4, -33.6])).toBe("Area at 33.80° S, 150.70° E");
    expect(addAreaLink([-4.2, 52.8, -3.8, 53.1])).toBe(
      `/maps/data?add=1&bbox=-4.2,52.8,-3.8,53.1&name=${encodeURIComponent("Area at 52.95° N, 4.00° W")}`,
    );
  });
});
