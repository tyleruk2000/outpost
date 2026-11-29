/**
 * The kinds of fishing and the tackle, as the game plays them, and from those which fish can
 * bite. A fish bites only where it lives (place.ts), and only if the data says it is taken by
 * the kind of fishing and the bait chosen, on a hook it can take into its mouth. Line strength
 * against the fish's weight decides how hard the fight is; a hook much too small for it can
 * pull free; a rod reaches so far and cushions so much.
 *
 * The rods, lines, hooks and baits are the data's own (`tackle.json`, with what each is and
 * when it is used); the numbers that make them play differently are the game's, here.
 *
 * Where the data gives no size for a fish, its fight comes from a size class for its group: a
 * value for the game's sums, never shown as a fact.
 */
import type { FishData, Range, Species } from "./data";
import { gramsForLength, MAX_ONLY_LENGTH, MAX_ONLY_WEIGHT, METHOD_RULES, type Setup } from "./engine";
import { type Kind, livesAt, type Place, placeRegions } from "./place";

export type MethodId = "float" | "ledger" | "fly" | "spinning" | "lure" | "shore" | "boat" | "trolling" | "ice" | "handline";

export const METHOD_NAMES: Record<MethodId, string> = {
  float: "Float fishing",
  ledger: "Ledgering",
  fly: "Fly fishing",
  spinning: "Spinning",
  lure: "Lure fishing",
  shore: "Shore fishing",
  boat: "Boat fishing",
  trolling: "Trolling",
  ice: "Ice fishing",
  handline: "Handlining",
};

/** How each kind of fishing plays, in a line: the game's twist on the one loop. */
export const METHOD_PLAY: Record<MethodId, string> = {
  float: "Watch the float: it trembles, then goes under. Strike then.",
  ledger: "The bait lies on the bottom with no float. Bites take longer, and are felt as knocks on the rod tip.",
  fly: "Time the cast into the marked band or the line lands in a heap. The fly drifts for a few seconds; strike quickly when a fish rises.",
  spinning: "Hold to wind the lure back at a steady pace, neither too fast nor too slow. A fish hits a moving lure and hooks itself.",
  lure: "Hold to wind the lure back at a steady pace, neither too fast nor too slow. A fish hits a moving lure and hooks itself.",
  shore: "A long cast from the beach or the rocks, with the bait on the bottom. Watch the rod tip.",
  boat: "From a boat the bait goes straight down: no cast. Watch the rod tip.",
  trolling: "The lures are towed behind the boat at the depth of the spot chosen. When a rod bends over, take it.",
  ice: "The bait goes down through a hole in the ice. Bites are quick: watch the tip.",
  handline: "The line is let down by hand, with no rod to soften a fish's pull. Watch the line.",
};

export const METHODS_FOR_KIND: Record<Kind, MethodId[]> = {
  lake: ["float", "ledger", "fly", "spinning", "lure", "boat", "trolling"],
  pond: ["float", "ledger", "lure"],
  river: ["float", "ledger", "fly", "spinning", "lure"],
  stream: ["fly", "float", "spinning"],
  ice: ["ice", "handline"],
  estuary: ["shore", "float", "ledger", "spinning", "lure", "fly"],
  shore: ["shore", "float", "spinning", "lure"],
  // A reef is fished from a boat over it, or from the rocks beside it with bait on the bottom.
  reef: ["boat", "shore", "ledger", "spinning", "lure", "fly"],
  kelp: ["shore", "float", "spinning", "lure"],
  "open-sea": ["trolling", "boat", "lure"],
  deep: ["boat", "handline"],
};

export type BaitKind = "fly" | "lure" | "natural";
const FLY = /\b(fly|flies|nymph|streamer)\b/i;
const LURE = /\b(spinner|spoon|plug|soft plastic|jig|lure|feathers?|spinnerbait)\b/i;

/** Whether a bait is a fly, an artificial lure, or something natural: by its category in the tackle, or else by its name. */
export function baitKind(data: FishData | null, bait: string): BaitKind {
  const category = data?.tackleByName.get(bait.trim().toLowerCase())?.category;
  if (category === "flies") return "fly";
  if (category === "lures") return "lure";
  if (category === "baits") return "natural";
  if (FLY.test(bait)) return "fly";
  if (LURE.test(bait)) return "lure";
  return "natural";
}

const METHOD_BAITS: Record<MethodId, BaitKind[]> = {
  float: ["natural"],
  ledger: ["natural"],
  shore: ["natural", "lure"],
  fly: ["fly"],
  spinning: ["lure"],
  lure: ["lure"],
  boat: ["natural", "lure"],
  trolling: ["lure", "natural"],
  ice: ["lure", "natural"],
  handline: ["natural", "lure"],
};

export interface Rod {
  /** Its id in the tackle data. */
  id: string;
  methods: MethodId[];
  /** The furthest spot it reaches: 0 near, 1 middle, 2 far. */
  reach: 0 | 1 | 2;
  /** Over 1 the rod's give lets tension climb more slowly; under 1, a stiff rod passes it on faster. */
  cushion: number;
  /** How quickly it brings a fish in, against the usual. */
  lift: number;
}

export const RODS: Rod[] = [
  { id: "float-rod", methods: ["float"], reach: 1, cushion: 1.2, lift: 0.85 },
  { id: "pole", methods: ["float"], reach: 0, cushion: 1.3, lift: 0.8 },
  { id: "ledger-rod", methods: ["ledger", "float"], reach: 2, cushion: 1.05, lift: 1 },
  { id: "carp-rod", methods: ["ledger", "float"], reach: 2, cushion: 0.95, lift: 1.2 },
  { id: "spinning-rod", methods: ["spinning", "lure", "shore", "float"], reach: 2, cushion: 1, lift: 1 },
  { id: "casting-rod", methods: ["lure", "spinning"], reach: 2, cushion: 0.9, lift: 1.2 },
  { id: "fly-rod", methods: ["fly"], reach: 2, cushion: 1.15, lift: 0.9 },
  { id: "beach-rod", methods: ["shore"], reach: 2, cushion: 0.85, lift: 1.3 },
  { id: "boat-rod", methods: ["boat", "trolling"], reach: 2, cushion: 0.85, lift: 1.4 },
  { id: "big-game-rod", methods: ["trolling", "boat"], reach: 2, cushion: 0.8, lift: 1.6 },
  { id: "ice-rod", methods: ["ice"], reach: 2, cushion: 1.1, lift: 0.9 },
  { id: "handline", methods: ["handline", "ice"], reach: 2, cushion: 0.7, lift: 1.1 },
];
export const rodById = (id: string) => RODS.find((rod) => rod.id === id);
export const rodsFor = (method: MethodId) => RODS.filter((rod) => rod.methods.includes(method));

/**
 * The lines, with the breaking strain the game gives each. Most are the tackle data's own; the two
 * big-game line classes are named here and explained by the data's very heavy line (`about`).
 */
export const LINES: Array<{ id: string; kg: number; methods?: MethodId[]; name?: string; about?: string }> = [
  { id: "line-very-light", kg: 0.8 },
  { id: "line-light", kg: 2 },
  { id: "line-medium", kg: 5 },
  { id: "line-heavy", kg: 11 },
  { id: "line-very-heavy", kg: 25 },
  { id: "line-class-37", kg: 37, methods: ["boat", "trolling"], name: "Big-game line, 37 kg class (80 lb)", about: "line-very-heavy" },
  { id: "line-class-60", kg: 60, methods: ["boat", "trolling"], name: "Big-game line, 60 kg class (130 lb)", about: "line-very-heavy" },
  { id: "fly-line", kg: 3, methods: ["fly"] },
];
export const linesFor = (method: MethodId) =>
  LINES.filter((line) =>
    method === "fly" ? line.methods?.includes("fly") || (!line.methods && line.kg <= 5) : !line.methods || line.methods.includes(method),
  );
export const lineKgOf = (id: string) => LINES.find((line) => line.id === id)?.kg ?? 2;

/** The hooks, smallest first, by their ids in the tackle data. */
export const HOOKS = ["hook-tiny", "hook-small", "hook-medium", "hook-large", "hook-big-game"];
/** The fish's usual length in centimetres up to which each hook is the right one. */
const HOOK_FOR_LENGTH = [12, 30, 60, 120];

/** The hook (an index into HOOKS) that suits a fish of this usual length. */
export function hookFor(lengthCm: number): number {
  const index = HOOK_FOR_LENGTH.findIndex((most) => lengthCm <= most);
  return index === -1 ? HOOKS.length - 1 : index;
}

export interface Rig {
  method: MethodId;
  rod: string;
  line: string;
  /** An index into HOOKS. */
  hook: number;
  bait: string;
}

/**
 * A size class for each group, in grams: what a fish of the group might usually weigh, for the
 * game's sums when the data gives no size for it. Never shown.
 */
const GROUP_GRAMS: Record<string, number> = {
  "trout and salmon": 1500,
  "grayling and whitefish": 600,
  pike: 4000,
  "perch and zander": 800,
  "carp and minnows": 800,
  catfish: 3000,
  "black bass and sunfish": 700,
  "temperate bass": 2000,
  "Australian perch and cod": 3000,
  cichlids: 600,
  characins: 800,
  "arowana and bonytongues": 3000,
  snakeheads: 2000,
  "gar and bowfin": 3000,
  sturgeon: 15000,
  eels: 1000,
  "herring and shad": 500,
  "tarpon and bonefish": 6000,
  "cod and relatives": 3000,
  flatfish: 1500,
  "sea bream": 1000,
  "groupers and sea perches": 5000,
  "snappers and emperors": 2500,
  "drums and croakers": 2000,
  "jacks and trevallies": 5000,
  "tuna and mackerel": 8000,
  billfish: 40000,
  sharks: 20000,
  "rays and skates": 8000,
  wrasse: 800,
  mullet: 1500,
  barracuda: 5000,
  "rockfish, gurnards and relatives": 1000,
  "other freshwater fish": 800,
  "other sea fish": 1500,
};

/** The usual of a range, or a share of the most where only that is known. */
const usualOf = (range: Range | null, share: number): number | null =>
  range ? (range.common ?? (range.max !== null ? range.max * share : null)) : null;

/** A fish's usual mass in grams, for the game's sums only: from the data where it has a size, else its group's class. */
export function usualGrams(species: Species): number {
  const kg = usualOf(species.weightKg, MAX_ONLY_WEIGHT);
  if (kg !== null) return kg * 1000;
  const cm = usualOf(species.lengthCm, MAX_ONLY_LENGTH);
  if (cm !== null) return gramsForLength(cm);
  return GROUP_GRAMS[species.group] ?? 1000;
}

/** A fish's usual length for choosing its hook, from the data or from its usual mass. */
function usualLength(species: Species): number {
  return usualOf(species.lengthCm, MAX_ONLY_LENGTH) ?? Math.cbrt(usualGrams(species) / 0.008);
}

const sameBait = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The fish that live at a place. */
export function presentAt(data: FishData, place: Place): Species[] {
  return data.species.filter((species) => livesAt(species, place));
}

/** The baits, lures or flies for a kind of fishing, the ones the most fish here take first. */
export function baitsFor(data: FishData, place: Place, method: MethodId): Array<{ bait: string; here: number }> {
  const kinds = METHOD_BAITS[method];
  const counts = new Map<string, { bait: string; here: number }>();
  for (const species of data.species) {
    if (!species.methods.includes(method)) continue;
    for (const bait of species.baits) {
      if (!kinds.includes(baitKind(data, bait))) continue;
      const key = bait.trim().toLowerCase();
      if (!counts.has(key)) counts.set(key, { bait: bait.trim(), here: 0 });
    }
  }
  for (const species of presentAt(data, place).filter((each) => each.methods.includes(method)))
    for (const bait of new Set(species.baits.map((each) => each.trim().toLowerCase()))) {
      const entry = counts.get(bait);
      if (entry) entry.here += 1;
    }
  return [...counts.values()].sort((a, b) => b.here - a.here || a.bait.localeCompare(b.bait, "en-GB"));
}

/** A sensible rig for a kind of fishing at a place: the data's rod for it, the bait most fish here take, a hook and a line for them. */
export function defaultRig(data: FishData, place: Place, method: MethodId): Rig {
  const named = data.methods.get(method)?.tackle ?? [];
  const rods = rodsFor(method);
  const rod = rods.find((each) => named.includes(each.id)) ?? rods[0]!;
  const bait = baitsFor(data, place, method)[0]?.bait ?? "";
  const takers = presentAt(data, place).filter(
    (species) => species.methods.includes(method) && species.baits.some((each) => sameBait(each, bait)),
  );
  const middle = (items: number[], fallback: number) => items.sort((a, b) => a - b)[Math.floor(items.length / 2)] ?? fallback;
  const hook = hookFor(middle(takers.map(usualLength), 30));
  // A line about three times the weight of the usual fish here, so most are fair to land.
  const want = (middle(takers.map(usualGrams), 1000) / 1000) * 3;
  const lines = linesFor(method);
  const line =
    method === "fly" ? lines.find((each) => each.id === "fly-line")! : (lines.find((each) => each.kg >= want) ?? lines[lines.length - 1]!);
  return { method, rod: rod.id, line: line.id, hook, bait };
}

/** The kind of fishing to start with at a place: the first of its kinds on which, with the starting rig, something bites. */
export function startingMethod(data: FishData, place: Place, wanted?: MethodId): MethodId {
  const methods = METHODS_FOR_KIND[place.kind];
  if (wanted && methods.includes(wanted)) return wanted;
  return methods.find((method) => poolFor(data, place, 1, defaultRig(data, place, method)).pool.length > 0) ?? methods[0]!;
}

export interface PoolEntry {
  id: string;
  /** How often it bites, against the others. */
  chance: number;
  /** The data's sizes, to draw a catch's size from; null where the data has none. */
  lengthCm: Range | null;
  weightKg: Range | null;
  /** A usual mass for the game's sums, from the data or the group's class. */
  usualG: number;
  /** The hook is much too small for it, and may pull free. */
  smallHook: boolean;
}

/** Why no fish can bite, or null when some can. */
export type Nothing = "none-here" | "method" | "bait" | "hook";

/** The fish that can bite at a spot with a rig, and how often each, or why none can. */
export function poolFor(data: FishData, place: Place, spot: number, rig: Rig): { pool: PoolEntry[]; nothing: Nothing | null } {
  const present = presentAt(data, place);
  if (present.length === 0) return { pool: [], nothing: "none-here" };
  const byMethod = present.filter((species) => species.methods.includes(rig.method));
  if (byMethod.length === 0) return { pool: [], nothing: "method" };
  // A fly on a float, or a worm wound in as a lure, is not how either is fished.
  if (!METHOD_BAITS[rig.method].includes(baitKind(data, rig.bait))) return { pool: [], nothing: "bait" };
  const byBait = byMethod.filter((species) => species.baits.some((each) => sameBait(each, rig.bait)));
  if (byBait.length === 0) return { pool: [], nothing: "bait" };
  const depth = place.spots[spot]?.depthM ?? 2;
  const regions = placeRegions(place);
  const lineKg = lineKgOf(rig.line);
  const pool: PoolEntry[] = [];
  for (const species of byBait) {
    const ideal = hookFor(usualLength(species));
    // A hook more than one size too big will not go into its mouth.
    if (rig.hook > ideal + 1) continue;
    const grams = usualGrams(species);
    // Bigger fish are fewer; a fish away from its home waters fewer still; out of its depth, rarely.
    let chance = 1 / Math.log10(Math.max(10, grams)) ** 1.6;
    if (!species.native.some((region) => regions.includes(region))) chance *= 0.6;
    const { depthM } = species;
    if (depthM && (depth > depthM.max || (depthM.min !== null && depth < depthM.min))) chance *= 0.15;
    // A line far heavier than the fish puts a small fish off.
    if (lineKg * 1000 > grams * 30) chance *= 0.5;
    pool.push({
      id: species.id,
      chance,
      lengthCm: species.lengthCm,
      weightKg: species.weightKg,
      usualG: grams,
      smallHook: rig.hook < ideal - 1,
    });
  }
  return pool.length === 0 ? { pool, nothing: "hook" } : { pool, nothing: null };
}

export const NOTHING_WORDS: Record<Nothing, string> = {
  "none-here": "No fish in the list live in a place like this. Try another place.",
  method: "Nothing here is taken by this kind of fishing. Try another.",
  bait: "Nothing here takes this bait with this kind of fishing. Try another bait.",
  hook: "This hook is too big for the fish here that take this bait. Try a smaller hook.",
};

/** What a round needs of a place and a rig: the fish that can bite at each spot, how far out each is, and the rod. */
export function setupFor(data: FishData, place: Place, rig: Rig): { setup: Setup; nothing: Array<Nothing | null> } {
  const rod = rodById(rig.rod) ?? rodsFor(rig.method)[0]!;
  const pools = [0, 1, 2].map((spot) => poolFor(data, place, spot, rig));
  const rules = METHOD_RULES[rig.method];
  // Let down from a boat or through the ice, a fish comes up from the depth; trolled, from behind the boat.
  const metres = place.spots.map((spot, index) =>
    rig.method === "trolling" ? 30 + index * 10 : rules.cast === "drop" ? Math.min(40, Math.max(6, spot.depthM)) : spot.metres,
  ) as Setup["metres"];
  return {
    setup: {
      method: rig.method,
      pools: pools.map((each) => each.pool) as Setup["pools"],
      metres,
      lineKg: lineKgOf(rig.line),
      reach: rod.reach,
      cushion: rod.cushion,
      lift: rod.lift,
    },
    nothing: pools.map((each) => each.nothing),
  };
}
