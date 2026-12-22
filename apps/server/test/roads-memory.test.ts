/**
 * A fresh answer to loadGraph() alone does not prove the previous graph was released.
 * V8 counts instances after a full collection. Mark the joined graph itself, without
 * keeping a reference in the test, so a cache in the router also fails the check.
 */
import fs from "node:fs";
import path from "node:path";
import { queryObjects } from "node:v8";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memorySource } from "../src/core/memory.ts";
import { franceNorth, greatBritain, LEATHERHEAD, REIMS } from "./fixtures/roads/channel-trip.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

describe("memory after planning a road route", () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createTestApp();
    const location = app.ctx.services.storage.getDefault();
    for (const [country, body] of [
      ["GB", greatBritain()],
      ["FR", franceNorth()],
    ] as const) {
      const relPath = `${country}.osm.pbf`;
      fs.writeFileSync(path.join(location.path, relPath), body);
      await app.ctx.services.roads.installFile({ locationId: location.id, relPath, name: country, country });
    }
    await app.ctx.jobs.whenIdle();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await app.close();
  });

  async function markJoinedGraph() {
    class Marker {}
    const roads = app.ctx.services.roads;
    const graph = await roads.loadGraph();
    expect(graph.networks).toHaveLength(2);
    Object.defineProperty(graph, Symbol(), { value: new Marker() });
    await roads.plan({ points: [LEATHERHEAD, REIMS] });
    return () => queryObjects(Marker, { format: "count" });
  }

  it.each([
    { condition: "with a cap", limit: 1024 ** 3, minutes: 5 },
    { condition: "without a cap", limit: null, minutes: 30 },
  ])("$condition releases the whole graph $minutes minutes after its last use", async ({ limit, minutes }) => {
    vi.spyOn(memorySource, "read").mockReturnValue({ free: 512 * 1024 ** 2, limit });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const marked = await markJoinedGraph();
    const untilAlmostIdle = minutes * 60_000 - 1;
    vi.advanceTimersByTime(untilAlmostIdle);
    await app.ctx.services.roads.plan({ points: [LEATHERHEAD, REIMS] });
    vi.advanceTimersByTime(untilAlmostIdle);
    expect(marked()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(marked()).toBe(0);
    expect((await app.ctx.services.roads.loadGraph()).networks).toHaveLength(2);
  });

  it("releases the joined graph as soon as either network goes, without another route", async () => {
    const marked = await markJoinedGraph();
    const roads = app.ctx.services.roads;
    expect(marked()).toBe(1);
    await roads.remove(roads.list().networks[0]!.id);
    expect(marked()).toBe(0);
    expect((await roads.loadGraph()).networks).toHaveLength(1);
  });
});
