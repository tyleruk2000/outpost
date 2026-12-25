/**
 * Heights and an aerial's range worked out on the phone from kept terrain, when the
 * server does not answer: the same sums as the server's, over the tiles a kept area holds.
 */
import { deflateSync } from "node:zlib";
import type { PointHeight, SightRange } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { FakeCacheStorage } from "@/features/kept/fake-caches";
import { HILL_WEBP, hillValue } from "./hill-webp.fixture";
import { answerFromKept, keptExtent } from "./kept-terrain";
import { handlingOf, KEPT_INDEX, keptCacheName } from "./rules";

const Z = 10;
const TX = 500;
const TY = 330;
const lonOf = (x: number) => (x / 2 ** Z) * 360 - 180;
const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z))) * 180) / Math.PI;
const tileBox: [number, number, number, number] = [lonOf(TX), latOf(TY + 1), lonOf(TX + 1), latOf(TY)];

const bytes = Uint8Array.from(atob(HILL_WEBP), (char) => char.charCodeAt(0));

async function keptArea(storage: FakeCacheStorage) {
  const record = {
    kind: "area",
    id: "a1",
    bbox: tileBox,
    terrainMaxZoom: Z,
    sources: { sources: { terrain: { minzoom: 0, maxzoom: 13, bounds: [-180, -85, 180, 85] } } },
  };
  await (await storage.open(KEPT_INDEX)).put("/__kept/area/a1", new Response(JSON.stringify(record)));
  await (await storage.open(keptCacheName("area", "a1"))).put(
    `/api/maps/terrain/${Z}/${TX}/${TY}.webp`,
    new Response(bytes, { headers: { "Content-Type": "image/webp" } }),
  );
}

const ask = async (storage: FakeCacheStorage, path: string) => {
  const response = await answerFromKept(new URL(path, "https://outpost.home"), storage as unknown as CacheStorage);
  return { status: response!.status, body: await response!.json(), by: response!.headers.get("X-Outpost-Worked-On") };
};

describe("heights out of reach, from kept terrain", () => {
  it("reads the height at a point from the kept tile, as the server reads it", async () => {
    const storage = new FakeCacheStorage();
    await keptArea(storage);
    // The centre of pixel (10, 20) of a 64-pixel tile.
    const lon = lonOf(TX + 10.5 / 64);
    const lat = latOf(TY + 20.5 / 64);
    const { body, by } = await ask(storage, `/api/maps/height?at=${lat},${lon}`);
    const height = body as PointHeight;
    expect(by).toBe("phone");
    expect(height.heightMeters).toBeCloseTo((hillValue(10, 20) & 0xffffff) / 256 - 32768, 0);
    expect(height.cellMeters).toBeGreaterThan(0);
  });

  it("says no height is known outside what is kept, and with nothing kept", async () => {
    const storage = new FakeCacheStorage();
    expect(((await ask(storage, "/api/maps/height?at=10,10")).body as PointHeight).heightMeters).toBeNull();
    await keptArea(storage);
    expect(((await ask(storage, "/api/maps/height?at=10,10")).body as PointHeight).heightMeters).toBeNull();
    expect((await ask(storage, "/api/maps/height?at=nowhere")).status).toBe(400);
  });

  it("works out an estimated range from the kept ground, unknown beyond it", async () => {
    const storage = new FakeCacheStorage();
    await keptArea(storage);
    const lat = latOf(TY + 0.5);
    const lon = lonOf(TX + 0.5);
    const range = (await ask(storage, `/api/maps/sight-range?at=${lat},${lon}&aerial=10&station=2`)).body as SightRange;
    expect(range.coverage).toBe("partial");
    expect(range.groundMeters).not.toBeNull();
    expect(range.bearings).toHaveLength(720);
    // One tile, a few tens of kilometres across, holds the ground near the aerial and nothing past its edge.
    expect(range.bearings.every((bearing) => bearing.unknownFromMeters !== null && bearing.unknownFromMeters < 60_000)).toBe(true);
    const none = (await ask(new FakeCacheStorage(), `/api/maps/sight-range?at=${lat},${lon}&aerial=10&station=2`)).body as SightRange;
    expect(none.coverage).toBe("none");
  });

  it("reads an area whose terrain was held at one zoom alone, alone or with another area kept elsewhere (outpost-cpo8)", async () => {
    // The area's kept tile is at zoom 12 only, as where the server held an import of zoom 12 alone, though its record
    // says terrain from zoom 0; the range's further bands ask for coarser tiles than that.
    const [x, y] = [TX * 4 + 1, TY * 4 + 1];
    const lon = lonOf((x + 0.5) / 4);
    const lat = latOf((y + 0.5) / 4);
    const path = `/api/maps/sight-range?at=${lat},${lon}&aerial=10&station=2`;
    const keep = async (storage: FakeCacheStorage) => {
      const record = {
        kind: "area",
        id: "a1",
        bbox: [lonOf(x / 4), latOf((y + 1) / 4), lonOf((x + 1) / 4), latOf(y / 4)],
        terrainMaxZoom: 12,
        sources: { sources: { terrain: { minzoom: 0, maxzoom: 12, bounds: [-180, -85, 180, 85] } } },
      };
      await (await storage.open(KEPT_INDEX)).put("/__kept/area/a1", new Response(JSON.stringify(record)));
      await (await storage.open(keptCacheName("area", "a1"))).put(
        `/api/maps/terrain/12/${x}/${y}.webp`,
        new Response(bytes, { headers: { "Content-Type": "image/webp" } }),
      );
    };
    const alone = new FakeCacheStorage();
    await keep(alone);
    const one = (await ask(alone, path)).body as SightRange;
    // The tile is about 7 km across: the ground is known out to its edge on every bearing, not only to 2 km.
    expect(Math.min(...one.bearings.map((bearing) => bearing.unknownFromMeters ?? 0))).toBeGreaterThan(2500);

    const both = new FakeCacheStorage();
    await keep(both);
    const other = {
      kind: "area",
      id: "a2",
      bbox: [10, 45, 10.1, 45.1],
      terrainMaxZoom: 10,
      sources: { sources: { terrain: { minzoom: 0, maxzoom: 12, bounds: [-180, -85, 180, 85] } } },
    };
    await (await both.open(KEPT_INDEX)).put("/__kept/area/a2", new Response(JSON.stringify(other)));
    const two = (await ask(both, path)).body as SightRange;
    expect(two.bearings).toEqual(one.bearings);
    expect(two.typicalMeters).toBe(one.typicalMeters);
  });

  it("works out a radio's reach as the server does, the line of sight the same, and refuses a radio it does not know", async () => {
    const storage = new FakeCacheStorage();
    await keptArea(storage);
    const lat = latOf(TY + 0.5);
    const lon = lonOf(TX + 0.5);
    const path = `/api/maps/sight-range?at=${lat},${lon}&aerial=10&station=2`;
    const plain = (await ask(storage, path)).body as SightRange;
    expect(plain).not.toHaveProperty("reach");
    const { reach, ...sight } = (await ask(storage, `${path}&radio=meshtastic`)).body as SightRange;
    expect(sight).toEqual(plain);
    expect(reach!.radio).toBe("meshtastic");
    expect(reach!.furthestMeters).toHaveLength(720);
    // The ground beyond the kept tile is not known, so the reach ends where the line of sight's knowledge does.
    plain.bearings.forEach((bearing, index) => {
      expect(reach!.furthestMeters[index]!).toBeLessThan(bearing.unknownFromMeters!);
    });
    const wrong = await ask(storage, `${path}&radio=wifi`);
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toMatch(/meshtastic/);
  });

  it("works out a handheld's reach into a repeater, as the server does, and refuses a far end it does not know", async () => {
    const storage = new FakeCacheStorage();
    await keptArea(storage);
    const path = `/api/maps/sight-range?at=${latOf(TY + 0.5)},${lonOf(TX + 0.5)}&aerial=15&station=1.5&radio=vhf`;
    const handheld = (await ask(storage, path)).body as SightRange;
    const { reach, ...sight } = (await ask(storage, `${path}&far=repeater`)).body as SightRange;
    const { reach: between, ...handheldSight } = handheld;
    expect(sight).toEqual(handheldSight);
    expect(between).not.toHaveProperty("far");
    expect(reach!.far).toBe("repeater");
    for (const [index, meters] of reach!.furthestMeters.entries()) expect(meters).toBeGreaterThanOrEqual(between!.furthestMeters[index]!);
    const wrong = await ask(storage, `${path}&far=tower`);
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toMatch(/repeater/);
  });

  it("holds no map to read the surroundings from, and says so; ones chosen by hand are worked out as the server does", async () => {
    const storage = new FakeCacheStorage();
    await keptArea(storage);
    const path = `/api/maps/sight-range?at=${latOf(TY + 0.5)},${lonOf(TX + 0.5)}&aerial=15&station=1.5&radio=vhf`;
    const open = (await ask(storage, path)).body as SightRange;
    // With none chosen the server would read its map; here it is open ground, and the answer says none was known.
    expect(open.reach!.clutter).toBe("none");
    expect(open.reach!.places).toBe(0.9);
    const said = (await ask(storage, `${path}&surroundings=open`)).body as SightRange;
    expect(said.reach).toEqual({ ...open.reach!, clutter: "hand", surroundings: "open", aerialIn: "open" });
    const town = (await ask(storage, `${path}&surroundings=urban`)).body as SightRange;
    expect([town.reach!.clutter, town.reach!.surroundings]).toEqual(["hand", "urban"]);
    for (const [index, meters] of town.reach!.furthestMeters.entries())
      expect(meters).toBeLessThanOrEqual(open.reach!.furthestMeters[index]!);
    expect(town.reach!.typicalMeters!).toBeLessThan(open.reach!.typicalMeters!);
    const wrong = await ask(storage, `${path}&surroundings=forest`);
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toMatch(/suburban/);
  });

  it("reads a kept tile from a PNG terrain archive as the server does, not only WebP (outpost-pyb1)", async () => {
    // A 64-pixel Terrarium PNG, 8-bit RGB, each row filtered differently, every pixel 900 m: as a PNG terrain archive serves it.
    const size = 64;
    const value = (900 + 32768) * 256;
    const rgb = [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
    const raw = new Uint8Array((size * 3 + 1) * size);
    for (let y = 0; y < size; y += 1) {
      // Filter 0 (none) on even rows, 2 (up) on odd ones: the differences from the row above are all zero.
      raw[y * (size * 3 + 1)] = y % 2 === 0 ? 0 : 2;
      for (let x = 0; x < size; x += 1) for (let c = 0; c < 3; c += 1) raw[y * (size * 3 + 1) + 1 + x * 3 + c] = y % 2 === 0 ? rgb[c]! : 0;
    }
    const chunk = (kind: string, body: Uint8Array) => {
      const out = new Uint8Array(12 + body.length);
      new DataView(out.buffer).setUint32(0, body.length);
      out.set(new TextEncoder().encode(kind), 4);
      out.set(body, 8);
      return out; // The reader does not check the CRC, as the server's does not.
    };
    const header = new Uint8Array(13);
    new DataView(header.buffer).setUint32(0, size);
    new DataView(header.buffer).setUint32(4, size);
    header.set([8, 2, 0, 0, 0], 8);
    const png = new Uint8Array([
      ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      ...chunk("IHDR", header),
      ...chunk("IDAT", new Uint8Array(deflateSync(raw))),
      ...chunk("IEND", new Uint8Array()),
    ]);
    const storage = new FakeCacheStorage();
    await keptArea(storage);
    await (await storage.open(keptCacheName("area", "a1"))).put(
      `/api/maps/terrain/${Z}/${TX}/${TY}.webp`,
      new Response(png, { headers: { "Content-Type": "image/png" } }),
    );
    const { body } = await ask(storage, `/api/maps/height?at=${latOf(TY + 20.5 / 64)},${lonOf(TX + 10.5 / 64)}`);
    expect((body as PointHeight).heightMeters).toBeCloseTo(900, 0);
  });

  it("takes the extent of the kept terrain from the areas kept with it", () => {
    const area = (bbox: [number, number, number, number], zoom: number) => ({
      kind: "area" as const,
      id: String(zoom),
      bbox,
      terrainMaxZoom: zoom,
      sources: { sources: { terrain: { minzoom: 2, maxzoom: 13, bounds: [-180, -85, 180, 85] as [number, number, number, number] } } },
    });
    // Each area with its own zooms, so that one kept with less detail is still read where another has more.
    expect(keptExtent([area([0, 0, 1, 1], 10), area([2, 2, 3, 3], 12)])).toEqual({
      minzoom: 2,
      maxzoom: 12,
      bounds: [0, 0, 3, 3],
      parts: [
        { bounds: [0, 0, 1, 1], minzoom: 2, maxzoom: 10 },
        { bounds: [2, 2, 3, 3], minzoom: 2, maxzoom: 12 },
      ],
    });
    expect(keptExtent([])).toBeNull();
  });

  it("asks the server first for heights and ranges, and answers from what is kept only when it does not", () => {
    const facts = (path: string) => ({ method: "GET", url: `https://outpost.home${path}`, mode: "cors", destination: "" });
    expect(handlingOf(facts("/api/maps/height?at=1,1"), "https://outpost.home", new Set())).toBe("worked");
    expect(handlingOf(facts("/api/maps/sight-range?at=1,1&aerial=1&station=1"), "https://outpost.home", new Set())).toBe("worked");
    expect(handlingOf(facts("/api/maps/relay"), "https://outpost.home", new Set())).toBe("none");
  });
});
