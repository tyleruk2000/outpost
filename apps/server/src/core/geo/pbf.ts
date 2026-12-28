/**
 * Reading an OpenStreetMap `.osm.pbf` file, as Geofabrik publishes them, for the few
 * tags the reference layers want. No library: the format is a sequence of blobs, each
 * zlib-compressed protocol buffers (https://wiki.openstreetmap.org/wiki/PBF_Format), and
 * only the fields used here are decoded.
 *
 * The file is read from start to end once: nodes whose tags match become features at
 * once, and ways and relations whose tags match are set aside in a file of the reader's
 * own. Then the ways relations are made of are looked for, and the positions of every
 * point those ways need, reading again only the part of the file they are in. Memory is
 * bounded whatever the file and however much of it matched: see `readPbf`.
 *
 * Refused with a plain message: blobs compressed other than by zlib (LZMA, Zstandard),
 * files that need a feature this reader lacks (history files), and damaged files.
 */
import fs from "node:fs";
import zlib from "node:zlib";
import type { Bbox } from "@outpost/shared";
import { yieldToEventLoop } from "../event-loop.ts";
import { assertMayOpen } from "../fs-safe.ts";
import { PermanentJobError } from "../jobs.ts";
import { classifyFood } from "./food-tags.ts";
import { classifyOsm, type OsmLayer } from "./osm-tags.ts";
import { Spool } from "./pbf-spool.ts";

const MAX_BLOB_HEADER = 64 * 1024;
const MAX_BLOB = 32 * 1024 * 1024;
const SUPPORTED_FEATURES = new Set(["OsmSchema-V0.6", "DenseNodes", "HistoricalInformation"]);

export class PbfError extends PermanentJobError {}

// ── Protocol buffers ─────────────────────────────────────────────────────────

export class Proto {
  pos = 0;
  readonly buf: Uint8Array;
  readonly end: number;
  constructor(buf: Uint8Array, start = 0, end = buf.length) {
    this.buf = buf;
    this.pos = start;
    this.end = end;
  }
  varint(): number {
    let result = 0;
    let shift = 1;
    for (let i = 0; i < 10; i += 1) {
      if (this.pos >= this.end) throw new PbfError("The file is damaged: a number runs past the end of its block.");
      const byte = this.buf[this.pos++]!;
      result += (byte & 0x7f) * shift;
      if (byte < 0x80) return result;
      shift *= 128;
    }
    throw new PbfError("The file is damaged: a number is too long.");
  }
  /** A zigzag-encoded signed number. Exact up to 2^53, which every OpenStreetMap id and position is. */
  svarint(): number {
    const n = this.varint();
    return n % 2 === 1 ? -(n + 1) / 2 : n / 2;
  }
  /** The next field: its number and wire type, or null at the end. */
  field(): { no: number; wire: number } | null {
    if (this.pos >= this.end) return null;
    const key = this.varint();
    return { no: Math.floor(key / 8), wire: key % 8 };
  }
  bytes(): Uint8Array {
    const length = this.varint();
    if (this.pos + length > this.end) throw new PbfError("The file is damaged: a block runs past its end.");
    const out = this.buf.subarray(this.pos, this.pos + length);
    this.pos += length;
    return out;
  }
  /** The bounds of a length-delimited field without copying it. */
  span(): [number, number] {
    const length = this.varint();
    const start = this.pos;
    if (start + length > this.end) throw new PbfError("The file is damaged: a block runs past its end.");
    this.pos += length;
    return [start, start + length];
  }
  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) {
      // Read the length first: `pos += varint()` would add it to where the length began.
      const length = this.varint();
      this.pos += length;
    } else if (wire === 5) this.pos += 4;
    else throw new PbfError(`The file is damaged: an unknown field type (${wire}).`);
  }
  packed(signed: boolean, delta: boolean): number[] {
    const [start, end] = this.span();
    const inner = new Proto(this.buf, start, end);
    const out: number[] = [];
    let last = 0;
    while (inner.pos < end) {
      const value = signed ? inner.svarint() : inner.varint();
      last = delta ? last + value : value;
      out.push(last);
    }
    return out;
  }
}

export const decoder = new TextDecoder("utf-8");

// ── Blobs ────────────────────────────────────────────────────────────────────

export interface Blob {
  type: string;
  data: Uint8Array;
  /** Bytes of the file read so far, for progress: where this blob ends. */
  offset: number;
  /** Where this blob starts in the file. */
  start: number;
}

/** The blobs of a file, or of the part of it from one blob's start to another's end. */
export async function* blobs(filePath: string, signal?: AbortSignal, part?: { start: number; end: number }): AsyncGenerator<Blob> {
  assertMayOpen(filePath);
  const handle = await fs.promises.open(filePath, "r");
  try {
    const size = part ? Math.min(part.end, (await handle.stat()).size) : (await handle.stat()).size;
    let offset = part ? part.start : 0;
    const read = async (length: number): Promise<Buffer> => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      if (bytesRead < length) throw new PbfError("The file ends in the middle of a block: it is incomplete or damaged.");
      offset += length;
      return buffer;
    };
    while (offset < size) {
      signal?.throwIfAborted();
      const start = offset;
      const headerLength = (await read(4)).readUInt32BE(0);
      if (headerLength === 0 || headerLength > MAX_BLOB_HEADER)
        throw new PbfError("This is not an OpenStreetMap PBF file, or it is damaged.");
      const header = new Proto(await read(headerLength));
      let type = "";
      let dataSize = -1;
      for (let field = header.field(); field; field = header.field()) {
        if (field.no === 1 && field.wire === 2) type = decoder.decode(header.bytes());
        else if (field.no === 3 && field.wire === 0) dataSize = header.varint();
        else header.skip(field.wire);
      }
      if (dataSize < 0 || dataSize > MAX_BLOB) throw new PbfError("This is not an OpenStreetMap PBF file, or it is damaged.");
      const blob = new Proto(await read(dataSize));
      let raw: Uint8Array | null = null;
      let zipped: Uint8Array | null = null;
      let rawSize = 0;
      for (let field = blob.field(); field; field = blob.field()) {
        if (field.no === 1 && field.wire === 2) raw = blob.bytes();
        else if (field.no === 2 && field.wire === 0) rawSize = blob.varint();
        else if (field.no === 3 && field.wire === 2) zipped = blob.bytes();
        else if (field.no >= 4 && field.no <= 7 && field.wire === 2) {
          throw new PbfError("This file is compressed in a way Outpost does not read (only zlib). Geofabrik's extracts are zlib.");
        } else blob.skip(field.wire);
      }
      let data: Uint8Array;
      if (raw) data = raw;
      else if (zipped) {
        if (rawSize > MAX_BLOB) throw new PbfError("A block of the file is larger than the format allows.");
        try {
          data = zlib.inflateSync(zipped, { maxOutputLength: MAX_BLOB });
        } catch {
          throw new PbfError("A block of the file could not be decompressed: it is damaged.");
        }
      } else data = new Uint8Array(0);
      yield { type, data, offset, start };
    }
  } finally {
    await handle.close();
  }
}

// ── Primitive blocks ─────────────────────────────────────────────────────────

export interface Block {
  strings: string[];
  granularity: number;
  latOffset: number;
  lonOffset: number;
  groups: Array<[number, number]>;
  buf: Uint8Array;
}

export function readBlock(data: Uint8Array): Block {
  const p = new Proto(data);
  const block: Block = { strings: [], granularity: 100, latOffset: 0, lonOffset: 0, groups: [], buf: data };
  for (let field = p.field(); field; field = p.field()) {
    if (field.no === 1 && field.wire === 2) {
      const [start, end] = p.span();
      const table = new Proto(data, start, end);
      for (let f = table.field(); f; f = table.field()) {
        if (f.no === 1 && f.wire === 2) block.strings.push(decoder.decode(table.bytes()));
        else table.skip(f.wire);
      }
    } else if (field.no === 2 && field.wire === 2) block.groups.push(p.span());
    else if (field.no === 17 && field.wire === 0) block.granularity = p.varint();
    else if (field.no === 19 && field.wire === 0) block.latOffset = p.svarint();
    else if (field.no === 20 && field.wire === 0) block.lonOffset = p.svarint();
    else p.skip(field.wire);
  }
  return block;
}

const degrees = (value: number, offset: number, granularity: number) => (offset + granularity * value) * 1e-9;

function tagsOf(strings: string[], keys: number[], values: number[]): Record<string, string> {
  const tags: Record<string, string> = {};
  for (let i = 0; i < keys.length; i += 1) {
    const key = strings[keys[i]!];
    const value = strings[values[i]!];
    if (key !== undefined && value !== undefined) tags[key] = value;
  }
  return tags;
}

/** Calls back for each node in a block (dense or not), with its tags only when asked. */
function eachNode(
  block: Block,
  wantTags: boolean,
  visit: (id: number, lat: number, lon: number, tags: Record<string, string> | null) => void,
): void {
  const { buf, strings, granularity, latOffset, lonOffset } = block;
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
          else if (f.no === 10 && f.wire === 2 && wantTags) keysVals = dense.packed(false, false);
          else dense.skip(f.wire);
        }
        let k = 0;
        for (let i = 0; i < ids.length; i += 1) {
          let tags: Record<string, string> | null = null;
          if (wantTags && keysVals.length > 0) {
            tags = {};
            while (k < keysVals.length && keysVals[k] !== 0) {
              const key = strings[keysVals[k]!];
              const value = strings[keysVals[k + 1]!];
              if (key !== undefined && value !== undefined) tags[key] = value;
              k += 2;
            }
            k += 1;
          }
          visit(ids[i]!, degrees(lats[i]!, latOffset, granularity), degrees(lons[i]!, lonOffset, granularity), tags);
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
        visit(
          id,
          degrees(lat, latOffset, granularity),
          degrees(lon, lonOffset, granularity),
          wantTags ? tagsOf(strings, keys, values) : null,
        );
      } else group.skip(field.wire);
    }
  }
}

export function eachWay(block: Block, visit: (id: number, tags: () => Record<string, string>, refs: () => number[]) => void): void {
  const { buf, strings } = block;
  for (const [start, end] of block.groups) {
    const group = new Proto(buf, start, end);
    for (let field = group.field(); field; field = group.field()) {
      if (field.no !== 3 || field.wire !== 2) {
        group.skip(field.wire);
        continue;
      }
      const [ws, we] = group.span();
      const way = new Proto(buf, ws, we);
      let id = 0;
      let keys: number[] = [];
      let values: number[] = [];
      let refsSpan: [number, number] | null = null;
      for (let f = way.field(); f; f = way.field()) {
        if (f.no === 1 && f.wire === 0) id = way.varint();
        else if (f.no === 2 && f.wire === 2) keys = way.packed(false, false);
        else if (f.no === 3 && f.wire === 2) values = way.packed(false, false);
        // Only where the refs are is noted: most ways are not wanted, and their refs are never decoded.
        else if (f.no === 8 && f.wire === 2) refsSpan = way.span();
        else way.skip(f.wire);
      }
      visit(
        id,
        () => tagsOf(strings, keys, values),
        () => {
          if (!refsSpan) return [];
          const refs: number[] = [];
          const inner = new Proto(buf, refsSpan[0], refsSpan[1]);
          let last = 0;
          while (inner.pos < refsSpan[1]) {
            last += inner.svarint();
            refs.push(last);
          }
          return refs;
        },
      );
    }
  }
}

export function eachRelation(
  block: Block,
  visit: (id: number, tags: Record<string, string>, ways: Array<{ ref: number; role: string }>) => void,
): void {
  const { buf, strings } = block;
  for (const [start, end] of block.groups) {
    const group = new Proto(buf, start, end);
    for (let field = group.field(); field; field = group.field()) {
      if (field.no !== 4 || field.wire !== 2) {
        group.skip(field.wire);
        continue;
      }
      const [rs, re] = group.span();
      const relation = new Proto(buf, rs, re);
      let id = 0;
      let keys: number[] = [];
      let values: number[] = [];
      let roles: number[] = [];
      let members: number[] = [];
      let types: number[] = [];
      for (let f = relation.field(); f; f = relation.field()) {
        if (f.no === 1 && f.wire === 0) id = relation.varint();
        else if (f.no === 2 && f.wire === 2) keys = relation.packed(false, false);
        else if (f.no === 3 && f.wire === 2) values = relation.packed(false, false);
        else if (f.no === 8 && f.wire === 2) roles = relation.packed(false, false);
        else if (f.no === 9 && f.wire === 2) members = relation.packed(true, true);
        else if (f.no === 10 && f.wire === 2) types = relation.packed(false, false);
        else relation.skip(f.wire);
      }
      const tags = tagsOf(strings, keys, values);
      const ways: Array<{ ref: number; role: string }> = [];
      for (let i = 0; i < members.length; i += 1) if (types[i] === 1) ways.push({ ref: members[i]!, role: strings[roles[i]!] ?? "" });
      visit(id, tags, ways);
    }
  }
}

// ── Reading a file ───────────────────────────────────────────────────────────

export interface PbfHeader {
  /** The replication timestamp: when the data is from, as the file says. */
  timestamp: string | null;
  bbox: Bbox | null;
}

export function readHeader(data: Uint8Array): PbfHeader {
  const p = new Proto(data);
  const header: PbfHeader = { timestamp: null, bbox: null };
  for (let field = p.field(); field; field = p.field()) {
    if (field.no === 4 && field.wire === 2) {
      const feature = decoder.decode(p.bytes());
      if (!SUPPORTED_FEATURES.has(feature)) throw new PbfError(`This file needs "${feature}", which Outpost does not read.`);
    } else if (field.no === 32 && field.wire === 0) {
      const seconds = p.varint();
      header.timestamp = new Date(seconds * 1000).toISOString();
    } else if (field.no === 1 && field.wire === 2) {
      const [start, end] = p.span();
      const box = new Proto(data, start, end);
      const edges: number[] = [0, 0, 0, 0];
      for (let f = box.field(); f; f = box.field()) {
        if (f.wire === 0 && f.no >= 1 && f.no <= 4) edges[f.no - 1] = box.svarint() * 1e-9;
        else box.skip(f.wire);
      }
      // left, right, top, bottom
      header.bbox = [edges[0]!, edges[3]!, edges[1]!, edges[2]!];
    } else p.skip(field.wire);
  }
  return header;
}

/** An object read from a file, or from an Overpass answer, with where it is. */
export interface OsmObject {
  type: "node" | "way" | "relation";
  id: number;
  tags: Record<string, string>;
  /** The point to list it at: the node, or the centre of the way or relation. */
  lat: number;
  lon: number;
  /** For a way: its points, as [lon, lat]. */
  points?: Array<[number, number]>;
  /** For a relation: the lines of its outer ways, as [lon, lat]. */
  lines?: Array<Array<[number, number]>>;
  bbox?: Bbox | null;
}

export interface PbfReadOptions {
  /** Whether an object's tags make it wanted. */
  wanted: (tags: Record<string, string>) => boolean;
  onObject: (object: OsmObject) => Promise<void>;
  onSkip: (reason: string) => void;
  onHeader?: (header: PbfHeader) => void;
  /** `bytes` of `total` are of the part of the file the pass reads: all of it the first time, its nodes or its ways after. */
  progress?: (pass: number, passes: number, bytes: number, total: number) => void;
  signal?: AbortSignal;
  /**
   * About how much the reader may hold at once for the points of ways and routes (`DEFAULT_READ_MEMORY`
   * where not said). With less, it reads their positions in more rounds; it never refuses.
   */
  memoryBytes?: number;
  /** Where what matched is set aside while the file is read: by default the system's temporary folder. */
  workDir?: string;
  /**
   * How long the reader works between two passes over the file (gathering a round from what it set aside) before it
   * gives the thread's other work a turn: 20 ms where not said. On a Raspberry Pi, reading England on the server's
   * thread, a round was gathered in one stretch of 4.5 s (outpost-g1h3).
   */
  turnMs?: number;
}

/** What the reader holds at once for the points of ways and routes, where the caller does not say. */
export const DEFAULT_READ_MEMORY = 256 * 1024 * 1024;
/** What one point of a round takes: its node's id in the sorted list, and the position found for it (two 32-bit numbers). */
const BYTES_PER_REF = 16;
/** What one way of a route takes while the ways are looked for: its id, and where its points were set aside. */
const BYTES_PER_MEMBER = 24;
const MIN_PER_ROUND = 1024;
/** A position not found: no latitude is this. */
const NO_POSITION = -0x80000000;

const WAY = 0;
const RELATION = 1;
const encoder = new TextEncoder();

/** The first index at or after `from` whose value is not below `value`, in the first `length` of a sorted list. */
function lowerBound(sorted: Float64Array, from: number, length: number, value: number): number {
  let lo = from;
  let hi = length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** How many ids are sorted at a stretch: a part of this size sorts in about 30 ms on a Pi 5. */
const SORT_PART = 262_144;

/**
 * Sorts the first `count` of `ids` and drops the repeats; returns how many are left.
 *
 * A part at a time, with `turn` called between parts so that the thread's other work can run: one sort of a whole
 * round's ids was a stretch of 1.1 s on a Pi 5 for England. In place, since a round's ids are as much memory as the
 * reader allows itself: the run is divided about a middle value into those below it, those equal and those above,
 * and each side again, until a side is no longer than `part` and is sorted as it stands.
 */
export async function sortUnique(
  ids: Float64Array,
  count: number,
  turn: () => Promise<void> = async () => {},
  part = SORT_PART,
): Promise<number> {
  const pending = [0, count];
  while (pending.length > 0) {
    const to = pending.pop()!;
    const from = pending.pop()!;
    if (to - from <= part) {
      ids.subarray(from, to).sort();
      await turn();
      continue;
    }
    const [a, b, c] = [ids[from]!, ids[from + ((to - from) >>> 1)]!, ids[to - 1]!];
    const middle = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
    let [below, at, above] = [from, from, to];
    while (at < above) {
      const value = ids[at]!;
      if (value < middle) {
        ids[at] = ids[below]!;
        ids[below] = value;
        below += 1;
        at += 1;
      } else if (value > middle) {
        above -= 1;
        ids[at] = ids[above]!;
        ids[above] = value;
      } else {
        at += 1;
      }
    }
    await turn();
    pending.push(from, below, above, to);
  }
  let unique = 0;
  for (let i = 0; i < count; i += 1) {
    if (i === 0 || ids[i] !== ids[unique - 1]) {
      ids[unique] = ids[i]!;
      unique += 1;
    }
    if (i % part === part - 1) await turn();
  }
  return unique;
}

/** How many rounds a run of things takes when each round holds at most `most` (a thing larger than that has a round to itself). */
class Rounds {
  count = 0;
  private fill = 0;
  private readonly most: number;
  constructor(most: number) {
    this.most = most;
  }
  add(size: number): void {
    if (size === 0) return;
    if (this.fill > 0 && this.fill + size > this.most) this.fill = 0;
    if (this.fill === 0) this.count += 1;
    this.fill += size;
  }
}

/** A way, or a relation with the points of its outer ways, set aside: its id, its tags, and its lines as node ids. */
function setAside(spool: Spool, type: number, id: number, tags: Record<string, string>, lines: number[][]): number {
  let refs = 0;
  for (const line of lines) refs += line.length;
  const text = encoder.encode(JSON.stringify(tags));
  spool.u8(type);
  spool.f64(id);
  spool.u32(refs);
  spool.u32(text.length);
  spool.bytes(text);
  spool.u32(lines.length);
  for (const line of lines) {
    spool.u32(line.length);
    for (const ref of line) spool.f64(ref);
  }
  return refs;
}

/**
 * Reads a file for the objects whose tags are wanted, and hands each over with where it is.
 *
 * Nothing that grows with the file, or with how much of it matched, is held in memory. What
 * matched is set aside in a file of the reader's own as it is found (pbf-spool.ts), and the
 * positions of the points of ways and routes are then read a round at a time, each round
 * holding at most `memoryBytes`: one round where that is enough for all of them, more where
 * it is not. (Held in maps and sets instead, as they were until December 2026, the United
 * Kingdom's rights of way took 1.6 GB of heap, and stopped a server whose container allowed
 * it 536 MiB.) The one thing no limit holds is a single way or route larger than a round,
 * which has a round to itself.
 *
 * The file is read from start to end once. After that, only the part with the ways in it is
 * read again (once for each round of routes, for the ways they are made of), and only the
 * part with the nodes (once for each round of positions).
 */
export async function readPbf(filePath: string, options: PbfReadOptions): Promise<{ header: PbfHeader; objects: number }> {
  const total = (await fs.promises.stat(filePath)).size;
  const memory = Math.max(0, options.memoryBytes ?? DEFAULT_READ_MEMORY);
  const refsPerRound = Math.max(MIN_PER_ROUND, Math.floor(memory / BYTES_PER_REF));
  const membersPerRound = Math.max(MIN_PER_ROUND, Math.floor(memory / BYTES_PER_MEMBER));
  const spools: Spool[] = [];
  const spool = () => {
    const made = new Spool(options.workDir);
    spools.push(made);
    return made;
  };
  const turnMs = options.turnMs ?? 20;
  let turnAt = performance.now();
  /** Lets the thread's other work run, if this has worked `turnMs` since it last did. */
  const turn = async () => {
    if (performance.now() - turnAt < turnMs) return;
    await yieldToEventLoop();
    turnAt = performance.now();
  };
  try {
    return await readInRounds();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOSPC") {
      throw new PbfError(
        "There is no room left where Outpost sets aside what it finds while it reads the file (its temporary folder). Free some space on the disk Outpost runs from and try again.",
      );
    }
    throw error;
  } finally {
    for (const made of spools) made.close();
  }

  async function readInRounds(): Promise<{ header: PbfHeader; objects: number }> {
    let header: PbfHeader | null = null;
    let objects = 0;
    let passes = 2;
    /** Ways as found, then relations once their ways are known: what the rounds of positions read. */
    let things: Spool | null = null;
    /** Relations as found: id, tags, and the ids of their outer ways. */
    let found: Spool | null = null;
    let wayRefs = 0;
    /** The points of the relations' lines, once their ways are known. */
    let lineRefs = 0;
    let wayCount = 0;
    let outerWays = 0;
    const positionRounds = new Rounds(refsPerRound);
    const memberRounds = new Rounds(membersPerRound);
    // The parts of the file with nodes in them and with ways in them: the only parts read again.
    const nodes = { start: total, end: 0 };
    const ways = { start: total, end: 0 };

    // Pass 1.
    let blocks = 0;
    for await (const blob of blobs(filePath, options.signal)) {
      if (blob.type === "OSMHeader") {
        header = readHeader(blob.data);
        options.onHeader?.(header);
        continue;
      }
      if (blob.type !== "OSMData") continue;
      if (!header) throw new PbfError("This is not an OpenStreetMap PBF file: it has no header.");
      const block = readBlock(blob.data);
      const tagged: OsmObject[] = [];
      let hasNodes = false;
      let hasWays = false;
      eachNode(block, true, (id, lat, lon, tags) => {
        hasNodes = true;
        if (tags && Object.keys(tags).length > 0 && options.wanted(tags)) tagged.push({ type: "node", id, tags, lat, lon });
      });
      for (const object of tagged) {
        await options.onObject(object);
        objects += 1;
      }
      eachWay(block, (id, tags, refs) => {
        hasWays = true;
        const t = tags();
        if (Object.keys(t).length === 0 || !options.wanted(t)) return;
        things ??= spool();
        const count = setAside(things, WAY, id, t, [refs()]);
        positionRounds.add(count);
        wayRefs += count;
        wayCount += 1;
      });
      eachRelation(block, (id, tags, members) => {
        if (!options.wanted(tags)) return;
        const outer = members.filter((member) => member.role !== "inner");
        const text = encoder.encode(JSON.stringify(tags));
        found ??= spool();
        found.f64(id);
        found.u32(outer.length);
        found.u32(text.length);
        found.bytes(text);
        for (const member of outer) found.f64(member.ref);
        memberRounds.add(outer.length);
        outerWays += outer.length;
      });
      if (hasNodes) {
        nodes.start = Math.min(nodes.start, blob.start);
        nodes.end = Math.max(nodes.end, blob.offset);
      }
      if (hasWays) {
        ways.start = Math.min(ways.start, blob.start);
        ways.end = Math.max(ways.end, blob.offset);
      }
      blocks += 1;
      if (blocks % 20 === 0) options.progress?.(1, passes, blob.offset, total);
    }
    if (!header) throw new PbfError("This is not an OpenStreetMap PBF file: it has no header.");
    // The end of the first pass is said too: a small extract has fewer than 20 blocks, and said nothing at all.
    options.progress?.(1, passes, total, total);
    let pass = 1;

    // The ways that relations are made of: looked for among the file's ways, a round of relations at a time.
    const relations = found as Spool | null;
    if (relations) {
      // How many rounds of positions there will be is known once the routes' ways are: until then, a guess from the ways'.
      const perWay = wayCount > 0 ? wayRefs / wayCount : 12;
      const guess = Math.max(1, Math.ceil((wayRefs + outerWays * perWay) / refsPerRound));
      const all = things ?? spool();
      things = all;
      const memberRefs = spool();
      const reader = relations.reader();
      const lookup = relations.reader();
      let ids = new Float64Array(0);
      let offsets = new Float64Array(0);
      while (!reader.done) {
        // The round: relations up to the most ways a round holds.
        const from = reader.position;
        let count = 0;
        let any = 0;
        while (!reader.done) {
          const at = reader.position;
          reader.skip(8);
          const members = reader.u32();
          const tagBytes = reader.u32();
          if (any > 0 && count + members > membersPerRound) {
            reader.seek(at);
            break;
          }
          if (count + members > ids.length) {
            const larger = new Float64Array(Math.max(count + members, Math.min(membersPerRound, Math.max(1024, ids.length * 2))));
            larger.set(ids.subarray(0, count));
            ids = larger;
          }
          reader.skip(tagBytes);
          for (let i = 0; i < members; i += 1) ids[count + i] = reader.f64();
          count += members;
          any += 1;
          await turn();
        }
        const to = reader.position;
        const unique = await sortUnique(ids, count, turn);
        if (offsets.length < unique) offsets = new Float64Array(ids.length);
        offsets.fill(-1, 0, unique);
        memberRefs.reset();
        if (unique > 0 && ways.end > ways.start) {
          pass += 1;
          passes = Math.max(passes, 1 + memberRounds.count + guess);
          for await (const blob of blobs(filePath, options.signal, ways)) {
            if (blob.type !== "OSMData") continue;
            eachWay(readBlock(blob.data), (id, _tags, refs) => {
              const at = lowerBound(ids, 0, unique, id);
              if (at >= unique || ids[at] !== id) return;
              const line = refs();
              offsets[at] = memberRefs.size;
              memberRefs.u32(line.length);
              for (const ref of line) memberRefs.f64(ref);
            });
            options.progress?.(pass, passes, blob.offset - ways.start, ways.end - ways.start);
          }
        }
        // Each relation of the round, now with the points of its ways, joins the ways.
        // Jumping about: a relation's ways are wherever they were in the file.
        const members = memberRefs.reader(0, memberRefs.size, 4096);
        lookup.seek(from);
        while (lookup.position < to) {
          const id = lookup.f64();
          const outer = lookup.u32();
          const tags = JSON.parse(decoder.decode(lookup.bytes(lookup.u32()))) as Record<string, string>;
          const lines: number[][] = [];
          for (let i = 0; i < outer; i += 1) {
            const ref = lookup.f64();
            const at = lowerBound(ids, 0, unique, ref);
            const offset = at < unique && ids[at] === ref ? offsets[at]! : -1;
            if (offset < 0) continue;
            members.seek(offset);
            const length = members.u32();
            // A line of fewer than two points is no line, whatever their positions turn out to be.
            if (length < 2) continue;
            const line = new Array<number>(length);
            for (let k = 0; k < length; k += 1) line[k] = members.f64();
            lines.push(line);
          }
          const count = setAside(all, RELATION, id, tags, lines);
          positionRounds.add(count);
          lineRefs += count;
          await turn();
        }
      }
      memberRefs.close();
      relations.close();
    }

    // The positions of the points, a round at a time, and each way and relation handed over with them.
    const all = things as Spool | null;
    if (all) {
      passes = Math.max(2, pass + positionRounds.count);
      const reader = all.reader();
      const again = all.reader();
      /**
       * The ids of the nodes the round's lines are made of: as read, then sorted with the repeats dropped. As large
       * as a round at most, and no larger than everything there is: it grows only for one thing larger than a round.
       */
      let ids = new Float64Array(Math.min(wayRefs + lineRefs, refsPerRound));
      let lat7 = new Int32Array(0);
      let lon7 = new Int32Array(0);
      while (!reader.done) {
        options.signal?.throwIfAborted();
        const from = reader.position;
        let count = 0;
        let any = 0;
        while (!reader.done) {
          const at = reader.position;
          reader.skip(9);
          const size = reader.u32();
          if (any > 0 && count + size > refsPerRound) {
            reader.seek(at);
            break;
          }
          if (count + size > ids.length) {
            const larger = new Float64Array(count + size);
            larger.set(ids.subarray(0, count));
            ids = larger;
          }
          reader.skip(reader.u32());
          const lines = reader.u32();
          for (let line = 0; line < lines; line += 1) {
            const length = reader.u32();
            for (let k = 0; k < length; k += 1) ids[count + k] = reader.f64();
            count += length;
          }
          any += 1;
          await turn();
        }
        const to = reader.position;
        const unique = await sortUnique(ids, count, turn);
        if (lat7.length < unique) {
          lat7 = new Int32Array(unique);
          lon7 = new Int32Array(unique);
        }
        lat7.fill(NO_POSITION, 0, unique);
        if (unique > 0 && nodes.end > nodes.start) {
          pass += 1;
          passes = Math.max(passes, pass);
          const first = ids[0]!;
          const last = ids[unique - 1]!;
          // The file's nodes come in the order of their ids: the two lists are walked together, and anything out of order looked up.
          let cursor = 0;
          let before = -Infinity;
          for await (const blob of blobs(filePath, options.signal, nodes)) {
            if (blob.type !== "OSMData") continue;
            eachNode(readBlock(blob.data), false, (id, lat, lon) => {
              if (id < first || id > last) return;
              if (id < before) cursor = lowerBound(ids, 0, unique, id);
              else {
                for (let steps = 0; cursor < unique && ids[cursor]! < id; cursor += 1) {
                  if (steps === 16) {
                    cursor = lowerBound(ids, cursor, unique, id);
                    break;
                  }
                  steps += 1;
                }
              }
              before = id;
              if (cursor < unique && ids[cursor] === id) {
                lat7[cursor] = Math.round(lat * 1e7);
                lon7[cursor] = Math.round(lon * 1e7);
              }
            });
            options.progress?.(pass, passes, blob.offset - nodes.start, nodes.end - nodes.start);
          }
        }

        const boxOf = (points: Array<[number, number]>): Bbox => {
          let west = Infinity;
          let south = Infinity;
          let east = -Infinity;
          let north = -Infinity;
          for (const [x, y] of points) {
            west = Math.min(west, x);
            east = Math.max(east, x);
            south = Math.min(south, y);
            north = Math.max(north, y);
          }
          return [west, south, east, north];
        };
        /** The next line set aside, as the positions of those of its points that are in the file. */
        const line = (): Array<[number, number]> => {
          const length = again.u32();
          const points: Array<[number, number]> = [];
          for (let k = 0; k < length; k += 1) {
            const at = lowerBound(ids, 0, unique, again.f64());
            if (lat7[at] !== NO_POSITION) points.push([lon7[at]! / 1e7, lat7[at]! / 1e7]);
          }
          return points;
        };
        again.seek(from);
        let handed = 0;
        while (again.position < to) {
          const type = again.u8();
          const id = again.f64();
          again.skip(4);
          const tags = JSON.parse(decoder.decode(again.bytes(again.u32()))) as Record<string, string>;
          const count = again.u32();
          if (type === WAY) {
            const points = count > 0 ? line() : [];
            if (points.length < 2) {
              options.onSkip(`way/${id} is missing the points it is made of (the extract cut it off).`);
              continue;
            }
            const box = boxOf(points);
            await options.onObject({ type: "way", id, tags, lat: (box[1] + box[3]) / 2, lon: (box[0] + box[2]) / 2, points, bbox: box });
          } else {
            const lines: Array<Array<[number, number]>> = [];
            for (let i = 0; i < count; i += 1) {
              const points = line();
              if (points.length >= 2) lines.push(points);
            }
            if (lines.length === 0) {
              options.onSkip(`relation/${id} has none of its outer ways in the extract.`);
              continue;
            }
            const box = boxOf(lines.flat());
            await options.onObject({
              type: "relation",
              id,
              tags,
              lat: (box[1] + box[3]) / 2,
              lon: (box[0] + box[2]) / 2,
              lines,
              bbox: box,
            });
          }
          objects += 1;
          handed += 1;
          if (handed % 4096 === 0) options.signal?.throwIfAborted();
        }
      }
    }
    return { header, objects };
  }
}

/** Whether an object belongs to any reference layer: what the reader is asked to keep. */
export const wantedForLayers = (tags: Record<string, string>) => classifyOsm(tags) !== null;

/**
 * What the reader is asked to keep for some layers: an object of one of them. Food and
 * supplies is looked for only when it is among them, as a country's shops are many.
 */
export function wantedFor(layers: Set<OsmLayer>): (tags: Record<string, string>) => boolean {
  const food = layers.has("food");
  return (tags) => {
    const found = classifyOsm(tags);
    if (found && layers.has(found.layer)) return true;
    return food && classifyFood(tags) !== null;
  };
}
