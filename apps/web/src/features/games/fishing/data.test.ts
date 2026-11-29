/**
 * The fish data shipped with the game fits the schema, strictly: a bad entry fails here rather
 * than being left out in front of a player. The fixture used by the other tests fits it too. And
 * the game copes with data that does not fit, or ids that are gone.
 */
import { describe, expect, it } from "vitest";
import { methodSchema, parseFishData, speciesSchema, tackleSchema } from "./data";
import methods from "./data/methods.json";
import species from "./data/species.json";
import tackle from "./data/tackle.json";
import fixtureMethods from "./fixture/methods.json";
import fixtureSpecies from "./fixture/species.json";
import fixtureTackle from "./fixture/tackle.json";
import { METHOD_NAMES, RODS } from "./tackle";

function problems(schema: { safeParse: (value: unknown) => { success: boolean; error?: { issues: unknown[] } } }, list: unknown[]) {
  return list.flatMap((entry, index) => {
    const parsed = schema.safeParse(entry);
    const id = (entry as { id?: string }).id ?? `#${index}`;
    return parsed.success ? [] : [`${id}: ${JSON.stringify(parsed.error?.issues)}`];
  });
}

describe("the shipped fish data", () => {
  for (const [name, set] of [
    ["data", { species, methods, tackle }],
    ["fixture", { species: fixtureSpecies, methods: fixtureMethods, tackle: fixtureTackle }],
  ] as const) {
    it(`fits the schema in every entry (${name})`, () => {
      expect(problems(speciesSchema, set.species)).toEqual([]);
      expect(problems(methodSchema, set.methods)).toEqual([]);
      expect(problems(tackleSchema, set.tackle)).toEqual([]);
      const ids = set.species.map((each) => each.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const fish of set.species) {
        // Native somewhere it is found, and sourced.
        for (const region of fish.native) expect(fish.regions).toContain(region);
        expect(fish.sources.length).toBeGreaterThan(0);
      }
    });
  }

  it("explains every kind of fishing and every rod the game offers (data)", () => {
    const methodIds = new Set(methods.map((each) => each.id));
    for (const method of Object.keys(METHOD_NAMES)) expect(methodIds, method).toContain(method);
    const tackleIds = new Set(tackle.map((each) => each.id));
    for (const rod of RODS) expect(tackleIds, rod.id).toContain(rod.id);
    expect(tackleIds).toContain("line");
    expect(tackleIds).toContain("hook");
  });
});

describe("reading the data", () => {
  it("leaves out an entry that does not fit, and a repeated id, and counts them", () => {
    const good = fixtureSpecies[0]!;
    const data = parseFishData({
      species: [good, { ...good }, { ...good, id: "Bad Id" }, { ...good, id: "no-water", water: [] }, "rubbish"],
      methods: fixtureMethods,
      tackle: "not a list",
    });
    expect(data.species.map((each) => each.id)).toEqual([good.id]);
    expect(data.dropped).toBe(5);
    expect(data.tackle.size).toBe(0);
    expect(data.methods.get("float")?.about).toMatch(/\w/);
  });
});
