/**
 * Fishing: fresh water and the sea, anywhere in the world, and a catch log to fill. A visit to a
 * place is a session: arriving asks one thing, how long you have got (Quick, Unhurried or
 * Patient, the last choice offered first), and the pace stays for the visit until Pack up or
 * another place. At a long pace a still bait waits on the wall clock, so the rods can be left out
 * while the tab is hidden, the phone locked or the page reloaded; on return a fish is on and
 * waiting, or it has gone with the bait. Up to three rods can be out, each with its own spot and
 * tackle; one is in hand.
 *
 * One button does everything for the rod in hand by pressing and holding it (or Space or Enter,
 * or the picture itself): hold and let go to cast, press when a fish bites to strike, hold to reel
 * and let go to ease off. The arrow keys, or the choices beside the picture, pick the spot (and,
 * with several rods out, left and right pick the rod). A press from a screen reader that cannot
 * hold turns the reel (or the winding) on and off instead. A quick round pauses when the window
 * loses the focus or the page is hidden.
 *
 * The place is made from its region, water, kind and number, which are in the address, so a place
 * can be found again. Kept in this browser: the catch log, past visits, the visit in progress
 * while it lasts, and two preferences (session.ts).
 */
import { Backpack, Pause, Play, Plus, RefreshCw } from "lucide-react";
import { type PointerEvent, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { UNSAFE_DataRouterContext, useBlocker, useSearchParams } from "react-router";
import { ErrorState, Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Segmented, Skeleton, Switch } from "@/components/ui/misc";
import { usePageVisible } from "@/lib/page-visible";
import { cn, localId, plural } from "@/lib/utils";
import { clearDeviceSave, readDeviceSave, writeDeviceSave } from "../kit/device-save";
import { boardSurface, GameAbout, GameFrame } from "../kit/frame";
import { newSeed } from "../kit/rng";
import { CatchLog } from "./catch-log";
import { PlaceChooser, rigWords, TackleChooser } from "./choices";
import { type FishData, HABITATS, REGIONS, type Region, useFishData } from "./data";
import {
  CASTS_A_PERIOD,
  chooseSpot,
  onWallClock,
  PACE,
  PACE_NAMES,
  type Pace,
  PERIOD_NAMES,
  type Period,
  type Phase,
  periodAt,
  periodOf,
  type Round,
  rulesOf,
  SPOT_POWER,
  TENSION,
} from "./engine";
import { PaceGauge, PowerGauge, TensionGauge, windWords } from "./gauges";
import { spotLikely, spotReason } from "./learn";
import { type Catch, CatchStore, type Log, type Recorded, SAVE_KEY, today } from "./log";
import { homeRegion, type Kind, kindsFor, makePlace, type Place, placeWords, type Water, watersFor } from "./place";
import {
  addRod,
  canBringIn,
  chooseRod,
  handOf,
  MOST_RODS,
  pauseRods,
  type RodEvent,
  type Rods,
  removeRod,
  settleRods,
  startRods,
  stepRods,
  withHand,
  withSetups,
} from "./rods";
import { Scene } from "./scene";
import {
  BEAT_MS,
  catchKey,
  heldElsewhere,
  LEASE_MS,
  newVisitId,
  PREFS_KEY,
  type Prefs,
  paceOrder,
  readPrefs,
  readSession,
  restoreRound,
  type SavedSession,
  SESSION_KEY,
  saveRod,
  sessionAt,
  VISITS_KEY,
  type Visit,
  type VisitPlace,
  VisitStore,
  type Visits,
  visitPlace,
} from "./session";
import { defaultRig, METHOD_NAMES, type MethodId, NOTHING_WORDS, type Nothing, type Rig, setupFor, startingMethod } from "./tackle";
import { GoThereDialog, PastVisits, ResetDialog } from "./visits";
import {
  biteWords,
  castLabel,
  FEEL_WORDS,
  fightWords,
  INTRO,
  type Landed,
  landedWords,
  lostWords,
  PACE_WORDS,
  rodStateWords,
  waitingWords,
} from "./words";

/** Milliseconds between steps of the game while something is happening. */
export const TICK_MS = 50;
/** Between steps while only still baits wait on the wall clock: a bite is noticed within a second. */
const SLOW_TICK_MS = 1000;
/** A gap longer than this between steps (the page hidden, the phone locked) is time away. */
const AWAY_MS = 2000;
/** How often the visit in progress is written while rods are out. */
const KEEP_EVERY_MS = 5000;
const ACTIVE: Phase[] = ["charging", "waiting", "bite", "playing"];

function onMotionChange(listener: () => void): () => void {
  const query = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  query?.addEventListener?.("change", listener);
  return () => query?.removeEventListener?.("change", listener);
}
const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const canVibrate = () => typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
const never = () => () => {};

/** Whether a key press belongs to the game: not while typing, and not while a control that takes the keys has the focus. */
function forTheGame(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return true;
  if (target === document.body || target.closest("[data-fishing-keys]")) return true;
  if (target instanceof HTMLButtonElement || target.closest("a, summary")) return false;
  return !target.closest(
    "input, textarea, select, [contenteditable], [role=radiogroup], [role=group], [role=menu], [role=dialog], [role=alertdialog], [role=listbox], [role=switch], [role=combobox]",
  );
}

/** One live region: the same words said twice in a row are still said again. */
function useSaying(): [string, (words: string) => void] {
  const [words, setWords] = useState("");
  const flip = useRef(false);
  const say = useCallback((next: string) => {
    flip.current = !flip.current;
    setWords(flip.current ? next : `${next} `);
  }, []);
  return [words, say];
}

const anything = (value: unknown): value is unknown => value !== undefined;

/**
 * This page load, by a name of its own. Not kept in session storage, which "Duplicate tab" copies, so that two tabs
 * never share a name and fish one visit at once. A reload is a new name: the page that goes lets go of its hold on the
 * visit as it goes (pagehide, or leaving the screen), so the reload takes the visit up again.
 */
const freshPageId = () => `tab-${localId().slice(0, 12)}`;
let pageId = freshPageId();
const tabId = (): string => pageId;
/** A new page load, with a name of its own: what a reload is. For tests, which load the page again in one document. */
export function newPageLoad(): void {
  pageId = freshPageId();
}

/** Whether a round needs the quick clock: something happening that is not a still bait waiting on the wall clock. */
const needsTicks = (round: Round) =>
  ACTIVE.includes(round.phase) && !(onWallClock(round) && (round.phase === "waiting" || round.phase === "bite"));

export default function FishingPage() {
  const { data, error, retry } = useFishData();
  const catchLog = useCatchLog();
  const visits = useVisits();
  const [prefs, setPrefs] = usePrefs();
  if (error) {
    return (
      <GameFrame title="Fishing">
        <ErrorState error={new Error("The list of fish could not be loaded. Reload the page to try again.")} onRetry={retry} />
      </GameFrame>
    );
  }
  if (!data) {
    return (
      <GameFrame title="Fishing">
        <div className="grid gap-4 md:grid-cols-[minmax(0,36rem)_minmax(15rem,1fr)]" aria-busy="true">
          <Skeleton className="aspect-[5/3] w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
        <p className="sr-only" role="status">
          Loading the fish.
        </p>
      </GameFrame>
    );
  }
  return <AtTheWater data={data} catchLog={catchLog} visits={visits} prefs={prefs} setPrefs={setPrefs} />;
}

/** What an address says of the place: with none, the visit in progress (`kept`), or else a lake in the home region, numbered `firstSeed`. */
function readPlace(
  params: URLSearchParams,
  kept: VisitPlace | null,
  firstSeed: number,
): { seed: number; region: Region; water: Water; kind: Kind | undefined } {
  const fresh = !params.has("region");
  const back = fresh ? kept : null;
  const regionParam = (params.get("region") ?? back?.region) as Region;
  const region = REGIONS.includes(regionParam) ? regionParam : homeRegion();
  const waterParam = (params.get("water") ?? back?.water) as Water;
  const water: Water = watersFor(region).includes(waterParam) ? waterParam : watersFor(region)[0]!;
  const kindParam = (params.get("kind") ?? back?.kind) as Kind;
  const kind: Kind | undefined =
    HABITATS.includes(kindParam) && kindsFor(region, water).includes(kindParam)
      ? kindParam
      : fresh && !back
        ? water === "fresh"
          ? "lake"
          : undefined
        : undefined;
  const seedParam = Number(params.get("place") ?? back?.seed);
  const seed = Number.isInteger(seedParam) && seedParam > 0 && seedParam <= 0xffffffff ? seedParam : firstSeed;
  return { seed, region, water, kind };
}

/**
 * The place from the address; with none, the visit in progress, or else the first place: a lake in the home region.
 * Also how to choose another, and the place another address of this screen would show (`placeAt`).
 */
function usePlace(
  kept: VisitPlace | null,
): [Place, (next: { region: Region; water: Water; kind?: Kind; seed?: number }) => void, (search: string) => Place] {
  const [params, setParams] = useSearchParams();
  const first = useRef(newSeed());
  const fallback = useRef(kept);
  const { seed, region, water, kind } = readPlace(params, fallback.current, first.current);
  const place = useMemo(() => makePlace(seed, region, water, kind), [seed, region, water, kind]);

  // The place goes into the address, so that a reload, or the address shared, finds it again.
  useEffect(() => {
    if (params.get("place") === String(place.seed) && params.get("kind") === place.kind && params.get("region") === place.region) return;
    setParams({ region: place.region, water: place.water, kind: place.kind, place: String(place.seed) }, { replace: true });
  }, [params, place, setParams]);

  const choose = useCallback(
    (next: { region: Region; water: Water; kind?: Kind; seed?: number }) => {
      const made = makePlace(next.seed ?? newSeed(), next.region, next.water, next.kind);
      setParams({ region: made.region, water: made.water, kind: made.kind, place: String(made.seed) });
    },
    [setParams],
  );
  const placeAt = useCallback((search: string) => {
    const read = readPlace(new URLSearchParams(search), fallback.current, first.current);
    return makePlace(read.seed, read.region, read.water, read.kind);
  }, []);
  return [place, choose, placeAt];
}

const samePlace = (a: Place, b: Place) => a.seed === b.seed && a.region === b.region && a.water === b.water && a.kind === b.kind;

/**
 * Asks before the address changes to another place while a visit is in progress here: the browser's Back or Forward,
 * or a link to this screen. The page shows the place its address names, so such a move would pack the visit up
 * unasked; it is asked as Go back asks (`GoThereDialog`), and packed up only on a yes. A move to another screen is
 * not asked about (the rods stay out), nor one the page makes itself, which has packed up first.
 *
 * Needs the data router (main.tsx), like `LeaveGuard`: it is drawn only inside one.
 */
function AskBeforeAnotherPlace({
  fishing,
  here,
  placeAt,
  kept,
  onPackUp,
}: {
  /** Whether a visit is in progress here. */
  fishing: boolean;
  here: Place;
  placeAt: (search: string) => Place;
  /** Whether the visit here is kept under Past visits (it has had a cast). */
  kept: boolean;
  /** Packs the visit up and says so; false, and says why, when a cast or a fight is under way. */
  onPackUp: () => boolean;
}) {
  // Read at the moment of the move: a move made by the page itself comes after it has packed up.
  const now = useRef({ fishing, here });
  now.current = { fishing, here };
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      now.current.fishing &&
      nextLocation.pathname === currentLocation.pathname &&
      !samePlace(placeAt(nextLocation.search), now.current.here),
  );
  // The visit ended while asking (packed up in another tab, say): nothing is left to ask about.
  useEffect(() => {
    if (blocker.state === "blocked" && !fishing) blocker.proceed();
  }, [blocker, fishing]);
  const to = blocker.state === "blocked" ? placeAt(blocker.location.search) : null;
  return (
    <GoThereDialog
      to={to}
      here={here.name}
      kept={kept}
      onCancel={() => {
        if (blocker.state === "blocked") blocker.reset();
      }}
      onGo={() => {
        if (blocker.state !== "blocked") return;
        if (onPackUp()) blocker.proceed();
        else blocker.reset();
      }}
    />
  );
}

/** A change written by another tab under one of the game's keys, read; or undefined if it is not that key. */
function storageValue(event: StorageEvent, key: string): unknown {
  if (event.key !== `outpost.games.${key}` && event.key !== null) return undefined;
  try {
    return event.newValue === null ? null : JSON.parse(event.newValue);
  } catch {
    return undefined;
  }
}

interface CatchLogApi {
  log: Log;
  record: (bite: Catch["bite"], where: Catch["where"], key: string | null) => Recorded & { repeat: boolean; dropped: boolean };
  reset: () => void;
  /** Tries again to write catches that could not be written. */
  retry: () => void;
  /** Catches that could not be written on this device yet. */
  unsaved: boolean;
}

/**
 * The catch log, kept in this browser: each catch added to the log as stored at that moment, and a
 * log another tab writes taken up, so two tabs fishing at once both keep every fish.
 */
function useCatchLog(): CatchLogApi {
  const [store] = useState(
    () =>
      new CatchStore({
        read: () => readDeviceSave(SAVE_KEY, anything),
        write: (log) => writeDeviceSave(SAVE_KEY, log),
      }),
  );
  const [log, setLog] = useState<Log>(store.log);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      const value = storageValue(event, SAVE_KEY);
      if (value !== undefined) setLog(store.taken(value));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [store]);
  const record = useCallback(
    (bite: Catch["bite"], where: Catch["where"], key: string | null) => {
      const result = store.record(bite, where, key);
      setLog(store.log);
      return result;
    },
    [store],
  );
  const reset = useCallback(() => setLog(store.reset()), [store]);
  const retry = useCallback(() => {
    store.retry();
    setLog(store.log);
  }, [store]);
  const unsaved = store.unsaved;
  // Catches (or a reset) that could not be written are tried again by the log itself, now and then and as the page
  // goes, whether or not a visit is held here.
  useEffect(() => {
    if (!unsaved) return;
    const timer = window.setInterval(retry, BEAT_MS);
    window.addEventListener("pagehide", retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", retry);
    };
  }, [unsaved, retry]);
  return { log, record, reset, retry, unsaved };
}

interface VisitsApi {
  visits: Visits;
  store: VisitStore;
  set: (visits: Visits) => void;
}

/** Past visits, kept in this browser as the log is, and taken up from another tab. */
function useVisits(): VisitsApi {
  const [store] = useState(
    () =>
      new VisitStore({
        read: () => readDeviceSave(VISITS_KEY, anything),
        write: (visits) => writeDeviceSave(VISITS_KEY, visits),
      }),
  );
  const [visits, set] = useState<Visits>(store.visits);
  const unsaved = store.unsaved;
  // Changes that could not be written are tried again, now and then and as the page goes, as the catch log's are.
  useEffect(() => {
    if (!unsaved) return;
    const again = () => set(store.retry());
    const timer = window.setInterval(again, BEAT_MS);
    window.addEventListener("pagehide", again);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", again);
    };
  }, [unsaved, store]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      const value = storageValue(event, VISITS_KEY);
      if (value !== undefined) set(store.taken(value));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [store]);
  return { visits, store, set };
}

/** Calm mode and the last pace chosen, kept in this browser. */
function usePrefs(): [Prefs, (next: Prefs) => void] {
  const [prefs, setPrefs] = useState<Prefs>(() => readPrefs(readDeviceSave(PREFS_KEY, anything)));
  const set = useCallback((next: Prefs) => {
    setPrefs(next);
    writeDeviceSave(PREFS_KEY, next);
  }, []);
  return [prefs, set];
}

/** The visit in progress, as this tab holds it. */
interface Live {
  id: string;
  seed: number;
  pace: Pace;
  startedAt: number;
}

const liveOf = (saved: SavedSession): Live => ({ id: saved.id, seed: saved.seed, pace: saved.pace, startedAt: saved.startedAt });

function AtTheWater({
  data,
  catchLog,
  visits,
  prefs,
  setPrefs,
}: {
  data: FishData;
  catchLog: CatchLogApi;
  visits: VisitsApi;
  prefs: Prefs;
  setPrefs: (next: Prefs) => void;
}) {
  const { log, record } = catchLog;
  const [me] = useState(tabId);
  const [kept] = useState(() => readSession(readDeviceSave(SESSION_KEY, anything)));
  /**
   * A visit in progress here that this tab does not fish: held by another tab (still beating), or left by one (closed,
   * or its hold run out) while this tab was looking. Offered to be fished here, never fished twice nor started over.
   */
  const [otherTab, setOtherTab] = useState<SavedSession | null>(() => (kept && heldElsewhere(kept, me, Date.now()) ? kept : null));
  const otherTabRef = useRef(otherTab);
  otherTabRef.current = otherTab;
  /** Whether the visit offered is still held by the other tab, or was left by it. */
  const [offerHeld, setOfferHeld] = useState(otherTab !== null);
  const [place, choosePlace, placeAt] = usePlace(otherTab ? null : (kept?.place ?? null));
  const inDataRouter = useContext(UNSAFE_DataRouterContext) !== null;
  /** A visit in progress at another place than this one: offered, and packed up only if fishing starts here. */
  const [elsewhere, setElsewhere] = useState<SavedSession | null>(() => (kept && !otherTab && !sessionAt(kept, place) ? kept : null));
  const elsewhereRef = useRef(elsewhere);
  elsewhereRef.current = elsewhere;
  const resumed = kept && !otherTab && sessionAt(kept, place) ? kept : null;
  /** Whether this tab has written the visit in progress: if it is then gone, another tab packed it up. */
  const wrote = useRef(false);
  /** The revision of the visit this tab last wrote or took up: it writes on only over that one. */
  const lastRev = useRef(resumed?.rev ?? 0);
  /** The page is going (pagehide came, and no pageshow since): it writes only as letting go of the visit. */
  const going = useRef(false);
  /** A visit taken up on opening, not yet written as this tab's. */
  const claimOnOpen = useRef(resumed !== null);
  /** Whether the visit has been entered in past visits: at its first cast, so a visit with no cast is not kept. */
  const begun = useRef((resumed?.casts ?? 0) > 0);
  /** The visit in progress could not be written on this device at its last write. */
  const [sessionUnsaved, setSessionUnsaved] = useState(false);
  /** The id this tab's visit had before past visits were reset and it went on under a new one: still its own. */
  const renamedFrom = useRef<string | null>(null);
  /** Lets go of the visit here, writing nothing: another tab has it, packed it up, or started another since. */
  const dropRef = useRef<(why: "taken" | "packed" | "replaced", other: SavedSession | null) => void>(() => {});

  const [session, setSession] = useState<Live | null>(() => (resumed ? liveOf(resumed) : null));
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [rigs, setRigs] = useState<Rig[]>(() =>
    resumed ? resumed.rods.map((rod) => rod.rig) : [defaultRig(data, place, startingMethod(data, place))],
  );
  const rigsRef = useRef(rigs);
  rigsRef.current = rigs;
  const [casts, setCasts] = useState(resumed?.casts ?? 0);
  const castsRef = useRef(resumed?.casts ?? 0);
  /** The time up to which every rod has been brought (wall clock). */
  const wallRef = useRef(resumed?.savedAt ?? Date.now());
  /** Set when rods are taken up from what was kept: they are run on to now after the render. */
  const restoring = useRef(!!resumed);
  /** A visit to pack up after the render, because the place changed under it. */
  const toEnd = useRef<string | null>(null);

  const setups = useMemo(() => rigs.map((rig) => setupFor(data, place, rig)), [data, place, rigs]);
  const nothingRef = useRef(setups.map((each) => each.nothing));
  nothingRef.current = setups.map((each) => each.nothing);

  const rodsRef = useRef<Rods | null>(null);
  if (rodsRef.current === null) {
    rodsRef.current = resumed
      ? {
          rods: resumed.rods.map((rod, index) => restoreRound(rod.round, setups[index]!.setup)),
          hand: resumed.hand,
          added: resumed.added,
        }
      : startRods(newSeed(), 1, setups[0]!.setup, "morning", "quick");
  }
  const [rods, setRods] = useState<Rods>(rodsRef.current);

  // Another place: the visit here ends (unless it is the visit kept there, taken up again), and the tackle starts afresh.
  const rigFor = useRef(place);
  if (rigFor.current !== place) {
    rigFor.current = place;
    const back = elsewhereRef.current && sessionAt(elsewhereRef.current, place) ? elsewhereRef.current : null;
    if (sessionRef.current) toEnd.current = sessionRef.current.id;
    if (back) {
      const nextRigs = back.rods.map((rod) => rod.rig);
      rodsRef.current = {
        rods: back.rods.map((rod, index) => restoreRound(rod.round, setupFor(data, place, nextRigs[index]!).setup)),
        hand: back.hand,
        added: back.added,
      };
      wallRef.current = back.savedAt;
      castsRef.current = back.casts;
      lastRev.current = back.rev;
      begun.current = back.casts > 0;
      // Taken up by going there: its first write here claims it, as at a reload, even over the run-out hold of a tab
      // that crashed without letting go.
      wrote.current = false;
      claimOnOpen.current = true;
      restoring.current = true;
      setRigs(nextRigs);
      setSession(liveOf(back));
      sessionRef.current = liveOf(back);
      setElsewhere(null);
      setCasts(back.casts);
    } else {
      const method = startingMethod(data, place, rigsRef.current[rodsRef.current.hand]?.method ?? rigsRef.current[0]?.method);
      const nextRig = defaultRig(data, place, method);
      rodsRef.current = startRods(newSeed(), 1, setupFor(data, place, nextRig).setup, "morning", "quick");
      setRigs([nextRig]);
      setSession(null);
      sessionRef.current = null;
      castsRef.current = 0;
      begun.current = false;
      wrote.current = false;
      setCasts(0);
    }
    setRods(rodsRef.current);
  }
  // Each rod takes up its own tackle (between casts).
  const synced = withSetups(
    rodsRef.current,
    setups.map((each) => each.setup),
  );
  if (synced !== rodsRef.current) {
    rodsRef.current = synced;
    setRods(synced);
  }

  const placeRef = useRef(place);
  placeRef.current = place;
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const [landed, setLanded] = useState<Landed | null>(null);
  /** What happened while away, shown until the next press. */
  const [welcome, setWelcome] = useState<string | null>(null);
  const [polite, sayPolite] = useSaying();
  const [urgent, sayUrgent] = useSaying();
  const [vibrate, setVibrate] = useState(true);
  const vibrateRef = useRef(true);
  vibrateRef.current = vibrate;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const holding = useRef(false);
  /** A steady wind, on and off by presses, at a speed set by the slower and faster buttons or the minus and plus keys. */
  const windOn = useRef(false);
  const windSpeed = useRef(0.55);
  const [wind, setWind] = useState(0.55);
  const playArea = useRef<HTMLDivElement>(null);
  const tapped = useRef(false);
  const keptAt = useRef(0);
  const mainButton = useRef<HTMLButtonElement>(null);
  const visible = usePageVisible();
  const still = useSyncExternalStore(onMotionChange, reducedMotion, () => false);
  const vibrateHere = useSyncExternalStore(never, canVibrate, () => false);
  const [asking, setAsking] = useState(false);

  const visitOf = useCallback(
    (live: Live): Omit<Visit, "catches" | "endedAt"> => ({
      id: live.id,
      place: visitPlace(placeRef.current),
      pace: live.pace,
      startedAt: live.startedAt,
    }),
    [],
  );

  /**
   * Writes the visit in progress, as it stands, so a reload finds it. "let-go": the page is going, so it is written as
   * held by no tab, and the next page load (a reload) takes it up at once. "claim": a visit just started here, written
   * over whatever is kept unless another tab holds it (the other way to take a visit over is "Fish here instead",
   * which writes it itself). "check": only looks, as a page brought back from the back-forward cache does first.
   */
  const keep = useCallback(
    (asked: "beat" | "let-go" | "claim" | "check" = "beat") => {
      const live = sessionRef.current;
      if (!live) return;
      // The page is going (after pagehide, a browser still hides and blurs it, and the game pauses and writes): every
      // write until it is shown again lets go, so the next load, a reload of this tab, takes the visit up at once.
      const wanted = going.current && asked !== "check" ? "let-go" : asked;
      // A visit taken up on opening (left by a tab that closed, or whose hold ran out): its first write claims it.
      const how = claimOnOpen.current && wanted !== "let-go" ? "claim" : wanted;
      // One tab holds the visit: if another holds it, packed it up, started another since, or wrote it since (while
      // this tab slept in the background or sat in the back-forward cache), this one lets go and writes nothing.
      const stored = readSession(readDeviceSave(SESSION_KEY, anything));
      if (stored && heldElsewhere(stored, me, Date.now())) {
        dropRef.current("taken", stored);
        return;
      }
      if (how !== "claim") {
        if (!stored && wrote.current) {
          dropRef.current("packed", null);
          return;
        }
        if (stored && stored.id !== live.id && stored.id !== renamedFrom.current) {
          dropRef.current("replaced", stored);
          return;
        }
        // Another tab's hold, even one run out, or a write this tab did not make: no longer this tab's to write.
        if (stored && ((stored.owner !== "" && stored.owner !== me) || stored.rev !== lastRev.current)) {
          dropRef.current("taken", stored);
          return;
        }
      }
      if (how === "check") return;
      const letGoOfIt = how === "let-go";
      const rev = Math.max(stored?.rev ?? 0, lastRev.current) + 1;
      const state = rodsRef.current!;
      keptAt.current = Date.now();
      const saved: SavedSession = {
        version: 1,
        id: live.id,
        seed: live.seed,
        place: visitPlace(placeRef.current),
        pace: live.pace,
        startedAt: live.startedAt,
        savedAt: wallRef.current,
        hand: state.hand,
        casts: castsRef.current,
        added: state.added,
        rods: state.rods.map((round, index) => saveRod(rigsRef.current[index] ?? rigsRef.current[0]!, round)),
        owner: letGoOfIt ? "" : me,
        beat: letGoOfIt ? 0 : Date.now(),
        rev,
      };
      // A write that fails (storage full or blocked) is said, and is no sign that this tab has the visit kept: a later
      // read that finds nothing is then not taken for the visit packed up in another tab.
      const written = writeDeviceSave(SESSION_KEY, saved);
      setSessionUnsaved(!written);
      if (!written) return;
      wrote.current = true;
      lastRev.current = rev;
      renamedFrom.current = null;
      claimOnOpen.current = false;
    },
    [me],
  );

  const periodNow = useCallback(
    (): Period =>
      sessionRef.current && sessionRef.current.pace !== "quick" ? periodAt(new Date().getHours()) : periodOf(castsRef.current),
    [],
  );

  /** What one event on one rod means: said, shown, kept. `away`: it happened while the page was not being looked at. */
  const handle = useCallback(
    (each: RodEvent, state: Rods, away: boolean, said: { polite: string[]; urgent: string[] }) => {
      const { rod, event } = each;
      const round = state.rods[rod]!;
      const many = state.rods.length > 1;
      const own = rod === state.hand;
      const name = `Rod ${rod + 1}`;
      const prefix = many && !own ? `${name}: ` : "";
      const onRod = many ? ` on rod ${rod + 1}` : "";
      const spotName = placeRef.current.spots[round.cast]?.name ?? "";
      const nothing = nothingRef.current[rod]?.[round.cast] ?? null;
      switch (event.type) {
        case "hand":
          said.polite.push(`${name} is in your hand.`);
          break;
        case "cast": {
          setLanded(null);
          castsRef.current += 1;
          setCasts(castsRef.current);
          // The visit goes into past visits at its first cast: an arrival with nothing cast is not kept.
          const live = sessionRef.current;
          if (live && !begun.current) {
            begun.current = true;
            visits.set(visits.store.begin(visitOf(live)));
          }
          said.polite.push(
            `${event.short ? "The rod does not reach so far. " : ""}${event.tidy ? "A tidy cast. " : ""}${spotName}. ${rulesOf(round).retrieve ? "Hold and let go to wind the lure in at a steady pace." : "Wait for a bite."}`,
          );
          break;
        }
        case "check":
          said.polite.push("Nothing yet: the bait is still out.");
          break;
        case "tremble":
          said.polite.push(own ? waitingWords(round, placeRef.current) : `${prefix}${rodStateWords(round).toLowerCase()}.`);
          break;
        case "bite": {
          if (away) {
            const words = `While you were away, a fish took the bait${onRod}. It is still on: strike when you are ready.`;
            setWelcome((before) => (before ? `${before} ${words}` : words));
            said.urgent.push(words);
            break;
          }
          if (!rulesOf(round).retrieve || round.phase === "bite") said.urgent.push(`${prefix}${biteWords(round)}`);
          if (vibrateRef.current && canVibrate()) {
            try {
              navigator.vibrate(180);
            } catch {
              // A browser that refuses is no matter: the bite is shown and said.
            }
          }
          break;
        }
        case "hooked":
          said.polite.push(`Fish on: ${FEEL_WORDS[event.feel]}. Hold to reel.`);
          break;
        case "run":
          said.polite.push("It's running: ease off.");
          break;
        case "warn":
          said.urgent.push("Near breaking: let go!");
          break;
        case "slack":
          said.polite.push("The line is slack: hold to reel.");
          break;
        case "tiring":
          said.polite.push("It's tiring: reel it in.");
          break;
        case "landed": {
          const rig = rigsRef.current[rod] ?? rigsRef.current[0]!;
          const live = sessionRef.current;
          // Known by its visit and its cast: the same fish landed in another tab is not counted again.
          const key = live ? catchKey(live.id, round.castKey) : null;
          const result = record(event.bite, { place: placeRef.current, method: rig.method, bait: rig.bait, on: today() }, key);
          if (live) visits.set(visits.store.caught(visitOf(live), event.bite, key));
          if (result.repeat) {
            said.urgent.push("This fish was already landed in another tab, and is in the log once.");
            break;
          }
          if (result.dropped) {
            // Never a first or a best: the log it would have been in was reset in another tab.
            setLanded(null);
            said.urgent.push("Landed, but not kept: the catch log was reset in another tab since this tab last looked.");
            break;
          }
          const kinds = data.species.filter((species) => result.log.entries[species.id]).length;
          const info: Landed = { bite: event.bite, first: result.first, best: result.best, kinds, of: data.species.length };
          setLanded(info);
          said.urgent.push(landedWords(info, data.byId.get(event.bite.species)));
          break;
        }
        case "lost": {
          if (away && event.why === "missed") {
            const words = `While you were away, a fish took the bait${onRod}, waited a while, and went off with it. No matter: cast again when you are ready.`;
            setWelcome((before) => (before ? `${before} ${words}` : words));
            said.urgent.push(words);
          } else if (own) said.urgent.push(lostWords(event.why, nothing));
          else said.polite.push(`${prefix}${lostWords(event.why, nothing)}`);
          break;
        }
      }
    },
    [data, record, visits, visitOf],
  );

  /** Takes up a new state of the rods, and acts on what happened: what was away, and what was just now. */
  const commit = useCallback(
    (state: Rods, awayEvents: RodEvent[], events: RodEvent[]) => {
      rodsRef.current = state;
      setRods(state);
      const said = { polite: [] as string[], urgent: [] as string[] };
      // Only the latest time away is told.
      if (awayEvents.length > 0) setWelcome(null);
      for (const each of awayEvents) handle(each, state, true, said);
      for (const each of events) handle(each, state, false, said);
      // Several rods may have news at once: said together, not one over the other.
      if (said.polite.length > 0) sayPolite(said.polite.join(" "));
      if (said.urgent.length > 0) sayUrgent(said.urgent.join(" "));
      if (handOf(state).phase !== "waiting") windOn.current = false;
      if (awayEvents.length + events.length > 0 || Date.now() - keptAt.current > KEEP_EVERY_MS) keep();
    },
    [handle, keep, sayPolite, sayUrgent],
  );

  /** Moves the game on to now, with the button as it is. Time away is run on in one jump for the rods on the wall clock. */
  const advance = useCallback(() => {
    const now = Date.now();
    let ms = Math.max(0, now - wallRef.current);
    wallRef.current = now;
    let state = rodsRef.current!;
    let awayEvents: RodEvent[] = [];
    let gapEvents: RodEvent[] = [];
    if (ms > 250) {
      // A gap (throttled timers, the page hidden): the rods on the wall clock run on through it; the others are paused.
      const settled = settleRods(state, ms - 250);
      state = settled.state;
      if (ms > AWAY_MS) awayEvents = settled.events;
      else gapEvents = settled.events;
      ms = 250;
    }
    const input = {
      holding: holding.current,
      tapped: tapped.current,
      period: periodNow(),
      wind: windOn.current ? windSpeed.current : null,
      calm: prefsRef.current.calm,
    };
    tapped.current = false;
    const before = handOf(state);
    const result = stepRods(state, ms, input);
    commit(result.state, awayEvents, [...gapEvents, ...result.events]);
    const next = handOf(result.state);
    // While a cast is charged, the moment the power comes into the band for a tidy cast is said.
    if (next.phase === "charging" && rulesOf(next).cast !== "drop") {
      const band = SPOT_POWER[Math.min(next.spot, next.setup.reach)]!;
      const inBand = (power: number) => power >= band[0] && power <= band[1];
      if (inBand(next.power) && !(before.phase === "charging" && inBand(before.power))) sayUrgent("Now: just right to cast.");
    }
  }, [commit, periodNow, sayUrgent]);

  const pause = useCallback(
    (why: string) => {
      if (pausedRef.current || !rodsRef.current!.rods.some((round) => ACTIVE.includes(round.phase))) return;
      holding.current = false;
      // A pause is no free time: a bite paused is missed, and a fish paused takes line (pauseRound). A still bait at a
      // long pace runs on, on the wall clock.
      const { state, events } = pauseRods(rodsRef.current!, periodNow());
      commit(state, [], events);
      keep();
      if (!state.rods.some(needsTicks)) return;
      pausedRef.current = true;
      setPaused(true);
      sayPolite(why);
    },
    [sayPolite, commit, keep, periodNow],
  );

  const carryOn = useCallback(() => {
    if (!pausedRef.current) return;
    pausedRef.current = false;
    // The rods on the wall clock ran on while paused; the others pick up where they were.
    const now = Date.now();
    const gap = Math.max(0, now - wallRef.current);
    const { state, events } = settleRods(rodsRef.current!, gap);
    wallRef.current = now;
    if (gap > AWAY_MS) commit(state, events, []);
    else commit(state, [], events);
    setPaused(false);
    sayPolite("Going on.");
  }, [sayPolite, commit]);

  // Rods taken up from what was kept: run on to now, what happened said, and a round that was mid-cast or mid-fight paused.
  useEffect(() => {
    if (!restoring.current) return;
    restoring.current = false;
    const now = Date.now();
    const gap = Math.max(0, now - wallRef.current);
    wallRef.current = now;
    const paused = pauseRods(rodsRef.current!, periodNow());
    const settled = settleRods(paused.state, gap);
    commit(settled.state, gap > AWAY_MS ? settled.events : [], gap > AWAY_MS ? paused.events : [...paused.events, ...settled.events]);
    if (settled.state.rods.some(needsTicks)) {
      pausedRef.current = true;
      setPaused(true);
    }
  });

  // A visit whose place changed under it (the address changed) is packed up.
  useEffect(() => {
    if (!toEnd.current) return;
    const id = toEnd.current;
    toEnd.current = null;
    if (sessionRef.current?.id === id) return;
    visits.set(visits.store.end(id));
    if (!sessionRef.current) clearDeviceSave(SESSION_KEY);
  });

  // On a phone, the play area is brought between the bars when a cast goes out and when a fish is on.
  // The bottom of the area (the button) is put just above the bottom bar, after the layout has settled.
  const hand = handOf(rods);
  const inView = hand.phase === "waiting" || hand.phase === "bite" || hand.phase === "playing" ? hand.phase : null;
  useEffect(() => {
    if (!inView || typeof window.matchMedia !== "function" || !window.matchMedia("(max-width: 767px)").matches) return;
    const frame = window.requestAnimationFrame(() => {
      const area = playArea.current;
      if (!area) return;
      const nav = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--mobile-nav-height")) || 0;
      const by = area.getBoundingClientRect().bottom - (window.innerHeight - nav - 8);
      if (Math.abs(by) > 2) window.scrollBy({ top: by, behavior: "instant" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [inView]);

  // ── The clock: quick steps while something is happening, slow ones while only still baits wait; not while paused or hidden ──
  const fast = rods.rods.some(needsTicks);
  const slow = !fast && rods.rods.some((round) => ACTIVE.includes(round.phase));
  useEffect(() => {
    if ((!fast && !slow) || paused || !visible) return;
    advance();
    const timer = window.setInterval(advance, fast ? TICK_MS : SLOW_TICK_MS);
    return () => window.clearInterval(timer);
  }, [fast, slow, paused, visible, advance]);

  useEffect(() => {
    if (!visible) pause("Paused while the page was hidden.");
  }, [visible, pause]);
  useEffect(() => {
    const onBlur = () => pause("Paused while the window was in the background.");
    const onHide = () => {
      going.current = true;
      keep("let-go");
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pagehide", onHide);
    };
  }, [pause, keep]);
  // Leaving the screen lets go of the visit too: another tab, or this screen opened again, takes it up at once.
  useEffect(() => () => keep("let-go"), [keep]);
  // A visit taken up on opening is claimed at once, whatever writes first.
  useEffect(() => {
    if (claimOnOpen.current) keep("claim");
  }, [keep]);

  // ── Starting and ending a visit ──
  const order = paceOrder(prefs);
  const start = useCallback(
    (pace: Pace) => {
      // Never by a key press over a visit another tab holds or left: that is taken up only with Fish here instead.
      if (sessionRef.current || otherTabRef.current) return;
      const other = elsewhereRef.current;
      if (other) {
        visits.set(visits.store.end(other.id));
        setElsewhere(null);
      }
      const now = Date.now();
      const live: Live = { id: newVisitId(now), seed: newSeed(), pace, startedAt: now };
      const current = handOf(rodsRef.current!);
      const rig = rigsRef.current[rodsRef.current!.hand] ?? rigsRef.current[0]!;
      const state = startRods(live.seed, current.spot, setupFor(data, placeRef.current, rig).setup, periodNow(), pace);
      sessionRef.current = live;
      setSession(live);
      setRigs([rig]);
      rigsRef.current = [rig];
      castsRef.current = 0;
      setCasts(0);
      wallRef.current = now;
      rodsRef.current = state;
      setRods(state);
      setLanded(null);
      setWelcome(null);
      begun.current = false;
      wrote.current = false;
      setPrefs({ ...prefsRef.current, lastPace: pace });
      keep("claim");
      sayPolite(
        `${PACE_NAMES[pace]} pace, at ${placeRef.current.name}. ${pace === "quick" ? "" : "Still baits wait on the clock, even with the page closed."}`,
      );
      window.requestAnimationFrame(() => mainButton.current?.focus({ preventScroll: true }));
    },
    [data, keep, periodNow, sayPolite, setPrefs, visits],
  );

  /** Ends the visit here, writing nothing more of it. */
  const letGo = useCallback(() => {
    const state = rodsRef.current!;
    wrote.current = false;
    const rig = rigsRef.current[state.hand] ?? rigsRef.current[0]!;
    const next = startRods(newSeed(), handOf(state).spot, setupFor(data, placeRef.current, rig).setup, periodNow(), "quick");
    sessionRef.current = null;
    setSession(null);
    setRigs([rig]);
    rigsRef.current = [rig];
    rodsRef.current = next;
    setRods(next);
    holding.current = false;
    windOn.current = false;
    pausedRef.current = false;
    setPaused(false);
    setLanded(null);
    setWelcome(null);
  }, [data, periodNow]);

  const packUp = useCallback(() => {
    const live = sessionRef.current;
    const state = rodsRef.current!;
    if (!live || state.rods.some((round) => round.phase === "playing" || round.phase === "charging")) return;
    visits.set(visits.store.end(live.id));
    clearDeviceSave(SESSION_KEY);
    letGo();
    sayPolite(begun.current ? "Packed up. The visit is kept under Past visits." : "Packed up.");
  }, [letGo, sayPolite, visits]);

  /**
   * Offers the visit kept by another tab, as it now stands: one held, or left at this place, to be fished here ("Fish
   * here instead"); one left at another place, to go to. Nothing kept: nothing offered.
   */
  const offer = useCallback(
    (other: SavedSession | null) => {
      if (!other) {
        setOtherTab(null);
        setElsewhere(null);
        return;
      }
      const held = heldElsewhere(other, me, Date.now());
      if (held || sessionAt(other, placeRef.current)) {
        setOtherTab(other);
        setOfferHeld(held);
        setElsewhere(null);
      } else {
        setOtherTab(null);
        setElsewhere(other);
      }
    },
    [me],
  );

  // Another tab took the visit over, packed it up, or started another since: this one lets go of it and says so,
  // writing nothing. A visit another tab started is offered as any kept visit is: to fish here, or to go to.
  dropRef.current = (why, other) => {
    if (!sessionRef.current) return;
    letGo();
    offer(other);
    const left = why === "taken" && other !== null && !heldElsewhere(other, me, Date.now());
    sayPolite(
      left
        ? "This visit was left in another tab."
        : why === "taken"
          ? "This visit is now open in another tab."
          : why === "replaced"
            ? "Another tab has started a visit since, so this one has stopped here."
            : "This visit was packed up in another tab.",
    );
  };

  // What another tab does to the visit in progress is followed here at once.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (storageValue(event, SESSION_KEY) === undefined) return;
      // What is stored now, not what the event carries: events arrive late, and one for another tab's write may come
      // after this tab has written over it. Storage that still holds this tab's own last write is no change to follow.
      const other = readSession(readDeviceSave(SESSION_KEY, anything));
      if (sessionRef.current && other && other.owner === me && other.rev === lastRev.current) return;
      if (sessionRef.current) {
        if (!other) dropRef.current("packed", null);
        else if (other.id !== sessionRef.current.id && other.id !== renamedFrom.current) dropRef.current("replaced", other);
        else if (other.owner !== me || other.rev !== lastRev.current) dropRef.current("taken", other);
      } else if (other && (heldElsewhere(other, me, Date.now()) || otherTabRef.current?.id === other.id)) offer(other);
      else if (!other) offer(null);
      // A visit another tab began while this one was not fishing, and has let go of: offered as any kept visit is.
      else if (!otherTabRef.current) offer(other);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [me, offer]);

  // A hold offered here runs out if the other tab stops saying it still has it (it crashed, or slept): then the visit
  // is offered as left, without waiting for a reload.
  const heldUntil = otherTab && offerHeld ? otherTab.beat + LEASE_MS : null;
  useEffect(() => {
    if (heldUntil === null) return;
    const timer = window.setTimeout(
      () => {
        const stored = readSession(readDeviceSave(SESSION_KEY, anything));
        if (!sessionRef.current) offer(stored);
      },
      Math.max(0, heldUntil - Date.now()) + 100,
    );
    return () => window.clearTimeout(timer);
  }, [heldUntil, offer]);

  // A page brought back from the back-forward cache looks before it writes: another tab may have fished the visit since.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      going.current = false;
      if (event.persisted) keep("check");
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [keep]);

  // While a visit is held here, the hold is renewed now and then, so another tab knows it is still in use. (Catches and
  // visits that could not be written are tried again by their own stores.)
  useEffect(() => {
    if (!session) return;
    const timer = window.setInterval(() => keep(), BEAT_MS);
    return () => window.clearInterval(timer);
  }, [session, keep]);

  // Past visits reset (here or in another tab): every visit then in the list is final, so the visit in progress goes on
  // as a new visit, entered at its next cast.
  const generation = visits.visits.generation;
  const seenGeneration = useRef(generation);
  useEffect(() => {
    if (generation === seenGeneration.current) return;
    seenGeneration.current = generation;
    const live = sessionRef.current;
    if (!live) return;
    const renewed = { ...live, id: newVisitId(), startedAt: Date.now() };
    renamedFrom.current = live.id;
    sessionRef.current = renewed;
    setSession(renewed);
    begun.current = false;
    keep();
  }, [generation, keep]);

  /** Takes over the visit another tab holds: written as held here first, then fished here. */
  const fishHere = useCallback(() => {
    const stored = readSession(readDeviceSave(SESSION_KEY, anything));
    setOtherTab(null);
    if (!stored) return;
    const other: SavedSession = { ...stored, owner: me, beat: Date.now(), rev: stored.rev + 1 };
    writeDeviceSave(SESSION_KEY, other);
    wrote.current = true;
    lastRev.current = other.rev;
    if (sessionAt(other, placeRef.current)) {
      const nextRigs = other.rods.map((rod) => rod.rig);
      rodsRef.current = {
        rods: other.rods.map((rod, index) => restoreRound(rod.round, setupFor(data, placeRef.current, nextRigs[index]!).setup)),
        hand: other.hand,
        added: other.added,
      };
      wallRef.current = other.savedAt;
      castsRef.current = other.casts;
      begun.current = other.casts > 0;
      restoring.current = true;
      rigsRef.current = nextRigs;
      setRigs(nextRigs);
      sessionRef.current = liveOf(other);
      setSession(liveOf(other));
      setCasts(other.casts);
      setRods(rodsRef.current);
    } else {
      elsewhereRef.current = other;
      setElsewhere(other);
      choosePlace({
        region: other.place.region as Region,
        water: other.place.water as Water,
        kind: other.place.kind as Kind,
        seed: other.place.seed,
      });
    }
    sayPolite("Fishing this visit here now.");
  }, [choosePlace, data, me, sayPolite]);

  /** Packs up a visit another tab left (closed, or its hold run out): kept under Past visits, and fishing starts afresh. */
  const packUpLeft = useCallback(() => {
    const offered = otherTabRef.current;
    setOtherTab(null);
    if (!offered) return;
    const stored = readSession(readDeviceSave(SESSION_KEY, anything));
    // Only a visit still left as offered: one another tab has taken up since is that tab's.
    if (stored && (stored.id !== offered.id || heldElsewhere(stored, me, Date.now()))) {
      offer(stored);
      return;
    }
    visits.set(visits.store.end(offered.id));
    if (stored) clearDeviceSave(SESSION_KEY);
    sayPolite(offered.casts > 0 ? "Packed up. The visit is kept under Past visits." : "Packed up.");
  }, [me, offer, sayPolite, visits]);

  /** Another place: the visit here is packed up first. */
  const goTo = useCallback(
    (next: { region: Region; water: Water; kind?: Kind; seed?: number }) => {
      if (sessionRef.current) packUp();
      choosePlace(next);
    },
    [choosePlace, packUp],
  );

  /** A past visit whose place to go back to, asked first because the visit in progress would be packed up. */
  const [goingTo, setGoingTo] = useState<Visit | null>(null);
  const goBack = useCallback((visit: Visit) => {
    // With no visit in progress, or back to this very place, the link is simply followed: nothing is packed up.
    if (!sessionRef.current || sessionAt(visit, placeRef.current)) return false;
    setGoingTo(visit);
    return true;
  }, []);
  /** A cast or a fight begun while asking: nothing is packed up mid-fight, and that is said. */
  const cannotGoNow = useCallback(() => {
    const state = rodsRef.current!;
    if (state.rods.some((round) => round.phase === "playing")) {
      sayPolite("Not gone: a fish is on the line here. Go back once it is landed or lost.");
      return true;
    }
    if (state.rods.some((round) => round.phase === "charging")) {
      sayPolite("Not gone: a cast was begun here. Go back once it is out.");
      return true;
    }
    return false;
  }, [sayPolite]);
  /** Packs up because the address is about to name another place (the browser's Back, say), once asked. */
  const packUpToGo = useCallback(() => {
    if (cannotGoNow()) return false;
    packUp();
    return true;
  }, [cannotGoNow, packUp]);
  const goBackNow = useCallback(
    (visit: Visit) => {
      setGoingTo(null);
      if (cannotGoNow()) return;
      goTo({
        region: visit.place.region as Region,
        water: visit.place.water as Water,
        kind: visit.place.kind as Kind,
        seed: visit.place.seed,
      });
    },
    [cannotGoNow, goTo],
  );

  // ── The one button ──
  const press = useCallback(() => {
    if (!sessionRef.current) {
      start(order[0]!);
      return;
    }
    if (pausedRef.current) {
      carryOn();
      return;
    }
    if (holding.current) return;
    setWelcome(null);
    holding.current = true;
    advance();
  }, [advance, carryOn, start, order]);

  const release = useCallback(() => {
    if (!holding.current) return;
    holding.current = false;
    advance();
  }, [advance]);

  /**
   * A press with nothing held down (a screen reader's, or a switch's): every part of the game works by
   * presses alone. A cast starts the power meter at one press and is let go at the next; a lure is wound
   * at a steady pace, on and off; a fish is reeled, on and off; anything else is a tap.
   */
  const toggle = useCallback(() => {
    if (!sessionRef.current) {
      start(order[0]!);
      return;
    }
    if (pausedRef.current) {
      carryOn();
      return;
    }
    setWelcome(null);
    const current = handOf(rodsRef.current!);
    const rules = rulesOf(current);
    const between = current.phase === "ready" || current.phase === "landed" || current.phase === "lost";
    if (current.phase === "playing" || current.phase === "charging" || (between && rules.cast !== "drop"))
      holding.current = !holding.current;
    else if (current.phase === "waiting" && rules.retrieve) {
      windOn.current = !windOn.current;
      sayPolite(windOn.current ? `Winding steadily, ${windWords(windSpeed.current)}.` : "Stopped winding.");
    } else tapped.current = true;
    advance();
  }, [advance, carryOn, sayPolite, start, order]);

  const changeWind = useCallback(
    (by: number) => {
      windSpeed.current = Math.round(Math.max(0.1, Math.min(1, windSpeed.current + by)) * 100) / 100;
      setWind(windSpeed.current);
      sayPolite(`Winding ${windWords(windSpeed.current)}.`);
    },
    [sayPolite],
  );

  const chooseSpotNow = useCallback(
    (spot: number) => {
      const next = withHand(rodsRef.current!, (round) => chooseSpot(round, spot));
      if (next === rodsRef.current) return;
      rodsRef.current = next;
      setRods(next);
      keep();
    },
    [keep],
  );

  const chooseRodNow = useCallback(
    (index: number) => {
      const next = chooseRod(rodsRef.current!, index);
      if (next === rodsRef.current) return;
      rodsRef.current = next;
      setRods(next);
      windOn.current = false;
      setLanded(null);
      sayPolite(`Rod ${index + 1} in hand: ${rodStateWords(handOf(next)).toLowerCase()}.`);
      keep();
    },
    [keep, sayPolite],
  );

  const addRodNow = useCallback(() => {
    const live = sessionRef.current;
    if (!live) return;
    const state = rodsRef.current!;
    const rig = rigsRef.current[state.hand] ?? rigsRef.current[0]!;
    const next = addRod(state, live.seed, setupFor(data, placeRef.current, rig).setup);
    if (next === state) return;
    const nextRigs = [...rigsRef.current, rig];
    rigsRef.current = nextRigs;
    setRigs(nextRigs);
    rodsRef.current = next;
    setRods(next);
    setLanded(null);
    sayPolite(`Rod ${next.rods.length} is set up as the last and in your hand. Choose its spot and tackle, then cast.`);
    keep();
  }, [data, keep, sayPolite]);

  const removeRodNow = useCallback(() => {
    const state = rodsRef.current!;
    const next = removeRod(state, state.hand);
    if (next === state) return;
    const nextRigs = rigsRef.current.filter((_, index) => index !== state.hand);
    rigsRef.current = nextRigs;
    setRigs(nextRigs);
    rodsRef.current = next;
    setRods(next);
    sayPolite(`Rod ${state.hand + 1} is in. Rod ${next.hand + 1} is in your hand.`);
    keep();
  }, [keep, sayPolite]);

  // ── Keys, anywhere on the screen but in a field or another control ──
  useEffect(() => {
    const onDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const own = event.target === mainButton.current;
      if (!own && !forTheGame(event.target)) return;
      const state = rodsRef.current!;
      const current = handOf(state);
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat) press();
      } else if (event.key === "p" || event.key === "P" || event.key === "Escape") {
        if (event.key === "Escape" && !ACTIVE.includes(current.phase) && !pausedRef.current) return;
        event.preventDefault();
        if (pausedRef.current) carryOn();
        else pause("Paused.");
      } else if (
        (event.key === "-" || event.key === "+" || event.key === "=") &&
        current.phase === "waiting" &&
        rulesOf(current).retrieve
      ) {
        event.preventDefault();
        changeWind(event.key === "-" ? -0.15 : 0.15);
      } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        // With several rods out, left and right choose the rod, up and down the spot; with one, any arrow chooses the spot.
        if (state.rods.length > 1 && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
          const by = event.key === "ArrowRight" ? 1 : -1;
          chooseRodNow((state.hand + by + state.rods.length) % state.rods.length);
          return;
        }
        const further = event.key === "ArrowRight" || event.key === "ArrowUp";
        chooseSpotNow(Math.max(0, Math.min(2, current.spot + (further ? 1 : -1))));
      }
    };
    const onUp = (event: KeyboardEvent) => {
      if (event.key !== " " && event.key !== "Enter") return;
      if (event.target !== mainButton.current && !forTheGame(event.target)) return;
      event.preventDefault();
      release();
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, [press, release, pause, carryOn, chooseSpotNow, chooseRodNow, changeWind]);

  const pointer = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      press();
    },
    onPointerUp: release,
    onPointerCancel: release,
    onLostPointerCapture: release,
    onContextMenu: (event: { preventDefault: () => void }) => event.preventDefault(),
  };

  const rig = rigs[rods.hand] ?? rigs[0]!;
  const setRig = useCallback((next: Rig) => {
    const index = rodsRef.current!.hand;
    const nextRigs = rigsRef.current.map((each, at) => (at === index ? next : each));
    rigsRef.current = nextRigs;
    setRigs(nextRigs);
  }, []);
  const onMethod = useCallback((method: MethodId) => setRig(defaultRig(data, place, method)), [data, place, setRig]);
  const reset = useCallback(
    (what: { log: boolean; visits: boolean }) => {
      if (what.log) catchLog.reset();
      if (what.visits) {
        // The visit in progress carries on as a new visit (the effect on the generation above).
        visits.set(visits.store.reset());
      }
      setLanded(null);
      sayPolite(
        what.log && what.visits
          ? "The catch log and past visits are empty again."
          : what.log
            ? "The catch log is empty again."
            : "Past visits are empty again.",
      );
    },
    [catchLog, visits, sayPolite],
  );
  const removeVisit = useCallback((id: string) => visits.set(visits.store.remove(id)), [visits]);

  // ── Words ──
  const round = hand;
  const { phase } = round;
  const rules = rulesOf(round);
  const setup = setups[rods.hand]?.setup ?? setups[0]!.setup;
  const nothing = setups[rods.hand]?.nothing ?? setups[0]!.nothing;
  const active = ACTIVE.includes(phase);
  const anyActive = rods.rods.some((each) => ACTIVE.includes(each.phase));
  const busy =
    phase === "playing" || phase === "charging" || rods.rods.some((each) => each.phase === "playing" || each.phase === "charging");
  const between = !active && !paused;
  const long = session !== null && session.pace !== "quick";
  const period = active ? round.period : long ? periodAt(new Date().getHours()) : periodOf(casts);
  const castsLeft = CASTS_A_PERIOD - (casts % CASTS_A_PERIOD);
  const reason = nothing[round.spot] ?? null;
  const status = otherTab
    ? offerHeld
      ? "This visit is open in another tab."
      : "This visit was left in another tab."
    : !session
      ? "How long have you got? Choose a pace to start fishing here."
      : paused
        ? "Paused. Press Carry on, Space or the button to go on."
        : statusWords(round, place, landed, data, nothing[round.cast] ?? null);
  const label = paused
    ? "Carry on"
    : phase === "ready"
      ? castLabel(rig.method)
      : phase === "landed" || phase === "lost"
        ? rules.cast === "drop"
          ? castLabel(rig.method)
          : "Cast again"
        : phase === "charging"
          ? "Let go to cast"
          : phase === "waiting"
            ? rules.retrieve
              ? round.held || windOn.current
                ? "Winding: let go to stop"
                : "Hold to wind"
              : "Strike"
            : phase === "bite"
              ? "Strike now"
              : round.held
                ? "Reeling: let go to ease off"
                : "Hold to reel";
  const hint =
    paused || phase === "charging" || phase === "playing" || phase === "bite"
      ? null
      : phase === "waiting"
        ? rules.retrieve
          ? null
          : "when a fish bites"
        : rules.cast === "drop"
          ? null
          : "hold, then let go";
  const intro = Object.keys(log.entries).length === 0 && casts === 0 && !!session;
  const many = rods.rods.length > 1;

  return (
    <GameFrame
      title="Fishing"
      description={`${placeWords(place)} · place ${place.seed}${session ? ` · ${PACE_NAMES[session.pace]}` : ""}`}
      actions={
        <>
          {(active || paused) && !(long && !rods.rods.some(needsTicks) && !paused) ? (
            <Button onClick={() => (paused ? carryOn() : pause("Paused."))}>
              {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
              {paused ? "Carry on" : "Pause"}
            </Button>
          ) : null}
          {session ? (
            <Button variant="secondary" disabled={busy} onClick={packUp}>
              <Backpack aria-hidden />
              Pack up
            </Button>
          ) : null}
          <Button variant="secondary" disabled={busy} onClick={() => goTo({ region: place.region, water: place.water })}>
            <RefreshCw aria-hidden />
            Another place
          </Button>
        </>
      }
    >
      {intro ? <p className="mb-4 max-w-[70ch] text-ink">{INTRO}</p> : null}
      {otherTab && !session ? (
        <Notice
          className="mb-4"
          action={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={fishHere}>
                Fish here instead
              </Button>
              {offerHeld ? null : (
                <Button size="sm" variant="secondary" onClick={packUpLeft}>
                  Pack it up
                </Button>
              )}
            </div>
          }
        >
          {offerHeld
            ? `This visit, at ${otherTab.place.name} (${PACE_NAMES[otherTab.pace]}), is open in another tab. One tab fishes it at a time.`
            : `This visit, at ${otherTab.place.name} (${PACE_NAMES[otherTab.pace]}), was left in another tab. Fish it here, or pack it up to start afresh.`}
        </Notice>
      ) : null}
      {elsewhere && !session ? (
        <Notice
          className="mb-4"
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                choosePlace({
                  region: elsewhere.place.region as Region,
                  water: elsewhere.place.water as Water,
                  kind: elsewhere.place.kind as Kind,
                  seed: elsewhere.place.seed,
                })
              }
            >
              Go back there
            </Button>
          }
        >
          Your rods are still out at {elsewhere.place.name} ({PACE_NAMES[elsewhere.pace]}). Starting here packs up there.
        </Notice>
      ) : null}
      {catchLog.unsaved || visits.store.unsaved || sessionUnsaved ? (
        <Notice className="mb-4" tone="warning">
          The catch log and this visit cannot be saved on this device just now (its storage may be full, or blocked, as in a private
          window). What you catch is shown and kept while this page is open, and saved as soon as it can be.
        </Notice>
      ) : null}
      {welcome ? (
        <Notice className="mb-4" title="While you were away">
          {welcome.replace(/While you were away, a /g, "A ")}
        </Notice>
      ) : null}
      <div className="grid gap-x-10 gap-y-4 md:grid-cols-[minmax(0,36rem)_minmax(15rem,1fr)] md:items-start">
        {/* The play area: the picture, what is happening, the gauge and the button, together. On a phone the picture
            is shorter while a cast is out, and the area is brought into view between the bars, so nothing has to be
            scrolled to while a fish is on. */}
        <div ref={playArea} className="grid gap-3 max-md:gap-2">
          <div
            data-fishing-keys
            role="img"
            aria-label={sceneWords(round, place, period, paused)}
            {...pointer}
            className={cn(
              "relative aspect-[5/3] w-full touch-none overflow-hidden rounded-panel border border-border-strong",
              (active || paused) && "max-md:aspect-auto max-md:h-[min(50vw,16dvh)]",
              boardSurface,
            )}
          >
            <Scene round={round} period={period} calm={still} kind={place.kind} />
            <span className="absolute top-2 left-2 rounded-control bg-page/90 px-2 py-0.5 text-small font-medium text-ink">
              {PERIOD_NAMES[period]}
              {many ? ` · rod ${rods.hand + 1}` : ""}
            </span>
          </div>
          <p id="fishing-status" data-testid="fishing-status" className="text-lead font-medium text-ink">
            {status}
          </p>
          {phase === "charging" && !paused ? <PowerGauge power={round.power} spot={Math.min(round.spot, setup.reach)} /> : null}
          {phase === "waiting" && rules.retrieve && !paused ? (
            <div className="grid gap-2">
              <PaceGauge pace={round.pace} />
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => changeWind(-0.15)}>
                  Wind slower
                </Button>
                <Button variant="secondary" size="sm" onClick={() => changeWind(0.15)}>
                  Wind faster
                </Button>
                <span className="text-small text-ink-muted">Steady wind: {windWords(wind)}</span>
              </div>
            </div>
          ) : null}
          {phase === "playing" && round.fish ? (
            <TensionGauge
              tension={round.fish.tension}
              more={`${Math.max(0, Math.round(round.fish.metres))} m out · ${round.fish.stamina < 0.3 ? "tiring" : "fresh"}`}
            />
          ) : null}
          {session && many ? (
            <RodRow rods={rods} rigs={rigs} onChoose={chooseRodNow} locked={phase === "playing" || phase === "charging" || round.held} />
          ) : null}
          {session ? (
            <button
              ref={mainButton}
              type="button"
              data-fishing-keys
              {...pointer}
              onClick={(event) => {
                // A press from the keyboard is taken by the keys above; one with no pointer and no key is a screen reader's.
                if (event.detail === 0) toggle();
              }}
              className={cn(
                "grid min-h-16 w-full touch-none place-content-center rounded-control px-4 py-2 text-center font-medium select-none",
                "bg-primary text-primary-ink hover:bg-primary-hover active:scale-[0.99] motion-reduce:active:scale-100",
                round.held && "bg-primary-hover",
                boardSurface,
              )}
            >
              <span className="text-lead">{many ? `${label} (rod ${rods.hand + 1})` : label}</span>
              {hint ? <span className="text-small opacity-90">{hint}</span> : null}
            </button>
          ) : otherTab ? null : (
            <fieldset className="grid min-w-0 gap-2">
              <legend className="sr-only">How long have you got?</legend>
              {order.map((pace, index) => (
                <button
                  key={pace}
                  ref={index === 0 ? mainButton : undefined}
                  type="button"
                  data-fishing-keys={index === 0 ? "" : undefined}
                  data-testid={`fishing-pace-${pace}`}
                  onClick={() => start(pace)}
                  className={cn(
                    "grid w-full place-content-center rounded-control px-4 py-2 text-center select-none",
                    index === 0
                      ? "min-h-16 bg-primary font-medium text-primary-ink hover:bg-primary-hover"
                      : "min-h-11 border border-border-strong bg-surface text-ink hover:bg-surface-strong",
                    boardSurface,
                  )}
                >
                  <span className={index === 0 ? "text-lead" : "font-medium"}>{PACE_NAMES[pace]}</span>
                  <span className="text-small opacity-90">{PACE_WORDS[pace]}</span>
                </button>
              ))}
            </fieldset>
          )}
        </div>

        <div className="grid min-w-0 content-start gap-4">
          <div className="grid gap-1.5">
            <span className="text-small text-ink-muted">{rig.method === "trolling" ? "Depth to troll" : "Where to fish"}</span>
            <Segmented
              label={rig.method === "trolling" ? "Depth to troll" : "Where to fish"}
              value={String(round.spot)}
              onChange={(value) => chooseSpotNow(Number(value))}
              options={place.spots.map((spot, index) => ({ value: String(index), label: spot.name }))}
            />
            <span className="text-small text-ink-muted">
              {spotWords(place, round.spot)} {many ? "Up and down arrow keys choose the spot." : "The arrow keys choose too."}
            </span>
            {place.spots[round.spot] ? (
              <p className="text-small text-ink" data-testid="fishing-spot-reason">
                {spotReason(place.spots[round.spot]!, place.kind)}{" "}
                {spotLikely(data, place.spots[round.spot]!, setup.pools[round.spot] ?? [])}
              </p>
            ) : null}
          </div>
          {between && reason ? <Notice tone="warning">{NOTHING_WORDS[reason]}</Notice> : null}
          <div className="grid gap-1">
            <p className="text-small text-ink">
              {many ? `Rod ${rods.hand + 1}: ` : ""}
              {rigWords(data, rig)}
            </p>
            <TackleChooser data={data} place={place} rig={rig} disabled={!between} onMethod={onMethod} onRig={setRig} />
            <PlaceChooser place={place} disabled={busy} onChoose={goTo} />
          </div>
          {session ? (
            <div className="grid gap-1.5">
              <div className="flex flex-wrap gap-2">
                {rods.rods.length < MOST_RODS ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={phase === "playing" || phase === "charging" || round.held}
                    onClick={addRodNow}
                  >
                    <Plus aria-hidden />
                    Add a rod
                  </Button>
                ) : null}
                {many ? (
                  <Button size="sm" variant="ghost" disabled={!canBringIn(round)} onClick={removeRodNow}>
                    Bring rod {rods.hand + 1} in
                  </Button>
                ) : null}
              </div>
              <span className="text-small text-ink-muted">
                {many && phase === "bite"
                  ? `A fish is on rod ${rods.hand + 1}: strike it, or wait for it to let go, before bringing the rod in.`
                  : many
                    ? "One fish is played at a time. Left and right arrow keys choose the rod."
                    : "Up to three rods can be out at once, each with its own spot and tackle."}
              </span>
            </div>
          ) : null}
          <p className="text-small text-ink-muted">
            {long
              ? `${PERIOD_NAMES[period]}, by the clock. ${session?.pace === "patient" ? "Bites can take an hour or more; a fish that takes the bait waits about 20 minutes." : "Bites take a few minutes; a fish that takes the bait waits about 3 minutes."}`
              : `${PERIOD_NAMES[period]}. The light moves on in ${plural(castsLeft, "cast")}.`}
          </p>
          <div className="flex items-center gap-3 text-small text-ink">
            <Switch id="fishing-calm" checked={prefs.calm} onCheckedChange={(calm) => setPrefs({ ...prefs, calm })} />
            <label htmlFor="fishing-calm">Calm fights</label>
          </div>
          {prefs.calm ? (
            <p className="-mt-2 text-small text-ink-muted">
              On from the next cast: longer to strike, the line slower to tighten, and fish seldom lost.
            </p>
          ) : null}
          {vibrateHere ? (
            <div className="flex items-center gap-3 text-small text-ink">
              <Switch id="fishing-vibrate" checked={vibrate} onCheckedChange={setVibrate} />
              <label htmlFor="fishing-vibrate">Vibrate at a bite</label>
            </div>
          ) : null}
          {still ? (
            <p className="text-small text-ink-muted">Reduced motion is on: nothing bobs or shakes, and what happens is said in words.</p>
          ) : null}
          {anyActive && long && !fast ? (
            <p className="text-small text-ink-muted">The rods stay out if you leave this page or lock the phone.</p>
          ) : null}
        </div>
      </div>

      <p className="sr-only" aria-live="polite" data-testid="fishing-said">
        {polite}
      </p>
      <p className="sr-only" aria-live="assertive" data-testid="fishing-alert">
        {urgent}
      </p>

      <CatchLog data={data} log={log} onAskReset={() => setAsking(true)} />
      <PastVisits
        data={data}
        visits={visits.visits}
        current={session?.id ?? null}
        inProgress={{ otherTab: otherTab?.id ?? null, elsewhere: elsewhere?.id ?? null }}
        busy={busy}
        onGoBack={goBack}
        onRemove={removeVisit}
        onAskReset={() => setAsking(true)}
      />
      <GoThereDialog
        to={goingTo?.place ?? null}
        here={place.name}
        kept={begun.current}
        onCancel={() => setGoingTo(null)}
        onGo={() => {
          if (goingTo) goBackNow(goingTo);
        }}
      />
      {inDataRouter ? (
        <AskBeforeAnotherPlace fishing={session !== null} here={place} placeAt={placeAt} kept={begun.current} onPackUp={packUpToGo} />
      ) : null}
      <ResetDialog open={asking} onOpenChange={setAsking} log={log} visits={visits.visits} onReset={reset} />

      <GameAbout>
        <p>
          Choose a region of the world and fresh water or the sea, and a place is made for you: a lake, a river, a reef, the open sea and
          more, each with three spots of different depth, weed and current. Its number is shown, so you can come back to it; Another place
          makes a new one. Which fish live there comes from the list of fish: their water, the kinds of place they live in, and their
          regions.
        </p>
        <p>
          A visit to a place is a session. Arriving, you choose how long you have got: Quick, where bites come in seconds; Unhurried, with
          waits of a few minutes; or Patient, with waits of tens of minutes to hours, longer for a rarer fish, for a ledgered bait, and in
          the afternoon and at night, shorter at dawn and dusk. The pace stays for the visit; Pack up ends it, and the next visit can be
          different. At Unhurried and Patient a bait left still (float, ledger, boat, ice and the like) waits on the clock, even with the
          page closed or the phone locked: come back and a fish is on, waiting about {PACE.unhurried.holdMs / 60_000} or{" "}
          {PACE.patient.holdMs / 60_000} minutes for the strike, or it has gone with the bait. A lure or a fly is fished, not left, so its
          waits are only a little longer. The long waits are an impression of real fishing, not sourced figures.
        </p>
        <p>
          Up to three rods can be out at once, each with its own spot and tackle. One is in hand: the button, the spot and the tackle act on
          it, and Rod 1, Rod 2 and Rod 3 (or the left and right arrow keys) choose it. One fish is played at a time: a bite on another rod
          meanwhile waits if it can, and otherwise lets go. When a rod bites while the one in hand is idle, it comes to hand.
        </p>
        <p>
          Each kind of fishing plays the same way with its own twist. Float fishing: watch the float. Ledgering and shore casting: the bait
          is on the bottom and bites, slower to come, are felt on the rod tip. Fly fishing: let the cast go while the power meter is in the
          marked band, or the line lands in a heap; the fly drifts, and a rising fish must be struck quickly. Spinning and lure fishing:
          wind the lure in at a steady pace; a fish hits a moving lure and hooks itself. From a boat or through the ice, one press lets the
          bait down; trolling tows lures behind the boat at the depth chosen.
        </p>
        <p>
          A fish bites only on a kind of fishing and a bait that take it, on a hook it can take into its mouth. A fish heavy for the line
          fights harder; a hook much too small for a big fish can pull free. Strike too soon or too late and it is gone. With a fish on,
          hold to reel and let go to ease off: past {Math.round(TENSION.warn * 100)}% the line is near breaking, and at 100% it breaks.
          Letting go is always safe from a break, but a running fish takes line, and a reel holds only so much: heavier line holds more.
          Left slack for {Math.round(TENSION.slackMs / 1000)} seconds, the fish shakes free. The biggest fish want big-game line, and a long
          fight. Calm fights, a setting kept on this device, gives longer to strike, a line that tightens more slowly and a fish that is
          seldom lost; common fish are easy either way, and the big and rare ones are the challenge.
        </p>
        <p>
          Every fish landed goes back in the water. The catch log lists every fish, caught or not, with what the sources it names say of
          each; what they do not give is not shown. The size of each fish you catch is the game&apos;s own draw within what the sources give
          for the species; for a species with no sourced size, no size is given. Threatened fish are marked, and said to go straight back.
        </p>
        <p>
          The descriptions were written for Outpost, and the figures come from the sources named on each fish&apos;s page; sources differ,
          so sizes are given as &ldquo;about&rdquo;. It is a game for learning the idea of fishing and of the fish, not a guide to telling
          fish apart, nor to the rules where you live.
        </p>
        <p>
          Everything can be played with presses alone, for a screen reader or a switch: a press starts the power meter and the next lets the
          cast go (the moment it is in the band is said); a press starts or stops a steady wind, with Wind slower and Wind faster, or the
          minus and plus keys, to set its pace; a press strikes; and with a fish on, a press starts or stops the reel. Holding works too,
          with the button, Space or Enter, or the picture. The arrow keys choose the spot.
        </p>
        <p>
          P or Escape pauses, and a quick round pauses when the window loses the focus or the page is hidden. A pause gives no free time: a
          bite paused is a bite missed, and a fish paused takes line for a second, as if let go. There is no sound; where the device can, it
          vibrates at a bite while the page is open, unless that is turned off. There are no notifications. With reduced motion asked for,
          nothing bobs or shakes.
        </p>
        <p>
          Kept in this browser only: the catch log; past visits (the last 100, those with nothing caught dropped first: each one&apos;s
          place and number, pace, dates and times, and the kind and size of each fish caught on it), each kept from its first cast; while a
          visit lasts, its rods, their tackle and their drawn bite times, and which tab holds it, so it survives a reload, cleared when you
          pack up; and two settings, calm fights and the pace chosen last. One tab fishes a visit at a time: another tab offers to fish it
          there instead. Reset… clears the log, the past visits or both, after asking, in every tab; Remove takes away one visit for good.
          The game asks nothing of anyone, with one exception you choose: on a fish&apos;s page, &ldquo;What your library has on&rdquo;
          searches this Outpost&apos;s own library, and nothing beyond it.
        </p>
      </GameAbout>
    </GameFrame>
  );
}

/** The row of rods: one button each, with its state in words, the one in hand pressed. */
function RodRow({ rods, rigs, onChoose, locked }: { rods: Rods; rigs: Rig[]; onChoose: (index: number) => void; locked: boolean }) {
  return (
    <fieldset className="grid min-w-0 grid-cols-3 gap-2">
      <legend className="sr-only">Rods</legend>
      {rods.rods.map((round, index) => {
        const inHand = index === rods.hand;
        const method = METHOD_NAMES[rigs[index]?.method ?? round.setup.method];
        return (
          <button
            // biome-ignore lint/suspicious/noArrayIndexKey: a rod is its place in the row
            key={index}
            type="button"
            aria-pressed={inHand}
            aria-label={`Rod ${index + 1}, ${method.toLowerCase()}: ${rodStateWords(round).toLowerCase()}${inHand ? ", in hand" : ""}`}
            disabled={locked && !inHand}
            onClick={() => onChoose(index)}
            className={cn(
              "grid min-h-11 min-w-0 content-center rounded-control border px-1.5 py-1 text-center text-small leading-tight break-words",
              inHand
                ? "border-primary bg-primary-soft text-primary-soft-ink"
                : "border-border-strong bg-surface text-ink hover:bg-surface-strong disabled:opacity-60",
              round.phase === "bite" && !inHand && "border-warning",
            )}
          >
            <span className="font-medium">Rod {index + 1}</span>
            <span>{rodStateWords(round)}</span>
          </button>
        );
      })}
    </fieldset>
  );
}

function spotWords(place: Place, spot: number): string {
  const at = place.spots[spot];
  if (!at) return "";
  const weed = at.weed === "thick" ? "thick weed" : at.weed === "some" ? "some weed" : "no weed";
  const current = at.current === "still" ? "still water" : at.current === "gentle" ? "a gentle current" : "a strong current";
  return `About ${at.depthM} m deep, ${weed}, ${current}.`;
}

function statusWords(round: Round, place: Place, landed: Landed | null, data: FishData, nothing: Nothing | null): string {
  const rules = rulesOf(round);
  switch (round.phase) {
    case "ready":
      return rules.cast === "drop"
        ? `Choose a spot, then press the button to ${castLabel(round.setup.method).toLowerCase()}.`
        : "Choose a spot, then hold the button and let go to cast.";
    case "charging":
      return `Power ${Math.round(round.power * 100)}%: let go, or press again, to cast.`;
    case "waiting":
      return waitingWords(round, place);
    case "bite":
      return biteWords(round);
    case "playing":
      return fightWords(round);
    case "landed":
      return landed ? landedWords(landed, data.byId.get(landed.bite.species)) : "Landed.";
    case "lost":
      return lostWords(round.lost ?? "early", nothing);
  }
}

function sceneWords(round: Round, place: Place, period: string, paused: boolean): string {
  const time = `${place.name} at ${period.toLowerCase()}`;
  if (paused) return `${time}. Paused.`;
  switch (round.phase) {
    case "waiting":
    case "bite":
      return `${time}. ${round.phase === "bite" ? biteWords(round) : waitingWords(round, place)}`;
    case "playing":
      return `${time}. A fish is on the line, ${Math.max(0, Math.round(round.fish?.metres ?? 0))} metres out.`;
    case "landed":
      return `${time}. A fish is landed.`;
    default:
      return `${time}. Fishing ${place.spots[round.spot]?.name.toLowerCase() ?? ""}.`;
  }
}
