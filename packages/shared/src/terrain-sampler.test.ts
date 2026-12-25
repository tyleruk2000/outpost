import { describe, expect, it } from "vitest";
import { createTileSampler, type HeightTile, type TerrainExtent, terrainCellMeters, zoomOrder } from "./terrain-sampler.ts";

/** The tiles at zoom z that touch a box. */
function touches(box: readonly [number, number, number, number], z: number, x: number, y: number): boolean {
  const scale = 2 ** z;
  const column = (lon: number) => Math.floor(((lon + 180) / 360) * scale);
  const row = (lat: number) =>
    Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * scale);
  return x >= column(box[0]) && x <= column(box[2]) && y >= row(box[3]) && y <= row(box[1]);
}

/** Flat ground, its height the zoom it was read from times ten, so that a reading says which zoom it came from. */
const tileAt = (z: number): HeightTile => ({ size: 4, heights: new Float32Array(16).fill(z * 10) });

describe("heights where terrain of different detail is held in different places", () => {
  // A: detailed terrain, to zoom 12. B: a large area kept with less, to zoom 8.
  const A = [0, 0, 1, 1] as const;
  const B = [10, 10, 11, 11] as const;
  const extent = (parts: boolean): TerrainExtent => ({
    minzoom: 0,
    maxzoom: 12,
    bounds: [0, 0, 11, 11],
    ...(parts
      ? {
          parts: [
            { bounds: A, maxzoom: 12 },
            { bounds: B, maxzoom: 8 },
          ],
        }
      : {}),
  });
  const sampler = (parts = true) =>
    createTileSampler({
      terrain: () => extent(parts),
      getTile: async (z, x, y) => ((z <= 12 && touches(A, z, x, y)) || (z <= 8 && touches(B, z, x, y)) ? tileAt(z) : null),
    });

  it("reads the coarser place from its own finest zoom, whatever finer terrain is held elsewhere", async () => {
    const { heights, cells } = await sampler().sampleWithCells([[10.5, 10.5]], 10);
    expect(heights).toEqual([80]);
    expect(cells[0]).toBeCloseTo(terrainCellMeters(8, 10.5, 4), 0);
  });

  it("still reads the detailed place in detail, and leaves the ground between them unknown", async () => {
    expect(await sampler().sample([[0.5, 0.5]], 10)).toEqual([120]);
    expect(await sampler().sample([[5, 5]], 10)).toEqual([null]);
  });
});

/**
 * Several sets of terrain, as a deployment holds them: each a box and the zooms it holds, and a source of tiles that
 * answers for a tile from the most detailed set that has it, as the server's archives do. Each tile's heights say which
 * set and zoom they came from (set × 1000 + zoom × 10), and every tile read is counted.
 */
function setsOf(sets: Array<{ bounds: readonly [number, number, number, number]; minzoom: number; maxzoom: number; holes?: string[] }>) {
  const reads: string[] = [];
  const finestFirst = sets.map((set, index) => ({ ...set, index })).sort((a, b) => b.maxzoom - a.maxzoom);
  const source = {
    terrain: (): TerrainExtent => ({
      minzoom: Math.min(...sets.map((set) => set.minzoom)),
      maxzoom: Math.max(...sets.map((set) => set.maxzoom)),
      bounds: [
        Math.min(...sets.map((set) => set.bounds[0])),
        Math.min(...sets.map((set) => set.bounds[1])),
        Math.max(...sets.map((set) => set.bounds[2])),
        Math.max(...sets.map((set) => set.bounds[3])),
      ],
      parts: sets.map(({ bounds, minzoom, maxzoom }) => ({ bounds, minzoom, maxzoom })),
    }),
    getTile: async (z: number, x: number, y: number): Promise<HeightTile | null> => {
      for (const set of finestFirst) {
        if (z < set.minzoom || z > set.maxzoom || !touches(set.bounds, z, x, y) || set.holes?.includes(`${z}/${x}/${y}`)) continue;
        reads.push(`${set.index + 1}@${z}`);
        return { size: 4, heights: new Float32Array(16).fill((set.index + 1) * 1000 + z * 10) };
      }
      return null;
    },
  };
  return { sampler: createTileSampler(source), reads };
}
/** Which set (1, 2, …) and zoom a height was read from, or null where none was. */
const from = (height: number | null) => (height === null ? null : `${Math.floor(height / 1000)}@${(height % 1000) / 10}`);
/** Spacings a range asks for in its bands, from 20 m to 200 m, and a point's 1 m. */
const SPACINGS = [1, 20, 100, 200, 500] as const;

describe("the zooms tried for a place", () => {
  it("start at the zoom nearest the detail asked for that the set holds, then its finer zooms, then a few coarser", () => {
    expect(zoomOrder([{ minzoom: 0, maxzoom: 12 }], 10)).toEqual([10, 11, 12, 9, 8]);
    expect(zoomOrder([{ minzoom: 0, maxzoom: 12 }], 15)).toEqual([12, 11, 10, 9]);
    // A set of one zoom is read at that zoom, whatever is asked for.
    expect(zoomOrder([{ minzoom: 12, maxzoom: 12 }], 9)).toEqual([12]);
    expect(zoomOrder([{ minzoom: 12, maxzoom: 12 }], 14)).toEqual([12]);
  });

  it("go through the sets that hold the place, the most detailed first", () => {
    // A country set of zoom 12 alone over a world set to zoom 8: the country first, then the world.
    expect(
      zoomOrder(
        [
          { minzoom: 0, maxzoom: 8 },
          { minzoom: 12, maxzoom: 12 },
        ],
        10,
      ),
    ).toEqual([12, 8, 7, 6]);
    expect(
      zoomOrder(
        [
          { minzoom: 0, maxzoom: 8 },
          { minzoom: 0, maxzoom: 12 },
        ],
        10,
      ),
    ).toEqual([10, 11, 12, 9, 8, 7, 6]);
  });
});

describe("heights where several sets of terrain are held", () => {
  const AREA = [-3.6, 56.8, -3.2, 57.2] as const;
  const ELSEWHERE = [-4.3, 52.9, -3.7, 53.1] as const;
  const WORLD = [-180, -85, 180, 85] as const;

  it("reads a set that holds one zoom alone at that zoom, whatever another set holds elsewhere (outpost-cpo8)", async () => {
    for (const other of [
      { bounds: ELSEWHERE, minzoom: 6, maxzoom: 12 },
      { bounds: ELSEWHERE, minzoom: 0, maxzoom: 14 },
      { bounds: ELSEWHERE, minzoom: 0, maxzoom: 8 },
    ]) {
      const { sampler } = setsOf([{ bounds: AREA, minzoom: 12, maxzoom: 12 }, other]);
      for (const spacing of SPACINGS)
        expect(from((await sampler.sample([[-3.4, 57]], spacing))[0]!), `${JSON.stringify(other)} at ${spacing} m`).toBe("1@12");
    }
  });

  it("gives a line the same heights with another set held elsewhere as with its own set alone", async () => {
    const line = Array.from({ length: 200 }, (_, index) => [-3.58 + index * 0.0019, 57] as const);
    const alone = setsOf([{ bounds: AREA, minzoom: 12, maxzoom: 12 }]).sampler;
    const both = setsOf([
      { bounds: AREA, minzoom: 12, maxzoom: 12 },
      { bounds: ELSEWHERE, minzoom: 6, maxzoom: 12 },
    ]).sampler;
    for (const spacing of SPACINGS) expect(await both.sample(line, spacing)).toEqual(await alone.sample(line, spacing));
  });

  it("with a world set and a finer country set over it, reads the country in its detail and the world beyond it", async () => {
    for (const country of [
      { bounds: AREA, minzoom: 0, maxzoom: 12 },
      { bounds: AREA, minzoom: 12, maxzoom: 12 },
      { bounds: AREA, minzoom: 9, maxzoom: 12 },
    ]) {
      const { sampler } = setsOf([{ bounds: WORLD, minzoom: 0, maxzoom: 8 }, country]);
      const label = `country ${country.minzoom} to ${country.maxzoom}`;
      // In the country, at the zoom asked for where it holds it, else its own nearest: never the world's coarser tiles.
      expect(from((await sampler.sample([[-3.4, 57]], 1))[0]!), label).toBe("2@12");
      expect(from((await sampler.sample([[-3.4, 57]], 100))[0]!), label).toBe(`2@${Math.max(country.minzoom, 10)}`);
      expect(from((await sampler.sample([[-3.4, 57]], 200))[0]!), label).toBe(`2@${Math.max(country.minzoom, 9)}`);
      // Just outside it, and far away, at the world set's finest (just outside, the country's tile at zoom 8 covers it
      // too where the country holds that zoom, as an archive's edge tiles do: the same ground either way).
      expect(from((await sampler.sample([[-3.1, 57]], 100))[0]!), label).toMatch(/^[12]@8$/);
      expect(from((await sampler.sample([[10, 45]], 1))[0]!), label).toBe("1@8");
    }
  });

  it("where the country set lacks a tile inside its box, reads the world set there rather than nothing", async () => {
    // The country's zoom-12 tile under 57° N, 3.4° W is missing.
    const scale = 2 ** 12;
    const x = Math.floor(((-3.4 + 180) / 360) * scale);
    const y = Math.floor(((1 - Math.log(Math.tan((57 * Math.PI) / 180) + 1 / Math.cos((57 * Math.PI) / 180)) / Math.PI) / 2) * scale);
    const { sampler } = setsOf([
      { bounds: WORLD, minzoom: 0, maxzoom: 8 },
      { bounds: AREA, minzoom: 12, maxzoom: 12, holes: [`12/${x}/${y}`] },
    ]);
    expect(from((await sampler.sample([[-3.4, 57]], 100))[0]!)).toBe("1@8");
  });

  it("follows a line from one set into the next and on to ground no set covers, each part from its own set", async () => {
    // Two sets side by side, the west one coarser, and nothing east of the second.
    const WEST = [-4, 56.8, -3.6, 57.2] as const;
    const { sampler } = setsOf([
      { bounds: WEST, minzoom: 0, maxzoom: 10 },
      { bounds: AREA, minzoom: 12, maxzoom: 12 },
    ]);
    const line = [-3.9, -3.7, -3.5, -3.3, -3.0].map((lon) => [lon, 57] as const);
    // The west set at the zoom asked for (its finest for the finer spacings), the east set at its one zoom.
    for (const [spacing, west] of [
      [20, 10],
      [100, 10],
      [200, 9],
    ] as const) {
      const heights = (await sampler.sample(line, spacing)).map(from);
      expect(heights, `${spacing} m`).toEqual([`1@${west}`, `1@${west}`, "2@12", "2@12", null]);
    }
  });

  it("reads each tile once however many zooms are tried for the places on it", async () => {
    const { sampler, reads } = setsOf([
      { bounds: AREA, minzoom: 12, maxzoom: 12 },
      { bounds: ELSEWHERE, minzoom: 6, maxzoom: 12 },
    ]);
    const lons = Float64Array.from({ length: 2000 }, (_, index) => -3.5 + (index % 20) * 0.0005);
    const lats = Float64Array.from({ length: 2000 }, (_, index) => 57 + Math.floor(index / 20) * 0.0003);
    const { heights } = await sampler.sampleGrid(lons, lats, 200);
    expect(Array.from(heights, from).every((read) => read === "1@12")).toBe(true);
    expect(new Set(reads).size).toBe(1);
    expect(reads.length).toBeLessThanOrEqual(4);
  });
});
