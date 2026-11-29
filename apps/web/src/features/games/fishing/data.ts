/**
 * The fish, the kinds of fishing and the tackle, as data: `data/species.json`, `data/methods.json`
 * and `data/tackle.json`, sourced as `data/SOURCES.md` says. The game never states a fact about a
 * fish that is not in the data; a field the data has as null is not shown.
 *
 * The data is loaded only when the game opens (a dynamic import, so it is a chunk of its own and
 * never in the app's first download), and checked against the schemas here. A test checks the
 * shipped files strictly; while playing, an entry that does not fit is left out rather than
 * breaking the game.
 */
import { useCallback, useEffect, useState } from "react";
import * as z from "zod/mini";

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

const text = z.string().check(z.minLength(1));
const positive = z.number().check(z.positive());
const range = z.object({ common: positive, max: positive }).check(z.refine((value) => value.common <= value.max, "common over max"));
const source = z.object({ name: text, id: z.optional(z.string()), url: z.optional(z.string()) });

export const speciesSchema = z.object({
  id: z.string().check(z.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)),
  name: text,
  scientific: text,
  family: text,
  group: text,
  water: z.array(z.enum(WATERS)).check(z.minLength(1)),
  habitats: z.array(z.enum(HABITATS)).check(z.minLength(1)),
  regions: z.array(z.enum(REGIONS)).check(z.minLength(1)),
  native: z.array(z.enum(REGIONS)),
  lengthCm: z.nullable(range),
  weightKg: z.nullable(range),
  depthM: z.nullable(
    z
      .object({ min: z.number().check(z.gte(0)), max: z.number().check(z.gte(0)) })
      .check(z.refine((value) => value.min <= value.max, "min over max")),
  ),
  diet: z.nullable(z.string()),
  methods: z.array(text),
  baits: z.array(text),
  status: z.nullable(z.enum(STATUSES)),
  about: text,
  sources: z.array(source).check(z.minLength(1)),
});

export const methodSchema = z.object({ id: text, name: text, about: text, sources: z.optional(z.array(source)) });
export const tackleSchema = z.object({ id: text, kind: text, name: text, about: text, sources: z.optional(z.array(source)) });

export type Species = z.infer<typeof speciesSchema>;
export type MethodInfo = z.infer<typeof methodSchema>;
export type TackleInfo = z.infer<typeof tackleSchema>;

export interface FishData {
  species: Species[];
  byId: Map<string, Species>;
  methods: Map<string, MethodInfo>;
  tackle: Map<string, TackleInfo>;
  /** Entries left out because they did not fit the schema. */
  dropped: number;
}

/** Each entry of a list that fits, and how many did not. A list that is not a list is empty. */
function fitting<T>(schema: z.ZodMiniType<T>, raw: unknown): { items: T[]; dropped: number } {
  if (!Array.isArray(raw)) return { items: [], dropped: 1 };
  const items: T[] = [];
  let dropped = 0;
  for (const entry of raw) {
    const parsed = schema.safeParse(entry);
    if (parsed.success) items.push(parsed.data);
    else dropped += 1;
  }
  return { items, dropped };
}

export function parseFishData(raw: { species: unknown; methods: unknown; tackle: unknown }): FishData {
  const species = fitting(speciesSchema, raw.species);
  const methods = fitting(methodSchema, raw.methods);
  const tackle = fitting(tackleSchema, raw.tackle);
  // One entry for each id: a repeat is left out, so the log has one line for each kind.
  const byId = new Map<string, Species>();
  let repeats = 0;
  for (const fish of species.items) {
    if (byId.has(fish.id)) repeats += 1;
    else byId.set(fish.id, fish);
  }
  return {
    species: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "en-GB")),
    byId,
    methods: new Map(methods.items.map((method) => [method.id, method])),
    tackle: new Map(tackle.items.map((item) => [item.id, item])),
    dropped: species.dropped + methods.dropped + tackle.dropped + repeats,
  };
}

let loading: Promise<FishData> | null = null;

/** The data, fetched once with the game. */
export function loadFishData(): Promise<FishData> {
  loading ??= Promise.all([import("./data/species.json"), import("./data/methods.json"), import("./data/tackle.json")])
    .then(([species, methods, tackle]) => parseFishData({ species: species.default, methods: methods.default, tackle: tackle.default }))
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
