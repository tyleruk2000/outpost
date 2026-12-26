/**
 * Back on Maps (docs/development/maps-redesign.md, part 5). Opening a task, a card, a page of the
 * sheet or the picker adds an entry to the browser's history; Back (and the edge swipe on an
 * iPhone, which is Back) closes the last thing opened rather than leaving Maps.
 *
 * What is open is the screen's own state, as it always was; this only keeps the history in step
 * with it. Each open thing registers itself (`add`, `remove`: use-back.ts does it for a
 * component) in the order it was opened, and the history is brought to match:
 *
 * - a thing the person opens pushes an entry; one put in place of another at the top replaces it;
 * - a thing closed by its own way out (the close button, Done, Escape) takes its entry back with
 *   it (`go(-1)`), so that no press of Back is spent on nothing, and Forward has nothing to bring back;
 * - Back lands on an entry lower down: the things above it are closed, the topmost first. A close
 *   may be refused, and says so (a place with changes asks first: its close answers "refused"); the
 *   thing then has no entry while the question is open. "Keep editing" (`resume`, called in that
 *   press) gives it its entry again; "Discard" closes it, and nothing is pushed;
 * - Forward onto an entry of something already closed goes straight back: nothing comes back.
 *
 * Browsers pass over, with their own Back, an entry the page left by pushing another without the
 * person having touched it (Chrome's history intervention). So an entry is pushed only after the
 * person has pressed or typed since the history last moved (`activate`, from the hook's
 * listeners): what opens by itself (a card from a link as Maps arrives) is part of arriving, and an
 * entry owed after a Back waits for the next press.
 *
 * Every entry Maps adds is the same address, with the router's own key and the next index, so the
 * router sees a move within the same screen and nothing reruns. Entries carry a mark: which visit
 * of Maps made them (a reload or a return from another screen is a new visit) and how deep they
 * are. Entries a visit before left behind (after a reload, say) are passed over in the direction
 * of travel. An entry the router made on Maps' own address (a link to /maps?tab=places) is an
 * ordinary entry: it is taken as standing where Maps is (`adopt`), and Back and Forward move to
 * it and from it as they would anywhere.
 *
 * The browser does `go` later, as a popstate; while one asked for is on its way, nothing else is
 * asked of the history.
 */

/** The parts of `window.history` used, so that a test can stand in for it. */
export interface HistoryLike {
  readonly state: unknown;
  pushState(state: unknown, unused: string): void;
  replaceState(state: unknown, unused: string): void;
  go(delta: number): void;
}

/** Runs something soon: after the screen has drawn what it was told (setTimeout 0 in the app). */
export type Defer = (run: () => void) => void;

/** What a thing's close answers: nothing when it closed, "refused" when it asked first and is still open. */
// biome-ignore lint/suspicious/noConfusingVoidType: a close that answers nothing is any `() => void` handler, as passed
export type CloseResult = "refused" | undefined | void;

/** The field of `history.state` that is Maps' own. */
export const MARK = "outpostMaps";

interface Mark {
  /** Which visit of Maps made the entry. */
  mount: string;
  /** 0 for the visit's own entry, 1 for the first thing opened, and so on. */
  depth: number;
  /** The thing the entry is for (0 for the visit's own entry). */
  id: number;
}

interface Layer {
  id: number;
  key: string;
  close: () => CloseResult;
  /** Open when Maps arrived (before the person had pressed anything), or while nothing was attached: no entry. */
  base: boolean;
  /** 0 for a page of the sheet, which is always under what is over it (a card, a task); 1 for the rest. */
  level: number;
}

type State = Record<string, unknown> & { idx?: unknown };

const asState = (state: unknown): State => (state && typeof state === "object" ? (state as State) : {});

function markOf(state: unknown): Mark | null {
  const mark = asState(state)[MARK] as Partial<Mark> | undefined;
  return mark && typeof mark.mount === "string" && typeof mark.depth === "number" && typeof mark.id === "number" ? (mark as Mark) : null;
}

const indexOf = (state: unknown): number | null => {
  const idx = asState(state).idx;
  return typeof idx === "number" ? idx : null;
};

export class BackStack {
  private readonly history: HistoryLike;
  private readonly defer: Defer;
  private layers: Layer[] = [];
  /** The things that have an entry, in order: entry `depth` is `entries[depth - 1]`. */
  private entries: number[] = [];
  private mount: string | null = null;
  /** Where the history is: the router's index of the entry Maps is on, when it says. */
  private here: number | null = null;
  /** The depth a `go` asked for will land on; null when none is on its way. */
  private expecting: number | null = null;
  /** Things whose close asked a question: open, and owed no entry until the person answers. */
  private asking = new Set<number>();
  private scheduled = false;
  /** The person has pressed or typed since Maps arrived: what opens now is theirs. */
  private touched = false;
  /** …and since the history last moved: an entry may be pushed. */
  private touchedHere = false;
  private nextId = 1;

  constructor(history: HistoryLike, defer: Defer) {
    this.history = history;
    this.defer = defer;
  }

  /**
   * A thing opened; `close` is what its own way out does. Returns its id, for `remove`.
   *
   * Its entry is pushed at once, not later: called as the screen shows the thing (use-back.ts registers in a layout
   * effect), a Back that comes as soon as the thing is in sight finds its entry there and closes it. Deferred, there
   * was a moment with the card on screen and no entry for it, and a Back then closed what was under it instead. What
   * was put away in the same change has been removed already (React runs every cleanup before any new effect), so
   * one thing put in another's place still takes over its entry.
   */
  add(key: string, close: () => CloseResult, level = 1): number {
    const id = this.nextId++;
    this.layers.push({ id, key, close, level, base: this.mount === null || !this.touched });
    this.reconcile();
    return id;
  }

  /** A thing closed, however it was. */
  remove(id: number): void {
    this.layers = this.layers.filter((layer) => layer.id !== id);
    this.asking.delete(id);
    this.schedule();
  }

  /** The person pressed or typed: entries owed may be pushed now, inside their press. */
  activate(): void {
    this.touched = true;
    this.touchedHere = true;
    this.reconcile();
  }

  /** The person answered a question with "keep it" (inside that press): what asked gets its entry again. */
  resume(): void {
    this.asking.clear();
    this.touched = true;
    this.touchedHere = true;
    this.reconcile();
  }

  /**
   * Maps has arrived (`mount` names this visit): its entry is marked, and what is open already is part of arriving.
   *
   * `arrival.back`: the page itself was loaded by a Back from an entry on Maps' own address. A browser may answer a Back
   * onto an entry of a visit before a reload with a new page instead of a popstate; landed on such an entry, this visit
   * passes over it and that visit's entries under it, as `popped` does, rather than taking it as its own. Taken as its
   * own, Maps came back, and the next Back stopped on it again (outpost-08b0). Only where there is somewhere to go
   * (`arrival.below`, the entries under this one): with nothing under that visit's, the entry is Maps' own after all.
   */
  attach(mount: string, arrival: { back: boolean; below?: number | null } = { back: false }): void {
    this.mount = mount;
    this.entries = [];
    this.asking.clear();
    this.expecting = null;
    this.touched = false;
    this.touchedHere = false;
    for (const layer of this.layers) layer.base = true;
    const state = asState(this.history.state);
    this.here = indexOf(state);
    const left = markOf(state);
    if (arrival.back && left && left.mount !== mount && (arrival.below ?? 0) > left.depth) {
      // Leaving: nothing is pushed in the meantime (`expecting`), and the entry keeps its mark.
      this.expecting = 0;
      this.history.go(-(left.depth + 1));
      return;
    }
    this.history.replaceState({ ...state, [MARK]: { mount, depth: 0, id: 0 } satisfies Mark }, "");
  }

  /**
   * Maps stops keeping the history: it was left (`consume` false: the history has moved on), or it is now a wide screen
   * (`consume`: its entries are taken back, so that none is left for Back to stop on; with a `go` of its own on the
   * way, the rest of them after it).
   */
  detach(consume: boolean): void {
    if (consume) {
      const left = this.expecting ?? this.entries.length;
      if (left > 0) this.history.go(-left);
    }
    this.mount = null;
    this.entries = [];
    this.asking.clear();
    this.expecting = null;
    for (const layer of this.layers) layer.base = true;
  }

  /** An entry the router made on Maps' own address, now current: it stands where Maps is, as an ordinary entry. */
  adopt(): void {
    if (this.mount === null || markOf(this.history.state)) return;
    const state = asState(this.history.state);
    this.here = indexOf(state);
    this.history.replaceState({ ...state, [MARK]: { mount: this.mount, depth: this.entries.length, id: this.entries.at(-1) ?? 0 } }, "");
  }

  /** The history moved (Back, Forward, a `go` asked for here) to an entry of the same screen. */
  popped(state: unknown): void {
    if (this.mount === null) return;
    this.touchedHere = false;
    const mark = markOf(state);
    const landed = indexOf(state);
    if (!mark) {
      // The router's own entry on this address: an ordinary one. A `go` asked for that lands here has landed: nothing of
      // Maps' own is under it to wait for.
      this.expecting = null;
      this.adopt();
      return;
    }
    if (mark.mount !== this.mount) {
      // An entry another visit left: nothing of it is open now. Forward goes back to where Maps is; Back passes over it
      // and every entry of that visit under it, towards what was before Maps.
      const forward = landed !== null && this.here !== null && landed > this.here;
      if (forward) {
        this.expecting = this.entries.length;
        this.history.go(this.here! - landed!);
      } else this.history.go(-(mark.depth + 1));
      return;
    }
    const depth = mark.depth;
    if (landed !== null) this.here = landed;
    if (this.expecting !== null) {
      const expected = this.expecting;
      this.expecting = null;
      if (depth === expected) {
        this.entries = this.entries.slice(0, depth);
        this.schedule();
        return;
      }
    }
    if (depth > this.entries.length) {
      // Forward onto something closed already: back to where Maps is, and nothing comes back.
      this.expecting = this.entries.length;
      this.history.go(this.entries.length - depth);
      return;
    }
    if (depth === this.entries.length) return;
    const above = this.entries.slice(depth);
    this.entries = this.entries.slice(0, depth);
    // A question is open: Back closes nothing more (its entries are owed again when it is answered with "keep").
    if (this.asking.size > 0) return;
    if (above.some((id) => this.isOpen(id))) {
      this.closeAll(above.reverse());
      return;
    }
    // Back came before the entries of things just closed by their own way out were taken back: those entries are spent
    // now, and Back is for what is in sight, the last thing still open (or, with nothing open, for leaving Maps).
    const top = this.entries.at(-1);
    if (top === undefined) {
      this.history.go(-1);
      return;
    }
    this.closeAll([top]);
  }

  private isOpen(id: number): boolean {
    return this.layers.some((layer) => layer.id === id);
  }

  /** Closes these, the first first; one that asks a question stops the rest, which stay open. */
  private closeAll(ids: number[]): void {
    for (const id of ids) {
      const layer = this.layers.find((each) => each.id === id);
      if (!layer) continue;
      if (layer.close() === "refused") {
        this.asking.add(id);
        break;
      }
    }
    this.schedule();
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    this.defer(() => {
      this.scheduled = false;
      this.reconcile();
    });
  }

  /** Brings the history to match what is open. */
  private reconcile(): void {
    if (this.mount === null || this.expecting !== null) return;
    // A thing asking a question keeps an entry it has, and is owed none it has not.
    const wanted = [...this.layers]
      .sort((a, b) => a.level - b.level)
      .filter((layer) => !layer.base && (!this.asking.has(layer.id) || this.entries.includes(layer.id)))
      .map((layer) => layer.id);
    let same = 0;
    while (same < this.entries.length && same < wanted.length && this.entries[same] === wanted[same]) same += 1;
    const extra = this.entries.length - same;
    if (extra === 0) {
      this.pushFrom(wanted, same);
      return;
    }
    if (wanted.length > same && extra === 1) {
      // One thing in another's place at the top: the same entry, now for it.
      this.entries[same] = wanted[same]!;
      this.write("replace", same + 1, wanted[same]!);
      this.pushFrom(wanted, same + 1);
      return;
    }
    // Entries of things closed by their own way out: taken back. One is kept to be replaced if something new is open.
    const back = wanted.length > same ? extra - 1 : extra;
    this.expecting = this.entries.length - back;
    this.history.go(-back);
  }

  private pushFrom(wanted: number[], from: number): void {
    // Not without a press since the history last moved: the browser would pass the entry left behind over.
    if (!this.touchedHere) return;
    for (let at = from; at < wanted.length; at += 1) {
      this.entries.push(wanted[at]!);
      this.write("push", at + 1, wanted[at]!);
    }
  }

  private write(how: "push" | "replace", depth: number, id: number): void {
    const state = asState(this.history.state);
    const mark: Mark = { mount: this.mount!, depth, id };
    if (how === "replace") {
      this.history.replaceState({ ...state, [MARK]: mark }, "");
      return;
    }
    const idx = indexOf(state);
    const next = idx === null ? null : idx + 1;
    this.history.pushState({ ...state, ...(next === null ? {} : { idx: next }), [MARK]: mark }, "");
    this.here = next;
  }
}
