import { describe, expect, it } from "vitest";
import { z } from "zod";
import edibility from "../../../../../../../scripts/fishing-species/edibility.json";
import usdaSynonyms from "../../../../../../../scripts/fishing-species/usda-synonyms.json";
import food from "./food.json";
import methods from "./methods.json";
import sourcesText from "./SOURCES.md?raw";
import species from "./species.json";
import tackle from "./tackle.json";

// The shared data contract for the fishing game (species.json, methods.json, tackle.json).
const WATERS = ["fresh", "brackish", "salt"] as const;
const HABITATS = ["river", "stream", "lake", "pond", "estuary", "shore", "reef", "kelp", "open-sea", "deep", "ice"] as const;
const REGIONS = [
  "europe",
  "north-america",
  "south-america",
  "africa",
  "asia",
  "oceania",
  "arctic",
  "atlantic",
  "pacific",
  "indian",
  "southern",
  "mediterranean",
] as const;
const METHODS = ["fly", "float", "ledger", "spinning", "lure", "shore", "boat", "trolling", "ice", "handline"] as const;
const SOURCED_FIELDS = ["family", "status", "lengthCm.max", "lengthCm.common", "weightKg.max", "weightKg.common", "depthM"] as const;
const STATUSES = ["LC", "NT", "VU", "EN", "CR", "DD"] as const;
const GROUPS = [
  "trout and salmon",
  "grayling and whitefish",
  "pike",
  "perch and zander",
  "carp and minnows",
  "catfish",
  "black bass and sunfish",
  "temperate bass",
  "Australian perch and cod",
  "cichlids",
  "characins",
  "arowana and bonytongues",
  "snakeheads",
  "gar and bowfin",
  "sturgeon",
  "eels",
  "herring and shad",
  "tarpon and bonefish",
  "cod and relatives",
  "flatfish",
  "sea bream",
  "groupers and sea perches",
  "snappers and emperors",
  "drums and croakers",
  "jacks and trevallies",
  "tuna and mackerel",
  "billfish",
  "sharks",
  "rays and skates",
  "wrasse",
  "mullet",
  "barracuda",
  "rockfish, gurnards and relatives",
  "other freshwater fish",
  "other sea fish",
] as const;

const unique = <T>(values: T[]) => new Set(values).size === values.length;
const list = <T extends z.ZodType>(item: T) => z.array(item).min(1).refine(unique, "has a repeated value");
const positive = z.number().positive().nullable();
const range = z
  .object({ common: positive, max: positive })
  .strict()
  .refine((value) => value.common !== null || value.max !== null, "has neither figure; use null")
  .refine((value) => value.common === null || value.max === null || value.common <= value.max, "common is above max")
  .nullable();
const sentences = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z0-9"'])/).filter(Boolean).length;

const Species = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    name: z.string().min(2),
    // Optional: other common names, only where a fish has one as accepted as the name that leads.
    alsoCalled: z.array(z.string().min(2)).min(1).refine(unique, "has a repeated value").optional(),
    scientific: z.string().regex(/^[A-Z][a-z]+ [a-z]+$/),
    family: z.string().regex(/^[A-Z][a-z]+idae$/),
    group: z.enum(GROUPS),
    water: list(z.enum(WATERS)),
    habitats: list(z.enum(HABITATS)),
    regions: list(z.enum(REGIONS)),
    native: z.array(z.enum(REGIONS)).refine(unique, "has a repeated value"),
    lengthCm: range,
    weightKg: range,
    depthM: z
      .object({ min: z.number().nonnegative().nullable(), max: z.number().positive() })
      .strict()
      .refine((value) => value.min === null || value.min <= value.max, "min is below max")
      .nullable(),
    diet: z.string().min(3),
    methods: list(z.enum(METHODS)),
    baits: list(z.string().min(2)),
    status: z.enum(STATUSES).nullable(),
    about: z.string().min(60).max(600),
    sources: z
      .array(
        z
          .object({
            name: z.string().min(2),
            id: z.string().min(1),
            url: z.string().url(),
            // Optional and additive: which fields this source supports, and the attribution it asks for.
            fields: z.array(z.enum(SOURCED_FIELDS)).optional(),
            credit: z.string().min(10).optional(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

const Item = z
  .object({
    id: z.string(),
    name: z.string(),
    what: z.string().min(10),
    when: z.string().min(10),
    // When and why it is really used, in a line or two that reads in under ten seconds.
    why: z.string().min(20).max(220),
    tip: z.string().min(10),
  })
  .strict();
const Tackle = z.object({
  categories: z
    .array(z.object({ id: z.string(), name: z.string(), about: z.string().min(10), items: z.array(Item).min(1) }).strict())
    .min(1),
});
const Methods = z
  .object({
    note: z.string().min(40),
    methods: z.array(
      z
        .object({
          id: z.enum(METHODS),
          name: z.string(),
          water: list(z.enum(WATERS)),
          what: z.string().min(20),
          when: z.string().min(20),
          why: z.string().min(20).max(220),
          tip: z.string().min(20),
          tackle: z.array(z.string()).min(1),
        })
        .strict(),
    ),
  })
  .strict();

const all = species as unknown[];
const parsed = z.array(Species).parse(all);
const tackleData = Tackle.parse(tackle);
const methodData = Methods.parse(methods);
const tackleIds = new Set(tackleData.categories.flatMap((category) => category.items.map((item) => item.id)));
const baitNames = new Set(
  tackleData.categories
    .filter((category) => ["baits", "lures", "flies"].includes(category.id))
    .flatMap((category) => category.items.map((item) => item.name)),
);

describe("species.json", () => {
  it("matches the data contract, field by field", () => {
    for (const each of all) {
      const result = Species.safeParse(each);
      if (!result.success) throw new Error(`${(each as { id?: string }).id}: ${result.error.message}`);
    }
  });

  it("has hundreds of species with unique ids and scientific names", () => {
    expect(parsed.length).toBeGreaterThanOrEqual(400);
    expect(unique(parsed.map((each) => each.id))).toBe(true);
    expect(unique(parsed.map((each) => each.scientific))).toBe(true);
  });

  it("gives another common name only to the three fish that have one, and leads with the cited source's", () => {
    // Decided on 20 December 2026: the name the fish's cited article leads with comes first (SOURCES.md).
    const named = parsed.filter((each) => each.alsoCalled).map((each) => [each.scientific, each.name, each.alsoCalled]);
    expect(named).toEqual([
      ["Sarda chiliensis", "Eastern Pacific bonito", ["Pacific bonito"]],
      ["Stenodus leucichthys", "Inconnu", ["sheefish"]],
      ["Seriola lalandi", "Yellowtail amberjack", ["yellowtail kingfish"]],
    ]);
    // Said once: the page gives the other name beside the first, so the about text does not repeat it word for word.
    for (const each of parsed) for (const other of each.alsoCalled ?? []) expect(each.about, each.id).not.toContain(`also called ${other}`);
  });

  it("makes each id the slug of the scientific name", () => {
    for (const each of parsed) expect(each.id).toBe(each.scientific.toLowerCase().replace(/ /g, "-"));
  });

  it("lists native regions only among the regions where the fish lives", () => {
    for (const each of parsed) {
      for (const place of each.native) expect(each.regions, each.id).toContain(place);
    }
  });

  it("names only baits, lures and flies that tackle.json explains", () => {
    for (const each of parsed) {
      for (const bait of each.baits) expect(baitNames.has(bait), `${each.id}: ${bait}`).toBe(true);
    }
  });

  it("writes every about as two to four sentences, without unsourced figures", () => {
    for (const each of parsed) {
      expect(each.about.trim(), each.id).not.toBe("");
      const count = sentences(each.about);
      expect(count, `${each.id}: ${each.about}`).toBeGreaterThanOrEqual(2);
      expect(count, `${each.id}: ${each.about}`).toBeLessThanOrEqual(4);
      expect(each.about, each.id).not.toMatch(/\d/);
    }
  });

  it("uses British spelling in the words people read", () => {
    const american = /\b(color|colored|favorite|gray|harbor|center|behavior|catalog)\b/i;
    for (const each of parsed) {
      expect(each.about, each.id).not.toMatch(american);
      expect(each.diet, each.id).not.toMatch(american);
    }
  });

  it("links every source to Wikidata, NOAA or the USGS", () => {
    const hosts = ["www.wikidata.org", "www.fisheries.noaa.gov", "nas.er.usgs.gov", "fishesofaustralia.net.au", "en.wikipedia.org"];
    for (const each of parsed) {
      expect(
        each.sources.some((source) => source.name === "Wikidata"),
        each.id,
      ).toBe(true);
      for (const source of each.sources) expect(hosts, each.id).toContain(new URL(source.url).host);
    }
  });

  it("keeps figures within what any fish here could reach", () => {
    for (const each of parsed) {
      if (each.lengthCm?.max) expect(each.lengthCm.max, each.id).toBeLessThan(700);
      if (each.weightKg?.max) expect(each.weightKg.max, each.id).toBeLessThan(1500);
      if (each.depthM) expect(each.depthM.max, each.id).toBeLessThan(4000);
    }
  });

  it("covers every region, habitat and method", () => {
    for (const place of REGIONS)
      expect(
        parsed.some((each) => each.regions.includes(place)),
        place,
      ).toBe(true);
    for (const habitat of HABITATS)
      expect(
        parsed.some((each) => each.habitats.includes(habitat)),
        habitat,
      ).toBe(true);
    for (const method of METHODS)
      expect(
        parsed.some((each) => each.methods.includes(method)),
        method,
      ).toBe(true);
  });
});

describe("provenance", () => {
  it("names a source for every figure, and every field a source claims is filled", () => {
    for (const each of parsed) {
      const claimed = each.sources.flatMap((source) => source.fields ?? []);
      expect(unique(claimed), `${each.id}: one field claimed by two sources`).toBe(true);
      const filled = {
        family: true,
        status: each.status !== null,
        "lengthCm.max": each.lengthCm?.max != null,
        "lengthCm.common": each.lengthCm?.common != null,
        "weightKg.max": each.weightKg?.max != null,
        "weightKg.common": each.weightKg?.common != null,
        depthM: each.depthM !== null,
      };
      for (const field of SOURCED_FIELDS.filter((name) => name !== "family")) {
        expect(claimed.includes(field), `${each.id}: ${field}`).toBe(filled[field]);
      }
    }
  });

  it("credits Fishes of Australia and marks Wikipedia figures as facts only", () => {
    for (const each of parsed) {
      for (const source of each.sources) {
        if (source.name === "Fishes of Australia") expect(source.credit, each.id).toMatch(/CC BY 3\.0 AU/);
        if (new URL(source.url).host === "en.wikipedia.org") {
          expect(source.name, each.id).toBe("Wikipedia (fact only)");
          expect(source.url, each.id).toMatch(/oldid=\d+/);
        }
      }
    }
  });
});

describe("methods.json and tackle.json", () => {
  it("explains every method once, and only tackle that exists", () => {
    expect(methodData.methods.map((method) => method.id).sort()).toEqual([...METHODS].sort());
    for (const method of methodData.methods) {
      for (const id of method.tackle) expect(tackleIds.has(id), `${method.id}: ${id}`).toBe(true);
    }
  });

  it("gives every tackle item a unique id", () => {
    const ids = tackleData.categories.flatMap((category) => category.items.map((item) => item.id));
    expect(unique(ids)).toBe(true);
  });

  it("mentions local rules, seasons and licences once", () => {
    const text = JSON.stringify(methods) + JSON.stringify(tackle);
    expect(text.match(/licences/g)?.length).toBe(1);
  });
});

const Food = z
  .object({
    source: z
      .object({
        name: z.literal("USDA FoodData Central"),
        dataset: z.string().min(10),
        fetched: z.string(),
        licence: z.string().min(10),
        url: z.string().url(),
      })
      .strict(),
    covered: z.number().int(),
    species: z.record(
      z.string(),
      z
        .object({
          food: z
            .object({
              kcal: z.number().int().min(20).max(400),
              fdcId: z.number().int().positive(),
              description: z.string().regex(/^(Fish|Crustaceans|Mollusks), .*\braw\b/),
              match: z.enum(["exact", "synonym", "shared"]),
              listedAs: z.string().min(5),
              /** For a synonym: whether USDA lists it under a former name (or rank, or spelling) or a misspelling. */
              synonym: z.enum(["former", "misspelling"]).nullable(),
            })
            .strict()
            .refine((value) => (value.match === "synonym") === (value.synonym !== null), "a synonym match says which kind")
            .nullable(),
          eat: z.enum(["yes", "seldom"]).nullable(),
          notes: z.array(z.enum(["ciguatera", "ciguatera-related", "mercury", "roe", "parasites"])),
        })
        .strict(),
    ),
  })
  .strict();

describe("food.json", () => {
  const foodData = Food.parse(food);
  const entries = Object.entries(foodData.species);

  it("has a line for every species, and a figure only with its USDA entry and how it was matched", () => {
    expect(entries.map(([id]) => id).sort()).toEqual(parsed.map((each) => each.id).sort());
    const withFigure = entries.filter(([, entry]) => entry.food !== null);
    expect(withFigure.length).toBe(foodData.covered);
    // About 55 of the 481 are in FoodData Central's SR Legacy by scientific name.
    expect(withFigure.length).toBeGreaterThan(40);
    for (const [id, entry] of withFigure) {
      const scientific = parsed.find((each) => each.id === id)!.scientific;
      // An exact match names the species, a shared entry names it among others; a synonym is checked in usda-synonyms.json.
      if (entry.food!.match === "exact") expect(entry.food!.listedAs.startsWith(scientific), id).toBe(true);
      if (entry.food!.match === "shared") expect(entry.food!.listedAs, id).toContain(scientific.split(" ")[1]!);
    }
  });

  const byName = (name: string) => {
    const found = parsed.find((each) => each.name === name);
    expect(found, name).toBeDefined();
    return foodData.species[found!.id]!;
  };

  it("says whether a fish is eaten apart from its conservation status, and keeps the kcal of a threatened fish", () => {
    // Commonly eaten, whatever their IUCN status.
    for (const name of [
      "Atlantic cod",
      "Haddock",
      "Bluefish",
      "Red snapper",
      "Gag",
      "Red grouper",
      "Winter flounder",
      "Weakfish",
      "Tautog",
      "Atlantic horse mackerel",
      "Striped catfish",
      "Mozambique tilapia",
      "Southern bluefin tuna",
      "Bigeye tuna",
      "Barramundi",
      "Nile perch",
      "John Dory",
      "Striped red mullet",
      "Ayu",
      "Mandarin fish",
      "King George whiting",
      "Hāpuku",
      "Blue cod",
      "West Australian dhufish",
      "Cobia",
      "Japanese sillago",
      "Pejerrey",
      "Garfish",
      "European smelt",
    ])
      expect(byName(name).eat, name).toBe("yes");
    expect(byName("Atlantic cod").food?.kcal).toBe(82);
    expect(byName("Tilefish").food?.kcal).toBe(96);
  });

  it("gives the safety notes to the fish they are for", () => {
    for (const name of ["Gag", "Red grouper", "Great barracuda", "Giant trevally"]) expect(byName(name).notes, name).toContain("ciguatera");
    for (const name of ["Atlantic bluefin tuna", "Pacific bluefin tuna", "Albacore", "Tilefish", "Bigeye tuna", "Swordfish", "Blue shark"])
      expect(byName(name).notes, name).toContain("mercury");
    for (const name of ["Pike", "Perch", "Walleye", "Common carp", "Atlantic salmon"])
      expect(byName(name).notes, name).toContain("parasites");
    expect(byName("Barbel").notes).toContain("roe");
    // A small sea bass is not a reef grouper.
    expect(byName("Black sea bass").notes).not.toContain("ciguatera");
    // Each named by a published paper (SOURCES.md [4] and [5]); the two roes have no source and so no note.
    for (const name of ["Dogtooth tuna", "Mediterranean moray"]) expect(byName(name).notes, name).toContain("ciguatera");
    for (const name of ["Snow trout", "Iberian barbel"]) expect(byName(name).notes, name).not.toContain("roe");
    expect(byName("Pacific herring").food?.match).toBe("synonym");
  });

  it("tells a former name from a misspelling of one", () => {
    for (const [name, entry] of Object.entries(usdaSynonyms.synonyms))
      expect((entry as { kind?: string }).kind, name).toMatch(/^(former|misspelling)$/);
    expect(byName("Rainbow trout").food?.synonym).toBe("former");
    expect(byName("Pacific herring").food?.synonym).toBe("former");
    expect(byName("King mackerel").food?.synonym).toBe("misspelling");
    expect(byName("Spot").food?.synonym).toBe("misspelling");
    expect(byName("Atlantic cod").food?.synonym).toBeNull();
  });

  /** The species an entry of a note's rule in edibility.json covers: a name, "@<group>", "@fresh", "genus:<Genus>" or "family:<Family>". */
  const coveredBy = (entry: string) => {
    if (entry === "@fresh") return parsed.filter((each) => each.water.includes("fresh"));
    if (entry.startsWith("@")) return parsed.filter((each) => each.group === entry.slice(1));
    if (entry.startsWith("genus:")) return parsed.filter((each) => each.scientific.split(" ")[0] === entry.slice(6));
    if (entry.startsWith("family:")) return parsed.filter((each) => each.family === entry.slice(7));
    return parsed.filter((each) => each.name === entry);
  };

  it("gives each safety note to every species its rule covers, by genus, family or group as well as by name", () => {
    for (const [note, entries] of Object.entries(edibility.notes))
      for (const entry of entries as string[]) {
        const covered = coveredBy(entry);
        expect(covered.length, `${note}: ${entry} covers no species`).toBeGreaterThan(0);
        for (const each of covered) expect(foodData.species[each.id]!.notes, `${note}: ${each.name} (${entry})`).toContain(note);
      }
  });

  it("gives each safety note to every genus, family and species its written rule in SOURCES.md names", () => {
    for (const note of ["ciguatera", "ciguatera-related", "mercury", "roe", "parasites"]) {
      const rule = sourcesText.split("\n").find((line) => line.startsWith(`- \`${note}\``));
      expect(rule, `SOURCES.md has no rule for ${note}`).toBeDefined();
      const names = [...rule!.matchAll(/\*([A-Z][a-z]+(?: [a-z]+)?)\*/g)].map(([, name]) => name!);
      // Every rule but the parasites one (by water and group, checked below) names its taxa in italics: a rule that
      // yields none has lost its names, or its italics, and would check nothing.
      if (note === "parasites") expect(names, note).toEqual([]);
      else expect(names.length, `${note}: the rule in SOURCES.md names no genus, family or species in italics`).toBeGreaterThan(0);
      for (const name of names) {
        const covered = name!.includes(" ")
          ? parsed.filter((each) => each.scientific === name)
          : name!.endsWith("idae")
            ? parsed.filter((each) => each.family === name)
            : parsed.filter((each) => each.scientific.split(" ")[0] === name);
        expect(covered.length, `${note}: ${name} is named in SOURCES.md but is not in the data`).toBeGreaterThan(0);
        for (const each of covered) expect(foodData.species[each.id]!.notes, `${note}: ${each.name} (${name})`).toContain(note);
      }
    }
  });

  it("gives the parasites note, by its written rule, to every fish of fresh water and every trout and salmon", () => {
    const rule = sourcesText.split("\n").find((line) => line.startsWith("- `parasites`"))!;
    expect(rule).toMatch(/every fish of fresh water and every fish of the group `trout and salmon`/);
    const covered = parsed.filter((each) => each.water.includes("fresh") || each.group === "trout and salmon");
    expect(covered.length).toBeGreaterThan(100);
    for (const each of covered) expect(foodData.species[each.id]!.notes, each.name).toContain("parasites");
    // And to nothing else: a sea fish of another group has no parasites note.
    for (const each of parsed.filter((one) => !covered.includes(one)))
      expect(foodData.species[each.id]!.notes, each.name).not.toContain("parasites");
  });

  it("says in edibility.json that only whether a fish is eaten is unsourced judgement, not the safety notes", () => {
    const about = edibility.about;
    expect(about).toMatch(/`eaten` is judgement from general knowledge, set conservatively and not sourced/);
    const notesSentence = about.split(/(?<=\.) /).find((sentence) => sentence.includes("safety notes"))!;
    expect(notesSentence).not.toMatch(/not sourced/);
    expect(notesSentence).toMatch(/SOURCES\.md/);
  });

  it("misses no grouper, amberjack, trevally or Spanish mackerel the ciguatera rule covers", () => {
    for (const name of [
      "Dusky grouper",
      "White grouper",
      "Narrow-barred Spanish mackerel",
      "King mackerel",
      "Yellowtail amberjack",
      "Greater amberjack",
      "Almaco jack",
      "Blue runner",
      "Rainbow runner",
      "Grey snapper",
    ])
      expect(byName(name).notes, name).toContain("ciguatera");
  });

  it("says apart the fish noted for ciguatera on this project's own judgement, which no authority read names", () => {
    const judged = ["Samsonfish", "Japanese amberjack", "Golden trevally", "Mutton snapper"];
    for (const name of judged) {
      expect(byName(name).notes, name).toContain("ciguatera-related");
      // Never both: the cited note says more than the sources do for these.
      expect(byName(name).notes, name).not.toContain("ciguatera");
    }
    const withNote = parsed.filter((each) => foodData.species[each.id]!.notes.includes("ciguatera-related")).map((each) => each.name);
    expect(withNote.sort()).toEqual([...judged].sort());
    const rule = sourcesText.split("\n").find((line) => line.startsWith("- `ciguatera-related`"))!;
    expect(rule).toMatch(/this project's own judgement/);
    expect(sourcesText.split("\n").find((line) => line.startsWith("- `ciguatera`"))).not.toMatch(/judgement/);
  });

  it("names in its judgement only species and groups that are in the data", () => {
    const names = new Set(parsed.map((each) => each.name));
    const groups = new Set<string>(parsed.map((each) => each.group));
    for (const name of Object.keys(edibility.species)) expect(names.has(name), name).toBe(true);
    for (const group of Object.keys(edibility.groups)) expect(groups.has(group), group).toBe(true);
    for (const [note, list] of Object.entries(edibility.notes))
      for (const entry of list as string[]) {
        if (entry === "@fresh") continue;
        if (entry.startsWith("genus:") || entry.startsWith("family:"))
          expect(coveredBy(entry).length, `${note}: ${entry}`).toBeGreaterThan(0);
        else if (entry.startsWith("@")) expect(groups.has(entry.slice(1)), `${note}: ${entry}`).toBe(true);
        else expect(names.has(entry), `${note}: ${entry}`).toBe(true);
      }
  });
});
