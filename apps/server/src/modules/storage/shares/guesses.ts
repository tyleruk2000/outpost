/**
 * Typed passwords for a file server, held back while they keep being wrong (docs/security.md).
 *
 * Five tries per user on one server are free; after that each further wrong one doubles
 * the wait, from a minute up to an hour. A try is taken before the server is asked and
 * settled when it answers, so tries sent at once are held to the same count as tries sent
 * one after another: while some are unanswered, only as many more go ahead as could be
 * wrong without passing the five, and once five have been, only one at a time.
 *
 * Bounded. At most `most` users are remembered; one is forgotten only
 * when nothing is waiting on it and its last wrong try is longer ago than the longest
 * wait, when forgetting it costs nothing. While every one remembered is still in use,
 * further users on a server share one count for that server. A shared count is never
 * forgiven by a right password (that was some other user's), and a right password on one
 * server does nothing to another's. At most `servers` shared counts are kept; past that,
 * one more is shared by all. A user who has given the right password on a server in the
 * last 30 days (the newest 200 are remembered) is always counted on their own.
 *
 * Kept across a restart (`core/held-back.ts`): `snapshot` gives every count that is not
 * clear and who has signed in lately, `restored` takes them back, and `onChange` is told
 * whenever either changes, a try being taken included. A try still unanswered is written
 * as wrong, so a power cut while the server is being asked does not give it back.
 *
 * The clock may be set back (Outpost can set it, and a Pi without a clock battery starts
 * wherever it was). A wait is never longer than the one the count earned, measured from
 * now, and a time "later" than now counts from now; so a clock set back by a year holds a
 * user back for at most the hour, not a year.
 */

/** Users remembered as having signed in, and for how long. */
const KNOWN_USERS = 200;
const KNOWN_FOR_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The account a user name stands for, as far as a count needs it: forms a server may take
 * for the same account are counted together. Letters in any case or width are one
 * (Unicode NFKC, then lower case), `name@domain` is `name`, and trailing dots go. Counting
 * two accounts together only ever makes the hold-back stricter, never looser. (A
 * `DOMAIN\name` form cannot be typed: the user name does not allow a backslash.)
 */
export function shareUserKey(userName: string): string {
  const folded = userName.normalize("NFKC").toLowerCase();
  const at = folded.indexOf("@");
  return (at > 0 ? folded.slice(0, at) : folded).replace(/\.+$/, "");
}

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

/** A count as kept: its key, wrong tries, held back until, last wrong try. */
export type KeptGuess = [key: string, count: number, blockedUntil: number, lastWrongAt: number];
export interface KeptGuesses {
  users: KeptGuess[];
  shared: KeptGuess[];
  /** Who gave the right password lately, by `server/user`, oldest first. */
  known: Array<[key: string, at: number]>;
}

/** Brings times "later" than now back to now, and a wait to no more than the count earned. */
function steady(entry: Entry, now: number): void {
  if (entry.lastWrongAt > now) entry.lastWrongAt = now;
  const longest = entry.count >= FREE_GUESSES ? waitAfter(entry.count) : 0;
  if (entry.blockedUntil > now + longest) entry.blockedUntil = now + longest;
}

export function createGuessLimit(options: { most?: number; servers?: number; restored?: KeptGuesses; onChange?: () => void } = {}) {
  const most = options.most ?? 500;
  const mostServers = options.servers ?? 64;
  const changed = options.onChange ?? (() => {});
  const users = new Map<string, Entry>();
  const shared = new Map<string, Entry>();
  /** The count shared by every server past `mostServers`. */
  const LAST = "*";

  /** When each user last gave the right password, by `server/user`, oldest first. */
  const known = new Map<string, number>();
  const isKnown = (key: string, now: number) => {
    const at = known.get(key);
    if (at !== undefined && at > now) known.set(key, now);
    return at !== undefined && now - Math.min(at, now) < KNOWN_FOR_MS;
  };
  function remember(key: string, now: number): void {
    known.delete(key);
    known.set(key, now);
    while (known.size > KNOWN_USERS) known.delete(known.keys().next().value!);
  }

  const restore = (table: Map<string, Entry>, kept: KeptGuess[], limit: number) => {
    for (const [key, count, blockedUntil, lastWrongAt] of kept) {
      if (table.size >= limit) break;
      if (!(Number.isInteger(count) && count > 0 && Number.isFinite(blockedUntil) && Number.isFinite(lastWrongAt))) continue;
      table.set(key, { count: Math.min(count, 64), blockedUntil, open: 0, lastWrongAt });
    }
  };
  restore(users, options.restored?.users ?? [], most);
  restore(shared, options.restored?.shared ?? [], mostServers + 1);
  for (const [key, at] of (options.restored?.known ?? []).slice(-KNOWN_USERS)) if (Number.isFinite(at)) known.set(key, at);

  const forgettable = (entry: Entry, now: number) => {
    steady(entry, now);
    return entry.open === 0 && entry.blockedUntil <= now && now - entry.lastWrongAt >= LONGEST_WAIT_MS;
  };
  function makeRoom(table: Map<string, Entry>, now: number): void {
    for (const [key, entry] of table) if (key !== LAST && forgettable(entry, now)) table.delete(key);
  }

  /** The table and key a try for this user on this server is counted under. */
  function countedAs(server: string, user: string, now: number): { table: Map<string, Entry>; key: string; isShared: boolean } {
    const key = `${server}/${user}`;
    if (users.has(key) || users.size < most) return { table: users, key, isShared: false };
    makeRoom(users, now);
    // Room is made for one who has signed in before: at most KNOWN_USERS more than `most`.
    if (users.size < most || isKnown(key, now)) return { table: users, key, isShared: false };
    if (shared.has(server) || shared.size - (shared.has(LAST) ? 1 : 0) < mostServers) return { table: shared, key: server, isShared: true };
    makeRoom(shared, now);
    const fits = shared.size - (shared.has(LAST) ? 1 : 0) < mostServers;
    return { table: shared, key: fits ? server : LAST, isShared: true };
  }

  return {
    take(server: string, user: string, now = Date.now()): GuessTry {
      const { table, key, isShared } = countedAs(server, user, now);
      const entry = table.get(key) ?? { count: 0, blockedUntil: 0, open: 0, lastWrongAt: 0 };
      steady(entry, now);
      if (entry.blockedUntil > now) return refused(Math.ceil((entry.blockedUntil - now) / 1000), false);
      // Were every unanswered try wrong, this many more could go ahead without a wait.
      if (entry.open > 0 && entry.open >= Math.max(1, FREE_GUESSES - entry.count)) return refused(BUSY_SECONDS, true);
      entry.open += 1;
      table.set(key, entry);
      changed();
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
          } else if (outcome === "right") {
            remember(`${server}/${user}`, at);
            if (!isShared) {
              // The password was right: earlier misses are forgiven.
              entry.count = 0;
              entry.blockedUntil = 0;
            }
          }
          const idle = entry.open === 0 && entry.count === 0 && entry.blockedUntil === 0;
          if (idle && table.get(key) === entry) table.delete(key);
          changed();
        },
      };
    },
    /** What to keep across a restart: every count not clear, a try unanswered as a wrong one, and who has signed in lately. */
    snapshot(now = Date.now()): KeptGuesses {
      const keep = (table: Map<string, Entry>): KeptGuess[] => {
        const kept: KeptGuess[] = [];
        for (const [key, entry] of table) {
          steady(entry, now);
          const count = entry.count + entry.open;
          if (count === 0) continue;
          const lastWrongAt = entry.open > 0 ? now : entry.lastWrongAt;
          const blockedUntil = count >= FREE_GUESSES ? Math.max(entry.blockedUntil, lastWrongAt + waitAfter(count)) : entry.blockedUntil;
          kept.push([key, count, blockedUntil, lastWrongAt]);
        }
        return kept;
      };
      return {
        users: keep(users),
        shared: keep(shared),
        known: [...known].filter(([key]) => isKnown(key, now)),
      };
    },
    /** How many counts are kept. */
    size(): number {
      return users.size + shared.size;
    },
  };
}
