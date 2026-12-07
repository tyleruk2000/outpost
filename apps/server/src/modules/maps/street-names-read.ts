/**
 * The named streets of an OpenStreetMap `.osm.pbf` file (a country's source file), one per
 * street and place rather than one per way, for place search. Pure reading: what is done
 * with the streets is the caller's (street-names.ts).
 *
 * What a street is: a way with a `name` and a `highway` that people live on or travel along
 * (STREET_HIGHWAYS below): every class of road from motorway to service road and track, a
 * pedestrian street or square, and the paths people are directed along by name (footway,
 * path, cycleway, bridleway). Slip roads (`*_link`), steps, platforms and roads proposed or
 * under construction are not streets anyone looks for by name. Every one needs its own name:
 * an unnamed way is never a street here, whatever its class.
 *
 * One street, not one way: OpenStreetMap splits a street wherever a tag changes (a bridge, a
 * speed limit, a one-way stretch). Ways of the same name, near the same settlement, that touch
 * or come within MERGE_METERS of each other are one street, placed at the middle of their
 * combined extent, with how far that extent reaches from it. The same name in two towns stays
 * two streets: ways are put with the settlement nearest them first (a `place` node of the file:
 * a city, town, village, hamlet or suburb within its reach), so a road running from one village
 * to the next is two streets, one in each, as Ordnance Survey's OS Open Names has it.
 *
 * Memory grows with the named streets, not with the size of the file, and is held in typed
 * arrays rather than objects: for each way its name (shared by every way of that name), its
 * class and up to MAX_POINTS of its nodes (its ends and points spread along it, enough for its
 * extent and for ends that touch), then the positions of only those nodes. Two straight reads
 * of the file: the ways and places first, then the positions. The reader yields to the event
 * loop at every block it reads and every few thousand streets it puts together.
 */
import fs from "node:fs";
import { yieldToEventLoop } from "../../core/event-loop.ts";
import { type Block, blobs, PbfError, Proto, readBlock, readHeader } from "../layers/adapters/pbf.ts";

/** How close two ways of one name must come to be one street, in metres. */
export const MERGE_METERS = 300;
/** At most this many of a way's nodes are kept: its two ends and points spread between them. */
const MAX_POINTS = 6;
/** Other names longer than this, all together, are cut at a name. */
const MAX_OTHER_NAMES = 400;

/**
 * The classes of `highway` read, most important first: a street of several classes (a road that
 * is tertiary in the village and unclassified beyond it) is said to be the most important.
 */
export const STREET_HIGHWAYS = [
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "unclassified",
  "residential",
  "living_street",
  "pedestrian",
  "road",
  "service",
  "track",
  "bridleway",
  "cycleway",
  "footway",
  "path",
] as const;
const RANK = new Map<string, number>(STREET_HIGHWAYS.map((value, index) => [value, index]));
/** Paths, said as such in a result rather than as a road. */
export const PATH_HIGHWAYS = new Set(["bridleway", "cycleway", "footway", "path"]);

/**
 * Settlements a street is put with, and how far each reaches: a street goes with the one it is
 * nearest to for that one's size (a suburb close by before the city it is part of).
 */
const PLACE_REACH: Record<string, number> = {
  city: 15_000,
  town: 6_000,
  village: 3_000,
  suburb: 2_000,
  quarter: 1_500,
  hamlet: 1_200,
  neighbourhood: 800,
};
/** A place's other names that are names a street is also called by. */
const OTHER_NAME = /^(alt_name|old_name|official_name|loc_name|short_name|name:[a-z]{2,3})$/;

export interface StreetRow {
  name: string;
  /** The other names, comma-separated, as the places table keeps them. */
  altNames: string;
  lat: number;
  lon: number;
  /** Half the diagonal of the street's extent, in metres. */
  reach: number;
  /** The most important class among its ways ("residential"). */
  highway: string;
  /** The settlement it is put with, or null where none is near. */
  settlement: string | null;
}

export interface StreetReadResult {
  /** The day the file's data is from, as its header says; null where it says none. */
  dataDate: string | null;
  ways: number;
  streets: number;
}

/** A growable array of 64-bit floats. */
class Floats {
  data = new Float64Array(1024);
  length = 0;
  push(value: number) {
    if (this.length === this.data.length) {
      const bigger = new Float64Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    this.data[this.length++] = value;
  }
  view() {
    return this.data.subarray(0, this.length);
  }
}

/** A growable array of 32-bit integers. */
class Ints {
  data = new Int32Array(1024);
  length = 0;
  push(value: number) {
    if (this.length === this.data.length) {
      const bigger = new Int32Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    this.data[this.length++] = value;
  }
}

const METRES_PER_DEGREE = 111_320;

function metresBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const x = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  return Math.hypot(x, lat2 - lat1) * METRES_PER_DEGREE;
}

/** The gap between two boxes in metres, nought where they touch or overlap. */
function gapMetres(a: ArrayLike<number>, ai: number, b: ArrayLike<number>, bi: number): number {
  // Boxes as west, south, east, north.
  const dx = Math.max(0, a[ai]! - b[bi + 2]!, b[bi]! - a[ai + 2]!);
  const dy = Math.max(0, a[ai + 1]! - b[bi + 3]!, b[bi + 1]! - a[ai + 3]!);
  const lat = (a[ai + 1]! + a[ai + 3]!) / 2;
  return Math.hypot(dx * Math.cos(lat * (Math.PI / 180)), dy) * METRES_PER_DEGREE;
}

/** The index of a string in a block's table, or -1. */
function stringIndex(block: Block, text: string): number {
  return block.strings.indexOf(text);
}

const degrees = (value: number, offset: number, granularity: number) => (offset + granularity * value) * 1e-9;

/** Every node of a block, dense or not: its id and position, and its tags only where `tagsFor` asks for them. */
function eachNode(
  block: Block,
  tagsFor: ((keys: number[], values: number[]) => boolean) | null,
  visit: (id: number, lat: number, lon: number, keys: number[] | null, values: number[] | null) => void,
): void {
  const { buf, granularity, latOffset, lonOffset } = block;
  for (const [start, end] of block.groups) {
    const group = new Proto(buf, start, end);
    for (let field = group.field(); field; field = group.field()) {
      if (field.no === 2 && field.wire === 2) {
        const [ds, de] = group.span();
        const dense = new Proto(buf, ds, de);
        let ids: number[] = [];
        let lats: number[] = [];
        let lons: number[] = [];
        let keysVals: number[] = [];
        for (let f = dense.field(); f; f = dense.field()) {
          if (f.no === 1 && f.wire === 2) ids = dense.packed(true, true);
          else if (f.no === 8 && f.wire === 2) lats = dense.packed(true, true);
          else if (f.no === 9 && f.wire === 2) lons = dense.packed(true, true);
          else if (f.no === 10 && f.wire === 2 && tagsFor) keysVals = dense.packed(false, false);
          else dense.skip(f.wire);
        }
        let k = 0;
        for (let i = 0; i < ids.length; i += 1) {
          let keys: number[] | null = null;
          let values: number[] | null = null;
          if (tagsFor && keysVals.length > 0) {
            keys = [];
            values = [];
            while (k < keysVals.length && keysVals[k] !== 0) {
              keys.push(keysVals[k]!);
              values.push(keysVals[k + 1]!);
              k += 2;
            }
            k += 1;
            if (keys.length === 0 || !tagsFor(keys, values)) {
              keys = null;
              values = null;
            }
          }
          visit(ids[i]!, degrees(lats[i]!, latOffset, granularity), degrees(lons[i]!, lonOffset, granularity), keys, values);
        }
      } else if (field.no === 1 && field.wire === 2) {
        const [ns, ne] = group.span();
        const node = new Proto(buf, ns, ne);
        let id = 0;
        let lat = 0;
        let lon = 0;
        let keys: number[] = [];
        let values: number[] = [];
        for (let f = node.field(); f; f = node.field()) {
          if (f.no === 1 && f.wire === 0) id = node.svarint();
          else if (f.no === 2 && f.wire === 2) keys = node.packed(false, false);
          else if (f.no === 3 && f.wire === 2) values = node.packed(false, false);
          else if (f.no === 8 && f.wire === 0) lat = node.svarint();
          else if (f.no === 9 && f.wire === 0) lon = node.svarint();
          else node.skip(f.wire);
        }
        const wanted = tagsFor && keys.length > 0 && tagsFor(keys, values);
        visit(id, degrees(lat, latOffset, granularity), degrees(lon, lonOffset, granularity), wanted ? keys : null, wanted ? values : null);
      } else group.skip(field.wire);
    }
  }
}

/** Splits an OpenStreetMap value of several names ("Old Road;Mill Lane"). */
const namesIn = (value: string) =>
  value
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);

export async function readStreets(
  filePath: string,
  options: {
    /** Called with each few thousand streets, in order: the caller writes them. */
    onStreets: (rows: StreetRow[]) => Promise<void>;
    progress?: (current: number, total: number, message: string) => void;
    signal?: AbortSignal;
    /** How many streets are handed over at once. */
    batch?: number;
  },
): Promise<StreetReadResult> {
  const { signal } = options;
  const batchSize = options.batch ?? 2_000;
  let dataDate: string | null = null;
  let headerSeen = false;
  const total = (await fs.promises.stat(filePath)).size;

  // ── Pass 1: the named streets' ways, and the settlements ──
  const names = new Map<string, number>();
  const nameText: string[] = [];
  const intern = (text: string) => {
    let id = names.get(text);
    if (id === undefined) {
      id = nameText.length;
      names.set(text, id);
      nameText.push(text);
    }
    return id;
  };
  const wayName = new Ints();
  const wayOther = new Ints();
  const wayRank = new Ints();
  const wayFirst = new Ints();
  const wayCount = new Ints();
  const refs = new Floats();
  const placeLat: number[] = [];
  const placeLon: number[] = [];
  const placeName: string[] = [];
  const placeReach: number[] = [];
  const allRefs: number[] = [];

  let blocks = 0;
  for await (const blob of blobs(filePath, signal)) {
    if (blob.type === "OSMHeader") {
      const header = readHeader(blob.data);
      dataDate = header.timestamp?.slice(0, 10) ?? null;
      headerSeen = true;
      continue;
    }
    if (blob.type !== "OSMData") continue;
    if (!headerSeen) throw new PbfError("This is not an OpenStreetMap PBF file: it has no header.");
    const block = readBlock(blob.data);
    const { strings } = block;
    const nameKey = stringIndex(block, "name");
    if (nameKey < 0) continue;
    const placeKey = stringIndex(block, "place");
    const highwayKey = stringIndex(block, "highway");

    if (placeKey >= 0) {
      eachNode(
        block,
        (keys) => keys.includes(placeKey),
        (_id, lat, lon, keys, values) => {
          if (!keys || !values) return;
          let reach = 0;
          let name = "";
          for (let i = 0; i < keys.length; i += 1) {
            if (keys[i] === placeKey) reach = PLACE_REACH[strings[values[i]!] ?? ""] ?? 0;
            else if (keys[i] === nameKey) name = (strings[values[i]!] ?? "").trim();
          }
          if (reach === 0 || !name) return;
          placeLat.push(lat);
          placeLon.push(lon);
          placeName.push(name);
          placeReach.push(reach);
        },
      );
    }

    if (highwayKey >= 0) {
      const { buf } = block;
      for (const [start, end] of block.groups) {
        const group = new Proto(buf, start, end);
        for (let field = group.field(); field; field = group.field()) {
          if (field.no !== 3 || field.wire !== 2) {
            group.skip(field.wire);
            continue;
          }
          const [ws, we] = group.span();
          const way = new Proto(buf, ws, we);
          let keys: number[] = [];
          let values: number[] = [];
          let refsSpan: [number, number] | null = null;
          for (let f = way.field(); f; f = way.field()) {
            if (f.no === 2 && f.wire === 2) keys = way.packed(false, false);
            else if (f.no === 3 && f.wire === 2) values = way.packed(false, false);
            else if (f.no === 8 && f.wire === 2) refsSpan = way.span();
            else way.skip(f.wire);
          }
          if (!refsSpan) continue;
          let rank = -1;
          let name = "";
          let others: string[] | null = null;
          for (let i = 0; i < keys.length; i += 1) {
            const key = keys[i]!;
            if (key === highwayKey) rank = RANK.get(strings[values[i]!] ?? "") ?? -1;
            else if (key === nameKey) name = (strings[values[i]!] ?? "").trim();
          }
          if (rank < 0 || !name || name.length > 200) continue;
          for (let i = 0; i < keys.length; i += 1) {
            const key = strings[keys[i]!] ?? "";
            if (key === "name" || !OTHER_NAME.test(key)) continue;
            for (const other of namesIn(strings[values[i]!] ?? "")) {
              if (other === name || other.length > 200) continue;
              if (others) others.push(other);
              else others = [other];
            }
          }
          // The way's nodes, of which only its ends and a few points between are kept.
          allRefs.length = 0;
          const inner = new Proto(buf, refsSpan[0], refsSpan[1]);
          let last = 0;
          while (inner.pos < refsSpan[1]) {
            last += inner.svarint();
            allRefs.push(last);
          }
          if (allRefs.length === 0) continue;
          const kept = Math.min(allRefs.length, MAX_POINTS);
          wayFirst.push(refs.length);
          wayCount.push(kept);
          for (let k = 0; k < kept; k += 1) {
            const at = kept === allRefs.length ? k : Math.round((k * (allRefs.length - 1)) / (kept - 1));
            refs.push(allRefs[at]!);
          }
          wayName.push(intern(name));
          wayOther.push(others ? intern([...new Set(others)].join(",")) : -1);
          wayRank.push(rank);
        }
      }
    }
    blocks += 1;
    if (blocks % 20 === 0) options.progress?.(blob.offset, total * 2, "Reading the streets");
  }
  if (!headerSeen) throw new PbfError("This is not an OpenStreetMap PBF file: it has no header.");
  const ways = wayName.length;
  options.progress?.(total, total * 2, "Reading the streets");
  if (ways === 0) return { dataDate, ways: 0, streets: 0 };

  // ── Pass 2: where the kept nodes are ──
  const ids = Float64Array.from(refs.view()).sort();
  let unique = 0;
  for (let i = 0; i < ids.length; i += 1) if (i === 0 || ids[i] !== ids[unique - 1]) ids[unique++] = ids[i]!;
  const needed = ids.subarray(0, unique);
  const latE7 = new Int32Array(unique).fill(0x7fffffff);
  const lonE7 = new Int32Array(unique);
  const find = (id: number) => {
    let low = 0;
    let high = unique - 1;
    while (low <= high) {
      const middle = (low + high) >>> 1;
      const value = needed[middle]!;
      if (value === id) return middle;
      if (value < id) low = middle + 1;
      else high = middle - 1;
    }
    return -1;
  };
  // Geofabrik's files are sorted by id: the nodes wanted are found by walking along beside them, and by
  // looking each up only in a file that is not sorted.
  let cursor = 0;
  let previous = -Infinity;
  let sorted = true;
  for await (const blob of blobs(filePath, signal)) {
    if (blob.type !== "OSMData") continue;
    eachNode(readBlock(blob.data), null, (id, lat, lon) => {
      let at = -1;
      if (sorted && id < previous) sorted = false;
      previous = id;
      if (sorted) {
        while (cursor < unique && needed[cursor]! < id) cursor += 1;
        if (cursor < unique && needed[cursor] === id) at = cursor;
      } else at = find(id);
      if (at >= 0) {
        latE7[at] = Math.round(lat * 1e7);
        lonE7[at] = Math.round(lon * 1e7);
      }
    });
    options.progress?.(total + blob.offset, total * 2, "Finding where the streets are");
  }

  // Each way's box, from the nodes the file holds (an extract cuts some off at its edge).
  const boxes = new Float64Array(ways * 4);
  const present = new Uint8Array(ways);
  for (let w = 0; w < ways; w += 1) {
    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    const first = wayFirst.data[w]!;
    for (let k = 0; k < wayCount.data[w]!; k += 1) {
      const at = find(refs.data[first + k]!);
      if (at < 0 || latE7[at] === 0x7fffffff) continue;
      const lat = latE7[at]! / 1e7;
      const lon = lonE7[at]! / 1e7;
      if (lon < west) west = lon;
      if (lon > east) east = lon;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    }
    if (west === Infinity) continue;
    present[w] = 1;
    boxes.set([west, south, east, north], w * 4);
    if (w % 50_000 === 0) {
      await yieldToEventLoop();
      signal?.throwIfAborted();
    }
  }
  refs.data = new Float64Array(0);

  // ── The settlement each way is nearest to, for its size ──
  const CELL = 0.06;
  const cellOf = (lat: number, lon: number) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`;
  const grid = new Map<string, number[]>();
  const cities: number[] = [];
  for (let p = 0; p < placeName.length; p += 1) {
    if (placeReach[p]! > 6_000) {
      cities.push(p);
      continue;
    }
    const key = cellOf(placeLat[p]!, placeLon[p]!);
    const list = grid.get(key);
    if (list) list.push(p);
    else grid.set(key, [p]);
  }
  const settlementOf = (lat: number, lon: number): number => {
    let best = -1;
    let bestShare = 1;
    const consider = (p: number) => {
      const share = metresBetween(lat, lon, placeLat[p]!, placeLon[p]!) / placeReach[p]!;
      if (share <= bestShare) {
        bestShare = share;
        best = p;
      }
    };
    const row = Math.floor(lat / CELL);
    const column = Math.floor(lon / CELL);
    for (let r = row - 2; r <= row + 2; r += 1)
      for (let c = column - 2; c <= column + 2; c += 1) for (const p of grid.get(`${r}:${c}`) ?? []) consider(p);
    for (const p of cities) consider(p);
    return best;
  };
  const waySettlement = new Int32Array(ways);
  for (let w = 0; w < ways; w += 1) {
    waySettlement[w] = present[w] ? settlementOf((boxes[w * 4 + 1]! + boxes[w * 4 + 3]!) / 2, (boxes[w * 4]! + boxes[w * 4 + 2]!) / 2) : -1;
    if (w % 50_000 === 0) {
      await yieldToEventLoop();
      signal?.throwIfAborted();
    }
  }

  // ── Ways of one name and settlement that touch or come close: one street ──
  const order = Int32Array.from({ length: ways }, (_, w) => w).filter((w) => present[w] === 1);
  order.sort((a, b) => wayName.data[a]! - wayName.data[b]! || waySettlement[a]! - waySettlement[b]! || boxes[a * 4]! - boxes[b * 4]!);
  const parent = new Int32Array(ways);
  for (let w = 0; w < ways; w += 1) parent[w] = w;
  const root = (w: number): number => {
    let at = w;
    while (parent[at] !== at) {
      parent[at] = parent[parent[at]!]!;
      at = parent[at]!;
    }
    return at;
  };

  let streets = 0;
  let pending: StreetRow[] = [];
  const flush = async () => {
    if (pending.length === 0) return;
    const rows = pending;
    pending = [];
    await options.onStreets(rows);
    await yieldToEventLoop();
    signal?.throwIfAborted();
  };

  let said = 0;
  for (let start = 0; start < order.length; ) {
    const first = order[start]!;
    let end = start + 1;
    while (end < order.length && wayName.data[order[end]!] === wayName.data[first] && waySettlement[order[end]!] === waySettlement[first])
      end += 1;
    // Sorted by their west edge: each is compared only with those before it whose east edge could still be near.
    const slack =
      MERGE_METERS /
      (METRES_PER_DEGREE * Math.max(0.05, Math.cos(((boxes[first * 4 + 1]! + boxes[first * 4 + 3]!) / 2) * (Math.PI / 180))));
    const open: number[] = [];
    for (let i = start; i < end; i += 1) {
      const way = order[i]!;
      const west = boxes[way * 4]!;
      let kept = 0;
      for (const other of open) {
        if (boxes[other * 4 + 2]! + slack < west) continue;
        open[kept++] = other;
        if (root(other) !== root(way) && gapMetres(boxes, other * 4, boxes, way * 4) <= MERGE_METERS) parent[root(other)] = root(way);
      }
      open.length = kept;
      open.push(way);
    }
    // One row for each street found.
    const groups = new Map<number, number[]>();
    for (let i = start; i < end; i += 1) {
      const way = order[i]!;
      const top = root(way);
      const list = groups.get(top);
      if (list) list.push(way);
      else groups.set(top, [way]);
    }
    for (const members of groups.values()) {
      let west = Infinity;
      let south = Infinity;
      let east = -Infinity;
      let north = -Infinity;
      let rank: number = STREET_HIGHWAYS.length;
      const others = new Set<string>();
      for (const way of members) {
        west = Math.min(west, boxes[way * 4]!);
        south = Math.min(south, boxes[way * 4 + 1]!);
        east = Math.max(east, boxes[way * 4 + 2]!);
        north = Math.max(north, boxes[way * 4 + 3]!);
        rank = Math.min(rank, wayRank.data[way]!);
        const other = wayOther.data[way]!;
        if (other >= 0) for (const each of nameText[other]!.split(",")) others.add(each);
      }
      const name = nameText[wayName.data[first]!]!;
      let altNames = "";
      for (const other of others) {
        if (other === name) continue;
        if (altNames.length + other.length + 1 > MAX_OTHER_NAMES) break;
        altNames = altNames ? `${altNames},${other}` : other;
      }
      const lat = (south + north) / 2;
      const lon = (west + east) / 2;
      const settlement = waySettlement[first]!;
      pending.push({
        name,
        altNames,
        lat: Math.round(lat * 1e6) / 1e6,
        lon: Math.round(lon * 1e6) / 1e6,
        reach: Math.round(metresBetween(south, west, north, east) / 2),
        highway: (STREET_HIGHWAYS as readonly string[])[rank]!,
        settlement: settlement >= 0 ? placeName[settlement]! : null,
      });
      streets += 1;
      if (pending.length >= batchSize) await flush();
    }
    if (streets - said >= 20_000) {
      said = streets;
      options.progress?.(total * 2, total * 2, `Putting the streets together (${streets.toLocaleString("en-GB")})`);
    }
    start = end;
  }
  await flush();
  return { dataDate, ways, streets };
}
