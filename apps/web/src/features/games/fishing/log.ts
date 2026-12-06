/**
 * The catch log, the one thing Fishing keeps, in this browser only: for each kind caught, how
 * many, the longest and the heaviest, and where and how the first was caught. A line for a kind
 * that is no longer in the data is kept as it is (the data may bring it back under the same id),
 * and only not shown.
 *
 * Two tabs may fish at once, so a catch is never written as a whole copy of one tab's log over the
 * other's: each catch is added to the log as it is stored at that moment (`CatchStore`). Each catch has
 * a key (its visit and its cast), and the log keeps the recent keys, so a fish is never counted twice,
 * even when two copies of the same cast land it. A reset starts a new generation, a count that does not
 * depend on the clock: a catch made by a tab that had not yet seen the reset is not added after it.
 */
import type { Bite } from "./engine";
import type { Place } from "./place";

export const SAVE_KEY = "fishing";

export interface FirstCatch {
  /** The day, as YYYY-MM-DD. */
  on: string;
  place: string;
  region: string;
  kind: string;
  seed: number;
  method: string;
  bait: string;
}

export interface LogEntry {
  caught: number;
  /** The longest, in centimetres, and the heaviest, in grams; null where the data gives no size. */
  longestCm: number | null;
  heaviestG: number | null;
  first: FirstCatch;
}

export interface Log {
  version: 2;
  /** When the log was last reset (milliseconds since 1970), or 0: for showing only. */
  epoch: number;
  /** How many times it has been reset: what decides whether a catch from another tab still counts. */
  generation: number;
  /** The keys of the latest catches, at most MOST_KEYS: one already here is not counted again. */
  keys: string[];
  entries: Record<string, LogEntry>;
}

const MOST_KEYS = 2000;
const KEY = /^[\w:.-]{1,100}$/;

export const emptyLog = (epoch = 0, generation = 0): Log => ({ version: 2, epoch, generation, keys: [], entries: {} });

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0 && (value as number) < 1e9;
const isSize = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isFinite(value) && value > 0 && value < 1e7);
const isWord = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200;
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function readFirst(value: unknown): FirstCatch | null {
  if (!value || typeof value !== "object") return null;
  const first = value as Record<string, unknown>;
  if (typeof first.on !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(first.on)) return null;
  if (![first.place, first.region, first.kind, first.method].every(isWord)) return null;
  if (typeof first.bait !== "string" || first.bait.length > 200) return null;
  if (!Number.isInteger(first.seed) || (first.seed as number) < 0) return null;
  return {
    on: first.on,
    place: first.place as string,
    region: first.region as string,
    kind: first.kind as string,
    seed: first.seed as number,
    method: first.method as string,
    bait: first.bait,
  };
}

/**
 * What was kept, read line by line: a damaged line is left out rather than losing the rest, and
 * anything that is not a log at all is an empty one.
 */
export function readLog(value: unknown): Log {
  const log = emptyLog();
  if (!value || typeof value !== "object") return log;
  const kept = value as Record<string, unknown>;
  if (kept.version !== 2 || !kept.entries || typeof kept.entries !== "object") return log;
  if (typeof kept.epoch === "number" && Number.isFinite(kept.epoch) && kept.epoch > 0) log.epoch = kept.epoch;
  // A log from before generations were kept: reset once if it had been reset at all.
  log.generation =
    Number.isInteger(kept.generation) && (kept.generation as number) >= 0 ? (kept.generation as number) : log.epoch > 0 ? 1 : 0;
  if (Array.isArray(kept.keys))
    log.keys = kept.keys.filter((key): key is string => typeof key === "string" && KEY.test(key)).slice(-MOST_KEYS);
  for (const [id, raw] of Object.entries(kept.entries as Record<string, unknown>)) {
    if (!ID.test(id) || !raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const first = readFirst(entry.first);
    if (!isCount(entry.caught) || !isSize(entry.longestCm) || !isSize(entry.heaviestG) || !first) continue;
    log.entries[id] = { caught: entry.caught, longestCm: entry.longestCm, heaviestG: entry.heaviestG, first };
  }
  return log;
}

const larger = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b));

export interface Recorded {
  log: Log;
  first: boolean;
  /** Longer or heavier than any of its kind before. */
  best: boolean;
}

/** A fish landed, added to the log. */
export function recordCatch(log: Log, bite: Bite, where: { place: Place; method: string; bait: string; on: string }): Recorded {
  const before = log.entries[bite.species];
  const best =
    !before ||
    (bite.grams !== null && bite.grams > (before.heaviestG ?? 0)) ||
    (bite.lengthCm !== null && bite.lengthCm > (before.longestCm ?? 0));
  const entry: LogEntry = before
    ? {
        ...before,
        caught: before.caught + 1,
        longestCm: larger(before.longestCm, bite.lengthCm),
        heaviestG: larger(before.heaviestG, bite.grams),
      }
    : {
        caught: 1,
        longestCm: bite.lengthCm,
        heaviestG: bite.grams,
        first: {
          on: where.on,
          place: where.place.name,
          region: where.place.region,
          kind: where.place.kind,
          seed: where.place.seed,
          method: where.method,
          bait: where.bait,
        },
      };
  return { log: { ...log, entries: { ...log.entries, [bite.species]: entry } }, first: !before, best: best && !!before };
}

/** Today, as the log keeps it. */
export function today(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** A catch waiting to be added to the stored log: when it was made, the log's generation the tab knew, and its key. */
export interface Catch {
  bite: Bite;
  where: { place: Place; method: string; bait: string; on: string };
  at: number;
  generation: number;
  /** The visit and the cast it came from; none for a catch that cannot be told apart. */
  key: string | null;
}

/** Adds catches to a log, leaving out any made in a generation before its last reset, and any already counted. */
export function addCatches(log: Log, catches: readonly Catch[]): Log {
  let next = log;
  for (const each of catches) {
    if (each.generation !== log.generation) continue;
    if (each.key && next.keys.includes(each.key)) continue;
    next = recordCatch(next, each.bite, each.where).log;
    if (each.key) next = { ...next, keys: [...next.keys, each.key].slice(-MOST_KEYS) };
  }
  return next;
}

/** Where the log is kept: in the game, this browser's storage; in tests, anything. `write` says false when it could not. */
export interface LogStorage {
  read(): unknown;
  write(log: Log): boolean;
}

/**
 * One tab's hold on the catch log. A catch is added to the log as stored at that moment, then
 * written; a log another tab wrote is taken up (`taken`) with this tab's unwritten catches on top.
 * A catch that could not be written (storage full or blocked) stays unwritten (`unsaved`) and is
 * written with the next, so a later catch never writes over it. A reset writes an empty log of a new epoch.
 */
export class CatchStore {
  private pending: Catch[] = [];
  private storage: LogStorage;
  private now: () => number;
  /** The log as last read or written, without this tab's unwritten catches. */
  private base: Log;
  log: Log;
  /** Some of this tab's catches, or its reset, could not be written: they are shown, and written with the next. */
  unsaved = false;
  /**
   * A reset made here that could not yet be written: until it is, the log as stored is taken to be this tab's empty
   * one (so catches made since count, rather than being left out as made before a reset), and the next write writes it.
   */
  private resetting = false;

  constructor(storage: LogStorage, now: () => number = Date.now) {
    this.storage = storage;
    this.now = now;
    this.base = readLog(storage.read());
    this.log = this.base;
  }

  /** The log as stored now; storage that cannot be read (a private window, blocked site data) leaves this tab's own. */
  private stored(): Log {
    // An unwritten reset of this tab's: its own empty log stands for what is stored. A retry then writes it over any
    // catches another tab wrote meanwhile; acceptable, as they were made after Reset was pressed here.
    if (this.resetting) return this.base;
    const raw = this.storage.read();
    return raw === null || raw === undefined ? this.base : readLog(raw);
  }

  /**
   * A fish landed: what it means for the log, as this tab sees it, and the log written with it. A catch whose key is
   * already in the log (the same cast landed in another tab) changes nothing, and is said so (`repeat`). A catch made
   * before this tab saw a reset in another tab is left out (`dropped`), and is never a first or a best.
   */
  record(bite: Bite, where: Catch["where"], key: string | null = null): Recorded & { repeat: boolean; dropped: boolean } {
    const stored = this.stored();
    if (key && (stored.keys.includes(key) || this.log.keys.includes(key))) {
      this.base = stored;
      this.log = addCatches(stored, this.pending);
      return { log: this.log, first: false, best: false, repeat: true, dropped: false };
    }
    if (stored.generation !== this.log.generation) {
      // Reset in another tab since this tab last looked: this catch, and any unwritten, belong to the log before it.
      this.base = stored;
      this.pending = [];
      this.unsaved = false;
      this.log = stored;
      return { log: stored, first: false, best: false, repeat: false, dropped: true };
    }
    const result = recordCatch(this.log, bite, where);
    this.pending.push({ bite, where, at: this.now(), generation: this.log.generation, key });
    this.flush();
    return { ...result, log: this.log, repeat: false, dropped: false };
  }

  /** Writes this tab's catches into the log as stored now; any that cannot be written are kept for the next write. */
  flush(): void {
    const stored = this.stored();
    const merged = addCatches(stored, this.pending);
    this.log = merged;
    if (!this.storage.write(merged)) {
      this.base = stored;
      this.unsaved = this.resetting || this.pending.length > 0;
      return;
    }
    this.pending = [];
    this.base = merged;
    this.unsaved = false;
    this.resetting = false;
  }

  /** Another tab wrote the log: this tab shows it, with its own unwritten catches on top. */
  taken(value: unknown): Log {
    const log = readLog(value);
    // A log from before this tab's own unwritten reset is not taken up over it.
    if (this.resetting && log.generation < this.base.generation) return this.log;
    this.resetting = false;
    this.base = log;
    this.log = addCatches(this.base, this.pending);
    return this.log;
  }

  /** Empties the log, here and, through storage, in every tab. */
  reset(): Log {
    const stored = readLog(this.storage.read());
    this.pending = [];
    this.log = emptyLog(this.now(), Math.max(stored.generation, this.log.generation) + 1);
    this.base = this.log;
    this.resetting = !this.storage.write(this.log);
    this.unsaved = this.resetting;
    return this.log;
  }

  /** Tries again to write catches that could not be written; says whether any are still unwritten. */
  retry(): boolean {
    if (this.resetting || this.pending.length > 0) this.flush();
    return this.unsaved;
  }
}
