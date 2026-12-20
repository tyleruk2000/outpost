/**
 * The fish, the kinds of fishing and the tackle, as data: `data/species.json`, `data/methods.json`
 * and `data/tackle.json`, sourced as `data/SOURCES.md` says. The game never states a fact about a
 * fish that is not in the data; a figure the data has as null is not shown.
 *
 * The data is loaded only when the game opens (a dynamic import, so it is a chunk of its own and
 * never in the app's first download). The shipped files are checked strictly against the contract
 * in `data/species.test.ts`; while playing, a light reader here leaves out an entry it cannot use
 * rather than breaking the game.
 */
import { useCallback, useEffect, useState } from "react";

export const REGIONS = [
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
export const HABITATS = ["river", "stream", "lake", "pond", "estuary", "shore", "reef", "kelp", "open-sea", "deep", "ice"] as const;
export const WATERS = ["fresh", "brackish", "salt"] as const;
export const STATUSES = ["LC", "NT", "VU", "EN", "CR", "DD"] as const;

export type Region = (typeof REGIONS)[number];
export type Habitat = (typeof HABITATS)[number];
export type WaterKind = (typeof WATERS)[number];
export type Status = (typeof STATUSES)[number];

/** A usual and a most figure; either may be unknown. */
export interface Range {
  common: number | null;
  max: number | null;
}

export interface Source {
  name: string;
  id?: string;
  url?: string;
  /** The fields of the species this source supports: "lengthCm.max", "depthM" … */
  fields?: string[];
  /** Attribution its licence asks for, shown with it. */
  credit?: string;
}

/** The sources that give a field of a species ("lengthCm.max"), by name. */
export function sourcesOf(species: Species, field: string): string[] {
  const names = species.sources
    .filter((source) => source.fields?.some((each) => each === field || each.startsWith(`${field}.`)))
    .map((source) => source.name);
  return [...new Set(names)];
}

export interface Species {
  id: string;
  name: string;
  /** Other common names the fish goes by, shown as "Also called"; empty for most. */
  alsoCalled: string[];
  scientific: string;
  family: string;
  group: string;
  water: WaterKind[];
  habitats: Habitat[];
  regions: Region[];
  native: Region[];
  lengthCm: Range | null;
  weightKg: Range | null;
  depthM: { min: number | null; max: number } | null;
  diet: string | null;
  methods: string[];
  baits: string[];
  status: Status | null;
  about: string;
  sources: Source[];
}

export interface MethodInfo {
  id: string;
  name: string;
  what: string;
  when: string;
  /** When and why it is really used: the conditions that call for it. */
  why: string;
  tip: string;
  /** Ids of the tackle it uses. */
  tackle: string[];
}

export interface TackleItem {
  id: string;
  name: string;
  what: string;
  when: string;
  /** When and why it is really used. */
  why: string;
  tip: string;
  /** The category it is in: rods, lines, hooks, baits, lures, flies … */
  category: string;
}

/** A safety note on eating a fish: why it is not eaten, or eaten with care. */
/** A safety note on eating a fish. Conservation is not one: that is the fish's IUCN status, said on its own. */
/** `ciguatera-related` is this project's own judgement: no authority read names the fish, only its close relatives. */
export type FoodNote = "ciguatera" | "ciguatera-related" | "mercury" | "roe" | "parasites";
export const FOOD_NOTES: readonly FoodNote[] = ["ciguatera", "ciguatera-related", "mercury", "roe", "parasites"];

/**
 * A fish as food (`data/food.json`): kcal per 100 g of raw flesh from USDA FoodData Central where it lists the
 * species, matched by scientific name; and whether it is eaten, which is judgement (SOURCES.md).
 */
export interface FoodFacts {
  food: {
    kcal: number;
    fdcId: number;
    description: string;
    /** "exact": the same scientific name; "synonym": a former name or spelling; "shared": an entry for this species and others. */
    match: "exact" | "synonym" | "shared";
    /** The scientific name FoodData Central lists it under. */
    listedAs: string;
    /** For a synonym: whether that name is a former one (or rank, or spelling) or a misspelling; null otherwise. */
    synonym: "former" | "misspelling" | null;
  } | null;
  /** Whether it is commonly eaten; null where that is not sure, and then nothing is said. */
  eat: "yes" | "seldom" | null;
  notes: FoodNote[];
}

export interface FishData {
  species: Species[];
  byId: Map<string, Species>;
  methods: Map<string, MethodInfo>;
  /** A word on fishing rules, shown with the methods. */
  note: string;
  tackle: Map<string, TackleItem>;
  /** Tackle by its name in lower case: a species' baits are named as the tackle is. */
  tackleByName: Map<string, TackleItem>;
  categories: Array<{ id: string; name: string; about: string }>;
  /** Food facts by species id; a species with none has no entry. */
  food: Map<string, FoodFacts>;
  /** Where the kcal figures are from. */
  foodSource: { name: string; url: string; licence: string; dataset: string } | null;
  /** Entries left out because they could not be read. */
  dropped: number;
}

function readFood(raw: unknown): { food: Map<string, FoodFacts>; source: FishData["foodSource"] } {
  const food = new Map<string, FoodFacts>();
  if (!isObject(raw) || !isObject(raw.species)) return { food, source: null };
  const source =
    isObject(raw.source) && text(raw.source.name) && text(raw.source.url)
      ? {
          name: raw.source.name as string,
          url: raw.source.url as string,
          licence: text(raw.source.licence) ?? "",
          dataset: text(raw.source.dataset) ?? "",
        }
      : null;
  for (const [id, entry] of Object.entries(raw.species)) {
    if (!isObject(entry) || !(entry.eat === null || entry.eat === "yes" || entry.eat === "seldom")) continue;
    const notes = among(entry.notes, FOOD_NOTES);
    let facts: FoodFacts["food"] = null;
    const figure = entry.food;
    if (isObject(figure) && number(figure.kcal) !== null && number(figure.fdcId) !== null && text(figure.description) && source) {
      facts = {
        kcal: figure.kcal as number,
        fdcId: figure.fdcId as number,
        description: figure.description as string,
        match: figure.match === "synonym" || figure.match === "shared" ? figure.match : "exact",
        listedAs: text(figure.listedAs) ?? "",
        synonym:
          figure.match !== "synonym" ? null : figure.synonym === "misspelling" || figure.synonym === "former" ? figure.synonym : "former",
      };
    }
    food.set(id, { food: facts, eat: entry.eat as FoodFacts["eat"], notes });
  }
  return { food, source };
}

// ── A light reader ──

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
const number = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null);
const words = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((each): each is string => typeof each === "string" && each !== "") : [];
const among = <T extends string>(value: unknown, allowed: readonly T[]): T[] =>
  words(value).filter((each): each is T => allowed.includes(each as T));

function range(value: unknown): Range | null {
  if (!isObject(value)) return null;
  const common = number(value.common);
  const max = number(value.max);
  if (common === null && max === null) return null;
  // A usual figure above the most is not to be trusted: keep the most only.
  return common !== null && max !== null && common > max ? { common: null, max } : { common, max };
}

function readSpecies(raw: unknown): Species | null {
  if (!isObject(raw)) return null;
  const id = text(raw.id);
  const name = text(raw.name);
  const about = text(raw.about);
  if (!id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || !name || !about) return null;
  const water = among(raw.water, WATERS);
  const habitats = among(raw.habitats, HABITATS);
  const regions = among(raw.regions, REGIONS);
  if (water.length === 0 || habitats.length === 0 || regions.length === 0) return null;
  const depth = isObject(raw.depthM) ? raw.depthM : null;
  const depthMax = depth ? number(depth.max) : null;
  return {
    id,
    name,
    alsoCalled: words(raw.alsoCalled).filter((each) => each.trim() !== "" && each.toLowerCase() !== name.toLowerCase()),
    scientific: text(raw.scientific) ?? "",
    family: text(raw.family) ?? "",
    group: text(raw.group) ?? "other fish",
    water,
    habitats,
    regions,
    native: among(raw.native, REGIONS),
    lengthCm: range(raw.lengthCm),
    weightKg: range(raw.weightKg),
    depthM: depth && depthMax !== null ? { min: typeof depth.min === "number" && depth.min >= 0 ? depth.min : null, max: depthMax } : null,
    diet: text(raw.diet),
    methods: words(raw.methods),
    baits: words(raw.baits),
    status: STATUSES.includes(raw.status as Status) ? (raw.status as Status) : null,
    about,
    sources: (Array.isArray(raw.sources) ? raw.sources : []).flatMap((source) =>
      isObject(source) && text(source.name)
        ? [
            {
              name: source.name as string,
              id: text(source.id) ?? undefined,
              url: text(source.url) ?? undefined,
              fields: Array.isArray(source.fields) ? words(source.fields) : undefined,
              credit: text(source.credit) ?? undefined,
            },
          ]
        : [],
    ),
  };
}

export function parseFishData(raw: { species: unknown; methods: unknown; tackle: unknown; food?: unknown }): FishData {
  let dropped = 0;
  const byId = new Map<string, Species>();
  for (const entry of Array.isArray(raw.species) ? raw.species : []) {
    const species = readSpecies(entry);
    // One entry for each id: a repeat is left out, so the log has one line for each kind.
    if (!species || byId.has(species.id)) dropped += 1;
    else byId.set(species.id, species);
  }
  const methods = new Map<string, MethodInfo>();
  const methodList = isObject(raw.methods) && Array.isArray(raw.methods.methods) ? raw.methods.methods : [];
  for (const entry of methodList) {
    if (!isObject(entry) || !text(entry.id) || !text(entry.name)) {
      dropped += 1;
      continue;
    }
    methods.set(entry.id as string, {
      id: entry.id as string,
      name: entry.name as string,
      what: text(entry.what) ?? "",
      when: text(entry.when) ?? "",
      why: text(entry.why) ?? "",
      tip: text(entry.tip) ?? "",
      tackle: words(entry.tackle),
    });
  }
  const tackle = new Map<string, TackleItem>();
  const categories: FishData["categories"] = [];
  const categoryList = isObject(raw.tackle) && Array.isArray(raw.tackle.categories) ? raw.tackle.categories : [];
  for (const category of categoryList) {
    if (!isObject(category) || !text(category.id) || !Array.isArray(category.items)) {
      dropped += 1;
      continue;
    }
    categories.push({ id: category.id as string, name: text(category.name) ?? "", about: text(category.about) ?? "" });
    for (const item of category.items) {
      if (!isObject(item) || !text(item.id) || !text(item.name)) {
        dropped += 1;
        continue;
      }
      tackle.set(item.id as string, {
        id: item.id as string,
        name: item.name as string,
        what: text(item.what) ?? "",
        when: text(item.when) ?? "",
        why: text(item.why) ?? "",
        tip: text(item.tip) ?? "",
        category: category.id as string,
      });
    }
  }
  return {
    species: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "en-GB")),
    byId,
    methods,
    note: isObject(raw.methods) ? (text(raw.methods.note) ?? "") : "",
    tackle,
    tackleByName: new Map([...tackle.values()].map((item) => [item.name.toLowerCase(), item])),
    categories,
    ...(({ food, source }) => ({ food, foodSource: source }))(readFood(raw.food)),
    dropped,
  };
}

let loading: Promise<FishData> | null = null;

/** The data, fetched once with the game. */
export function loadFishData(): Promise<FishData> {
  loading ??= Promise.all([
    import("./data/species.json"),
    import("./data/methods.json"),
    import("./data/tackle.json"),
    import("./data/food.json"),
  ])
    .then(([species, methods, tackle, food]) =>
      parseFishData({ species: species.default, methods: methods.default, tackle: tackle.default, food: food.default }),
    )
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}

export function useFishData(): { data: FishData | null; error: unknown; retry: () => void } {
  const [data, setData] = useState<FishData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void attempt;
    loadFishData().then(
      (loaded) => live && setData(loaded),
      (failed: unknown) => live && setError(failed),
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  const retry = useCallback(() => {
    setError(null);
    setAttempt((count) => count + 1);
  }, []);
  return { data, error, retry };
}

// ── Words ──

export const STATUS_NAMES: Record<Status, string> = {
  LC: "Least concern",
  NT: "Near threatened",
  VU: "Vulnerable",
  EN: "Endangered",
  CR: "Critically endangered",
  DD: "Data deficient",
};

/** Whether the IUCN counts it as threatened (vulnerable, endangered or critically endangered). */
export const isThreatened = (status: Status | null): boolean => status === "VU" || status === "EN" || status === "CR";

export const REGION_NAMES: Record<Region, string> = {
  europe: "Europe",
  "north-america": "North America",
  "south-america": "South America",
  africa: "Africa",
  asia: "Asia",
  oceania: "Oceania",
  arctic: "the Arctic",
  atlantic: "the Atlantic",
  pacific: "the Pacific",
  indian: "the Indian Ocean",
  southern: "the Southern Ocean",
  mediterranean: "the Mediterranean",
};

export const HABITAT_NAMES: Record<Habitat, string> = {
  river: "rivers",
  stream: "streams",
  lake: "lakes",
  pond: "ponds",
  estuary: "estuaries",
  shore: "the shore",
  reef: "reefs",
  kelp: "kelp forests",
  "open-sea": "the open sea",
  deep: "deep water",
  ice: "lakes under ice",
};

export const WATER_NAMES: Record<WaterKind, string> = { fresh: "fresh water", brackish: "brackish water", salt: "the sea" };

/** A list in words: "a, b and c". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
