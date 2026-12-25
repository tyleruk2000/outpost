/**
 * Live updates from the server over one EventSource per tab. Instead of every screen
 * polling, the server says what changed and the matching cached queries are refreshed.
 */
import {
  type JobDto,
  type NoteChangedEvent,
  type NoteTreeResponse,
  type ServerEventType,
  STREAM_BEAT,
  STREAM_OPENED,
  type StorageLocationsResponse,
  type StreamOpenedEvent,
} from "@outpost/shared";
import { type Query, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";

type Listener = (payload: { id?: string; data?: unknown }) => void;

interface EventsValue {
  /** False while the connection to the server is down. */
  connected: boolean;
  /** Tries the stream again now rather than after the wait (the server answered a plain question). */
  reconnect(): void;
  subscribe(type: ServerEventType, listener: Listener): () => void;
}

const EventsContext = createContext<EventsValue>({ connected: true, reconnect: () => {}, subscribe: () => () => {} });

/**
 * Which cached queries each server event makes stale. Keys are query-key prefixes. Every
 * event the server can send has a line here, or this does not compile.
 */
const invalidations: Record<ServerEventType, string[][]> = {
  // Progress arrives about twice a second per running job. The shared list of active jobs
  // is patched from the event; lists are fetched again only when a job changes state
  // (see `onEvent`). Screens that follow one job fetch it themselves.
  "job.updated": [],
  // Progress arrives about twice a second per download. Screens that show it patch
  // their cached list from the event itself, so nothing is refetched here; the lists
  // are refreshed when a download changes state (see the listener below).
  "download.updated": [],
  "download.removed": [["downloads"], ["catalog"], ["manage"]],
  // Also sent when only free space moved. What is on a drive changes only when a drive
  // comes or goes, so the lists that depend on that are fetched when a location's status
  // or path changed (see the cache watch in the provider), not on every one of these.
  "storage.changed": [["storage"]],
  "settings.changed": [["settings"], ["answers"], ["chat"]],
  // A conversation was added to, renamed or removed, here or on another device.
  "chat.changed": [["chat"]],
  // Also which of an archive's or a page's files are in the library ("In your library"), and an archive's list of them.
  "documents.changed": [["documents"], ["search"], ["storage"], ["manage"], ["links"], ["kiwix", "documents"]],
  // A save of a page's text alone says so, and then the tree of pages is not fetched again (see `onNoteSaved`).
  "notes.changed": [["notes"], ["search"]],
  // A passage was marked in a document, or its note changed (features/library/highlights).
  "highlights.changed": [["highlights"], ["search"]],
  // A reference collection held or let go changes what the Learning tab lists as not started; an offline map or terrain
  // removed is one the household book may have been made with.
  "collections.changed": [
    ["collections"],
    ["catalog"],
    ["storage"],
    ["kiwix"],
    ["maps"],
    ["manage"],
    ["learning", "progress"],
    ["household-book", "answers"],
  ],
  "catalog.changed": [["catalog"]],
  "maps.changed": [["maps"], ["collections"], ["household-book", "answers"], ["households"]],
  // A reference pack was installed, updated or removed (features/layers).
  "layers.changed": [["layers"], ["collections"], ["manage"], ["search"]],
  "contacts.changed": [["contacts"], ["search"], ["manage"], ["household-book", "answers"]],
  "repeaters.changed": [["repeaters"], ["search"], ["household-book", "answers"]],
  // A road network was added, updated or removed, or a road route saved, renamed or deleted (maps/road-route): a
  // household book's journey may draw the route.
  "roads.changed": [["roads"], ["household-book", "answers"]],
  // Streets for routes were built, brought in or removed, or a build moved on (the optional streets service).
  "streets.changed": [["streets"], ["maps"]],
  "imports.changed": [["imports"]],
  "semantic.changed": [["semantic"]],
  "portable.changed": [["portable"]],
  "merge.changed": [["merge"]],
  // A Calibre library was read or brought in (features/library/calibre).
  "calibre.changed": [["calibre"]],
  "backup.changed": [["backup"], ["database"]],
  "update.changed": [["update"]],
  // An export of everything was started, finished, or its file removed (Settings, Take everything out).
  "export-all.changed": [["export-all"]],
  // A check or a reclaim of the database finished, or its contents were worked out.
  "database.changed": [["database"]],
  "https.changed": [["https"]],
  "encryption.changed": [["encryption"]],
  // A radio plan renamed or deleted is named anew wherever Keeping in touch links it.
  "propagation.changed": [["propagation"], ["household-papers", "comms"]],
  "power.changed": [["power"]],
  "supplies.changed": [["supplies"], ["manage"], ["household-book", "answers"]],
  "nuclear.changed": [["nuclear"]],
  "network.changed": [["network"], ["manage"]],
  "weather.changed": [["weather"], ["manage"]],
  "emergency-plans.changed": [["emergency-plans"], ["manage"], ["household-book", "answers"]],
  // A medical sheet or the communication plan changed, here or on another device.
  "household-papers.changed": [["household-papers"], ["search"], ["manage"], ["household-book", "answers"]],
  "household-book.changed": [["household-book"], ["manage"]],
  // The log of events, a routine check or an offline drill changed, here or on another device.
  "readiness.changed": [["readiness"], ["manage"]],
  // A sowing or the last-frost date changed in the garden, here or on another device.
  "garden.changed": [["garden"], ["manage"]],
  // The Morse trainer kept a session or a change of progress, here or on another device.
  "morse.changed": [["morse"], ["manage"]],
  // The allotment or a game's tally changed, here or on another device.
  "games.changed": [["games"], ["manage"]],
  // A message, check-in or file on the household board was posted, changed, removed or expired, here or on another device.
  "board.changed": [["board"], ["manage"]],
  // A page was marked done, or a learner's progress removed, here or on another device.
  "learning.changed": [["learning"], ["manage"]],
  // The mesh radio link's state changed: a radio connected or went away, or something was heard.
  "mesh.changed": [["mesh"]],
  "satellites.changed": [["satellites"]],
  // A receiver connected or went away, or something was heard, pinned or cleared (Heard on the radio).
  "heard.changed": [["heard"]],
  // A household, who is in it, or where it is changed. When the current household changed
  // (`data.currentChanged`) every cached query is reset instead (see `onEvent`).
  "households.changed": [["households"], ["supplies"], ["household-papers"], ["household-book"], ["emergency-plans"], ["manage"]],
  // The background count of what is on disk has finished.
  "manage.changed": [["manage"]],
};

const ACTIVE_JOBS = ["jobs", "active"];
const NOTES_TREE = ["notes", "tree"];
/** Every list of pages but the tree: what a save of a page's text alone makes stale. */
const notesButTree = (query: Query) => query.queryKey[0] === "notes" && query.queryKey[1] !== "tree";
const STORAGE_LOCATIONS = ["storage", "locations"];
/** What shows whether a drive is there: fetched again when one comes or goes. */
const dependsOnLocations = [["collections"], ["documents"], ["manage"], ["learning", "progress"]];

/** Each location's identity, status and path: what other lists depend on, unlike its free space. */
function locationsMark(data: StorageLocationsResponse | undefined): string | undefined {
  return data?.locations.map((location) => `${location.id}|${location.status}|${location.path}`).join("\n");
}

/** Waits between attempts to reach a server that is not answering: 1 s, doubling, at most a minute. */
export const reconnectDelayMs = (failures: number) => Math.min(60_000, 1000 * 2 ** Math.max(0, failures - 1));

/**
 * How long an open stream may say nothing before the server is taken to be gone. The server
 * says `stream.beat` every 20 s (`EVENTS_HEARTBEAT_MS`), so this is two beats missed and some
 * time over for a slow network: long enough that a quiet server is never mistaken for a lost
 * one, short enough that a server that lost power while the router stayed up (the connection
 * open and silent, never closed) is noticed within the minute. A stream that never opens is
 * given up after the same time. The timer runs only while the stream is open, which is only
 * while the tab is shown: nothing wakes a phone put away.
 */
export const SILENT_AFTER_MS = 45_000;

/**
 * How long a tab may have been away and still fetch only what it missed. Past this it fetches
 * everything on screen again, as a tab newly opened would: some answers are read once a visit
 * and renewed by no event (how far the server's clock is from this device's), and a return
 * after this long is a visit.
 */
export const RESUME_WITHIN_MS = 5 * 60_000;

/**
 * One stream per tab, for as long as the tab is being looked at: closed the moment the tab
 * is hidden or the page put away (`pagehide`, which is also how Safari keeps a page for
 * Back), and opened again when it is shown. A stream that fails is opened again after a
 * wait that grows, so a server that is off for the night is not asked every three seconds.
 *
 * A stream opened again says the last event this tab heard, and the server sends what was
 * published after it: the tab hears what it missed and fetches what that names, no more.
 * Only when the server cannot say what was missed (it was started again, or too much has
 * happened since) is everything on screen fetched again, once, in case.
 *
 * Why at once and not after a while: a browser speaking HTTP/1.1 to Outpost (plain http on
 * a home network) gives one address six connections, shared by every tab. Each open stream
 * holds one for good, so on an iPhone with six Outpost tabs open (the five behind kept
 * theirs) nothing else could be asked at all: the search icon did nothing and a route
 * point's search said "Searching" for ever. Only a tab being looked at needs to hear.
 *
 * One stream shared by all the tabs (a BroadcastChannel with one tab elected to listen, or
 * a SharedWorker) is not done: once hidden tabs let go, an iPhone has one stream whatever
 * is open, and the leader would have to keep its stream while hidden, which is the fault
 * this mends; the election, a leader that is frozen or closed and the hand-over add more
 * than they save. Several Outpost windows side by side on a computer each keep one, and
 * the HTTPS listener (HTTP/2, one connection for everything) has no such limit.
 */
export function EventsProvider({ children, enabled }: { children: ReactNode; enabled: boolean }) {
  const client = useQueryClient();
  const [connected, setConnected] = useState(true);
  const listeners = useRef(new Map<string, Set<Listener>>());
  const reconnectNow = useRef(() => {});

  useEffect(() => {
    if (!enabled) return;
    let source: EventSource | undefined;
    let failures = 0;
    // The stream was closed for a while: events may have been missed, unless the server sends them after all.
    let missed = false;
    // When the stream was first closed or lost, while `missed`.
    let awaySince = 0;
    const away = () => {
      if (!missed) awaySince = Date.now();
      missed = true;
    };
    // The place of the last event heard (the stream's `id`), given to the server when the stream is opened again.
    let heardTo = "";
    let retry: number | undefined;
    let flush: number | undefined;
    const pending = new Set<string>();
    let pendingNotesButTree = false;
    const staleWhileHidden = new Set<string>();
    // Screens' own listeners (useServerEvent) mostly fetch something; while the tab is hidden
    // what they would have heard is held, in order, and handed to them when it is shown.
    const heardWhileHidden: Array<[string, { id?: string; data?: unknown }]> = [];
    const tell = (type: string, payload: { id?: string; data?: unknown }) => {
      const set = listeners.current.get(type);
      if (set) for (const listener of set) listener(payload);
    };
    const downloadStates = new Map<string, string>();

    const invalidate = (keys: string[][], notesButTreeToo = false) => {
      for (const key of keys) pending.add(JSON.stringify(key));
      if (notesButTreeToo) pendingNotesButTree = true;
      // Progress events arrive in bursts; refresh each affected query at most twice a second.
      flush ??= window.setTimeout(() => {
        flush = undefined;
        const hidden = document.visibilityState === "hidden";
        const refetchType = hidden ? "none" : "active";
        for (const key of pending) {
          if (hidden) staleWhileHidden.add(key);
          const queryKey = JSON.parse(key) as string[];
          void client.invalidateQueries({ queryKey, refetchType }, { cancelRefetch: false });
        }
        pending.clear();
        if (pendingNotesButTree) {
          pendingNotesButTree = false;
          if (hidden) staleWhileHidden.add(JSON.stringify(["notes"]));
          void client.invalidateQueries({ predicate: notesButTree, refetchType }, { cancelRefetch: false });
        }
      }, 500);
    };

    /**
     * A page's text was saved and nothing the tree of pages shows changed but when: that is
     * written into the tree held here, and the tree (every page there is, in the sidebar of
     * every screen) is not fetched again for it. The other lists of pages are, as for any
     * change. False when the tree cannot be brought up to date this way, and is to be fetched.
     */
    const onNoteSaved = (id: string | undefined, saved: NoteChangedEvent | undefined): boolean => {
      if (!id || saved?.treeChanged !== false) return false;
      // A fetch of the tree under way may have been answered before this save: it is asked again.
      if (client.isFetching({ queryKey: NOTES_TREE, exact: true }) > 0) return false;
      client.setQueryData<NoteTreeResponse>(NOTES_TREE, (tree) =>
        tree?.notes.some((note) => note.id === id && note.updatedAt !== saved.updatedAt)
          ? { ...tree, notes: tree.notes.map((note) => (note.id === id ? { ...note, updatedAt: saved.updatedAt } : note)) }
          : tree,
      );
      invalidate([["search"]], true);
      return true;
    };

    const jobStates = new Map<string, string>();
    const onJob = (payload: { id?: string; data?: unknown }) => {
      const job = payload.data as JobDto | undefined;
      if (!payload.id || !job?.state) return;
      const active = client.getQueryData<{ jobs: JobDto[] }>(ACTIVE_JOBS);
      const listed = active?.jobs.find((entry) => entry.id === payload.id);
      const known = jobStates.get(payload.id) ?? listed?.state;
      jobStates.set(payload.id, job.state);
      if (known !== job.state || !active || !listed) {
        invalidate([["jobs"], ["system"]]);
        return;
      }
      client.setQueryData<{ jobs: JobDto[] }>(ACTIVE_JOBS, {
        ...active,
        jobs: active.jobs.map((entry) => (entry.id === payload.id ? job : entry)),
      });
    };

    const onEvent = (type: ServerEventType, event: MessageEvent<string>) => {
      if (event.lastEventId) heardTo = event.lastEventId;
      // One current household for the whole Outpost: when it changes, nothing cached is for it any more.
      if (type === "households.changed" && (JSON.parse(event.data) as { data?: { currentChanged?: boolean } }).data?.currentChanged) {
        // Not the server's own health, which the whole app waits on before drawing anything (app.tsx): reset to
        // pending, every screen was taken down and made again, Maps with its task in hand. It is not the household's.
        void client.resetQueries({ predicate: (query) => query.queryKey[0] !== "health" });
        tell(type, JSON.parse(event.data) as { id?: string; data?: unknown });
        return;
      }
      const note = type === "notes.changed" ? (JSON.parse(event.data) as { id?: string; data?: NoteChangedEvent }) : undefined;
      if (!note || !onNoteSaved(note.id, note.data)) invalidate(invalidations[type]);
      if (type === "storage.changed" && !client.getQueryData(STORAGE_LOCATIONS)) invalidate(dependsOnLocations);
      const set = listeners.current.get(type);
      if (type !== "download.updated" && type !== "job.updated" && !set?.size) return;
      const payload = note ?? (JSON.parse(event.data) as { id?: string; data?: unknown });
      if (type === "job.updated") onJob(payload);
      if (type === "download.updated") {
        const state = (payload.data as { state?: string } | undefined)?.state;
        if (payload.id && state && downloadStates.get(payload.id) !== state) {
          downloadStates.set(payload.id, state);
          invalidate([["downloads"], ["catalog"], ["collections"], ["storage"]]);
        }
      }
      if (!set?.size) return;
      if (document.visibilityState === "hidden") heardWhileHidden.push([type, payload]);
      else tell(type, payload);
    };

    // What the stream last said, or when it was opened: silent for too long, it is given up as lost (`SILENT_AFTER_MS`).
    let silence: number | undefined;
    const close = () => {
      window.clearTimeout(silence);
      silence = undefined;
      source?.close();
      source = undefined;
    };
    // The stream failed, or went silent: closed, and tried again after a wait that grows.
    const lost = () => {
      close();
      away();
      failures += 1;
      setConnected(false);
      if (document.visibilityState !== "hidden") retry = window.setTimeout(open, reconnectDelayMs(failures));
    };
    const heard = () => {
      window.clearTimeout(silence);
      silence = source ? window.setTimeout(lost, SILENT_AFTER_MS) : undefined;
    };

    const open = () => {
      window.clearTimeout(retry);
      retry = undefined;
      if (source) return;
      const opened = new EventSource(heardTo ? `/api/events?since=${encodeURIComponent(heardTo)}` : "/api/events");
      source = opened;
      heard();
      opened.onopen = () => {
        heard();
        failures = 0;
        setConnected(true);
      };
      // The first thing a stream says: whether what was published while this tab was away follows.
      opened.addEventListener(STREAM_OPENED, ((event: MessageEvent<string>) => {
        heard();
        if (event.lastEventId) heardTo = event.lastEventId;
        const resumed = (JSON.parse(event.data) as Partial<StreamOpenedEvent>).resumed === true;
        // It does not: everything on screen is fetched again once, in case. It does: what was missed is on its
        // way, and only what has grown old meanwhile is fetched (a count of days left, say, which no event renews).
        // After a long while away everything is fetched in any case (`RESUME_WITHIN_MS`).
        if (missed && (!resumed || Date.now() - awaySince > RESUME_WITHIN_MS)) void client.invalidateQueries();
        else if (missed) void client.refetchQueries({ type: "active", stale: true });
        missed = false;
      }) as EventListener);
      // The server saying it is there, every 20 s: nothing to do but hear it.
      opened.addEventListener(STREAM_BEAT, heard);
      // The browser would try again every three seconds for ever; the wait here grows instead.
      opened.onerror = lost;
      for (const type of Object.keys(invalidations) as ServerEventType[]) {
        opened.addEventListener(type, ((event: MessageEvent<string>) => {
          heard();
          onEvent(type, event);
        }) as EventListener);
      }
    };

    // Put away: the stream lets go of its connection at once (see above), and a wait to try again is dropped.
    const letGo = () => {
      window.clearTimeout(retry);
      retry = undefined;
      if (!source) return;
      close();
      away();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") return letGo();
      // What changed while hidden is fetched now, once, for the screen that is showing.
      for (const key of staleWhileHidden)
        void client.refetchQueries({ queryKey: JSON.parse(key) as string[], type: "active", stale: true });
      staleWhileHidden.clear();
      for (const [type, payload] of heardWhileHidden.splice(0)) tell(type, payload);
      if (!source) {
        failures = 0;
        open();
      }
    };
    // Back on a network: try at once rather than waiting out the back-off.
    const onOnline = () => {
      if (!source && document.visibilityState !== "hidden") {
        failures = 0;
        open();
      }
    };
    reconnectNow.current = onOnline;

    // When the list of locations is fetched again, the lists that depend on a drive being
    // there are fetched only if a location came, went or moved.
    let seenLocations = locationsMark(client.getQueryData(STORAGE_LOCATIONS));
    const unwatch = client.getQueryCache().subscribe((change) => {
      if (change.type !== "updated" || change.action.type !== "success") return;
      if (JSON.stringify(change.query.queryKey) !== JSON.stringify(STORAGE_LOCATIONS)) return;
      const mark = locationsMark(change.query.state.data as StorageLocationsResponse | undefined);
      if (seenLocations !== undefined && mark !== seenLocations) invalidate(dependsOnLocations);
      seenLocations = mark;
    });
    // A tab opened behind the one being looked at waits until it is shown.
    if (document.visibilityState !== "hidden") open();
    // Back from the browser's page cache (Back or Forward in Safari): shown again without a new page.
    const onPageShow = () => {
      if (document.visibilityState !== "hidden") onVisibility();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", letGo);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("online", onOnline);
    return () => {
      reconnectNow.current = () => {};
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", letGo);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("online", onOnline);
      window.clearTimeout(retry);
      window.clearTimeout(flush);
      unwatch();
      close();
    };
  }, [client, enabled]);

  const value = useMemo<EventsValue>(
    () => ({
      connected,
      reconnect: () => reconnectNow.current(),
      subscribe(type, listener) {
        let set = listeners.current.get(type);
        if (!set) {
          set = new Set();
          listeners.current.set(type, set);
        }
        set.add(listener);
        return () => set.delete(listener);
      },
    }),
    [connected],
  );

  return <EventsContext.Provider value={value}>{children}</EventsContext.Provider>;
}

export const useServerConnection = () => useContext(EventsContext).connected;

/** Opens the live stream again at once, when the server is known to answer again. */
export const useReconnect = () => useContext(EventsContext).reconnect;

/** Run `listener` whenever the server publishes an event of `type`. */
export function useServerEvent(type: ServerEventType, listener: Listener): void {
  const { subscribe } = useContext(EventsContext);
  const latest = useRef(listener);
  latest.current = listener;
  // biome-ignore lint/correctness/useExhaustiveDependencies: subscribe is stable for the provider's lifetime
  useEffect(() => subscribe(type, (payload) => latest.current(payload)), [type]);
}
