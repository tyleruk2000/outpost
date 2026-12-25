import { QueryClient, QueryClientProvider, useQueries, useQuery } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventsProvider, RESUME_WITHIN_MS, reconnectDelayMs, SILENT_AFTER_MS, useServerConnection, useServerEvent } from "./events";

class FakeEventSource {
  static all: FakeEventSource[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  private readonly handlers = new Map<string, Array<(event: MessageEvent<string>) => void>>();
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, handler: (event: MessageEvent<string>) => void) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
  }
  close() {
    this.closed = true;
  }
  /** `place` is the stream's `id` for the event: its place in the server's run. */
  emit(type: string, data: unknown = {}, place = "") {
    for (const handler of this.handlers.get(type) ?? [])
      handler(new MessageEvent(type, { data: JSON.stringify(data), lastEventId: place }));
  }
  /** The server answers: the stream is open, and says whether what was missed follows. */
  answer(resumed: boolean, place = "") {
    this.onopen?.();
    this.emit("stream.opened", { resumed }, place);
  }
  get types() {
    return [...this.handlers.keys()];
  }
  static get open() {
    return FakeEventSource.all.filter((source) => !source.closed);
  }
}

let visibility: DocumentVisibilityState = "visible";
function setVisibility(next: DocumentVisibilityState) {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeEventSource.all = [];
  visibility = "visible";
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Notes({ fetch }: { fetch: () => Promise<string> }) {
  useQuery({ queryKey: ["notes", "list"], queryFn: fetch });
  return null;
}

/** A screen that reads `queries`; `onData` hears what the first one holds. */
function Reads({ queries, onData }: { queries: Array<[string[], () => Promise<unknown>]>; onData?: (data: unknown) => void }) {
  const results = useQueries({ queries: queries.map(([queryKey, queryFn]) => ({ queryKey, queryFn })) });
  onData?.(results[0]?.data);
  return null;
}

function mountReads(queries: Array<[string[], () => Promise<unknown>]>, onData?: (data: unknown) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EventsProvider enabled>
        <Reads queries={queries} onData={onData} />
      </EventsProvider>
    </QueryClientProvider>,
  );
  return client;
}

function ListeningForPages({ heard }: { heard: unknown[] }) {
  useServerEvent("notes.changed", (payload) => heard.push(payload));
  return null;
}

/** Whether the page thinks the server is connected, as each render saw it. */
function Connection({ seen }: { seen: boolean[] }) {
  seen.push(useServerConnection());
  return null;
}

function Listening({ heard }: { heard: unknown[] }) {
  useServerEvent("backup.changed", (payload) => heard.push(payload.id));
  return null;
}

function mount(fetch = vi.fn(async () => "notes")) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EventsProvider enabled>
        <Notes fetch={fetch} />
      </EventsProvider>
    </QueryClientProvider>,
  );
  return { fetch };
}

/** The names of the live events as they were on 20 December 2026 (the server pins the same list in `test/event-names.test.ts`). */
const PINNED = [
  "job.updated",
  "download.updated",
  "download.removed",
  "storage.changed",
  "settings.changed",
  "chat.changed",
  "documents.changed",
  "notes.changed",
  "highlights.changed",
  "collections.changed",
  "catalog.changed",
  "maps.changed",
  "layers.changed",
  "contacts.changed",
  "repeaters.changed",
  "roads.changed",
  "streets.changed",
  "imports.changed",
  "semantic.changed",
  "portable.changed",
  "merge.changed",
  "calibre.changed",
  "backup.changed",
  "update.changed",
  "export-all.changed",
  "database.changed",
  "https.changed",
  "encryption.changed",
  "propagation.changed",
  "power.changed",
  "supplies.changed",
  "nuclear.changed",
  "network.changed",
  "weather.changed",
  "emergency-plans.changed",
  "household-papers.changed",
  "household-book.changed",
  "readiness.changed",
  "garden.changed",
  "morse.changed",
  "games.changed",
  "board.changed",
  "learning.changed",
  "mesh.changed",
  "satellites.changed",
  "heard.changed",
  "households.changed",
  "manage.changed",
];

describe("live events", () => {
  it("listens for exactly the pinned event names", () => {
    mount();
    // And for the stream's own first word, which is not one of them.
    expect(FakeEventSource.all[0]!.types).toEqual(["stream.opened", "stream.beat", ...PINNED]);
  });

  it("opens one stream per tab", () => {
    mount();
    expect(FakeEventSource.open).toHaveLength(1);
  });

  describe("a server gone silent without closing the stream (outpost-7lxr)", () => {
    const mountWatching = () => {
      const seen: boolean[] = [];
      render(
        <QueryClientProvider client={new QueryClient()}>
          <EventsProvider enabled>
            <Connection seen={seen} />
          </EventsProvider>
        </QueryClientProvider>,
      );
      return { connected: () => seen.at(-1) };
    };

    it("takes a stream that has said nothing for the stated time to be lost, says so, and connects again", async () => {
      const { connected } = mountWatching();
      act(() => FakeEventSource.all[0]!.answer(false));
      expect(SILENT_AFTER_MS).toBe(45_000);
      await act(() => vi.advanceTimersByTimeAsync(SILENT_AFTER_MS - 1));
      expect(FakeEventSource.open).toHaveLength(1);
      expect(connected()).toBe(true);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(FakeEventSource.open).toHaveLength(0);
      expect(connected()).toBe(false);
      // Tried again after the usual wait, and the server answering is heard as it is after any drop.
      await act(() => vi.advanceTimersByTimeAsync(reconnectDelayMs(1)));
      expect(FakeEventSource.all).toHaveLength(2);
      act(() => FakeEventSource.all[1]!.answer(false));
      expect(connected()).toBe(true);
    });

    it("is kept open by the server's beat, and by any event", async () => {
      mountWatching();
      const stream = FakeEventSource.all[0]!;
      act(() => stream.answer(false));
      for (let minute = 0; minute < 4; minute += 1) {
        await act(() => vi.advanceTimersByTimeAsync(20_000));
        act(() => stream.emit("stream.beat"));
      }
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      act(() => stream.emit("notes.changed", { id: "a" }));
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(stream.closed).toBe(false);
    });

    it("gives up on a stream that never opens, rather than waiting on it for ever", async () => {
      const { connected } = mountWatching();
      await act(() => vi.advanceTimersByTimeAsync(SILENT_AFTER_MS));
      expect(FakeEventSource.all[0]!.closed).toBe(true);
      expect(connected()).toBe(false);
    });

    it("sets no timer while the tab is hidden: a phone put away is not woken to watch the stream", async () => {
      const { connected } = mountWatching();
      act(() => FakeEventSource.all[0]!.answer(false));
      act(() => setVisibility("hidden"));
      expect(vi.getTimerCount()).toBe(0);
      await act(() => vi.advanceTimersByTimeAsync(SILENT_AFTER_MS * 3));
      expect(connected()).toBe(true);
      expect(FakeEventSource.all).toHaveLength(1);
    });
  });

  it("waits longer each time the server does not answer, and tries at once when the tab is shown", async () => {
    mount();
    expect(reconnectDelayMs(1)).toBe(1000);
    expect(reconnectDelayMs(3)).toBe(4000);
    expect(reconnectDelayMs(20)).toBe(60_000);
    act(() => FakeEventSource.all[0]!.onerror!());
    expect(FakeEventSource.open).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(999));
    expect(FakeEventSource.all).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(FakeEventSource.all).toHaveLength(2);
    act(() => FakeEventSource.all[1]!.onerror!());
    await act(() => vi.advanceTimersByTimeAsync(1999));
    expect(FakeEventSource.all).toHaveLength(2);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(FakeEventSource.all).toHaveLength(3);
  });

  it("fetches nothing for a hidden tab, and what changed once it is shown", async () => {
    const { fetch } = mount();
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(fetch).toHaveBeenCalledTimes(1);
    act(() => FakeEventSource.all[0]!.emit("notes.changed"));
    act(() => setVisibility("hidden"));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(fetch).toHaveBeenCalledTimes(1);
    act(() => setVisibility("visible"));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("lets go of the stream the moment the tab is hidden, and opens it again when shown", async () => {
    // Six tabs each holding a stream took all six connections Safari gives an address over HTTP/1.1.
    const { fetch } = mount();
    await act(() => vi.advanceTimersByTimeAsync(10));
    act(() => setVisibility("hidden"));
    expect(FakeEventSource.open).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(FakeEventSource.all).toHaveLength(1);
    act(() => setVisibility("visible"));
    expect(FakeEventSource.open).toHaveLength(1);
    // Events may have been missed while it was closed, and the server cannot say which: the screen's data is fetched again once.
    act(() => FakeEventSource.open[0]!.answer(false));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  describe("a tab that was away (PF-8)", () => {
    const mountTwo = () => {
      const notes = vi.fn(async () => "notes");
      const supplies = vi.fn(async () => "supplies");
      mountReads([
        [["notes", "list"], notes],
        [["supplies", "outlooks"], supplies],
      ]);
      return { notes, supplies };
    };

    it("says the last event it heard when it opens the stream again, and nothing the first time", async () => {
      mountTwo();
      expect(FakeEventSource.all[0]!.url).toBe("/api/events");
      act(() => FakeEventSource.all[0]!.answer(false, "run1-40"));
      act(() => setVisibility("hidden"));
      act(() => setVisibility("visible"));
      expect(FakeEventSource.all[1]!.url).toBe("/api/events?since=run1-40");
      act(() => FakeEventSource.all[1]!.answer(true, "run1-40"));
      act(() => FakeEventSource.all[1]!.emit("backup.changed", {}, "run1-41"));
      act(() => setVisibility("hidden"));
      act(() => setVisibility("visible"));
      expect(FakeEventSource.all[2]!.url).toBe("/api/events?since=run1-41");
    });

    it("fetches nothing again when it comes back soon and the server says nothing was missed", async () => {
      const { notes, supplies } = mountTwo();
      act(() => FakeEventSource.all[0]!.answer(false, "run1-40"));
      await act(() => vi.advanceTimersByTimeAsync(10));
      act(() => setVisibility("hidden"));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      act(() => setVisibility("visible"));
      act(() => FakeEventSource.all[1]!.answer(true, "run1-40"));
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(notes).toHaveBeenCalledTimes(1);
      expect(supplies).toHaveBeenCalledTimes(1);
    });

    it("hears what was published while it was away, and fetches what that names and no more", async () => {
      const { notes, supplies } = mountTwo();
      act(() => FakeEventSource.all[0]!.answer(false, "run1-40"));
      await act(() => vi.advanceTimersByTimeAsync(10));
      act(() => setVisibility("hidden"));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      act(() => setVisibility("visible"));
      // A page was renamed on another device meanwhile: the server sends the event after its answer.
      act(() => FakeEventSource.all[1]!.answer(true, "run1-40"));
      act(() => FakeEventSource.all[1]!.emit("notes.changed", { id: "a" }, "run1-41"));
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(notes).toHaveBeenCalledTimes(2);
      expect(supplies).toHaveBeenCalledTimes(1);
    });

    it("fetches again what has grown old while it was away, though nothing was missed", async () => {
      // Half a minute is how long an answer counts as new here; a count of days left is renewed by no event.
      const { notes, supplies } = mountTwo();
      act(() => FakeEventSource.all[0]!.answer(false, "run1-40"));
      await act(() => vi.advanceTimersByTimeAsync(10));
      act(() => setVisibility("hidden"));
      await act(() => vi.advanceTimersByTimeAsync(40_000));
      expect(notes).toHaveBeenCalledTimes(1);
      act(() => setVisibility("visible"));
      act(() => FakeEventSource.all[1]!.answer(true, "run1-40"));
      await act(() => vi.advanceTimersByTimeAsync(10));
      expect(notes).toHaveBeenCalledTimes(2);
      expect(supplies).toHaveBeenCalledTimes(2);
    });

    it("fetches everything again after a long while away, even what never grows old, though nothing was missed", async () => {
      const clock = vi.fn(async () => "clock");
      const client = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY, retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <EventsProvider enabled>
            <Reads queries={[[["device", "clock"], clock]]} />
          </EventsProvider>
        </QueryClientProvider>,
      );
      act(() => FakeEventSource.all[0]!.answer(false, "run1-40"));
      await act(() => vi.advanceTimersByTimeAsync(10));
      // A few minutes: read once a visit, and this is the same visit.
      act(() => setVisibility("hidden"));
      await act(() => vi.advanceTimersByTimeAsync(RESUME_WITHIN_MS - 1_000));
      act(() => setVisibility("visible"));
      act(() => FakeEventSource.all[1]!.answer(true, "run1-40"));
      await act(() => vi.advanceTimersByTimeAsync(10));
      expect(clock).toHaveBeenCalledTimes(1);
      // Overnight: a visit of its own.
      act(() => setVisibility("hidden"));
      await act(() => vi.advanceTimersByTimeAsync(RESUME_WITHIN_MS + 1_000));
      act(() => setVisibility("visible"));
      act(() => FakeEventSource.all[2]!.answer(true, "run1-40"));
      await act(() => vi.advanceTimersByTimeAsync(10));
      expect(clock).toHaveBeenCalledTimes(2);
    });

    it("fetches everything again when the server cannot say what was missed: it was started again, or too much has happened", async () => {
      const { notes, supplies } = mountTwo();
      act(() => FakeEventSource.all[0]!.answer(false, "run1-40"));
      await act(() => vi.advanceTimersByTimeAsync(10));
      act(() => setVisibility("hidden"));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      act(() => setVisibility("visible"));
      act(() => FakeEventSource.all[1]!.answer(false, "run2-3"));
      await act(() => vi.advanceTimersByTimeAsync(10));
      expect(notes).toHaveBeenCalledTimes(2);
      expect(supplies).toHaveBeenCalledTimes(2);
      // And the new run's place is the one given from then on.
      act(() => setVisibility("hidden"));
      act(() => setVisibility("visible"));
      expect(FakeEventSource.all[2]!.url).toBe("/api/events?since=run2-3");
    });

    it("does the same after the connection failed: what was missed is heard if the server kept it, and all is fetched if not", async () => {
      const { notes, supplies } = mountTwo();
      act(() => FakeEventSource.all[0]!.answer(false, "run1-40"));
      await act(() => vi.advanceTimersByTimeAsync(10));
      act(() => FakeEventSource.all[0]!.onerror!());
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(FakeEventSource.all[1]!.url).toBe("/api/events?since=run1-40");
      act(() => FakeEventSource.all[1]!.answer(true, "run1-40"));
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(notes).toHaveBeenCalledTimes(1);
      act(() => FakeEventSource.all[1]!.onerror!());
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      act(() => FakeEventSource.all[2]!.answer(false, "run2-0"));
      await act(() => vi.advanceTimersByTimeAsync(10));
      expect(notes).toHaveBeenCalledTimes(2);
      expect(supplies).toHaveBeenCalledTimes(2);
    });
  });

  it("lets go when the page is put away, and opens again when it comes back from the page cache", () => {
    mount();
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(FakeEventSource.open).toHaveLength(0);
    act(() => {
      window.dispatchEvent(new Event("pageshow"));
    });
    expect(FakeEventSource.open).toHaveLength(1);
  });

  it("does not open a stream for a tab opened behind another until it is shown", () => {
    visibility = "hidden";
    mount();
    expect(FakeEventSource.all).toHaveLength(0);
    act(() => setVisibility("visible"));
    expect(FakeEventSource.open).toHaveLength(1);
  });

  it("drops a wait to try again once the tab is hidden", async () => {
    mount();
    act(() => FakeEventSource.all[0]!.onerror!());
    act(() => setVisibility("hidden"));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(FakeEventSource.all).toHaveLength(1);
  });

  it("asks again whether the household book is out of date when a route is saved or a map is removed", async () => {
    const book = vi.fn(async () => "book");
    mountReads([[["household-book", "answers"], book]]);
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(book).toHaveBeenCalledTimes(1);
    act(() => FakeEventSource.all[0]!.emit("roads.changed"));
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(book).toHaveBeenCalledTimes(2);
    act(() => FakeEventSource.all[0]!.emit("collections.changed"));
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(book).toHaveBeenCalledTimes(3);
  });

  it("fetches everything again, from nothing, when the current household changes, and only household lists otherwise", async () => {
    const supplies = vi.fn(async () => "supplies");
    const weather = vi.fn(async () => "weather");
    mountReads([
      [["weather", "home"], weather],
      [["supplies"], supplies],
    ]);
    await act(() => vi.advanceTimersByTimeAsync(10));
    act(() => FakeEventSource.all[0]!.emit("households.changed", { data: {} }));
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(supplies).toHaveBeenCalledTimes(2);
    expect(weather).toHaveBeenCalledTimes(1);
    act(() => FakeEventSource.all[0]!.emit("households.changed", { data: { currentChanged: true } }));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(weather).toHaveBeenCalledTimes(2);
    expect(supplies).toHaveBeenCalledTimes(3);
  });

  it("keeps the answer the whole app waits on when the household changes: the screens are not taken down and made again", async () => {
    // The app draws nothing until /api/health has answered; reset to pending, every screen went with it (Maps and the
    // task in hand among them). The server is the same server whichever household is current.
    const health = vi.fn(async () => ({ status: "ok" }));
    const weather = vi.fn(async () => "weather");
    const client = mountReads([
      [["health"], health],
      [["weather", "home"], weather],
    ]);
    await act(() => vi.advanceTimersByTimeAsync(10));
    act(() => FakeEventSource.all[0]!.emit("households.changed", { data: { currentChanged: true } }));
    expect(client.getQueryState(["health"])?.status).toBe("success");
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(weather).toHaveBeenCalledTimes(2);
    expect(health).toHaveBeenCalledTimes(1);
  });

  it("fetches the lists that depend on a drive only when a drive came or went, not when free space moved", async () => {
    let status = "available";
    let free = 100;
    const locations = vi.fn(async () => ({ roots: [], locations: [{ id: "a", status, path: "/a", freeBytes: free }] }));
    const collections = vi.fn(async () => "collections");
    mountReads([
      [["storage", "locations"], locations],
      [["collections"], collections],
    ]);
    await act(() => vi.advanceTimersByTimeAsync(10));
    free = 90;
    act(() => FakeEventSource.all[0]!.emit("storage.changed"));
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(locations).toHaveBeenCalledTimes(2);
    expect(collections).toHaveBeenCalledTimes(1);
    status = "unavailable";
    act(() => FakeEventSource.all[0]!.emit("storage.changed"));
    await act(() => vi.advanceTimersByTimeAsync(1200));
    expect(locations).toHaveBeenCalledTimes(3);
    expect(collections).toHaveBeenCalledTimes(2);
  });

  it("asks again whether an archive's files are in the library when the library's documents change (outpost-mkw0)", async () => {
    const checked = vi.fn(async () => "files");
    const listed = vi.fn(async () => "documents of the archive");
    const books = vi.fn(async () => "books");
    mountReads([
      [["links", "archive", "c1", "guide.pdf"], checked],
      [["kiwix", "documents", "c1", "list", ""], listed],
      [["kiwix", "books"], books],
    ]);
    await act(() => vi.advanceTimersByTimeAsync(10));
    act(() => FakeEventSource.all[0]!.emit("documents.changed"));
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(checked).toHaveBeenCalledTimes(2);
    expect(listed).toHaveBeenCalledTimes(2);
    expect(books).toHaveBeenCalledTimes(1);
  });

  it("patches a running job's progress into the active list without fetching it, and fetches when its state changes", async () => {
    const job = (state: string, current: number) => ({ id: "j", state, progress: { current } });
    let served = [job("running", 1)];
    const active = vi.fn(async () => ({ jobs: served }));
    let seen: unknown;
    mountReads([[["jobs", "active"], active]], (data) => {
      seen = data;
    });
    await act(() => vi.advanceTimersByTimeAsync(10));
    act(() => FakeEventSource.all[0]!.emit("job.updated", { id: "j", data: job("running", 2) }));
    await act(() => vi.advanceTimersByTimeAsync(600));
    act(() => FakeEventSource.all[0]!.emit("job.updated", { id: "j", data: job("running", 3) }));
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(active).toHaveBeenCalledTimes(1);
    expect(seen).toEqual({ jobs: [job("running", 3)] });
    served = [];
    act(() => FakeEventSource.all[0]!.emit("job.updated", { id: "j", data: job("succeeded", 3) }));
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(active).toHaveBeenCalledTimes(2);
  });

  describe("a page saved (PF-2)", () => {
    const item = (id: string, updatedAt: number) => ({
      id,
      title: id,
      icon: null,
      parentId: null,
      position: 1,
      isFavorite: false,
      childCount: 0,
      updatedAt,
    });
    const mountNotes = (tree: () => Promise<unknown>) => {
      const recent = vi.fn(async () => "recent");
      const lookup = vi.fn(async () => "lookup");
      const search = vi.fn(async () => "search");
      let seen: unknown;
      mountReads(
        [
          [["notes", "tree"], tree],
          [["notes", "recent", "6"], recent],
          [["notes", "lookup", "stove"], lookup],
          [["search", "stove"], search],
        ],
        (data) => {
          seen = data;
        },
      );
      return { recent, lookup, search, seen: () => seen };
    };

    it("does not fetch the tree of pages again when only a page's text was saved: the time is written into the tree held", async () => {
      const tree = vi.fn(async () => ({ notes: [item("a", 100), item("b", 100)] }));
      const { recent, lookup, search, seen } = mountNotes(tree);
      await act(() => vi.advanceTimersByTimeAsync(10));
      // Twenty saves, as half a minute of typing makes.
      for (let save = 1; save <= 20; save += 1) {
        act(() =>
          FakeEventSource.all[0]!.emit("notes.changed", { id: "a", data: { updatedAt: 100 + save, origin: "tab", treeChanged: false } }),
        );
        await act(() => vi.advanceTimersByTimeAsync(1500));
      }
      expect(tree).toHaveBeenCalledTimes(1);
      expect(seen()).toEqual({ notes: [item("a", 120), item("b", 100)] });
      // The other lists of pages, and search, are fetched as before.
      expect(recent).toHaveBeenCalledTimes(21);
      expect(lookup).toHaveBeenCalledTimes(21);
      expect(search).toHaveBeenCalledTimes(21);
    });

    it("fetches the tree once when a save changed what it shows, and for a change that does not say", async () => {
      const tree = vi.fn(async () => ({ notes: [item("a", 100)] }));
      mountNotes(tree);
      await act(() => vi.advanceTimersByTimeAsync(10));
      // Renamed, given an icon, starred, made a template.
      act(() => FakeEventSource.all[0]!.emit("notes.changed", { id: "a", data: { updatedAt: 101, treeChanged: true } }));
      await act(() => vi.advanceTimersByTimeAsync(600));
      expect(tree).toHaveBeenCalledTimes(2);
      // Made, moved, trashed, restored: the event carries no word of the tree.
      act(() => FakeEventSource.all[0]!.emit("notes.changed", { id: "a" }));
      await act(() => vi.advanceTimersByTimeAsync(600));
      expect(tree).toHaveBeenCalledTimes(3);
      // A save from a server older than this page of the app: no word either.
      act(() => FakeEventSource.all[0]!.emit("notes.changed", { id: "a", data: { updatedAt: 102, origin: "tab" } }));
      await act(() => vi.advanceTimersByTimeAsync(600));
      expect(tree).toHaveBeenCalledTimes(4);
      // Several pages at once (a merge, a clean-up): no page named.
      act(() => FakeEventSource.all[0]!.emit("notes.changed", {}));
      await act(() => vi.advanceTimersByTimeAsync(600));
      expect(tree).toHaveBeenCalledTimes(5);
    });

    it("fetches the tree again when a text save arrives while the tree is being fetched: that answer may be from before it", async () => {
      let answer: (value: unknown) => void = () => {};
      const tree = vi.fn(() => new Promise((resolve) => (answer = resolve)));
      const { seen } = mountNotes(tree);
      await act(() => vi.advanceTimersByTimeAsync(10));
      act(() => FakeEventSource.all[0]!.emit("notes.changed", { id: "a", data: { updatedAt: 105, treeChanged: false } }));
      await act(async () => {
        answer({ notes: [item("a", 100)] });
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(tree).toHaveBeenCalledTimes(2);
      await act(async () => {
        answer({ notes: [item("a", 105)] });
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(seen()).toEqual({ notes: [item("a", 105)] });
    });

    it("still tells a screen that listens for pages changing", async () => {
      const heard: unknown[] = [];
      render(
        <QueryClientProvider client={new QueryClient()}>
          <EventsProvider enabled>
            <ListeningForPages heard={heard} />
          </EventsProvider>
        </QueryClientProvider>,
      );
      await act(() => vi.advanceTimersByTimeAsync(10));
      const saved = { id: "a", data: { updatedAt: 101, origin: "tab", treeChanged: false } };
      act(() => FakeEventSource.all[0]!.emit("notes.changed", saved));
      act(() => FakeEventSource.all[0]!.emit("notes.changed", { id: "b" }));
      expect(heard).toEqual([saved, { id: "b" }]);
    });
  });

  it("holds what a screen's own listener would hear while the tab is hidden, and hands it over when shown", async () => {
    const heard: unknown[] = [];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <EventsProvider enabled>
          <Listening heard={heard} />
        </EventsProvider>
      </QueryClientProvider>,
    );
    act(() => setVisibility("hidden"));
    act(() => FakeEventSource.all[0]!.emit("backup.changed", { id: "a" }));
    act(() => FakeEventSource.all[0]!.emit("backup.changed", { id: "b" }));
    expect(heard).toEqual([]);
    act(() => setVisibility("visible"));
    expect(heard).toEqual(["a", "b"]);
    act(() => FakeEventSource.all[0]!.emit("backup.changed", { id: "c" }));
    expect(heard).toEqual(["a", "b", "c"]);
  });
});
