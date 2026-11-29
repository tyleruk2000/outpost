/**
 * Places to fish, made from a seed: a region, fresh water or the sea, and from those a kind of
 * water (a lake, a river, a reef …) with a name and three spots that differ in depth, weed and
 * current. The same region, water and seed always make the same place, so a place can be
 * found again by its number. Nothing here is a real place.
 */
import { type Habitat, REGION_NAMES, type Region, type Species } from "./data";

export type Water = "fresh" | "sea";
export type Kind = Habitat;

export const LAND: Region[] = ["europe", "north-america", "south-america", "africa", "asia", "oceania", "arctic"];
export const OCEANS: Region[] = ["atlantic", "pacific", "indian", "southern", "mediterranean"];
export const isOcean = (region: Region) => OCEANS.includes(region);

/** The seas along each land's coasts. */
const COASTS: Partial<Record<Region, Region[]>> = {
  europe: ["atlantic", "mediterranean", "arctic"],
  "north-america": ["atlantic", "pacific", "arctic"],
  "south-america": ["atlantic", "pacific", "southern"],
  africa: ["atlantic", "indian", "mediterranean"],
  asia: ["pacific", "indian", "arctic"],
  oceania: ["pacific", "indian", "southern"],
  arctic: ["arctic", "atlantic", "pacific"],
};

const FRESH_KINDS: Kind[] = ["lake", "river", "pond", "stream"];
const SEA_KINDS: Kind[] = ["shore", "estuary", "reef", "kelp", "open-sea", "deep"];
/** Where lakes freeze over in winter, so that fishing through the ice is there to be had. */
const ICE_REGIONS: Region[] = ["arctic", "europe", "north-america", "asia"];
/** Where the sea freezes: the polar seas, and the lands along the Arctic Ocean. */
const SEA_ICE_REGIONS: Region[] = ["arctic", "southern", "europe", "north-america", "asia"];

export const KIND_NAMES: Record<Kind, string> = {
  lake: "a lake",
  pond: "a pond",
  river: "a river",
  stream: "a stream",
  ice: "a frozen lake",
  estuary: "an estuary",
  shore: "a stretch of shore",
  reef: "a reef",
  kelp: "a kelp forest",
  "open-sea": "the open sea",
  deep: "deep water offshore",
};

/** A place's kind in words: frozen water is a frozen lake in fresh water and sea ice in the sea. */
export function kindName(place: Pick<Place, "kind" | "water">): string {
  return place.kind === "ice" && place.water === "sea" ? "sea ice" : KIND_NAMES[place.kind];
}

/** The waters a region has: an ocean has only the sea. */
export function watersFor(region: Region): Water[] {
  return isOcean(region) ? ["sea"] : ["fresh", "sea"];
}

/** The kinds of place a region and water can have. */
export function kindsFor(region: Region, water: Water): Kind[] {
  if (water === "sea") return SEA_ICE_REGIONS.includes(region) ? [...SEA_KINDS, "ice"] : SEA_KINDS;
  return ICE_REGIONS.includes(region) ? [...FRESH_KINDS, "ice"] : FRESH_KINDS;
}

export interface PlaceSpot {
  name: string;
  /** Metres deep, at the float or the bait. */
  depthM: number;
  weed: "none" | "some" | "thick";
  current: "still" | "gentle" | "strong";
  /** Metres from where you stand, out to the spot. */
  metres: number;
}

export interface Place {
  seed: number;
  region: Region;
  water: Water;
  kind: Kind;
  name: string;
  spots: [PlaceSpot, PlaceSpot, PlaceSpot];
}

// ── Chance ──

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(random: () => number, items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
const within = (random: () => number, [least, most]: [number, number]) => least + random() * (most - least);

// ── The spots of each kind of place ──

type SpotPlan = {
  names: string[];
  depth: [number, number];
  weed: PlaceSpot["weed"];
  current: PlaceSpot["current"];
  metres: number;
};

const PLANS: Record<Kind, [SpotPlan, SpotPlan, SpotPlan]> = {
  lake: [
    { names: ["By the reeds", "In the weedy margin", "Under the alders"], depth: [0.8, 2.5], weed: "thick", current: "still", metres: 8 },
    { names: ["Off the point", "Over the weed bed", "By the island"], depth: [2.5, 6], weed: "some", current: "still", metres: 16 },
    {
      names: ["Along the drop-off", "Out in the deep", "Over the old channel"],
      depth: [8, 25],
      weed: "none",
      current: "still",
      metres: 26,
    },
  ],
  pond: [
    { names: ["Under the willow", "By the lilies", "In the corner"], depth: [0.5, 1.5], weed: "thick", current: "still", metres: 5 },
    { names: ["Along the reeds", "By the fallen tree", "Off the jetty"], depth: [1, 2], weed: "some", current: "still", metres: 9 },
    { names: ["The middle", "The deepest hole", "Far bank"], depth: [1.5, 3.5], weed: "none", current: "still", metres: 14 },
  ],
  river: [
    {
      names: ["The slack by the bank", "Behind the boulder", "Under the far trees"],
      depth: [0.8, 2],
      weed: "some",
      current: "gentle",
      metres: 7,
    },
    { names: ["The run", "The crease", "The glide"], depth: [1.5, 3], weed: "none", current: "strong", metres: 14 },
    { names: ["The deep pool", "Below the weir", "The bend"], depth: [3, 7], weed: "none", current: "gentle", metres: 22 },
  ],
  stream: [
    { names: ["The riffle", "The shallows", "The tail of the pool"], depth: [0.2, 0.5], weed: "none", current: "strong", metres: 5 },
    { names: ["Under the bank", "Beside the roots", "By the bridge"], depth: [0.5, 1], weed: "some", current: "gentle", metres: 8 },
    {
      names: ["The pool below the fall", "The deep run", "The hole by the rock"],
      depth: [1, 2.5],
      weed: "none",
      current: "gentle",
      metres: 12,
    },
  ],
  ice: [
    {
      names: ["A hole over the shallows", "By the reed stubble", "Over the weed"],
      depth: [2, 4],
      weed: "some",
      current: "still",
      metres: 0,
    },
    { names: ["Over the drop-off", "Off the point", "By the sunken island"], depth: [5, 12], weed: "none", current: "still", metres: 0 },
    { names: ["Over the deep basin", "Far out", "The deepest hole"], depth: [15, 35], weed: "none", current: "still", metres: 0 },
  ],
  estuary: [
    { names: ["The mud flats", "The salt marsh creek", "By the moorings"], depth: [1, 3], weed: "some", current: "gentle", metres: 10 },
    { names: ["By the harbour wall", "The old jetty", "The sandbank"], depth: [3, 8], weed: "none", current: "gentle", metres: 18 },
    { names: ["The channel", "The river mouth", "The deep bend"], depth: [5, 12], weed: "none", current: "strong", metres: 30 },
  ],
  shore: [
    { names: ["The surf", "The shingle", "Below the cliff"], depth: [1, 3], weed: "none", current: "gentle", metres: 15 },
    { names: ["Off the rocks", "The weedy gully", "By the groyne"], depth: [3, 10], weed: "some", current: "gentle", metres: 30 },
    {
      names: ["Long cast to the sandbar", "The deep gully", "Beyond the breakers"],
      depth: [6, 14],
      weed: "none",
      current: "strong",
      metres: 60,
    },
  ],
  reef: [
    { names: ["The reef flat", "The lagoon", "The coral heads"], depth: [1, 4], weed: "some", current: "gentle", metres: 15 },
    {
      names: ["The reef edge", "The channel through the reef", "The pinnacle"],
      depth: [5, 15],
      weed: "none",
      current: "strong",
      metres: 30,
    },
    { names: ["The drop-off", "The outer wall", "The deep ledge"], depth: [25, 60], weed: "none", current: "strong", metres: 50 },
  ],
  kelp: [
    { names: ["The rock pools", "The gully", "The weed line"], depth: [1, 4], weed: "thick", current: "gentle", metres: 10 },
    {
      names: ["The edge of the kelp", "Between the kelp beds", "The kelp clearing"],
      depth: [4, 12],
      weed: "thick",
      current: "gentle",
      metres: 25,
    },
    { names: ["The sand beyond", "The deep edge", "The boulder field"], depth: [10, 25], weed: "some", current: "strong", metres: 45 },
  ],
  "open-sea": [
    { names: ["Near the surface", "The weed line", "Under the birds"], depth: [0, 10], weed: "none", current: "gentle", metres: 30 },
    {
      names: ["Mid-water", "Along the current edge", "The temperature break"],
      depth: [15, 50],
      weed: "none",
      current: "strong",
      metres: 40,
    },
    { names: ["Over the bank", "Over the seamount", "Deep down"], depth: [50, 150], weed: "none", current: "strong", metres: 50 },
  ],
  deep: [
    { names: ["Over the wreck", "The rough ground", "The pinnacle"], depth: [30, 80], weed: "none", current: "gentle", metres: 40 },
    { names: ["The edge of the shelf", "The deep bank", "The trench edge"], depth: [80, 200], weed: "none", current: "strong", metres: 50 },
    { names: ["The deep ground", "Far down the slope", "The canyon"], depth: [150, 400], weed: "none", current: "strong", metres: 60 },
  ],
};

// ── Names ──

const FIRST_FRESH = [
  "Heron",
  "Alder",
  "Willow",
  "Kestrel",
  "Otter",
  "Mill",
  "Reed",
  "Swan",
  "Hollow",
  "Grey",
  "Long",
  "Black",
  "Silver",
  "Moss",
  "Birch",
  "Fern",
  "Kingfisher",
  "Stone",
  "Hazel",
  "Marsh",
];
const FIRST_SEA = [
  "Gull",
  "Seal",
  "Kelp",
  "Shingle",
  "Cormorant",
  "Wreck",
  "Storm",
  "Blue",
  "Gannet",
  "Lantern",
  "Tern",
  "Shell",
  "Whale",
  "Driftwood",
  "Anchor",
  "Puffin",
  "Sand",
  "Coral",
  "Skerry",
  "Saltwind",
];
const LAST: Record<Kind, string[]> = {
  lake: ["Lake", "Mere", "Water", "Tarn"],
  pond: ["Pond", "Pool", "Dub"],
  river: ["River", "Water"],
  stream: ["Brook", "Beck", "Burn", "Stream"],
  ice: ["Lake", "Water"],
  estuary: ["Estuary", "Creek", "Haven"],
  shore: ["Bay", "Strand", "Point", "Cove"],
  reef: ["Reef", "Shoal"],
  kelp: ["Rocks", "Ledges", "Gullies"],
  "open-sea": ["Bank", "Ground", "Deep"],
  deep: ["Deep", "Trench", "Ground"],
};

/** A place's name, its kind and region: "Heron Mere, a lake in Europe". */
export function placeWords(place: Place): string {
  return `${place.name}, ${kindName(place)} in ${REGION_NAMES[place.region]}`;
}

/** A place from its region, water and seed. Without a kind, the seed chooses one the region and water have. */
export function makePlace(seed: number, region: Region, water: Water, kind?: Kind): Place {
  const random = rng(seed);
  const kinds = kindsFor(region, isOcean(region) ? "sea" : water);
  const chosen: Kind = kind && kinds.includes(kind) ? kind : pick(random, kinds);
  const first = pick(random, water === "sea" || isOcean(region) ? FIRST_SEA : FIRST_FRESH);
  const sea = water === "sea" || isOcean(region);
  const name = `${first} ${pick(random, chosen === "ice" && sea ? ["Sound", "Bay", "Floe"] : LAST[chosen])}`;
  const spots = PLANS[chosen].map((plan) => ({
    name: pick(random, plan.names),
    depthM: Math.round(within(random, plan.depth) * 10) / 10,
    weed: plan.weed,
    current: plan.current,
    metres: plan.metres,
  })) as Place["spots"];
  return { seed: seed >>> 0, region, water: isOcean(region) ? "sea" : water, kind: chosen, name, spots };
}

/** The regions whose fish can be found at a place: a land's own fresh water, or the seas along its coasts. */
export function placeRegions(place: Pick<Place, "region" | "water">): Region[] {
  if (place.water === "fresh") return [place.region];
  if (isOcean(place.region)) return [place.region];
  return [place.region, ...(COASTS[place.region] ?? [])];
}

/** Whether a species lives at a place: in its water, its kind of place, and its region. */
export function livesAt(species: Species, place: Pick<Place, "region" | "water" | "kind">): boolean {
  const water =
    place.kind === "estuary"
      ? species.water.includes("brackish") || (species.water.includes("fresh") && species.water.includes("salt"))
      : place.water === "fresh"
        ? species.water.includes("fresh")
        : species.water.includes("salt");
  if (!water || !species.habitats.includes(place.kind)) return false;
  const regions = placeRegions(place);
  return species.regions.some((region) => regions.includes(region));
}

/** A first guess at where someone is, from the time zone their device is set to, for the first place. */
export function homeRegion(timeZone = safeTimeZone()): Region {
  const [area, city = ""] = timeZone.split("/");
  switch (area) {
    case "Europe":
      return "europe";
    case "Africa":
      return "africa";
    case "Asia":
      return "asia";
    case "Australia":
    case "Pacific":
      return "oceania";
    case "Arctic":
      return "arctic";
    case "America": {
      const south =
        /^(Argentina|Sao_Paulo|Santiago|Lima|Bogota|Caracas|Montevideo|Asuncion|La_Paz|Guayaquil|Cayenne|Paramaribo|Guyana|Belem|Fortaleza|Recife|Manaus|Cuiaba|Porto_Velho|Punta_Arenas)/;
      return south.test(city) ? "south-america" : "north-america";
    }
    default:
      return "europe";
  }
}

function safeTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    return "";
  }
}
