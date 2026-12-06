/**
 * Typed passwords for a file server, held back while they keep being wrong (docs/security.md).
 *
 * Five tries per user on one server are free; after that each further wrong one doubles
 * the wait, from a minute up to an hour. A try is taken before the server is asked and
 * settled when it answers, so tries sent at once are held to the same count as tries sent
 * one after another: while some are unanswered, only as many more go ahead as could be
 * wrong without passing the five, and once five have been, only one at a time.
 *
 * In memory only, and bounded. At most `most` users are remembered; one is forgotten only
 * when nothing is waiting on it and its last wrong try is longer ago than the longest
 * wait, when forgetting it costs nothing. While every one remembered is still in use,
 * further users on a server share one count for that server. A shared count is never
 * forgiven by a right password (that was some other user's), and a right password on one
 * server does nothing to another's. At most `servers` shared counts are kept; past that,
 * one more is shared by all.
 */

export const FREE_GUESSES = 5;
const FIRST_WAIT_MS = 60_000;
const LONGEST_WAIT_MS = 3_600_000;
/** How long a try is told to wait while another for the same user is still unanswered. */
const BUSY_SECONDS = 5;

export type GuessOutcome = "wrong" | "right" | "unknown";

export interface GuessTry {
  /** Seconds to wait before another try; 0 when this one was taken. */
  wait: number;
  /** True when the wait is only for tries still unanswered, not for wrong ones. */
  busy: boolean;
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
const refused = (wait: number, busy: boolean): GuessTry => ({ wait, busy, settle: () => {} });

export function createGuessLimit(options: { most?: number; servers?: number } = {}) {
  const most = options.most ?? 500;
  const mostServers = options.servers ?? 64;
  const users = new Map<string, Entry>();
  const shared = new Map<string, Entry>();
  /** The count shared by every server past `mostServers`. */
  const LAST = "*";

  const forgettable = (entry: Entry, now: number) =>
    entry.open === 0 && entry.blockedUntil <= now && now - entry.lastWrongAt >= LONGEST_WAIT_MS;
  function makeRoom(table: Map<string, Entry>, now: number): void {
    for (const [key, entry] of table) if (key !== LAST && forgettable(entry, now)) table.delete(key);
  }

  /** The table and key a try for this user on this server is counted under. */
  function countedAs(server: string, user: string, now: number): { table: Map<string, Entry>; key: string; isShared: boolean } {
    const key = `${server}/${user}`;
    if (users.has(key) || users.size < most) return { table: users, key, isShared: false };
    makeRoom(users, now);
    if (users.size < most) return { table: users, key, isShared: false };
    if (shared.has(server) || shared.size - (shared.has(LAST) ? 1 : 0) < mostServers) return { table: shared, key: server, isShared: true };
    makeRoom(shared, now);
    const fits = shared.size - (shared.has(LAST) ? 1 : 0) < mostServers;
    return { table: shared, key: fits ? server : LAST, isShared: true };
  }

  return {
    take(server: string, user: string, now = Date.now()): GuessTry {
      const { table, key, isShared } = countedAs(server, user, now);
      const entry = table.get(key) ?? { count: 0, blockedUntil: 0, open: 0, lastWrongAt: 0 };
      if (entry.blockedUntil > now) return refused(Math.ceil((entry.blockedUntil - now) / 1000), false);
      // Were every unanswered try wrong, this many more could go ahead without a wait.
      if (entry.open > 0 && entry.open >= Math.max(1, FREE_GUESSES - entry.count)) return refused(BUSY_SECONDS, true);
      entry.open += 1;
      table.set(key, entry);
      let settled = false;
      return {
        wait: 0,
        busy: false,
        settle(outcome, at = Date.now()) {
          if (settled) return;
          settled = true;
          entry.open -= 1;
          if (outcome === "wrong") {
            entry.count += 1;
            entry.lastWrongAt = at;
            if (entry.count >= FREE_GUESSES) entry.blockedUntil = Math.max(entry.blockedUntil, at + waitAfter(entry.count));
          } else if (outcome === "right" && !isShared) {
            // The password was right: earlier misses are forgiven.
            entry.count = 0;
            entry.blockedUntil = 0;
          }
          const idle = entry.open === 0 && entry.count === 0 && entry.blockedUntil === 0;
          if (idle && table.get(key) === entry) table.delete(key);
        },
      };
    },
    /** How many counts are kept. */
    size(): number {
      return users.size + shared.size;
    },
  };
}
