/**
 * Fishing: fresh water and the sea, anywhere in the world, one fish at a time, and a catch log
 * to fill. One button does everything by pressing and holding it (or Space or Enter, or the
 * picture itself): hold and let go to cast, press when a fish bites to strike, hold to reel and
 * let go to ease off. The arrow keys, or the choices beside the picture, pick the spot. A press
 * from a screen reader that cannot hold turns the reel (or the winding) on and off instead. It
 * pauses when the window loses the focus or the page is hidden.
 *
 * The place is made from its region, water, kind and number, which are in the address, so a
 * place can be found again. The only thing kept is the catch log, in this browser.
 */
import { Pause, Play, RefreshCw } from "lucide-react";
import { type PointerEvent, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "react-router";
import { ErrorState, Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Segmented, Skeleton, Switch } from "@/components/ui/misc";
import { usePageVisible } from "@/lib/page-visible";
import { cn, plural } from "@/lib/utils";
import { readDeviceSave, writeDeviceSave } from "../kit/device-save";
import { boardSurface, GameAbout, GameFrame } from "../kit/frame";
import { newSeed } from "../kit/rng";
import { CatchLog } from "./catch-log";
import { PlaceChooser, rigWords, TackleChooser } from "./choices";
import { type FishData, HABITATS, REGIONS, type Region, useFishData } from "./data";
import {
  CASTS_A_PERIOD,
  chooseSpot,
  type FishEvent,
  newRound,
  PERIOD_NAMES,
  type Phase,
  pauseRound,
  periodOf,
  type Round,
  rulesOf,
  SPOT_POWER,
  step,
  TENSION,
  withSetup,
} from "./engine";
import { PaceGauge, PowerGauge, TensionGauge, windWords } from "./gauges";
import { type Catch, CatchStore, type Log, type Recorded, SAVE_KEY, today } from "./log";
import { homeRegion, type Kind, kindsFor, makePlace, type Place, placeWords, type Water, watersFor } from "./place";
import { Scene } from "./scene";
import { defaultRig, type MethodId, NOTHING_WORDS, type Nothing, type Rig, setupFor, startingMethod } from "./tackle";
import { biteWords, castLabel, FEEL_WORDS, fightWords, INTRO, type Landed, landedWords, lostWords, waitingWords } from "./words";

/** Milliseconds between steps of the game while something is happening. */
export const TICK_MS = 50;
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
    setWords(flip.current ? next : `${next} `);
  }, []);
  return [words, say];
}

const anything = (value: unknown): value is unknown => value !== undefined;

export default function FishingPage() {
  const { data, error, retry } = useFishData();
  const { log, record, reset } = useCatchLog();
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
  return <AtTheWater data={data} log={log} record={record} reset={reset} />;
}

/** The place from the address, or the first one: a lake in the home region. */
function usePlace(): [Place, (next: { region: Region; water: Water; kind?: Kind; seed?: number }) => void] {
  const [params, setParams] = useSearchParams();
  const first = useRef(newSeed());
  const fresh = !params.has("region");
  const region = REGIONS.includes(params.get("region") as Region) ? (params.get("region") as Region) : homeRegion();
  const waterParam = params.get("water") as Water;
  const water: Water = watersFor(region).includes(waterParam) ? waterParam : watersFor(region)[0]!;
  const kindParam = params.get("kind") as Kind;
  const kind: Kind | undefined =
    HABITATS.includes(kindParam) && kindsFor(region, water).includes(kindParam)
      ? kindParam
      : fresh
        ? water === "fresh"
          ? "lake"
          : undefined
        : undefined;
  const seedParam = Number(params.get("place"));
  const seed = Number.isInteger(seedParam) && seedParam > 0 && seedParam <= 0xffffffff ? seedParam : first.current;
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
  return [place, choose];
}

/**
 * The catch log, kept in this browser: each catch added to the log as stored at that moment, and a
 * log another tab writes taken up, so two tabs fishing at once both keep every fish.
 */
function useCatchLog(): { log: Log; record: (bite: Catch["bite"], where: Catch["where"]) => Recorded; reset: () => void } {
  const [store] = useState(
    () =>
      new CatchStore({
        read: () => readDeviceSave(SAVE_KEY, anything),
        write: (log) => {
          writeDeviceSave(SAVE_KEY, log);
        },
      }),
  );
  const [log, setLog] = useState<Log>(store.log);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== `outpost.games.${SAVE_KEY}` && event.key !== null) return;
      let value: unknown = null;
      try {
        value = event.newValue === null ? null : JSON.parse(event.newValue);
      } catch {
        return;
      }
      setLog(store.taken(value));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [store]);
  const record = useCallback(
    (bite: Catch["bite"], where: Catch["where"]) => {
      const result = store.record(bite, where);
      setLog(store.log);
      return result;
    },
    [store],
  );
  const reset = useCallback(() => setLog(store.reset()), [store]);
  return { log, record, reset };
}

function AtTheWater({
  data,
  log,
  record,
  reset,
}: {
  data: FishData;
  log: Log;
  record: (bite: Catch["bite"], where: Catch["where"]) => Recorded;
  reset: () => void;
}) {
  const [place, choosePlace] = usePlace();
  const [rig, setRig] = useState<Rig>(() => defaultRig(data, place, startingMethod(data, place)));
  // Another place keeps the kind of fishing where it can, and starts the tackle afresh for its fish.
  const rigFor = useRef(place);
  if (rigFor.current !== place) {
    rigFor.current = place;
    const next = defaultRig(data, place, startingMethod(data, place, rig.method));
    if (JSON.stringify(next) !== JSON.stringify(rig)) setRig(next);
  }
  const { setup, nothing } = useMemo(() => setupFor(data, place, rig), [data, place, rig]);
  const nothingRef = useRef(nothing);
  nothingRef.current = nothing;

  const placeRef = useRef(place);
  placeRef.current = place;
  const rigRef = useRef(rig);
  rigRef.current = rig;
  const [casts, setCasts] = useState(0);
  const castsRef = useRef(0);

  const roundRef = useRef<Round | null>(null);
  if (roundRef.current === null) roundRef.current = newRound(newSeed(), 1, setup);
  const [round, setRound] = useState<Round>(roundRef.current);
  if (round.setup !== setup) {
    const next = withSetup(roundRef.current, setup);
    if (next !== roundRef.current) {
      roundRef.current = next;
      setRound(next);
    }
  }
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const [landed, setLanded] = useState<Landed | null>(null);
  const [polite, sayPolite] = useSaying();
  const [urgent, sayUrgent] = useSaying();
  const [vibrate, setVibrate] = useState(true);
  const vibrateRef = useRef(true);
  vibrateRef.current = vibrate;
  const holding = useRef(false);
  /** A steady wind, on and off by presses, at a speed set by the slower and faster buttons or the minus and plus keys. */
  const windOn = useRef(false);
  const windSpeed = useRef(0.55);
  const [wind, setWind] = useState(0.55);
  const playArea = useRef<HTMLDivElement>(null);
  const tapped = useRef(false);
  const last = useRef(Date.now());
  const mainButton = useRef<HTMLButtonElement>(null);
  const visible = usePageVisible();
  const calm = useSyncExternalStore(onMotionChange, reducedMotion, () => false);
  const vibrateHere = useSyncExternalStore(never, canVibrate, () => false);

  const handle = useCallback(
    (event: FishEvent, now: Round) => {
      const spotName = placeRef.current.spots[now.cast]?.name ?? "";
      switch (event.type) {
        case "cast":
          setLanded(null);
          castsRef.current += 1;
          setCasts(castsRef.current);
          sayPolite(
            `${event.short ? "The rod does not reach so far. " : ""}${event.tidy ? "A tidy cast. " : ""}${spotName}. ${rulesOf(now).retrieve ? "Hold and let go to wind the lure in at a steady pace." : "Wait for a bite."}`,
          );
          break;
        case "tremble":
          sayPolite(waitingWords(now, placeRef.current));
          break;
        case "bite":
          if (!rulesOf(now).retrieve || now.phase === "bite") sayUrgent(biteWords(now));
          if (vibrateRef.current && canVibrate()) {
            try {
              navigator.vibrate(180);
            } catch {
              // A browser that refuses is no matter: the bite is shown and said.
            }
          }
          break;
        case "hooked":
          sayPolite(`Fish on: ${FEEL_WORDS[event.feel]}. Hold to reel.`);
          break;
        case "run":
          sayPolite("It's running: ease off.");
          break;
        case "warn":
          sayUrgent("Near breaking: let go!");
          break;
        case "slack":
          sayPolite("The line is slack: hold to reel.");
          break;
        case "tiring":
          sayPolite("It's tiring: reel it in.");
          break;
        case "landed": {
          const result = record(event.bite, {
            place: placeRef.current,
            method: rigRef.current.method,
            bait: rigRef.current.bait,
            on: today(),
          });
          const kinds = data.species.filter((species) => result.log.entries[species.id]).length;
          const info: Landed = { bite: event.bite, first: result.first, best: result.best, kinds, of: data.species.length };
          setLanded(info);
          sayUrgent(landedWords(info, data.byId.get(event.bite.species)));
          break;
        }
        case "lost":
          sayUrgent(lostWords(event.why, nothingRef.current[now.cast] ?? null));
          break;
      }
    },
    [data, sayPolite, sayUrgent, record],
  );

  /** Moves the game on to now, with the button as it is, and acts on what happened. */
  const advance = useCallback(() => {
    const now = Date.now();
    const ms = Math.max(0, Math.min(250, now - last.current));
    last.current = now;
    const input = {
      holding: holding.current,
      tapped: tapped.current,
      period: periodOf(castsRef.current),
      wind: windOn.current ? windSpeed.current : null,
    };
    tapped.current = false;
    const before = roundRef.current!;
    const { round: next, events } = step(before, ms, input);
    roundRef.current = next;
    setRound(next);
    for (const event of events) handle(event, next);
    // While a cast is charged, the moment the power comes into the band for a tidy cast is said.
    if (next.phase === "charging" && rulesOf(next).cast !== "drop") {
      const band = SPOT_POWER[Math.min(next.spot, next.setup.reach)]!;
      const inBand = (power: number) => power >= band[0] && power <= band[1];
      if (inBand(next.power) && !(before.phase === "charging" && inBand(before.power))) sayUrgent("Now: just right to cast.");
    }
    if (next.phase !== "waiting") windOn.current = false;
  }, [handle, sayUrgent]);

  const pause = useCallback(
    (why: string) => {
      if (pausedRef.current || !ACTIVE.includes(roundRef.current!.phase)) return;
      holding.current = false;
      // A pause is no free time: a bite paused is missed, and a fish paused takes line as if let go (pauseRound).
      const { round: next, events } = pauseRound(roundRef.current!, periodOf(castsRef.current));
      roundRef.current = next;
      setRound(next);
      for (const event of events) handle(event, next);
      if (!ACTIVE.includes(next.phase)) return;
      pausedRef.current = true;
      setPaused(true);
      sayPolite(why);
    },
    [sayPolite, handle],
  );

  const carryOn = useCallback(() => {
    if (!pausedRef.current) return;
    pausedRef.current = false;
    last.current = Date.now();
    setPaused(false);
    sayPolite("Going on.");
  }, [sayPolite]);

  // On a phone, the play area is brought between the bars when a cast goes out and when a fish is on.
  // The bottom of the area (the button) is put just above the bottom bar, after the layout has settled.
  const inView = round.phase === "waiting" || round.phase === "playing" ? round.phase : null;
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

  // ── The clock: a step every tick while something is happening, not while paused or hidden ──
  const active = ACTIVE.includes(round.phase);
  useEffect(() => {
    if (!active || paused || !visible) return;
    last.current = Date.now();
    const timer = window.setInterval(advance, TICK_MS);
    return () => window.clearInterval(timer);
  }, [active, paused, visible, advance]);

  useEffect(() => {
    if (!visible) pause("Paused while the page was hidden.");
  }, [visible, pause]);
  useEffect(() => {
    const onBlur = () => pause("Paused while the window was in the background.");
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [pause]);

  // ── The one button ──
  const press = useCallback(() => {
    if (pausedRef.current) {
      carryOn();
      return;
    }
    if (holding.current) return;
    holding.current = true;
    advance();
  }, [advance, carryOn]);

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
    if (pausedRef.current) {
      carryOn();
      return;
    }
    const current = roundRef.current!;
    const rules = rulesOf(current);
    const between = current.phase === "ready" || current.phase === "landed" || current.phase === "lost";
    if (current.phase === "playing" || current.phase === "charging" || (between && rules.cast !== "drop"))
      holding.current = !holding.current;
    else if (current.phase === "waiting" && rules.retrieve) {
      windOn.current = !windOn.current;
      sayPolite(windOn.current ? `Winding steadily, ${windWords(windSpeed.current)}.` : "Stopped winding.");
    } else tapped.current = true;
    advance();
  }, [advance, carryOn, sayPolite]);

  const changeWind = useCallback(
    (by: number) => {
      windSpeed.current = Math.round(Math.max(0.1, Math.min(1, windSpeed.current + by)) * 100) / 100;
      setWind(windSpeed.current);
      sayPolite(`Winding ${windWords(windSpeed.current)}.`);
    },
    [sayPolite],
  );

  const chooseSpotNow = useCallback((spot: number) => {
    const next = chooseSpot(roundRef.current!, spot);
    if (next === roundRef.current) return;
    roundRef.current = next;
    setRound(next);
  }, []);

  // ── Keys, anywhere on the screen but in a field or another control ──
  useEffect(() => {
    const onDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const own = event.target === mainButton.current;
      if (!own && !forTheGame(event.target)) return;
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat) press();
      } else if (event.key === "p" || event.key === "P" || event.key === "Escape") {
        if (event.key === "Escape" && !ACTIVE.includes(roundRef.current!.phase) && !pausedRef.current) return;
        event.preventDefault();
        if (pausedRef.current) carryOn();
        else pause("Paused.");
      } else if (
        (event.key === "-" || event.key === "+" || event.key === "=") &&
        roundRef.current!.phase === "waiting" &&
        rulesOf(roundRef.current!).retrieve
      ) {
        event.preventDefault();
        changeWind(event.key === "-" ? -0.15 : 0.15);
      } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        const further = event.key === "ArrowRight" || event.key === "ArrowUp";
        event.preventDefault();
        chooseSpotNow(Math.max(0, Math.min(2, roundRef.current!.spot + (further ? 1 : -1))));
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
  }, [press, release, pause, carryOn, chooseSpotNow, changeWind]);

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

  const onMethod = useCallback((method: MethodId) => setRig(defaultRig(data, place, method)), [data, place]);
  const resetLog = useCallback(() => {
    reset();
    setLanded(null);
    sayPolite("The catch log is empty again.");
  }, [reset, sayPolite]);

  // ── Words ──
  const { phase } = round;
  const rules = rulesOf(round);
  const between = !active && !paused;
  const period = active ? round.period : periodOf(casts);
  const castsLeft = CASTS_A_PERIOD - (casts % CASTS_A_PERIOD);
  const reason = nothing[round.spot] ?? null;
  const status = paused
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
  const intro = Object.keys(log.entries).length === 0 && casts === 0;

  return (
    <GameFrame
      title="Fishing"
      description={`${placeWords(place)} · place ${place.seed}`}
      actions={
        <>
          {active || paused ? (
            <Button onClick={() => (paused ? carryOn() : pause("Paused."))}>
              {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
              {paused ? "Carry on" : "Pause"}
            </Button>
          ) : null}
          <Button variant="secondary" disabled={!between} onClick={() => choosePlace({ region: place.region, water: place.water })}>
            <RefreshCw aria-hidden />
            Another place
          </Button>
        </>
      }
    >
      {intro ? <p className="mb-4 max-w-[70ch] text-ink">{INTRO}</p> : null}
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
            <Scene round={round} period={period} calm={calm} kind={place.kind} />
            <span className="absolute top-2 left-2 rounded-control bg-page/90 px-2 py-0.5 text-small font-medium text-ink">
              {PERIOD_NAMES[period]}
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
            <span className="text-lead">{label}</span>
            {hint ? <span className="text-small opacity-90">{hint}</span> : null}
          </button>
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
            <span className="text-small text-ink-muted">{spotWords(place, round.spot)} The arrow keys choose too.</span>
          </div>
          {between && reason ? <Notice tone="warning">{NOTHING_WORDS[reason]}</Notice> : null}
          <div className="grid gap-1">
            <p className="text-small text-ink">{rigWords(data, rig)}</p>
            <TackleChooser data={data} place={place} rig={rig} disabled={!between} onMethod={onMethod} onRig={setRig} />
            <PlaceChooser place={place} disabled={!between} onChoose={choosePlace} />
          </div>
          <p className="text-small text-ink-muted">
            {PERIOD_NAMES[period]}. The light moves on in {plural(castsLeft, "cast")}.
          </p>
          {vibrateHere ? (
            <div className="flex items-center gap-3 text-small text-ink">
              <Switch id="fishing-vibrate" checked={vibrate} onCheckedChange={setVibrate} />
              <label htmlFor="fishing-vibrate">Vibrate at a bite</label>
            </div>
          ) : null}
          {calm ? (
            <p className="text-small text-ink-muted">Reduced motion is on: nothing bobs or shakes, and what happens is said in words.</p>
          ) : null}
        </div>
      </div>

      <p className="sr-only" aria-live="polite" data-testid="fishing-said">
        {polite}
      </p>
      <p className="sr-only" aria-live="assertive" data-testid="fishing-alert">
        {urgent}
      </p>

      <CatchLog data={data} log={log} onReset={resetLog} />

      <GameAbout>
        <p>
          Choose a region of the world and fresh water or the sea, and a place is made for you: a lake, a river, a reef, the open sea and
          more, each with three spots of different depth, weed and current. Its number is shown, so you can come back to it; Another place
          makes a new one. Which fish live there comes from the list of fish: their water, the kinds of place they live in, and their
          regions.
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
          fight.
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
          P or Escape pauses, and the game pauses when the window loses the focus or the page is hidden. A pause gives no free time: a bite
          paused is a bite missed, and a fish paused takes line for a second, as if let go. There is no sound; where the device can, it
          vibrates at a bite, unless that is turned off. With reduced motion asked for, nothing bobs or shakes.
        </p>
        <p>Only the catch log is kept, in this browser, and sent nowhere. Reset the log clears it, after asking.</p>
      </GameAbout>
    </GameFrame>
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
