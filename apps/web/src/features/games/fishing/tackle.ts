/**
 * The kinds of fishing and the tackle, as the game plays them, and from those which fish can
 * bite. A fish bites only where it lives (place.ts), and only if the data says it is taken by
 * the kind of fishing and the bait chosen, on a hook it can take into its mouth. Line strength
 * against the fish's weight decides how hard the fight is; a hook much too small for it can
 * pull free; a rod reaches so far and cushions so much.
 *
 * What a rod, a line or a hook is, in words, comes from `tackle.json`; what each kind of
 * fishing is, from `methods.json`. The numbers here are the game's own.
 */
import type { FishData, Species } from "./data";
import { METHOD_RULES, type Setup } from "./engine";
import { type Kind, livesAt, type Place, placeRegions } from "./place";

export type MethodId = "float" | "ledger" | "fly" | "spinning" | "lure" | "shore" | "boat" | "trolling" | "ice";

export const METHOD_NAMES: Record<MethodId, string> = {
  float: "Float fishing",
  ledger: "Ledgering",
  fly: "Fly fishing",
  spinning: "Spinning",
  lure: "Lure fishing",
  shore: "Shore casting",
  boat: "Boat fishing",
  trolling: "Trolling",
  ice: "Ice fishing",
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
};

export const METHODS_FOR_KIND: Record<Kind, MethodId[]> = {
  lake: ["float", "ledger", "fly", "spinning", "lure", "boat", "trolling"],
  pond: ["float", "ledger", "lure"],
  river: ["float", "ledger", "fly", "spinning", "lure"],
  stream: ["fly", "float", "spinning"],
  ice: ["ice"],
  estuary: ["shore", "float", "ledger", "spinning", "lure", "fly"],
  shore: ["shore", "float", "spinning", "lure"],
  reef: ["boat", "spinning", "lure", "fly"],
  kelp: ["shore", "float", "spinning", "lure"],
  "open-sea": ["trolling", "boat", "lure"],
  deep: ["boat"],
};

export type BaitKind = "fly" | "lure" | "natural";
const FLY = /\b(fly|flies|nymph|streamer|wet fly|dry fly|buzzer|emerger)\b/i;
const LURE =
  /\b(spinner|spoon|plug|soft plastic|jig|popper|crankbait|lure|feather|feathers|shad|jerkbait|spinnerbait|swimbait|minnow plug|pirk|squid jig|metal)\b/i;

/** Whether a bait is a fly, an artificial lure, or something natural. */
export function baitKind(bait: string): BaitKind {
  if (FLY.test(bait)) return "fly";
  if (LURE.test(bait)) return "lure";
  return "natural";
}

const METHOD_BAITS: Record<MethodId, BaitKind[]> = {
  float: ["natural"],
  ledger: ["natural"],
  shore: ["natural"],
  fly: ["fly"],
  spinning: ["lure"],
  lure: ["lure"],
  boat: ["natural", "lure"],
  trolling: ["lure", "natural"],
  ice: ["lure", "natural"],
};

export interface Rod {
  id: string;
  name: string;
  methods: MethodId[];
  /** The furthest spot it reaches: 0 near, 1 middle, 2 far. */
  reach: 0 | 1 | 2;
  /** Over 1 the rod's give lets tension climb more slowly; under 1, a stiff rod passes it on faster. */
  cushion: number;
  /** How quickly it brings a fish in, against the usual. */
  lift: number;
}

export const RODS: Rod[] = [
  { id: "light-rod", name: "Light rod", methods: ["float", "ledger", "spinning", "lure"], reach: 1, cushion: 1.2, lift: 0.85 },
  {
    id: "medium-rod",
    name: "Medium rod",
    methods: ["float", "ledger", "spinning", "lure", "shore", "boat", "trolling"],
    reach: 2,
    cushion: 1,
    lift: 1,
  },
  {
    id: "heavy-rod",
    name: "Heavy rod",
    methods: ["ledger", "spinning", "lure", "shore", "boat", "trolling"],
    reach: 2,
    cushion: 0.85,
    lift: 1.3,
  },
  { id: "fly-rod", name: "Fly rod", methods: ["fly"], reach: 2, cushion: 1.15, lift: 0.9 },
  { id: "sea-rod", name: "Sea rod", methods: ["shore", "boat", "trolling"], reach: 2, cushion: 0.9, lift: 1.4 },
  { id: "ice-rod", name: "Ice rod", methods: ["ice"], reach: 2, cushion: 1.1, lift: 0.9 },
];
export const rodById = (id: string) => RODS.find((rod) => rod.id === id);

/** Breaking strains, in kilograms. */
export const LINES_KG = [1, 2, 3, 4, 6, 8, 10, 15, 20, 30, 50];

/** Hook sizes from the smallest: the bigger the number, the smaller the hook, then 1/0 and up the other way. */
export const HOOKS = ["22", "18", "14", "10", "6", "2", "1/0", "3/0", "6/0", "9/0"];
/** The fish's usual length in centimetres up to which each hook is the right one. */
const HOOK_FOR_LENGTH = [8, 14, 22, 32, 45, 65, 90, 130, 180];

/** The hook (an index into HOOKS) that suits a fish of this usual length. */
export function hookFor(lengthCm: number): number {
  const index = HOOK_FOR_LENGTH.findIndex((most) => lengthCm <= most);
  return index === -1 ? HOOKS.length - 1 : index;
}

export interface Rig {
  method: MethodId;
  rod: string;
  lineKg: number;
  /** An index into HOOKS. */
  hook: number;
  bait: string;
}

/** The usual length of a fish for choosing its hook, from its weight where the length is not known. */
function usualLength(species: Species): number {
  if (species.lengthCm) return species.lengthCm.common;
  if (species.weightKg) return Math.cbrt((species.weightKg.common * 1000) / 0.0105);
  return 30;
}

/** A guess at a fish's usual mass in grams, for the game's sums only: never shown. */
export function usualGrams(species: Species): number {
  if (species.weightKg) return species.weightKg.common * 1000;
  if (species.lengthCm) return 0.0105 * species.lengthCm.common ** 3;
  return 500;
}

const sameBait = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The fish that live at a place. */
export function presentAt(data: FishData, place: Place): Species[] {
  return data.species.filter((species) => livesAt(species, place));
}

/** The baits, lures or flies for a kind of fishing, the ones the most fish here take first. */
export function baitsFor(data: FishData, place: Place, method: MethodId): Array<{ bait: string; here: number }> {
  const kinds = METHOD_BAITS[method];
  const present = presentAt(data, place).filter((species) => species.methods.includes(method));
  const counts = new Map<string, { bait: string; here: number }>();
  for (const species of data.species) {
    if (!species.methods.includes(method)) continue;
    for (const bait of species.baits) {
      if (!kinds.includes(baitKind(bait))) continue;
      const key = bait.trim().toLowerCase();
      if (!counts.has(key)) counts.set(key, { bait: bait.trim(), here: 0 });
    }
  }
  for (const species of present)
    for (const bait of new Set(species.baits.map((each) => each.trim().toLowerCase()))) {
      const entry = counts.get(bait);
      if (entry) entry.here += 1;
    }
  return [...counts.values()].sort((a, b) => b.here - a.here || a.bait.localeCompare(b.bait, "en-GB"));
}

export const rodsFor = (method: MethodId) => RODS.filter((rod) => rod.methods.includes(method));

/** A sensible rig for a kind of fishing at a place: the bait most fish here take, a hook for them, a line for them. */
export function defaultRig(data: FishData, place: Place, method: MethodId): Rig {
  const rod = rodsFor(method).find((each) => each.id === "medium-rod") ?? rodsFor(method)[0]!;
  const bait = baitsFor(data, place, method)[0]?.bait ?? "";
  const takers = presentAt(data, place).filter(
    (species) => species.methods.includes(method) && species.baits.some((each) => sameBait(each, bait)),
  );
  const lengths = takers.map(usualLength).sort((a, b) => a - b);
  const grams = takers.map(usualGrams).sort((a, b) => a - b);
  const middle = <T>(items: T[], fallback: T) => items[Math.floor(items.length / 2)] ?? fallback;
  const hook = hookFor(middle(lengths, 30));
  // A line about three times the weight of the usual fish here, so most are fair to land.
  const want = (middle(grams, 1000) / 1000) * 3;
  const lineKg = LINES_KG.find((kg) => kg >= want) ?? LINES_KG[LINES_KG.length - 1]!;
  return { method, rod: rod.id, lineKg, hook, bait };
}

export interface PoolEntry {
  id: string;
  /** How often it bites, against the others. */
  chance: number;
  lengthCm: { common: number; max: number } | null;
  weightKg: { common: number; max: number } | null;
  /** The hook is much too small for it, and may pull free. */
  smallHook: boolean;
}

/** Why no fish can bite, in words, or null when some can. */
export type Nothing = "none-here" | "method" | "bait" | "hook";

/** The fish that can bite at a spot with a rig, and how often each, or why none can. */
export function poolFor(data: FishData, place: Place, spot: number, rig: Rig): { pool: PoolEntry[]; nothing: Nothing | null } {
  const present = presentAt(data, place);
  if (present.length === 0) return { pool: [], nothing: "none-here" };
  const byMethod = present.filter((species) => species.methods.includes(rig.method));
  if (byMethod.length === 0) return { pool: [], nothing: "method" };
  // A fly on a float, or a worm trolled as a lure is not, is not how either is fished.
  if (!METHOD_BAITS[rig.method].includes(baitKind(rig.bait))) return { pool: [], nothing: "bait" };
  const byBait = byMethod.filter((species) => species.baits.some((each) => sameBait(each, rig.bait)));
  if (byBait.length === 0) return { pool: [], nothing: "bait" };
  const depth = place.spots[spot]?.depthM ?? 2;
  const regions = placeRegions(place);
  const pool: PoolEntry[] = [];
  for (const species of byBait) {
    const ideal = hookFor(usualLength(species));
    // A hook more than one size too big will not go into its mouth.
    if (rig.hook > ideal + 1) continue;
    const grams = usualGrams(species);
    // Bigger fish are fewer; a fish away from its home waters fewer still; out of its depth, rarely.
    let chance = 1 / Math.log10(Math.max(10, grams)) ** 1.6;
    if (!species.native.some((region) => regions.includes(region))) chance *= 0.6;
    if (species.depthM && (depth < species.depthM.min || depth > species.depthM.max)) chance *= 0.15;
    // A line far heavier than the fish puts a small fish off.
    if (rig.lineKg * 1000 > grams * 30) chance *= 0.5;
    pool.push({
      id: species.id,
      chance,
      lengthCm: species.lengthCm,
      weightKg: species.weightKg,
      smallHook: rig.hook < ideal - 2,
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
      lineKg: rig.lineKg,
      reach: rod.reach,
      cushion: rod.cushion,
      lift: rod.lift,
    },
    nothing: pools.map((each) => each.nothing),
  };
}
