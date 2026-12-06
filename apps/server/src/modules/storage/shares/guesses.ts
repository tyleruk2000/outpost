/**
 * Typed passwords for a file server, held back while they keep being wrong (docs/security.md).
 *
 * Five tries per user on one server are free; after that each further wrong one doubles
 * the wait, from a minute up to an hour. A try is taken before the server is asked and
 * settled when it answers, so tries sent at once are held to the same count as tries sent
 * one after another: while some are unanswered, only as many more go ahead as could be
 * wrong without passing the five, and once five have been, only one at a time.
 *
 * In memory only. At most `most` users-on-a-server are remembered; one is forgotten only
 * when nothing is waiting on it and its last wrong try is longer ago than the longest
 * wait, when forgetting it costs nothing. While every one remembered is still in use,
 * further ones share a single count.
 */

export const FREE_GUESSES = 5;
const FIRST_WAIT_MS = 60_000;
const LONGEST_WAIT_MS = 3_600_000;

export type GuessOutcome = "wrong" | "right" | "unknown";

export interface GuessTry {
  /** Seconds to wait before another try; 0 when this one was taken. */
  wait: number;
  /** Says how the try went: once, and only for a try that was taken. */
  settle(outcome: GuessOutcome, now?: number): void;
}

interface Entry {
  /** Wrong tries since the last right one. */
  count: number;
  blockedUntil: number;
  /** Tries taken and not yet settled. */
  open: number;
  lastWrongAt: number;
}

const waitAfter = (count: number) => Math.min(FIRST_WAIT_MS * 2 ** (count - FREE_GUESSES), LONGEST_WAIT_MS);

export function createGuessLimit(options: { most?: number } = {}) {
  const most = options.most ?? 500;
  /** The key of the shared count. No server and user key has a space in it. */
  const SHARED = "(shared count)";
  const entries = new Map<string, Entry>();
  const kept = () => entries.size - (entries.has(SHARED) ? 1 : 0);
  const idle = (entry: Entry) => entry.open === 0 && entry.count === 0 && entry.blockedUntil === 0;

  function countedAs(key: string, now: number): string {
    if (entries.has(key) || kept() < most) return key;
    for (const [other, entry] of entries) {
      if (other !== SHARED && entry.open === 0 && entry.blockedUntil <= now && now - entry.lastWrongAt >= LONGEST_WAIT_MS) {
        entries.delete(other);
      }
    }
    return kept() < most ? key : SHARED;
  }

  return {
    take(key: string, now = Date.now()): GuessTry {
      const counted = countedAs(key, now);
      const entry = entries.get(counted) ?? { count: 0, blockedUntil: 0, open: 0, lastWrongAt: 0 };
      if (entry.blockedUntil > now) return { wait: Math.ceil((entry.blockedUntil - now) / 1000), settle: () => {} };
      // Were every unanswered try wrong, this many more could go ahead without a wait.
      if (entry.open > 0 && entry.open >= Math.max(1, FREE_GUESSES - entry.count)) {
        return { wait: Math.ceil(waitAfter(Math.max(FREE_GUESSES, entry.count + entry.open)) / 1000), settle: () => {} };
      }
      entry.open += 1;
      entries.set(counted, entry);
      let settled = false;
      return {
        wait: 0,
        settle(outcome, at = Date.now()) {
          if (settled) return;
          settled = true;
          entry.open -= 1;
          if (outcome === "wrong") {
            entry.count += 1;
            entry.lastWrongAt = at;
            if (entry.count >= FREE_GUESSES) entry.blockedUntil = Math.max(entry.blockedUntil, at + waitAfter(entry.count));
          } else if (outcome === "right") {
            // The password was right: earlier misses are forgiven.
            entry.count = 0;
            entry.blockedUntil = 0;
          }
          if (idle(entry) && entries.get(counted) === entry) entries.delete(counted);
        },
      };
    },
    /** How many counts are kept. */
    size(): number {
      return entries.size;
    },
  };
}
