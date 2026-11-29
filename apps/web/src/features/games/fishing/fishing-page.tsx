/**
 * Fishing: a calm lake, one fish at a time. One button does everything by pressing and holding
 * it (or Space or Enter, or the lake itself): hold and let go to cast, press when the float goes
 * under to strike, hold to reel and let go to ease off. The arrow keys, or the choices beside the
 * lake, pick where to cast. A press from a screen reader that cannot hold turns the reel on and
 * off instead. It pauses when the window loses the focus or the page is hidden.
 *
 * The catch log, the best fish, the time of day and the spot are kept in this browser only.
 */
import { Pause, Play } from "lucide-react";
import { type PointerEvent, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Segmented, Switch } from "@/components/ui/misc";
import { usePageVisible } from "@/lib/page-visible";
import { cn, plural } from "@/lib/utils";
import { readDeviceSave, useDeviceSave } from "../kit/device-save";
import { boardSurface, GameAbout, GameFrame } from "../kit/frame";
import { newSeed } from "../kit/rng";
import {
  BITE,
  CASTS_A_PERIOD,
  chooseSpot,
  type FishEvent,
  freshKept,
  type Kept,
  type LostWhy,
  metricWords,
  newRound,
  PERIOD_NAMES,
  type Phase,
  periodOf,
  type Round,
  readKept,
  recordCatch,
  SAVE_KEY,
  SPECIES,
  SPOT_NAMES,
  SPOT_POWER,
  SPOT_WHERE,
  SPOTS,
  type Spot,
  speciesById,
  step,
  TENSION,
  tensionWord,
  weightWords,
} from "./engine";
import { Scene } from "./scene";

/** Milliseconds between steps of the game while something is happening. */
export const TICK_MS = 50;
const ACTIVE: Phase[] = ["charging", "waiting", "bite", "playing"];

const INTRO =
  "Hold the button and let go to cast; press when the float goes under; then hold to reel, and let go when the line is near breaking.";

const LOST_WORDS: Record<LostWhy, string> = {
  early: "Too soon: nothing had taken the bait.",
  late: "Too late: the fish let go of the bait.",
  snapped: "The line broke. Let go sooner when it is near breaking.",
  slack: "The line went slack and the fish shook free. Keep the line tight.",
};

const FEEL_WORDS = { small: "it feels small", good: "a good fish", big: "something big" } as const;

interface Landed {
  species: string;
  grams: number;
  first: boolean;
  speciesBest: boolean;
  personalBest: boolean;
}

const nameOf = (species: string) => speciesById(species)?.name ?? species;
/** "a roach", "an eel", "a common carp". */
function aFish(species: string): string {
  const name = nameOf(species).toLowerCase();
  return `${/^[aeiou]/.test(name) ? "an" : "a"} ${name}`;
}

function landedWords(landed: Landed): string {
  const name = nameOf(landed.species).toLowerCase();
  const more = landed.first
    ? ` Your first ${name}.`
    : landed.personalBest
      ? " Your best fish of all."
      : landed.speciesBest
        ? ` Your best ${name} yet.`
        : "";
  return `Landed ${aFish(landed.species)}, ${weightWords(landed.grams)} (${metricWords(landed.grams)}).${more}`;
}

function onMotionChange(listener: () => void): () => void {
  const query = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  query?.addEventListener?.("change", listener);
  return () => query?.removeEventListener?.("change", listener);
}
const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const canVibrate = () => typeof navigator !== "undefined" && typeof navigator.vibrate === "function";

/** Whether a key press belongs to the game: not while typing, and not while a control that takes the keys has the focus. */
function forTheGame(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return true;
  if (target === document.body || target.closest("[data-fishing-keys]")) return true;
  if (target instanceof HTMLButtonElement || target.closest("a, summary")) return false;
  return !target.closest(
    "input, textarea, select, [contenteditable], [role=radiogroup], [role=group], [role=menu], [role=dialog], [role=alertdialog], [role=listbox], [role=switch]",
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

export default function FishingPage() {
  const [kept, setKept] = useState<Kept>(() => readKept(readDeviceSave(SAVE_KEY, (value): value is unknown => true)));
  const keptRef = useRef(kept);
  keptRef.current = kept;
  useDeviceSave(SAVE_KEY, kept);

  const roundRef = useRef<Round>(null as unknown as Round);
  if (roundRef.current === null) roundRef.current = newRound(newSeed(), kept.spot);
  const [round, setRound] = useState<Round>(roundRef.current);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const [landed, setLanded] = useState<Landed | null>(null);
  const [polite, sayPolite] = useSaying();
  const [urgent, sayUrgent] = useSaying();
  const [asking, setAsking] = useState(false);
  const holding = useRef(false);
  const tapped = useRef(false);
  const last = useRef(Date.now());
  const mainButton = useRef<HTMLButtonElement>(null);
  const visible = usePageVisible();
  const calm = useSyncExternalStore(onMotionChange, reducedMotion, () => false);
  const vibrateHere = useSyncExternalStore(
    () => () => {},
    canVibrate,
    () => false,
  );

  const handle = useCallback(
    (event: FishEvent) => {
      switch (event.type) {
        case "cast":
          setLanded(null);
          setKept((current) => ({ ...current, casts: current.casts + 1, introSeen: true }));
          sayPolite(
            `${event.tidy ? "A tidy cast: the fish will come sooner. " : ""}The float is ${SPOT_WHERE[event.spot]}. Wait for it to go under.`,
          );
          break;
        case "tremble":
          sayPolite("The float trembles.");
          break;
        case "bite":
          sayUrgent("It's under! Strike now.");
          if (keptRef.current.vibrate && canVibrate()) {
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
          const result = recordCatch(keptRef.current, event.species, event.grams);
          keptRef.current = result.kept;
          setKept(result.kept);
          const info: Landed = { species: event.species, grams: event.grams, ...result };
          setLanded(info);
          sayUrgent(landedWords(info));
          break;
        }
        case "lost":
          sayUrgent(LOST_WORDS[event.why]);
          break;
      }
    },
    [sayPolite, sayUrgent],
  );

  /** Moves the game on to now, with the button as it is, and acts on what happened. */
  const advance = useCallback(() => {
    const now = Date.now();
    const ms = Math.max(0, Math.min(250, now - last.current));
    last.current = now;
    const input = { holding: holding.current, tapped: tapped.current, period: periodOf(keptRef.current.casts) };
    tapped.current = false;
    const { round: next, events } = step(roundRef.current, ms, input);
    roundRef.current = next;
    setRound(next);
    for (const event of events) handle(event);
  }, [handle]);

  const pause = useCallback(
    (why: string) => {
      if (pausedRef.current || !ACTIVE.includes(roundRef.current.phase)) return;
      pausedRef.current = true;
      holding.current = false;
      // A cast half charged is put down: it is made again from the start.
      const current = roundRef.current;
      const next: Round =
        current.phase === "charging" ? { ...current, phase: "ready", power: 0, held: false } : { ...current, held: false };
      roundRef.current = next;
      setRound(next);
      setPaused(true);
      sayPolite(why);
    },
    [sayPolite],
  );

  const carryOn = useCallback(() => {
    if (!pausedRef.current) return;
    pausedRef.current = false;
    last.current = Date.now();
    setPaused(false);
    sayPolite("Going on.");
  }, [sayPolite]);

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

  /** A press with nothing held down (a screen reader's): a tap, or while a fish is on, the reel on or off. */
  const toggle = useCallback(() => {
    if (pausedRef.current) {
      carryOn();
      return;
    }
    if (roundRef.current.phase === "playing") holding.current = !holding.current;
    else tapped.current = true;
    advance();
  }, [advance, carryOn]);

  const chooseSpotNow = useCallback((spot: Spot) => {
    const next = chooseSpot(roundRef.current, spot);
    if (next === roundRef.current) return;
    roundRef.current = next;
    setRound(next);
    setKept((current) => ({ ...current, spot }));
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
        if (event.key === "Escape" && !ACTIVE.includes(roundRef.current.phase) && !pausedRef.current) return;
        event.preventDefault();
        if (pausedRef.current) carryOn();
        else pause("Paused.");
      } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        const at = SPOTS.indexOf(roundRef.current.spot);
        const further = event.key === "ArrowRight" || event.key === "ArrowUp";
        const next = SPOTS[Math.max(0, Math.min(SPOTS.length - 1, at + (further ? 1 : -1)))]!;
        event.preventDefault();
        chooseSpotNow(next);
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
  }, [press, release, pause, carryOn, chooseSpotNow]);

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

  const startAfresh = () => {
    setKept((current) => ({ ...freshKept(), introSeen: true, spot: current.spot, vibrate: current.vibrate }));
    setLanded(null);
    setAsking(false);
    sayPolite("The catch log is empty again.");
  };

  // ── Words ──
  const { phase } = round;
  const period = ACTIVE.includes(phase) ? round.period : periodOf(kept.casts);
  const fish = round.fish;
  const castsLeft = CASTS_A_PERIOD - (kept.casts % CASTS_A_PERIOD);
  const status = paused ? `Paused. Press Carry on, Space or the button to go on.` : statusWords(round, landed);
  const label = paused
    ? "Carry on"
    : phase === "ready"
      ? "Cast"
      : phase === "landed" || phase === "lost"
        ? "Cast again"
        : phase === "charging"
          ? "Let go to cast"
          : phase === "waiting"
            ? "Strike"
            : phase === "bite"
              ? "Strike now"
              : round.held
                ? "Reeling: let go to ease off"
                : "Hold to reel";
  const hint =
    paused || phase === "charging" || phase === "playing"
      ? null
      : phase === "waiting"
        ? "when the float goes under"
        : phase === "bite"
          ? null
          : "hold, then let go";
  const caught = SPECIES.filter((species) => kept.log[species.id]);
  const total = Object.values(kept.log).reduce((sum, entry) => sum + entry.caught, 0);

  return (
    <GameFrame
      title="Fishing"
      actions={
        active || paused ? (
          <Button onClick={() => (paused ? carryOn() : pause("Paused."))}>
            {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
            {paused ? "Carry on" : "Pause"}
          </Button>
        ) : null
      }
    >
      {!kept.introSeen ? <p className="mb-4 max-w-[70ch] text-ink">{INTRO}</p> : null}
      <div className="grid gap-x-10 gap-y-4 md:grid-cols-[minmax(0,36rem)_minmax(15rem,1fr)] md:items-start">
        <div className="grid gap-3">
          <div
            data-fishing-keys
            role="img"
            aria-label={sceneWords(round, period, paused)}
            {...pointer}
            className={cn(
              "relative aspect-[5/3] w-full touch-none overflow-hidden rounded-panel border border-border-strong",
              boardSurface,
            )}
          >
            <Scene round={round} period={period} calm={calm} />
            <span className="absolute top-2 left-2 rounded-control bg-page/90 px-2 py-0.5 text-small font-medium text-ink">
              {PERIOD_NAMES[period]}
            </span>
          </div>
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

        <div className="grid content-start gap-4">
          <p id="fishing-status" data-testid="fishing-status" className="text-lead font-medium text-ink">
            {status}
          </p>
          {phase === "charging" && !paused ? <PowerGauge power={round.power} spot={round.spot} /> : null}
          {phase === "playing" && fish ? (
            <div className="grid gap-2">
              <TensionGauge tension={fish.tension} />
              <p className="tabular text-small text-ink-muted">
                {Math.max(0, Math.round(fish.metres))} m out · {fish.stamina < 0.3 ? "the fish is tiring" : "the fish is fresh"}
              </p>
            </div>
          ) : null}
          <div className="grid gap-1.5">
            <span className="text-small text-ink-muted">Where to cast</span>
            <Segmented
              label="Where to cast"
              value={round.spot}
              onChange={chooseSpotNow}
              options={SPOTS.map((spot) => ({ value: spot, label: SPOT_NAMES[spot] }))}
            />
            <span className="text-small text-ink-muted">The arrow keys choose too. Different fish bite at each.</span>
          </div>
          <p className="text-small text-ink-muted">
            {PERIOD_NAMES[period]} at the lake. The light moves on in {plural(castsLeft, "cast")}.
          </p>
          {kept.best ? (
            <p className="text-small text-ink">
              Your best: {aFish(kept.best.species)}, {weightWords(kept.best.grams)} ({metricWords(kept.best.grams)}).
            </p>
          ) : null}
          {vibrateHere ? (
            <div className="flex items-center gap-3 text-small text-ink">
              <Switch
                id="fishing-vibrate"
                checked={kept.vibrate}
                onCheckedChange={(vibrate) => setKept((current) => ({ ...current, vibrate }))}
              />
              <label htmlFor="fishing-vibrate">Vibrate at a bite</label>
            </div>
          ) : null}
          {calm ? (
            <p className="text-small text-ink-muted">Reduced motion is on: the float holds still, and what it does is said in words.</p>
          ) : null}
        </div>
      </div>

      <p className="sr-only" aria-live="polite" data-testid="fishing-said">
        {polite}
      </p>
      <p className="sr-only" aria-live="assertive" data-testid="fishing-alert">
        {urgent}
      </p>

      <Section
        className="mt-8"
        title="Catch log"
        description={`${caught.length} of ${SPECIES.length} kinds caught${total > 0 ? `, ${plural(total, "fish", "fish")} in all` : ""}.`}
        actions={
          total > 0 ? (
            <Button variant="secondary" size="sm" onClick={() => setAsking(true)}>
              Start afresh
            </Button>
          ) : null
        }
      >
        <ul aria-label="Catch log" className="divide-y divide-border border-y border-border">
          {SPECIES.map((species) => {
            const entry = kept.log[species.id];
            return (
              <li key={species.id} className="grid gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-[12rem_1fr]">
                <span className={cn("font-medium", entry ? "text-ink" : "text-ink-muted")}>{species.name}</span>
                <span className="tabular text-small text-ink">
                  {entry ? `Caught ${entry.caught} · best ${weightWords(entry.best)}` : "Not caught yet"}
                </span>
                <span className="text-small text-ink-muted sm:col-start-2">{species.hint}</span>
              </li>
            );
          })}
        </ul>
        <ConfirmDialog
          open={asking}
          onOpenChange={setAsking}
          title="Start afresh?"
          description={`This forgets the ${plural(total, "fish", "fish")} in the catch log and your best, on this device. It cannot be undone.`}
          confirmLabel="Start afresh"
          onConfirm={startAfresh}
        />
      </Section>

      <GameAbout>
        <p>
          Choose where to cast: by the reeds, open water or deep water. Hold the button (or Space, Enter, or the lake itself) and let go to
          cast. A cast let go in the marked band lands tidily, and a fish comes sooner. The float sits; it trembles, then goes under. Press
          within about {Math.round(BITE.windowMs / 100) / 10} seconds of it going under to strike: too soon or too late, and the fish is
          gone.
        </p>
        <p>
          With a fish on, hold to reel it in and let go to ease off. The gauge shows the line's tension in words: past{" "}
          {Math.round(TENSION.warn * 100)}% it is near breaking, and at 100% it breaks. When the fish runs, the tension climbs: let go and
          it takes line instead. Left slack for more than {Math.round(TENSION.slackMs / 1000)} seconds, the line lets the fish shake free. A
          fish tires as it fights; bigger fish, and the rarer ones, fight harder and longer. Every fish landed goes back in the water.
        </p>
        <p>
          The time of day moves on every {CASTS_A_PERIOD} casts, from dawn to night and round again, and with the spot it changes what
          bites: the catch log says where and when each kind is found. The fish are those of a lowland lake in Britain; their weights are
          typical ones, rounded, and well short of the records.
        </p>
        <p>
          The arrow keys choose the spot; P or Escape pauses. A press from a screen reader that cannot hold turns the reel on and off. The
          game pauses when the window loses the focus or the page is hidden. There is no sound; where the device can, it vibrates at a bite,
          unless that is turned off. With reduced motion asked for, the float holds still.
        </p>
        <p>The catch log, your best fish, the time of day and the spot are kept in this browser only, and sent nowhere.</p>
      </GameAbout>
    </GameFrame>
  );
}

function statusWords(round: Round, landed: Landed | null): string {
  const fish = round.fish;
  switch (round.phase) {
    case "ready":
      return "Choose a spot, then hold the button and let go to cast.";
    case "charging":
      return `Power ${Math.round(round.power * 100)}%: let go to cast.`;
    case "waiting":
      return round.clock >= round.trembleAt
        ? `The float is ${SPOT_WHERE[round.spot]}. It trembles: wait for it to go under.`
        : `The float is ${SPOT_WHERE[round.spot]}. Wait for it to go under.`;
    case "bite":
      return "It's under! Strike now.";
    case "playing":
      if (!fish) return "Fish on.";
      if (fish.tension >= TENSION.warn) return "Near breaking: let go!";
      if (fish.running > 0) return "It's running: ease off.";
      if (fish.slackFor >= TENSION.slackWarnMs) return "The line is slack: hold to reel.";
      if (fish.stamina < 0.3) return "It's tiring: reel it in.";
      return "Fish on! Hold to reel, and let go when the line is near breaking.";
    case "landed":
      return landed ? landedWords(landed) : "Landed.";
    case "lost":
      return LOST_WORDS[round.lost ?? "early"];
  }
}

function sceneWords(round: Round, period: string, paused: boolean): string {
  const time = `The lake at ${period.toLowerCase()}`;
  if (paused) return `${time}. Paused.`;
  switch (round.phase) {
    case "waiting":
      return `${time}. The float is ${SPOT_WHERE[round.spot]}${round.clock >= round.trembleAt ? ", trembling" : ""}.`;
    case "bite":
      return `${time}. The float has gone under.`;
    case "playing":
      return `${time}. A fish is on the line, ${Math.max(0, Math.round(round.fish?.metres ?? 0))} metres out.`;
    case "landed":
      return `${time}. A fish is landed at the bank.`;
    default:
      return `${time}. Casting ${SPOT_WHERE[round.spot]}.`;
  }
}

/** A gauge with words: a bar on a track, a marked part of it, and what the number means. */
function Gauge({
  name,
  value,
  words,
  mark,
  markLabel,
  danger,
}: {
  name: string;
  value: number;
  words: string;
  mark: [number, number];
  markLabel: string;
  danger?: boolean;
}) {
  const percent = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="grid gap-1">
      <div className="flex items-baseline justify-between gap-3 text-small">
        <span className="text-ink-muted">{name}</span>
        <span className="tabular font-medium text-ink">
          {words}, {percent}%
        </span>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a native meter cannot draw the marked part of the track */}
      <div
        role="meter"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}%, ${words.toLowerCase()}`}
        className="relative h-5 overflow-hidden rounded-control border border-border-strong bg-surface-strong"
      >
        <div
          aria-hidden
          className={cn("absolute inset-y-0", danger ? "bg-danger-soft" : "bg-primary-soft")}
          style={{
            left: `${mark[0] * 100}%`,
            width: `${(mark[1] - mark[0]) * 100}%`,
            backgroundImage: danger ? "repeating-linear-gradient(135deg, var(--danger) 0 2px, transparent 2px 7px)" : undefined,
          }}
        />
        <div
          aria-hidden
          className={cn("absolute inset-y-1 left-0 rounded-r-[3px]", danger && value >= mark[0] ? "bg-danger" : "bg-primary")}
          style={{ width: `${percent}%` }}
        />
      </div>
      <div aria-hidden className="relative h-4 text-micro text-ink-muted">
        <span
          className="absolute whitespace-nowrap"
          style={mark[0] > 0.5 ? { right: `${(1 - mark[1]) * 100}%` } : { left: `${mark[0] * 100}%` }}
        >
          {markLabel}
        </span>
      </div>
    </div>
  );
}

function TensionGauge({ tension }: { tension: number }) {
  return (
    <Gauge
      name="Line tension"
      value={tension}
      words={tensionWord(tension)}
      mark={[TENSION.warn, 1]}
      markLabel="Near breaking past here"
      danger
    />
  );
}

function PowerGauge({ power, spot }: { power: number; spot: Spot }) {
  const band = SPOT_POWER[spot];
  const tidy = power >= band[0] && power <= band[1];
  return (
    <Gauge
      name="Cast power"
      value={power}
      words={tidy ? "Just right" : power < band[0] ? "Gentle" : "Hard"}
      mark={band}
      markLabel={`Tidy for ${SPOT_NAMES[spot].toLowerCase()}`}
    />
  );
}
