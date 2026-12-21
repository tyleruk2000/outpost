import { encodeBits, type Viewshed } from "@outpost/shared";
import { expect, it, vi } from "vitest";
import { createRelayPlanner, relayQuery } from "../src/modules/maps/relay.ts";
import type { SightRanger } from "../src/modules/maps/sight-range.ts";

it("uses radio reach at both ends even where line of sight is blocked", async () => {
  const a = { lat: 53, lon: -4 };
  const range = {
    at: a,
    bearingCount: 4,
    maxMeters: 1000,
    bands: [{ stepMeters: 1000, toMeters: 1000 }],
    coverage: "terrain",
    bearings: Array.from({ length: 4 }, (_, bearing) => ({ bearing: bearing * 90, furthestMeters: 0 })),
    seen: encodeBits(new Uint8Array(1)),
  };
  const shed = {
    range,
    distances: new Float64Array([1000]),
    heights: new Float32Array([100, 100, 100, 100]),
    bits: new Uint8Array(1),
    levels: new Uint8Array([1, 1, 1, 1]),
  } as unknown as Viewshed;
  const viewshed = vi.fn().mockResolvedValue(shed);
  const planner = createRelayPlanner({ viewshed } as unknown as SightRanger);
  const query = relayQuery.parse({ a: "53,-4", b: "53,-4", aHeight: 1.5, bHeight: 1.5, relay: 2, radio: "vhf", surroundings: "urban" });
  const plan = await planner(query);
  expect(viewshed).toHaveBeenCalledWith(a, 1.5, 2, { radio: "vhf", surroundings: "urban" });
  expect(plan.candidates.length).toBeGreaterThan(0);
  // A reach that says nothing of itself (as this stand-in's) gives the plan nothing to say; one that does is passed on.
  expect(plan.reach).toBeUndefined();
  viewshed.mockResolvedValue({ ...shed, range: { ...range, reach: { clutter: "hand", surroundings: "urban", places: 0.9 } } });
  expect((await planner(query)).reach).toEqual({ clutter: "hand", surroundings: "urban", places: 0.9 });
  viewshed.mockResolvedValue(shed);
  viewshed.mockResolvedValueOnce(shed).mockResolvedValueOnce({ ...shed, levels: new Uint8Array(4) });
  expect((await planner(query)).candidates).toEqual([]);
});
