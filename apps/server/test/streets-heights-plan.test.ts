/**
 * What a walking and cycling build would make its heights from (streets/heights.ts `planHeights`), and the key that
 * says whether heights already made can be used again. Heights made from several terrain sets before each set was read
 * where its own box holds it (outpost-cpo8) could have gaps, so a plan over more than one set is keyed apart from any
 * made before then, and they are made again once (outpost-deh2: that marker had no test).
 */
import type { Bbox } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import type { AppContext } from "../src/core/context.ts";
import { planHeights } from "../src/modules/streets/heights.ts";

interface Region {
  id: string;
  name: string;
  tileType: "terrain" | "vector";
  status: "installed" | "downloading";
  available: boolean;
  bounds: Bbox;
  minZoom: number;
  maxZoom: number;
  installedAt: number;
  sizeBytes: number;
}

const region = (id: string, bounds: Bbox, maxZoom: number, extra: Partial<Region> = {}): Region => ({
  id,
  name: `${id} (terrain)`,
  tileType: "terrain",
  status: "installed",
  available: true,
  bounds,
  minZoom: 0,
  maxZoom,
  installedAt: 1_700_000_000_000,
  sizeBytes: 1_000_000,
  ...extra,
});

/** Just what `planHeights` reads of the server: the installed map regions and where each is kept. */
const contextWith = (regions: Region[]) =>
  ({
    services: {
      maps: { tiles: { regions: () => regions } },
      collections: { absolutePath: (id: string) => `/data/maps/${id}.pmtiles` },
    },
  }) as unknown as AppContext;

const SURREY: Bbox = [-0.6, 51.1, -0.1, 51.4];
const GREAT_BRITAIN = region("gb", [-8, 49.8, 2, 60.9], 12);
const WORLD = region("world", [-180, -85, 180, 85], 6);
const MARKER = "each archive where it holds";

describe("the heights a build would make", () => {
  it("are planned from the one terrain set that holds the area, keyed by its squares and the set, with no marker", () => {
    const plan = planHeights(contextWith([GREAT_BRITAIN]), [SURREY])!;
    expect(plan.terrain).toEqual(["gb (terrain)"]);
    expect(plan.archives.map((archive) => archive.path)).toEqual(["/data/maps/gb.pmtiles"]);
    expect(plan.cells.length).toBeGreaterThan(0);
    expect(plan.key).not.toContain(MARKER);
  });

  it("over more than one set, are keyed apart from heights made before each set was read where it holds", () => {
    const plan = planHeights(contextWith([WORLD, GREAT_BRITAIN]), [SURREY])!;
    // The most detailed first: the order the map reads them in.
    expect(plan.terrain).toEqual(["gb (terrain)", "world (terrain)"]);
    expect(JSON.parse(plan.key)).toContain(MARKER);
    // The same squares from one set alone are keyed otherwise, so heights made for one are not taken for the other.
    expect(plan.key).not.toBe(planHeights(contextWith([GREAT_BRITAIN]), [SURREY])!.key);
  });

  it("leave out a set that holds none of the area, and plan nothing where no installed set reaches it", () => {
    const elsewhere = region("alps", [5.9, 45.8, 10.5, 47.8], 12);
    const plan = planHeights(contextWith([GREAT_BRITAIN, elsewhere]), [SURREY])!;
    expect(plan.terrain).toEqual(["gb (terrain)"]);
    expect(plan.key).not.toContain(MARKER);
    expect(planHeights(contextWith([elsewhere]), [SURREY])).toBeNull();
    // Nor from one still downloading, or kept on a drive that is not there.
    expect(planHeights(contextWith([region("gb", GREAT_BRITAIN.bounds, 12, { status: "downloading" })]), [SURREY])).toBeNull();
    expect(planHeights(contextWith([region("gb", GREAT_BRITAIN.bounds, 12, { available: false })]), [SURREY])).toBeNull();
  });
});
