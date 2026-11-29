/**
 * Back on Maps (docs/development/maps-redesign.md, part 5). Opening a task, a card, a page of the
 * sheet or the picker adds an entry to the browser's history; Back (and the edge swipe on an
 * iPhone, which is Back) closes the last thing opened rather than leaving Maps.
 *
 * What is open is the screen's own state, as it always was; this only keeps the history in step
 * with it. Each open thing registers itself (`add`, `remove`: use-back.ts does it for a
 * component) in the order it was opened, and the history is brought to match:
 *
 * - a thing opened pushes an entry; one put in place of another at the top replaces that entry;
 * - a thing closed by its own button (the close button, Done, Escape) takes its entry back with it (`go(-1)`),
 *   so that no press of Back is spent on nothing, and Forward has nothing to bring back;
 * - Back lands on an entry lower down: the things above it are closed, the topmost first. A close
 *   may be refused (a place with changes asks first): the thing stays, and gets its entry back,
 *   so that "Keep editing" leaves the history as it was and the next Back asks again;
 * - Forward onto an entry of something already closed goes straight back: nothing comes back.
 *
 * Every entry Maps adds is the same address, with the router's own key and the next index, so the
 * router sees a move within the same screen and nothing reruns. Entries carry a mark: which visit
 * of Maps made them (a reload or a return from another screen is a new visit) and how deep they
 * are. What is open when Maps arrives (a route being drawn, kept in the tab; the page of the sheet
 * kept on the device) is part of arriving and has no entry: Back from there leaves Maps. Entries a
 * visit before left behind (after a reload, say) are passed over in the direction of travel, so
 * that none of them is a press of Back that does nothing.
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
  close: () => void;
  /** Open when Maps arrived, or while nothing was attached: no entry of its own. */
  base: boolean;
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
  /** What Back asked to be closed and is not closed yet, topmost first. */
  private closing: number[] = [];
  private scheduled = false;
  /** Set while Maps is arriving: what registers then is part of arriving. */
  private arriving = false;
  private nextId = 1;

  constructor(history: HistoryLike, defer: Defer) {
    this.history = history;
    this.defer = defer;
  }

  /** A thing opened; `close` is what its own way out does. Returns its id, for `remove`. */
  add(key: string, close: () => void): number {
    const id = this.nextId++;
    this.layers.push({ id, key, close, base: this.mount === null || this.arriving });
    this.schedule();
    return id;
  }

  /** A thing closed, however it was. */
  remove(id: number): void {
    this.layers = this.layers.filter((layer) => layer.id !== id);
    this.schedule();
  }

  /** Maps has arrived (`mount` names this visit): its entry is marked, and what is open already is part of arriving. */
  attach(mount: string): void {
    this.mount = mount;
    this.entries = [];
    this.closing = [];
    this.expecting = null;
    for (const layer of this.layers) layer.base = true;
    const state = asState(this.history.state);
    this.here = indexOf(state);
    this.history.replaceState({ ...state, [MARK]: { mount, depth: 0, id: 0 } satisfies Mark }, "");
    this.arriving = true;
    this.defer(() => {
      this.arriving = false;
    });
  }

  /**
   * Maps stops keeping the history: it was left (`consume` false: the history has moved on), or it is now a wide screen
   * (`consume`: its entries are taken back, so that none is left for Back to stop on).
   */
  detach(consume: boolean): void {
    if (consume && this.entries.length > 0 && this.expecting === null) this.history.go(-this.entries.length);
    this.mount = null;
    this.entries = [];
    this.closing = [];
    this.expecting = null;
    for (const layer of this.layers) layer.base = true;
  }

  /** The history moved (Back, Forward, a `go` asked for here) to an entry of the same screen. */
  popped(state: unknown): void {
    if (this.mount === null) return;
    const mark = markOf(state);
    const landed = indexOf(state);
    if (!mark || mark.mount !== this.mount) {
      // An entry another visit left: nothing of it is open now. Forward goes back to where Maps is; Back passes over it
      // and every entry of that visit under it, towards what was before Maps.
      const forward = landed !== null && this.here !== null && landed > this.here;
      if (forward) {
        this.expecting = this.entries.length;
        this.history.go(this.here! - landed!);
      } else this.history.go(-((mark?.depth ?? 0) + 1));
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
    // Back: what is above the entry is closed, the topmost first.
    const above = this.entries.slice(depth);
    this.entries = this.entries.slice(0, depth);
    if (above.some((id) => this.isOpen(id))) {
      this.closing = above.reverse();
      this.closeNext();
      return;
    }
    // Back came before the entries of things just closed by their own way out were taken back: those entries are spent
    // now, and Back is for what is in sight, the last thing still open (or, with nothing open, for leaving Maps).
    const top = this.entries.at(-1);
    if (top === undefined) {
      this.history.go(-1);
      return;
    }
    this.closing = [top];
    this.closeNext();
  }

  private isOpen(id: number): boolean {
    return this.layers.some((layer) => layer.id === id);
  }

  private closeNext(): void {
    const id = this.closing[0];
    if (id === undefined) {
      this.schedule();
      return;
    }
    const layer = this.layers.find((each) => each.id === id);
    if (!layer) {
      this.closing.shift();
      this.closeNext();
      return;
    }
    layer.close();
    // Once the screen has drawn what the close did: closed, the next one; refused (a question asked), it stays open
    // and gets its entry again, and nothing under it is closed.
    this.defer(() => {
      if (this.closing[0] !== id) return;
      if (this.layers.some((each) => each.id === id)) this.closing = [];
      else this.closing.shift();
      this.closeNext();
    });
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
    if (this.mount === null || this.expecting !== null || this.closing.length > 0) return;
    const wanted = this.layers.filter((layer) => !layer.base).map((layer) => layer.id);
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
