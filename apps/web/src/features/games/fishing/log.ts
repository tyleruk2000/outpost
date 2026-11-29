/**
 * The catch log, the one thing Fishing keeps, in this browser only: for each kind caught, how
 * many, the longest and the heaviest, and where and how the first was caught. A line for a kind
 * that is no longer in the data is kept as it is (the data may bring it back under the same id),
 * and only not shown.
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
  entries: Record<string, LogEntry>;
}

export const emptyLog = (): Log => ({ version: 2, entries: {} });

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
