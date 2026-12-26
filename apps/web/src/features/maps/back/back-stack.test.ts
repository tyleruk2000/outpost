/**
 * Back on Maps (part 5): each thing opened (a task, a card, a page of the sheet, the picker) has an entry in the browser's
 * history, Back closes the last of them rather than leaving Maps, a thing closed by its own button takes its entry with
 * it, Forward brings nothing back, and a reload or a return to Maps leaves no entry behind that Back would stop on.
 *
 * The history here behaves as a browser's does: pushing drops what was ahead, `go` arrives later as a popstate.
 */
import { describe, expect, it, vi } from "vitest";
import { BackStack, type HistoryLike } from "./back-stack";

/** A tab's history: entries, where it is, and `go` delivered when `settle` is called, as a browser delivers it later. */
class FakeHistory implements HistoryLike {
  entries: Array<{ state: unknown; page: string }> = [];
  index = 0;
  page = "/maps";
  private pending: number[] = [];
  onPop: (state: unknown) => void = () => {};
  constructor(first: unknown = { usr: null, key: "k1", idx: 0 }) {
    this.entries = [{ state: first, page: "/maps" }];
  }
  get state() {
    return this.entries[this.index]!.state;
  }
  get length() {
    return this.entries.length;
  }
  pushState(state: unknown) {
    this.entries = [...this.entries.slice(0, this.index + 1), { state: structuredClone(state), page: this.page }];
    this.index += 1;
  }
  replaceState(state: unknown) {
    this.entries[this.index] = { state: structuredClone(state), page: this.page };
  }
  go(delta: number) {
    this.pending.push(delta);
  }
  /** What the person does: Back, Forward, or a jump from the long-pressed Back button. */
  person(delta: number) {
    this.go(delta);
  }
  /** Delivers what was asked of the history, one popstate at a time, as many rounds as it takes to come to rest. */
  settle(rounds = 10) {
    for (let round = 0; round < rounds && this.pending.length > 0; round += 1) {
      const delta = this.pending.shift()!;
      const next = Math.max(0, Math.min(this.entries.length - 1, this.index + delta));
      if (next === this.index) continue;
      this.index = next;
      this.page = this.entries[next]!.page;
      this.onPop(this.state);
    }
  }
  /** A link to another screen of the app, as the router pushes it. */
  leaveTo(page: string) {
    const idx = ((this.state as { idx?: number } | null)?.idx ?? 0) + 1;
    this.page = page;
    this.entries = [...this.entries.slice(0, this.index + 1), { state: { usr: null, key: `k-${page}`, idx }, page }];
    this.index += 1;
  }
}

/** A stack on a fake history, with what is deferred run by hand. */
function setUp(history = new FakeHistory()) {
  const deferred: Array<() => void> = [];
  const stack = new BackStack(history, (run) => deferred.push(run));
  history.onPop = (state) => {
    if (history.page === "/maps") stack.popped(state);
  };
  /** Lets everything waiting run: deferred work, then the history's answers, until nothing is left. */
  const idle = () => {
    for (let round = 0; round < 20; round += 1) {
      const work = deferred.splice(0);
      for (const run of work) run();
      history.settle();
      if (deferred.length === 0) break;
    }
  };
  return { history, stack, idle };
}

/** A thing that can be open: registered with the stack while it is, closed by a close that may be refused. */
function thing(
  stack: BackStack,
  key: string,
  { refuses = false, level = 1 }: { refuses?: (() => boolean) | boolean; level?: number } = {},
) {
  const item = {
    open: false,
    id: 0,
    closes: 0,
    /** Opened by the person's press (the default), or by itself (a link as Maps arrives, code after a Back). */
    show({ pressed = true }: { pressed?: boolean } = {}) {
      if (pressed) stack.activate();
      item.open = true;
      item.id = stack.add(key, item.close, level);
    },
    hide() {
      item.open = false;
      stack.remove(item.id);
    },
    close: vi.fn((): "refused" | undefined => {
      item.closes += 1;
      const no = typeof refuses === "function" ? refuses() : refuses;
      if (no) return "refused";
      item.hide();
      return undefined;
    }),
  };
  return item;
}

const depth = (history: FakeHistory) => (history.state as { outpostMaps?: { depth: number } } | null)?.outpostMaps?.depth ?? null;

describe("Back on Maps", () => {
  it("adds an entry for each thing opened and closes the last with Back, then leaves Maps", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const card = thing(stack, "card");
    const task = thing(stack, "task");
    card.show();
    idle();
    task.show();
    idle();
    expect(history.length).toBe(3);
    expect(depth(history)).toBe(2);
    history.person(-1);
    idle();
    expect(task.close).toHaveBeenCalledTimes(1);
    expect(task.open).toBe(false);
    expect(card.open).toBe(true);
    history.person(-1);
    idle();
    expect(card.open).toBe(false);
    expect(depth(history)).toBe(0);
    expect(history.index).toBe(0);
  });

  it("keeps the router's own fields on every entry, the same key and the next index", () => {
    const { history, stack, idle } = setUp(new FakeHistory({ usr: { from: "link" }, key: "abc", idx: 4 }));
    stack.attach("one");
    idle();
    thing(stack, "card").show();
    idle();
    expect(history.state).toMatchObject({ usr: { from: "link" }, key: "abc", idx: 5, outpostMaps: { mount: "one", depth: 1 } });
    expect(history.entries[0]!.state).toMatchObject({ key: "abc", idx: 4, outpostMaps: { mount: "one", depth: 0 } });
  });

  it("takes the entry of a thing closed with its own button, so Back is not spent on nothing", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const card = thing(stack, "card");
    card.show();
    idle();
    card.hide();
    idle();
    expect(history.index).toBe(0);
    expect(card.close).not.toHaveBeenCalled();
    // Forward does not bring it back: the entry ahead is taken back at once.
    history.person(1);
    idle();
    expect(history.index).toBe(0);
    expect(card.open).toBe(false);
  });

  it("does not let Forward bring back a thing Back closed", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const task = thing(stack, "task");
    task.show();
    idle();
    history.person(-1);
    idle();
    expect(task.open).toBe(false);
    history.person(1);
    idle();
    expect(history.index).toBe(0);
    expect(task.close).toHaveBeenCalledTimes(1);
  });

  it("puts one thing in place of another at the same depth: a card for another card is one entry", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const first = thing(stack, "card");
    const second = thing(stack, "card");
    first.show();
    idle();
    // One press: the first card's place taken by the second, in the same moment.
    stack.activate();
    first.hide();
    second.show({ pressed: false });
    idle();
    expect(history.length).toBe(2);
    history.person(-1);
    idle();
    expect(second.open).toBe(false);
    expect(history.index).toBe(0);
  });

  it("gives way cleanly when a card makes room for a task in the next moment (two changes, one entry each)", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const card = thing(stack, "card");
    card.show();
    idle();
    const task = thing(stack, "task");
    const picker = thing(stack, "picker");
    task.show();
    picker.show();
    idle();
    card.hide();
    idle();
    // The card's entry is the task's now; the picker's waits for the next press, as the history has moved.
    expect(depth(history)).toBe(1);
    stack.activate();
    expect(history.length - 1).toBe(history.index);
    expect(depth(history)).toBe(2);
    history.person(-1);
    idle();
    expect(picker.open).toBe(false);
    expect(task.open).toBe(true);
    history.person(-1);
    idle();
    expect(task.open).toBe(false);
    expect(history.index).toBe(0);
  });

  it("closing one thing that closes the one under it too spends one press of Back on both", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const task = thing(stack, "task");
    const picker = thing(stack, "picker");
    task.show();
    picker.show();
    idle();
    // Back in the picker with nothing chosen ends the task too.
    picker.close.mockImplementation(() => {
      picker.hide();
      task.hide();
    });
    history.person(-1);
    idle();
    expect(task.open).toBe(false);
    expect(history.index).toBe(0);
  });

  it("with changes not saved, Back asks first; no entry is pushed until Keep editing, in that press", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const card = thing(stack, "card");
    card.show();
    idle();
    let keep = true;
    const place = thing(stack, "place", { refuses: () => keep });
    place.show();
    idle();
    history.person(-1);
    idle();
    // Asked (the close answered "refused"): the place stays, owed no entry while the question is open.
    expect(place.close).toHaveBeenCalledTimes(1);
    expect(place.open).toBe(true);
    expect(depth(history)).toBe(1);
    expect(history.length).toBe(3);
    expect(card.close).not.toHaveBeenCalled();
    // Keep editing: its entry, pushed inside that press.
    stack.activate();
    stack.resume();
    expect(depth(history)).toBe(2);
    // Back again asks again; Discard then closes it, and its entry is spent with the Back.
    keep = false;
    history.person(-1);
    idle();
    expect(place.open).toBe(false);
    expect(card.open).toBe(true);
    expect(depth(history)).toBe(1);
    history.person(-1);
    idle();
    expect(card.open).toBe(false);
    expect(history.index).toBe(0);
  });

  it("Discard in the question after Back pushes nothing and takes nothing back", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const place = thing(stack, "place", { refuses: true });
    place.show();
    idle();
    history.person(-1);
    idle();
    expect(depth(history)).toBe(0);
    const length = history.length;
    stack.activate();
    place.hide();
    idle();
    expect(history.index).toBe(0);
    expect(history.length).toBe(length);
  });

  it("Back while the question is open closes nothing more; Keep editing gives back every entry owed", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const card = thing(stack, "card");
    card.show();
    idle();
    const place = thing(stack, "place", { refuses: true });
    place.show();
    idle();
    history.person(-1);
    idle();
    history.person(-1);
    idle();
    expect(card.open).toBe(true);
    expect(card.close).not.toHaveBeenCalled();
    expect(history.index).toBe(0);
    stack.activate();
    stack.resume();
    expect(depth(history)).toBe(2);
  });

  it("an entry owed after the history moved waits for the person's next press", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const task = thing(stack, "task");
    task.show();
    idle();
    history.person(-1);
    idle();
    // Something opens by itself straight after (no press): no entry yet, so the entry under it is not left untouched.
    const card = thing(stack, "card");
    card.show({ pressed: false });
    idle();
    expect(depth(history)).toBe(0);
    stack.activate();
    expect(depth(history)).toBe(1);
  });

  it("what opens by itself as Maps arrives (a card from a link) has no entry: Back leaves Maps", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    const card = thing(stack, "card");
    card.show({ pressed: false });
    idle();
    expect(history.length).toBe(1);
    stack.activate();
    idle();
    expect(history.length).toBe(1);
  });

  it("Back pressed before the entry of something just closed is taken back is for what is still open", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const place = thing(stack, "place", { refuses: true });
    place.show();
    idle();
    const renaming = thing(stack, "rename");
    renaming.show();
    idle();
    // Renaming ends, and Back comes at once, before the history has been asked to take its entry back.
    renaming.hide();
    history.person(-1);
    history.settle();
    idle();
    expect(place.close).toHaveBeenCalledTimes(1);
    expect(place.open).toBe(true);
    expect(depth(history)).toBe(1);
  });

  it("with nothing open, a Back that passed only spent entries leaves Maps", () => {
    const history = new FakeHistory();
    history.page = "/library";
    history.entries = [{ state: { usr: null, key: "lib", idx: 0 }, page: "/library" }];
    history.leaveTo("/maps");
    const { stack, idle } = setUp(history);
    stack.attach("one");
    idle();
    const card = thing(stack, "card");
    card.show();
    idle();
    card.hide();
    history.person(-1);
    history.settle();
    idle();
    expect(history.page).toBe("/library");
  });

  it("closes from the top down when Back jumps several entries at once, stopping where a close is refused", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const page = thing(stack, "page");
    const card = thing(stack, "card", { refuses: true });
    const task = thing(stack, "task");
    page.show();
    idle();
    card.show();
    idle();
    task.show();
    idle();
    history.person(-3);
    idle();
    // Closed in turn, not told apart by the clock: the task closed, the card asked, the page under it left alone.
    expect(task.open).toBe(false);
    expect(card.open).toBe(true);
    expect(page.close).not.toHaveBeenCalled();
    expect(depth(history)).toBe(0);
    stack.activate();
    stack.resume();
    expect(depth(history)).toBe(2);
  });

  it("what is open on arriving is part of arriving: Back leaves Maps rather than closing it", () => {
    const history = new FakeHistory();
    const { stack, idle } = setUp(history);
    const kept = thing(stack, "draw");
    kept.show();
    stack.attach("one");
    idle();
    idle();
    expect(history.length).toBe(1);
    // Closed with its own button, it has no entry to take.
    kept.hide();
    idle();
    expect(history.length).toBe(1);
    expect(history.index).toBe(0);
  });

  it("after a reload, the entries the last visit left are passed over: Back leaves Maps at once", () => {
    const history = new FakeHistory();
    history.page = "/library";
    history.entries = [{ state: { usr: null, key: "lib", idx: 0 }, page: "/library" }];
    history.leaveTo("/maps");
    const first = setUp(history);
    first.stack.attach("before");
    first.idle();
    thing(first.stack, "card").show();
    first.idle();
    thing(first.stack, "task").show();
    first.idle();
    expect(history.length).toBe(4);
    // Reloaded on the task's entry: a new visit, with nothing open.
    first.stack.detach(false);
    const second = setUp(history);
    second.stack.attach("after");
    second.idle();
    expect(depth(history)).toBe(0);
    history.person(-1);
    second.idle();
    expect(history.page).toBe("/library");
  });

  it("after a reload, a Back the browser answers with a new page on the last visit's entry still leaves Maps (outpost-08b0)", () => {
    const history = new FakeHistory();
    history.page = "/library";
    history.entries = [{ state: { usr: null, key: "lib", idx: 0 }, page: "/library" }];
    history.leaveTo("/maps");
    const first = setUp(history);
    first.stack.attach("before");
    first.idle();
    thing(first.stack, "page", { level: 0 }).show();
    first.idle();
    thing(first.stack, "card").show();
    first.idle();
    expect(history.length).toBe(4);
    // Reloaded on the card's entry: a new visit, with nothing open.
    first.stack.detach(false);
    const second = setUp(history);
    second.stack.attach("after");
    second.idle();
    // Back: the browser loads the page's entry afresh, with no popstate, and a third visit arrives on it.
    second.stack.detach(false);
    history.index -= 1;
    const third = setUp(history);
    third.stack.attach("third", { back: true, below: 2 });
    third.idle();
    expect(history.page).toBe("/library");
  });

  it("a page loaded by Back on the tab's first entry stays on Maps, and Back still closes what is opened then", () => {
    const history = new FakeHistory();
    const first = setUp(history);
    first.stack.attach("before");
    first.idle();
    thing(first.stack, "card").show();
    first.idle();
    first.stack.detach(false);
    const second = setUp(history);
    second.stack.attach("after");
    second.idle();
    // Back, answered with a new page on the first visit's own entry, with nothing under it to go to.
    second.stack.detach(false);
    history.index -= 1;
    const third = setUp(history);
    third.stack.attach("third", { back: true, below: 0 });
    third.idle();
    expect(history.index).toBe(0);
    expect(depth(history)).toBe(0);
    const card = thing(third.stack, "card");
    card.show();
    third.idle();
    expect(history.index).toBe(1);
    history.person(-1);
    third.idle();
    expect(card.open).toBe(false);
  });

  it("a page that arrives by Back from another screen on an entry an earlier visit left stays on Maps", () => {
    const history = new FakeHistory();
    const first = setUp(history);
    first.stack.attach("before");
    first.idle();
    thing(first.stack, "card").show();
    first.idle();
    first.stack.detach(false);
    // Not Back from Maps' own address (`back` false): the person came back to Maps, which takes the entry as its own.
    const second = setUp(history);
    second.stack.attach("after", { back: false });
    second.idle();
    expect(history.index).toBe(1);
    expect(depth(history)).toBe(0);
  });

  it("after a reload, Forward onto what the last visit left goes back to where it was", () => {
    const history = new FakeHistory();
    const first = setUp(history);
    first.stack.attach("before");
    first.idle();
    thing(first.stack, "card").show();
    first.idle();
    history.person(-1);
    first.idle();
    first.stack.detach(false);
    const second = setUp(history);
    second.stack.attach("after");
    second.idle();
    history.person(1);
    second.idle();
    expect(history.index).toBe(0);
  });

  it("coming back to Maps from another screen with Back passes over the entries of things no longer open", () => {
    const history = new FakeHistory();
    const first = setUp(history);
    first.stack.attach("before");
    first.idle();
    thing(first.stack, "card").show();
    first.idle();
    // A link from the card to another screen, then Back to Maps: a new visit lands on the card's entry.
    first.stack.detach(false);
    history.leaveTo("/settings");
    history.person(-1);
    history.settle();
    expect(history.page).toBe("/maps");
    const second = setUp(history);
    second.stack.attach("after");
    second.idle();
    const task = thing(second.stack, "task");
    task.show();
    second.idle();
    history.person(-1);
    second.idle();
    expect(task.open).toBe(false);
    // The next Back leaves the first visit's entries behind in one go, to what was before Maps (nothing here).
    history.person(-1);
    second.idle();
    expect(history.index).toBe(0);
  });

  it("takes its entries away when it stops (Maps widened to a wide screen), and not when Maps is left", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    thing(stack, "card").show();
    idle();
    thing(stack, "task").show();
    idle();
    stack.detach(true);
    history.settle();
    expect(history.index).toBe(0);
  });

  it("finishes taking its entries back when it stops while a go of its own is on its way", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    thing(stack, "card").show();
    idle();
    const task = thing(stack, "task");
    task.show();
    idle();
    task.hide();
    // The go(-1) for the task is asked for and not yet done when the screen widens.
    stack.activate();
    stack.detach(true);
    history.settle();
    expect(history.index).toBe(0);
  });

  it("an entry the router made on Maps' own address is an ordinary one: Back and Forward move to it and from it", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    // A link to /maps?tab=places while on Maps: the router's entry, unmarked.
    history.leaveTo("/maps");
    stack.adopt();
    history.person(-1);
    idle();
    expect(history.index).toBe(0);
    history.person(1);
    idle();
    expect(history.index).toBe(1);
    // A thing opened there, and Back: it closes, and the router's entry is where Maps is.
    const card = thing(stack, "card");
    card.show();
    idle();
    history.person(-1);
    idle();
    expect(card.open).toBe(false);
    expect(history.index).toBe(1);
  });

  it("keeps a page of the sheet under what is over it, whichever was opened first", () => {
    const { history, stack, idle } = setUp();
    stack.attach("one");
    idle();
    const card = thing(stack, "card");
    const page = thing(stack, "page", { level: 0 });
    // Discard puts the card back and the page it was edited from in one press: the card is on top.
    card.show();
    page.show();
    idle();
    expect(depth(history)).toBe(2);
    history.person(-1);
    idle();
    expect(card.open).toBe(false);
    expect(page.open).toBe(true);
    history.person(-1);
    idle();
    expect(page.open).toBe(false);
    expect(history.index).toBe(0);
  });

  it("does nothing until it is attached, and nothing for a pop it did not make", () => {
    const { history, stack, idle } = setUp();
    thing(stack, "card").show();
    idle();
    expect(history.length).toBe(1);
    stack.popped(null);
    idle();
    expect(history.index).toBe(0);
  });
});
