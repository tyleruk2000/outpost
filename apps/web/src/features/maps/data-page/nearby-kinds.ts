/**
 * The kinds of nearby places (the layers on the map) that Add a place offers under Nearby places,
 * by the place it is for: a country's are read from its source file, with a few national sets
 * from their own publishers; World basics are the worldwide sets; a drawn area's are asked of
 * the sources that answer by area. Each kind says its source as a detail line.
 *
 * What a place holds is judged set by set from what each covers (`MapDataItem.covers`, said by the server): a kind is
 * held for a country only by a set of the whole country, never because a part's, a drawn area's or the Food Standards
 * Agency's set has places in it.
 */
import {
  type MapDataCoverage,
  type MapDataItem,
  type MapDataPlace,
  REFERENCE_LAYER_INFO,
  type ReferenceEstimateRequest,
  type ReferenceLayerId,
  type ReferenceLayersResponse,
  type ReferenceScope,
} from "@outpost/shared";

/** The source file: read on this device for routes and nearby places, nothing more downloaded for these. */
export const SOURCE_FILE = "osm-extract";

export interface NearbyKind {
  /** Its own id in links (`&layers=hospitals`): the layer it adds, or "population". */
  id: string;
  name: string;
  /** What it holds, where the name does not say. */
  detail?: string;
  /** Who it comes from, said as a detail line. */
  source: string;
  /** The source asked: the source file, or another publisher's set. */
  provider: string;
  /** The layers it adds to the map; none for population, which is a grid. */
  layers: ReferenceLayerId[];
  /** Ticked when Nearby places is first ticked. */
  usual?: boolean;
}

const OSM_FILE = "OpenStreetMap, read from the source file";
const OSM_ASKED = "OpenStreetMap, asked of an Overpass server for the area";

/** Kinds read from a country's source file: nothing more is downloaded for them. */
const FROM_FILE: NearbyKind[] = [
  { id: "hospitals", name: "Hospitals", source: OSM_FILE, provider: SOURCE_FILE, layers: ["hospitals"], usual: true },
  { id: "emergency", name: "Police, fire and ambulance", source: OSM_FILE, provider: SOURCE_FILE, layers: ["emergency"], usual: true },
  { id: "shelters", name: "Shelters and assembly points", source: OSM_FILE, provider: SOURCE_FILE, layers: ["shelters"], usual: true },
  {
    id: "food",
    name: "Food and supplies",
    detail: "Shops, markets, fuel, drinking water, food banks and pharmacies",
    source: OSM_FILE,
    provider: SOURCE_FILE,
    layers: ["food"],
    usual: true,
  },
  { id: "military", name: "Military sites", source: OSM_FILE, provider: SOURCE_FILE, layers: ["military"], usual: true },
  { id: "nuclear", name: "Nuclear facilities", source: OSM_FILE, provider: SOURCE_FILE, layers: ["nuclear"], usual: true },
  {
    id: "routes",
    name: "Waymarked routes",
    detail: "Signed walking, hiking and cycling routes, drawn as lines",
    source: OSM_FILE,
    provider: SOURCE_FILE,
    layers: ["routes"],
  },
  {
    id: "rights-of-way",
    name: "Rights of way",
    detail: "Paths whose right of way is mapped",
    source: OSM_FILE,
    provider: SOURCE_FILE,
    layers: ["rights-of-way"],
  },
];

const POPULATION: NearbyKind = {
  id: "population",
  name: "Population density",
  detail: "Modelled estimates of where people lived in 2020, about 1 km across",
  source: "WorldPop, CC BY 4.0",
  provider: "worldpop",
  layers: [],
};

const SWISS_POINTS: NearbyKind = {
  id: "meeting-points",
  name: "Emergency meeting points",
  detail: "Where people in Switzerland are told to go in an emergency",
  source: "Federal Office for Civil Protection (BABS)",
  provider: "babs",
  layers: ["shelters"],
};

/** World basics: the worldwide sets. */
const WORLD: NearbyKind[] = [
  {
    id: "boundaries",
    name: "Country boundaries",
    source: "Natural Earth, public domain",
    provider: "natural-earth",
    layers: ["boundaries"],
    usual: true,
  },
  {
    id: "regions",
    name: "Regions",
    detail: "States, provinces and nations",
    source: "Natural Earth, public domain",
    provider: "natural-earth",
    layers: ["regions"],
  },
  {
    id: "towns",
    name: "Populated places",
    detail: "Cities and towns, with population estimates",
    source: "Natural Earth, public domain",
    provider: "natural-earth",
    layers: ["towns"],
  },
  {
    id: "airports",
    name: "Airports and airfields",
    source: "OurAirports, public domain",
    provider: "ourairports",
    layers: ["airports"],
    usual: true,
  },
  {
    id: "nuclear",
    name: "Nuclear power stations and research reactors",
    source: "Wikidata, CC0",
    provider: "wikidata",
    layers: ["nuclear"],
  },
];

/**
 * Kinds of the United Kingdom's own publishers that answer only for an area drawn on the map: a different list of a
 * different thing from the kinds read from a country's source file, though the Agency's shops share the food layer.
 */
const UK_BY_AREA: NearbyKind[] = [
  {
    id: "food-register",
    name: "Registered food shops (UK)",
    detail: "Every shop registered with its council as selling food",
    source: "Food Standards Agency, Open Government Licence",
    provider: "fsa",
    layers: ["food"],
  },
  {
    id: "flood-zones",
    name: "Flood zones (England)",
    detail: "For an area up to about 20 km across. A planning zone, not a forecast",
    source: "Environment Agency, Open Government Licence",
    provider: "ea-flood-zones",
    layers: ["flood-zones"],
  },
];

/** A drawn area: asked of the sources that answer by area. */
const AREA: NearbyKind[] = [
  ...FROM_FILE.filter((kind) => kind.id !== "routes" && kind.id !== "rights-of-way").map((kind) => ({
    ...kind,
    source: OSM_ASKED,
    provider: "osm",
    // Food and supplies is asked of a public server only for an area about a county across.
    detail: kind.id === "food" ? `${kind.detail}. For an area up to about a county across` : kind.detail,
    usual: kind.id === "hospitals" || kind.id === "emergency" || kind.id === "shelters",
  })),
  ...UK_BY_AREA,
  { id: "airports", name: "Airports and airfields", source: "OurAirports, public domain", provider: "ourairports", layers: ["airports"] },
];

/** A country, or a part of one (a state, England) chosen instead of all of it; the world's basics; a drawn area. */
export type NearbyPlace =
  | { type: "country"; code: string | null; part?: { regionId: string; name: string } | null }
  | { type: "world" }
  | { type: "area" };

/** The kinds offered for a place. */
export function nearbyKindsFor(place: NearbyPlace): NearbyKind[] {
  if (place.type === "world") return WORLD;
  if (place.type === "area") return AREA;
  return [...FROM_FILE, POPULATION, ...(place.code === "CH" ? [SWISS_POINTS] : [])];
}

/** The layers that are only ever worldwide sets: offered for the whole world. */
export const WORLD_LAYERS: ReferenceLayerId[] = ["boundaries", "regions", "towns", "airports"];

/** The layers a country's source file can give. */
export const COUNTRY_LAYERS: ReferenceLayerId[] = FROM_FILE.flatMap((kind) => kind.layers);

/**
 * What Add a place says beside a kind already held for the place: "Held" where a set for the whole of it holds the
 * kind (for a part, a set of the whole country or of that part); for a whole country holding the kind only for some of
 * its parts, "Held for Ohio and Kentucky", which is not held for the country; else null. A country's kinds are judged
 * by each set's coverage on Offline maps (`rows`), never by the layers' summary, whose countries are those any place of
 * a layer is in: a county's worth asked of an Overpass server, or Ohio's file, would make all of a country "held".
 */
export function heldText(
  kind: NearbyKind,
  place: NearbyPlace,
  summary: ReferenceLayersResponse | undefined,
  rows: MapDataPlace[] = [],
): string | null {
  if (place.type === "area") return null;
  if (kind.id === "population")
    return place.type === "country" && summary?.population.some((set) => set.country.toUpperCase() === place.code) ? "Held" : null;
  if (place.type === "world") {
    if (!summary) return null;
    const held = kind.layers.every((layer) =>
      summary.layers.find((each) => each.id === layer)?.providers.some((provider) => provider.id === kind.provider),
    );
    return held ? "Held" : null;
  }
  const row = place.code ? rows.find((each) => each.key === `country:${place.code}`) : undefined;
  const line = row ? kindLinesFor(row).find((each) => each.kind.id === kind.id && each.kind.provider === kind.provider) : undefined;
  if (!line) return null;
  if (line.held.length > 0) return "Held";
  const parts = line.partly.filter((each) => each.covers.type === "part");
  if (place.part) return parts.some((each) => each.covers.regionId === place.part!.regionId) ? "Held" : null;
  const names = [...new Set(parts.map((each) => each.covers.name ?? "a part"))];
  return names.length === 0 ? null : `Held for ${names.length > 3 ? `${names.length} parts` : andWords(names)}`;
}

/** Whether a kind is held for the whole of the place already (for a part: the country's or the part's own set). */
export function heldKind(
  kind: NearbyKind,
  place: NearbyPlace,
  summary: ReferenceLayersResponse | undefined,
  rows: MapDataPlace[] = [],
): boolean {
  return heldText(kind, place, summary, rows) === "Held";
}

/** "Ohio", "Ohio and Kentucky", "Ohio, Kentucky and Indiana". */
export function andWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** The questions to ask the other sources for the kinds chosen, one for each source. */
export function otherRequests(
  kinds: NearbyKind[],
  scope: ReferenceScope,
  agreed: Set<string>,
  needsAgreement: (provider: string) => boolean,
): ReferenceEstimateRequest[] {
  const byProvider = new Map<string, ReferenceLayerId[]>();
  for (const kind of kinds) {
    if (kind.provider === SOURCE_FILE) continue;
    byProvider.set(kind.provider, [...(byProvider.get(kind.provider) ?? []), ...kind.layers]);
  }
  return [...byProvider].map(([provider, layers]) => ({
    provider,
    scope,
    ...(layers.length > 0 ? { layers: [...new Set(layers)] } : {}),
    ...(needsAgreement(provider) ? { clientNameAgreed: agreed.has(provider) } : {}),
  }));
}

/** "Add hospitals for United Kingdom", "Add country boundaries for the whole world". */
export function addLayerText(label: string, where: string): string {
  return `Add ${label.charAt(0).toLowerCase()}${label.slice(1)} for ${where}`;
}

// ── What a place holds, kind by kind: the opened row's list under Nearby places ──

/** A set of nearby places that holds a kind, with that kind's own figures where the server gives them. */
export interface HeldIn {
  item: MapDataItem;
  /** How many places of this kind are in the set; null where the server does not count them by kind. */
  records: number | null;
  /** About what they take; null where not known by kind. */
  sizeBytes: number | null;
  /** The set holds other kinds too: this one is taken out of it, rather than the set removed. */
  shared: boolean;
}

/** A set that holds a kind for less than the whole place: a part of the country, a drawn area, a file imported. */
export interface HeldInPart extends HeldIn {
  covers: MapDataCoverage;
}

/**
 * How a kind not held is had for the place: "add", Add opens Add a place for the place with it ticked; "draw", it is
 * added only for an area drawn on the map (the Food Standards Agency's shops); null, it is held from elsewhere only.
 */
export type KindOffer = "add" | "draw" | null;

/** One line of the list: a kind the place can have, or one it holds from elsewhere (an import, an older set). */
export interface KindLine {
  kind: NearbyKind;
  /** The sets that hold it for the whole place: only these make it "Held", and only these go with its Remove…. */
  held: HeldIn[];
  /** The sets that hold it for less, each listed under the line with its own facts and Remove…. */
  partly: HeldInPart[];
  offer: KindOffer;
}

/** Where a place's kinds are offered from, as Add a place offers them. */
export function nearbyPlaceOfRow(place: Pick<MapDataPlace, "type" | "country">): NearbyPlace {
  if (place.type === "world") return { type: "world" };
  if (place.type === "area") return { type: "area" };
  return { type: "country", code: place.country };
}

/** The kinds a set holds: by the server's count of each, else the layers it names. */
export const kindsOfSet = (item: MapDataItem): string[] =>
  item.byLayer && item.byLayer.length > 0 ? item.byLayer.map((entry) => entry.layer) : item.layers;

/** A set held here, not one on its way (its progress is said with the bundle). */
const heldSet = (item: MapDataItem) => item.kind === "places" && item.packId !== null && !item.downloadId;

/** What a set covers; an older server that does not say is taken as it always was. */
export const coverOf = (item: MapDataItem): MapDataCoverage => item.covers ?? { type: "unrecorded", name: null };

/** Whether a set of that coverage holds a kind for the whole of the place it is listed under. */
function coversWhole(place: Pick<MapDataPlace, "type">, covers: MapDataCoverage): boolean {
  if (covers.type === "unrecorded" || place.type === "area") return true;
  return covers.type === (place.type === "world" ? "world" : "country");
}

/**
 * Whether a set is from the source a kind comes from. An older server says no provider: matched by layer alone. A set
 * asked of an Overpass server is of the same map as the source file's kinds: a country's (an older Outpost read them so)
 * counts as the country's own, a drawn area's is listed under the kind as the area's. A file imported is matched by the
 * kind it holds, whoever made it.
 */
function fromSourceOf(kind: NearbyKind, item: MapDataItem): boolean {
  if (!item.provider || item.provider === kind.provider || coverOf(item).type === "file") return true;
  return kind.provider === SOURCE_FILE && item.provider === "osm";
}

function heldIn(kind: NearbyKind, item: MapDataItem): HeldIn | null {
  if (!fromSourceOf(kind, item)) return null;
  const kinds = kindsOfSet(item);
  if (kind.layers.length === 0) {
    // Population: a grid, held by its source alone.
    if (item.provider !== kind.provider) return null;
    return { item, records: null, sizeBytes: item.sizeBytes, shared: false };
  }
  if (!kind.layers.every((layer) => kinds.includes(layer))) return null;
  const entries = (item.byLayer ?? []).filter((entry) => (kind.layers as string[]).includes(entry.layer));
  const counted = entries.length === kind.layers.length;
  const onlyThis = kinds.every((layer) => (kind.layers as string[]).includes(layer));
  return {
    item,
    records: counted ? entries.reduce((sum, entry) => sum + entry.records, 0) : onlyThis ? item.count : null,
    sizeBytes: counted ? entries.reduce((sum, entry) => sum + entry.sizeBytes, 0) : onlyThis ? item.sizeBytes : null,
    shared: !onlyThis,
  };
}

const layerName = (layer: string) => (REFERENCE_LAYER_INFO as Record<string, { label: string } | undefined>)[layer]?.label ?? layer;

/**
 * Every kind a place can have, held or not, in Add a place's order; for the United Kingdom (or wherever one is held)
 * the kinds its own publishers give only for a drawn area; then any kind it holds that is not among them (a file
 * imported, a set an older Outpost read), so that nothing held goes unsaid. A set holds a kind for the whole place, or
 * for less (a part, a drawn area, a file): only the first makes the line "Held".
 */
export function kindLinesFor(place: MapDataPlace): KindLine[] {
  const sets = place.items.filter(heldSet);
  const offered = nearbyKindsFor(nearbyPlaceOfRow(place));
  const byArea =
    place.type === "area"
      ? []
      : UK_BY_AREA.filter(
          (kind) =>
            (place.type === "country" && place.country === "GB") ||
            sets.some((item) => item.provider === kind.provider && heldIn(kind, item)),
        );
  const lines: KindLine[] = [
    ...offered.map((kind) => ({ kind, held: [], partly: [], offer: "add" as const })),
    ...byArea.map((kind) => ({ kind, held: [], partly: [], offer: "draw" as const })),
  ];
  // A file's kind is listed once, under the first line of that kind.
  const claimed = new Set<string>();
  const add = (line: KindLine, item: MapDataItem) => {
    const covers = coverOf(item);
    if (covers.type === "file" && line.kind.layers.some((layer) => claimed.has(`${item.key}:${layer}`))) return;
    const held = heldIn(line.kind, item);
    if (!held) return;
    if (covers.type === "file") for (const layer of line.kind.layers) claimed.add(`${item.key}:${layer}`);
    if (coversWhole(place, covers)) line.held.push(held);
    else line.partly.push({ ...held, covers });
  };
  for (const line of lines) for (const item of sets) add(line, item);
  for (const item of sets) {
    const lineHolds = (line: KindLine) => [...line.held, ...line.partly].some((each) => each.item.key === item.key);
    const listed = lines.filter(lineHolds).flatMap((line) => line.kind.layers as string[]);
    const kinds = kindsOfSet(item);
    if (kinds.length === 0 && !lines.some(lineHolds)) {
      const line: KindLine = {
        kind: { id: `set:${item.key}`, name: item.title, source: item.title, provider: item.provider ?? "", layers: [] },
        held: [],
        partly: [],
        offer: null,
      };
      const held = { item, records: item.count, sizeBytes: item.sizeBytes, shared: false };
      if (coversWhole(place, coverOf(item))) line.held.push(held);
      else line.partly.push({ ...held, covers: coverOf(item) });
      lines.push(line);
      continue;
    }
    for (const layer of kinds.filter((each) => !listed.includes(each))) {
      const line: KindLine = {
        kind: {
          id: layer,
          name: layerName(layer),
          source: item.imported ? `${item.title}, a file you imported` : item.title,
          provider: item.provider ?? "",
          layers: [layer as ReferenceLayerId],
        },
        held: [],
        partly: [],
        offer: null,
      };
      add(line, item);
      lines.push(line);
    }
  }
  return lines;
}

/**
 * Nearby places held, but no kind of them for the whole place: only for parts of it, drawn areas or files imported.
 * The folded row says "In part" for it, rather than the tick of a place that holds them.
 */
export function nearbyHeldInPart(place: MapDataPlace): boolean {
  if (!place.items.some(heldSet)) return false;
  const lines = kindLinesFor(place);
  return !lines.some((line) => line.held.length > 0) && lines.some((line) => line.partly.length > 0);
}

/** Whether a line holds its kind at all, for the whole place or for less. */
export const holdsAny = (line: KindLine) => line.held.length > 0 || line.partly.length > 0;

/**
 * The word after a kind's name: "Held" for the whole place; "Held for Ohio and Kentucky" (or "for 12 parts") where only
 * parts hold it; a kind had only by area or from a file says so ("Held for a drawn area"); else "Not held". A kind
 * Add can add for the whole place stays "Not held" where only a drawn area or a file holds it: those are listed under it.
 */
export function heldWords(line: KindLine): string {
  if (line.held.length > 0) return "Held";
  const named = [
    ...new Set(
      line.partly
        .filter((each) => each.covers.type === "part" || each.covers.type === "country")
        .map((each) => each.covers.name ?? "a part"),
    ),
  ];
  const pieces: string[] = [];
  if (named.length > 0) pieces.push(`for ${named.length > 3 ? `${named.length} parts` : andWords(named)}`);
  if (line.offer !== "add") {
    // Two sets of one area (the Agency's supermarkets and its other shops) are one area.
    const areas = new Set(
      line.partly
        .filter((each) => each.covers.type === "area")
        .map((each) => each.covers.bbox?.join(",") ?? each.covers.name ?? each.item.key),
    ).size;
    const files = line.partly.filter((each) => each.covers.type === "file").length;
    const world = line.partly.some((each) => each.covers.type === "world");
    if (areas > 0) pieces.push(`for ${areas === 1 ? "a drawn area" : `${areas} drawn areas`}`);
    if (files > 0) pieces.push(`from ${files === 1 ? "a file you imported" : `${files} files you imported`}`);
    if (world) pieces.push("for the whole world");
  }
  return pieces.length > 0 ? `Held ${pieces.join(" and ")}` : "Not held";
}

/** "Ohio", "A drawn area: Food and supplies: the box drawn (OpenStreetMap)", "A file you imported: Shops": a holding's name. */
export function partlyName(held: HeldInPart): string {
  const { covers, item } = held;
  if (covers.type === "area") return `A drawn area${covers.name ? ` (${covers.name})` : ""}: ${item.title}`;
  if (covers.type === "file") return `A file you imported: ${item.title}`;
  if (covers.type === "world") return `The whole world: ${item.title}`;
  return covers.name ?? item.title;
}

/** The link that opens Add a place with one kind ticked. */
export function addLayerLink(kind: string, where: { country: string } | { world: true }): string {
  const place = "world" in where ? "world=1" : `country=${where.country}`;
  return `/maps/data?add=1&${place}&kinds=places&layers=${encodeURIComponent(kind)}`;
}

/** Where an area is drawn on the map, to add a kind given only for a drawn area. */
export const DRAW_AN_AREA = "/maps?offline=draw";
