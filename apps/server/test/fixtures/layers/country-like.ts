/**
 * A made-up country's nearby places, shaped as England's are in OpenStreetMap, for measuring
 * and testing the installation of a country-sized set without the internet (outpost-g1h3).
 *
 * The places stand in towns as real ones do: a few large towns and many small ones (by
 * Zipf's law), shops, police stations and hospitals near their middles, rights of way
 * mostly in the country between. The mix of kinds is that of England's set as read on a
 * Raspberry Pi on 22 December 2026 (440,122 rights of way, 66,211 food and supplies, 3,403
 * emergency services, 1,862 military sites, 1,527 hospitals, 325 shelters, 3 nuclear
 * sites; its 10,161 routes are counted as rights of way here). Rights of way carry their
 * number on the signs (`prow_ref`), as most do; a share of hospitals, police stations and
 * shops name their Wikidata item; shops of a chain carry its brand and many a postcode.
 *
 * Every object is made from its index alone, so that two files share objects exactly: the
 * last of a country's objects can also be in a smaller, older file (`writeCountryPbf` with
 * parts), as England's are in the United Kingdom's. The Food Standards Agency's own
 * records (`writeFsaAnswer`) are of the same shops, near and under names of their own for some,
 * and a Wikidata set of nuclear sites (`writeWikidataNuclear`) has the three this country maps.
 */
import fs from "node:fs";
import { type PbfNode, type PbfWay, pbfDataBlob, pbfHeaderBlob } from "./builders.ts";

/** England's box, roughly. */
export const COUNTRY_BOX: [number, number, number, number] = [-5.7, 50.0, 1.75, 55.8];

/** A number in [0, 1) from a seed and an index, the same each time. */
function hash(seed: number, i: number, k: number): number {
  let h = (seed * 0x9e3779b1) ^ (i * 0x85ebca77) ^ (k * 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 2 ** 32;
}

const TOWNS = 1_200;
interface Town {
  lon: number;
  lat: number;
  /** Spread, in degrees of latitude. */
  sigma: number;
  name: string;
}
const TOWN_WORDS = ["Ash", "Brook", "Cole", "Dun", "Elm", "Fen", "Glen", "Hart", "Iver", "Kirk", "Lyn", "Mere", "Nor", "Oak", "Pen"];
const TOWN_ENDS = ["ford", "ham", "ton", "bury", "by", "wick", "ley", "field", "mouth", "worth"];
const towns: Town[] = [];
const weights: number[] = [];
{
  let total = 0;
  for (let j = 0; j < TOWNS; j += 1) {
    const w = 1 / (j + 1);
    total += w;
    weights.push(total);
    const [west, south, east, north] = COUNTRY_BOX;
    towns.push({
      lon: west + 0.5 + hash(7, j, 1) * (east - west - 1),
      lat: south + 0.3 + hash(7, j, 2) * (north - south - 0.6),
      // London about 12 km across from its middle, a small town about a kilometre.
      sigma: (0.8 + 11 * Math.sqrt(1 / (j + 1))) / 111,
      name: `${TOWN_WORDS[j % TOWN_WORDS.length]}${TOWN_ENDS[Math.floor(j / TOWN_WORDS.length) % TOWN_ENDS.length]}`,
    });
  }
  for (let j = 0; j < TOWNS; j += 1) weights[j] = weights[j]! / total;
}
function townOf(u: number): Town {
  let lo = 0;
  let hi = TOWNS - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (weights[mid]! < u) lo = mid + 1;
    else hi = mid;
  }
  return towns[lo]!;
}
/** A point near a town, spread as a normal distribution (`spread` times the town's own). */
function nearTown(seed: number, i: number, spread: number): { lon: number; lat: number; town: Town } {
  const town = townOf(hash(seed, i, 10));
  const r = Math.sqrt(-2 * Math.log(1 - hash(seed, i, 11))) * town.sigma * spread;
  const a = 2 * Math.PI * hash(seed, i, 12);
  return { lat: town.lat + r * Math.sin(a), lon: town.lon + (r * Math.cos(a)) / Math.cos((town.lat * Math.PI) / 180), town };
}
const postcodeAt = (lon: number, lat: number) =>
  `ZZ${Math.floor((lon + 10) * 30) % 99} ${Math.floor((lat - 49) * 300) % 9}${String.fromCharCode(65 + (((Math.floor(lon * 1000) % 26) + 26) % 26))}Q`;

const CHAINS = [
  "Tesco Express",
  "Co-op Food",
  "Sainsbury's Local",
  "Spar",
  "Londis",
  "Premier",
  "One Stop",
  "Costcutter",
  "Boots",
  "Lloyds Pharmacy",
  "Greggs",
  "Iceland",
  "Aldi",
  "Lidl",
  "Morrisons Daily",
];
const SHOPS: Array<[string, string]> = [
  ["shop", "convenience"],
  ["shop", "supermarket"],
  ["shop", "bakery"],
  ["shop", "butcher"],
  ["amenity", "pharmacy"],
  ["shop", "greengrocer"],
];
const PROW = [
  ["public_footpath", "Footpath"],
  ["public_footpath", "Footpath"],
  ["public_footpath", "Footpath"],
  ["public_footpath", "Footpath"],
  ["public_bridleway", "Bridleway"],
  ["restricted_byway", "Restricted Byway"],
  ["byway_open_to_all_traffic", "BOAT"],
] as const;

/** One object of the country, from its index alone. */
export type CountryObject =
  | { type: "node"; id: number; lat: number; lon: number; tags: Record<string, string> }
  | { type: "way"; id: number; nodes: PbfNode[]; tags: Record<string, string> };

/** Where the three nuclear sites are among a country's objects (`objectAt`). */
export const NUCLEAR_AT = [1_003, 2_007, 3_011];
/** The Wikidata items of the nuclear sites the country maps. */
export const NUCLEAR_ITEMS = ["Q900001", "Q900002", "Q900003"];

export function objectAt(seed: number, i: number): CountryObject {
  const id = i + 1;
  const nuclear = NUCLEAR_AT.indexOf(i);
  if (nuclear >= 0) {
    const { lat, lon } = nearTown(seed, i, 4);
    return {
      type: "node",
      id,
      lat,
      lon,
      tags: { power: "plant", "plant:source": "nuclear", name: `Made-up Power Station ${nuclear + 1}`, wikidata: NUCLEAR_ITEMS[nuclear]! },
    };
  }
  const u = hash(seed, i, 0);
  if (u < 0.8413) {
    // A right of way: a line of four points, most in the country, some on the edges of towns.
    const start =
      hash(seed, i, 1) < 0.7
        ? (() => {
            const [west, south, east, north] = COUNTRY_BOX;
            return { lon: west + hash(seed, i, 2) * (east - west), lat: south + hash(seed, i, 3) * (north - south) };
          })()
        : nearTown(seed, i, 3);
    const heading = 2 * Math.PI * hash(seed, i, 4);
    const step = (100 + 400 * hash(seed, i, 5)) / 111_000;
    const nodes: PbfNode[] = [];
    for (let k = 0; k < 4; k += 1) {
      const bend = heading + (hash(seed, i, 20 + k) - 0.5);
      nodes.push({
        id: 2_000_000_000 + i * 4 + k,
        lat: start.lat + k * step * Math.sin(bend),
        lon: start.lon + (k * step * Math.cos(bend)) / Math.cos((start.lat * Math.PI) / 180),
      });
    }
    const [designation, words] = PROW[Math.floor(hash(seed, i, 6) * PROW.length)]!;
    const tags: Record<string, string> = { highway: designation === "public_footpath" ? "footway" : "track", designation };
    if (hash(seed, i, 7) < 0.75) tags.prow_ref = `${words} ${1 + Math.floor(hash(seed, i, 8) * 120)}`;
    else if (hash(seed, i, 7) < 0.8) tags.name = `${words} to ${townOf(hash(seed, i, 9)).name}`;
    return { type: "way", id, nodes, tags };
  }
  const { lat, lon, town } = nearTown(seed, i, 1);
  const tags: Record<string, string> = {};
  if (u < 0.9678) {
    // Food and supplies: shops of a chain, with its brand; independent shops of a name of their own.
    const [key, value] = SHOPS[Math.floor(hash(seed, i, 30) * SHOPS.length)]!;
    tags[key] = value;
    const kind = hash(seed, i, 31);
    if (kind < 0.55) {
      const chain = CHAINS[Math.floor(hash(seed, i, 32) * CHAINS.length)]!;
      tags.name = chain;
      tags.brand = chain;
    } else if (kind < 0.93)
      tags.name = `${town.name} ${["Stores", "Bakery", "Pharmacy", "Mini Market", "Butchers"][Math.floor(hash(seed, i, 33) * 5)]}`;
    if (hash(seed, i, 34) < 0.4) tags["addr:postcode"] = postcodeAt(lon, lat);
    if (hash(seed, i, 35) < 0.02) tags.wikidata = `Q${1_000_000 + (i % 5_000)}`;
  } else if (u < 0.9806) {
    tags.amenity = ["police", "fire_station", "police"][Math.floor(hash(seed, i, 40) * 3)]!;
    tags.name = `${town.name} ${tags.amenity === "police" ? "Police Station" : "Fire Station"}`;
    if (hash(seed, i, 41) < 0.2) tags.wikidata = `Q${2_000_000 + i}`;
  } else if (u < 0.991) {
    tags.military = "danger_area";
    if (hash(seed, i, 42) < 0.5) tags.name = `${town.name} Range`;
  } else if (u < 0.9937 + 0.0034) {
    tags.amenity = "hospital";
    tags.name = `${town.name} ${["General Hospital", "Community Hospital", "Infirmary"][Math.floor(hash(seed, i, 43) * 3)]}`;
    if (hash(seed, i, 44) < 0.6) tags.wikidata = `Q${3_000_000 + i}`;
  } else {
    tags.emergency = "assembly_point";
    if (hash(seed, i, 45) < 0.5) tags.name = `${town.name} assembly point`;
  }
  return { type: "node", id, lat, lon, tags };
}

/**
 * Writes a country's file: objects `first` to `first + count` of `seed` (and, with `alsoFrom`, the first `alsoFrom.count`
 * of another), nodes first and then ways, 8,000 to a block. Returns how many objects it holds.
 */
export function writeCountryPbf(
  file: string,
  parts: Array<{ seed: number; first: number; count: number }>,
  timestamp = Date.UTC(2026, 11, 20) / 1000,
): number {
  const out = fs.openSync(file, "w");
  try {
    fs.writeSync(out, pbfHeaderBlob({ timestamp, bbox: COUNTRY_BOX }));
    let objects = 0;
    // Nodes: the places that are points, and the points of every line, in order of id as osmium writes them.
    let points: PbfNode[] = [];
    let lines: PbfNode[] = [];
    const flushPoints = (all = false) => {
      while (points.length >= 8_000 || (all && points.length > 0)) {
        fs.writeSync(out, pbfDataBlob({ nodes: points.splice(0, 8_000) }));
      }
    };
    for (const { seed, first, count } of parts)
      for (let i = first; i < first + count; i += 1) {
        const object = objectAt(seed, i);
        if (object.type === "node") points.push({ id: object.id + seed * 10_000_000, lat: object.lat, lon: object.lon, tags: object.tags });
        flushPoints();
      }
    flushPoints(true);
    for (const { seed, first, count } of parts)
      for (let i = first; i < first + count; i += 1) {
        const object = objectAt(seed, i);
        if (object.type === "way") lines.push(...object.nodes.map((node) => ({ ...node, id: node.id + seed * 40_000_000 })));
        while (lines.length >= 8_000) fs.writeSync(out, pbfDataBlob({ nodes: lines.splice(0, 8_000) }));
      }
    if (lines.length > 0) fs.writeSync(out, pbfDataBlob({ nodes: lines }));
    lines = [];
    let ways: PbfWay[] = [];
    for (const { seed, first, count } of parts)
      for (let i = first; i < first + count; i += 1) {
        objects += 1;
        const object = objectAt(seed, i);
        if (object.type !== "way") continue;
        ways.push({ id: object.id + seed * 10_000_000, refs: object.nodes.map((node) => node.id + seed * 40_000_000), tags: object.tags });
        if (ways.length >= 8_000) {
          fs.writeSync(out, pbfDataBlob({ ways }));
          ways = [];
        }
      }
    if (ways.length > 0) fs.writeSync(out, pbfDataBlob({ ways }));
    points = [];
    return objects;
  } finally {
    fs.closeSync(out);
  }
}

const FSA_SUFFIXES = [" Ltd", " (Retail)", "", " Store", " UK Ltd"];

/** A business as the Food Standards Agency's API lists it, with what Outpost reads (adapters/fsa.ts). */
export interface FsaEstablishment {
  FHRSID: number;
  BusinessName: string;
  BusinessType: string;
  BusinessTypeID: number;
  PostCode?: string;
  geocode: { latitude: string; longitude: string };
}

/**
 * The Food Standards Agency's retailers among a country's objects `0` to `count` of `seed`: for most of its shops a record
 * of the Agency's own, a few metres to a hundred away (its position is often the postcode's), under the same name or the
 * company's; and as many again that OpenStreetMap does not map.
 */
export function* fsaEstablishments(seed: number, count: number): Generator<FsaEstablishment> {
  const record = (n: number, name: string, lat: number, lon: number, postcode: string | undefined): FsaEstablishment => ({
    FHRSID: 500_000 + n,
    BusinessName: name,
    BusinessType: "Retailers - other",
    BusinessTypeID: 4613,
    ...(postcode ? { PostCode: postcode } : {}),
    geocode: { latitude: lat.toFixed(6), longitude: lon.toFixed(6) },
  });
  let n = 0;
  for (let i = 0; i < count; i += 1) {
    const object = objectAt(seed, i);
    if (object.type !== "node" || !(object.tags.shop || object.tags.amenity === "pharmacy") || !object.tags.name) continue;
    if (hash(seed, i, 50) > 0.7) continue;
    const metres = 5 + 120 * hash(seed, i, 51);
    const a = 2 * Math.PI * hash(seed, i, 52);
    const lat = object.lat + (metres / 111_000) * Math.sin(a);
    const lon = object.lon + (metres / 111_000 / Math.cos((object.lat * Math.PI) / 180)) * Math.cos(a);
    const name = `${object.tags.name}${FSA_SUFFIXES[Math.floor(hash(seed, i, 53) * FSA_SUFFIXES.length)]}`;
    yield record(n++, name, lat, lon, hash(seed, i, 54) < 0.8 ? postcodeAt(object.lon, object.lat) : undefined);
    // A shop the map does not have, in the same town.
    const other = nearTown(seed + 1, i, 1);
    yield record(
      n++,
      `${other.town.name} ${["News", "Wines", "Express", "Superstore"][i % 4]}`,
      other.lat,
      other.lon,
      postcodeAt(other.lon, other.lat),
    );
  }
}

/** The Agency's answer for those businesses, as the file a download of it is. */
export function writeFsaAnswer(file: string, seed: number, count: number): number {
  const establishments = [...fsaEstablishments(seed, count)];
  fs.writeFileSync(
    file,
    JSON.stringify({ meta: { extractDate: "2026-12-01T00:00:00", itemCount: establishments.length }, establishments }),
  );
  return establishments.length;
}

/**
 * Wikidata's answer for nuclear sites, as the file a download of it is: the three the country maps (`NUCLEAR_ITEMS`, a
 * little apart from where the map has them and under another name: found from the map's side by the item it names), and
 * `others` abroad.
 */
export function writeWikidataNuclear(file: string, seed: number, others: number): number {
  const binding = (q: string, name: string, lat: number, lon: number) => ({
    item: { type: "uri", value: `http://www.wikidata.org/entity/${q}` },
    itemLabel: { type: "literal", value: name },
    coord: { type: "literal", value: `Point(${lon.toFixed(5)} ${lat.toFixed(5)})` },
  });
  const bindings = [];
  for (let k = 0; k < NUCLEAR_AT.length; k += 1) {
    const object = objectAt(seed, NUCLEAR_AT[k]!) as Extract<CountryObject, { type: "node" }>;
    bindings.push(binding(NUCLEAR_ITEMS[k]!, `Made-up Nuclear Power Station ${k + 1}`, object.lat + 0.002, object.lon + 0.002));
  }
  for (let k = 0; k < others; k += 1)
    bindings.push(binding(`Q${910_000 + k}`, `Made-up plant abroad ${k}`, -40 + 80 * hash(seed, k, 60), -170 + 160 * hash(seed, k, 61)));
  fs.writeFileSync(file, JSON.stringify({ head: { vars: ["item", "itemLabel", "coord"] }, results: { bindings } }));
  return bindings.length;
}

/**
 * A file a person might import: the country's hospitals and police and fire stations among objects `0` to `count`, under
 * the same names a few hundred metres from where the map has them (as a council's list might place them), some with an
 * id of the list's own and some with none, and a few listed twice, the same in every way.
 */
export function writeImportCsv(file: string, seed: number, count: number): number {
  const lines = ["name,lat,lon,layer,kind,country,provenance,publisher,license,accuracy,source_id"];
  for (let i = 0; i < count; i += 1) {
    const object = objectAt(seed, i);
    if (object.type !== "node" || !object.tags.name) continue;
    const layer =
      object.tags.amenity === "hospital"
        ? "hospitals"
        : object.tags.amenity === "police" || object.tags.amenity === "fire_station"
          ? "emergency"
          : null;
    if (!layer || hash(seed, i, 70) > 0.6) continue;
    const metres = 50 + 900 * hash(seed, i, 71);
    const a = 2 * Math.PI * hash(seed, i, 72);
    const lat = (object.lat + (metres / 111_000) * Math.sin(a)).toFixed(5);
    const lon = (object.lon + (metres / 111_000 / Math.cos((object.lat * Math.PI) / 180)) * Math.cos(a)).toFixed(5);
    const id = hash(seed, i, 73) < 0.5 ? `list-${i}` : "";
    const line = `${object.tags.name},${lat},${lon},${layer},Listed,GB,public-record,A council,OGL v3.0,As listed,${id}`;
    lines.push(line);
    if (hash(seed, i, 74) < 0.1) lines.push(line);
  }
  fs.writeFileSync(file, `${lines.join("\n")}\n`);
  return lines.length - 1;
}
