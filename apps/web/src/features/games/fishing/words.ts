/**
 * What the game says: the line under the lake for each moment, what the screen reader hears,
 * and the landed and lost lines. Each kind of fishing has its own words for the same moments.
 */
import { listWords } from "@outpost/shared";
import { type FishData, HABITAT_NAMES, isThreatened, REGION_NAMES, type Species, STATUS_NAMES } from "./data";
import { type Bite, type LostWhy, onWallClock, type Pace, paceWord, type Round, rulesOf, sizeWords, TENSION } from "./engine";
import type { Place } from "./place";
import { METHOD_NAMES, type MethodId, NOTHING_WORDS, type Nothing } from "./tackle";

export const INTRO =
  "Hold the button and let go to cast; strike when a fish bites; then hold to reel, and let go when the line is near breaking.";

export const FEEL_WORDS = { small: "it feels small", good: "a good fish", big: "something big" } as const;

export function castLabel(method: MethodId): string {
  if (method === "trolling") return "Let the lines out";
  if (method === "boat" || method === "ice") return "Let the bait down";
  return "Cast";
}

/** What each pace means, in a line, where it is chosen. */
export const PACE_WORDS: Record<Pace, string> = {
  quick: "Bites come in seconds.",
  unhurried: "Waits of a few minutes.",
  patient: "Tens of minutes to hours. Leave the rods out and come back.",
};

/** At a long pace, a still bait waits on its own: said once, after what is happening. */
const LEAVE_IT = " This can take a while: you can leave it and come back.";

export function waitingWords(round: Round, place: Place): string {
  const where = place.spots[round.cast]?.name ?? "Out";
  const sign = round.clock >= round.trembleAt && round.setup.pools[round.cast]!.length > 0;
  const leave = onWallClock(round) && !sign ? LEAVE_IT : "";
  switch (rulesOf(round).signal) {
    case "float":
      return `${where}: ${sign ? "the float trembles. Wait for it to go under." : `the float is out. Wait for it to go under.${leave}`}`;
    case "tip":
      return `${where}: ${sign ? "the rod tip knocks. Wait for it to pull round." : `the bait is down. Watch the rod tip.${leave}`}`;
    case "rise":
      return `${where}: ${sign ? "a swirl by the fly. Be ready." : "the fly is drifting. Strike when a fish rises."}`;
    case "take":
      return `${where}: wind the lure in at a steady pace, by holding and letting go, or press for a steady wind. Pace: ${paceWord(round.pace).toLowerCase()}. ${Math.max(0, Math.round(round.lureMetres))} m out.`;
    case "bend":
      return `${where}: ${sign ? "a rod tip nods behind the boat. Be ready." : `the lures are out behind the boat. Wait for a rod to bend over.${leave}`}`;
  }
}

export function biteWords(round: Round): string {
  // At a long pace, a fish on a still bait waits a forgiving while: no hurry.
  if (onWallClock(round)) {
    switch (rulesOf(round).signal) {
      case "float":
        return "The float has gone under: a fish is on. Strike when you are ready.";
      case "bend":
        return "A rod has bent over: a fish is on. Take it when you are ready.";
      default:
        return "The tip has pulled round: a fish is on. Strike when you are ready.";
    }
  }
  switch (rulesOf(round).signal) {
    case "float":
      return "It's under! Strike now.";
    case "tip":
      return "The tip pulls round! Strike now.";
    case "rise":
      return "A fish rises! Strike now.";
    case "take":
      return "A fish hits the lure! Strike now.";
    case "bend":
      return "A rod bends over! Take it now.";
  }
}

export function fightWords(round: Round): string {
  const fish = round.fish;
  if (!fish) return "Fish on.";
  if (fish.tension >= TENSION.warn) return "Near breaking: let go!";
  if (fish.running > 0) return "It's running: ease off.";
  if (fish.slackFor >= TENSION.slackWarnMs) return "The line is slack: hold to reel.";
  if (fish.stamina < 0.3) return "It's tiring: reel it in.";
  return "Fish on! Hold to reel; let go near breaking.";
}

export function lostWords(why: LostWhy, nothing: Nothing | null): string {
  switch (why) {
    case "early":
      return "Too soon: nothing had taken the bait.";
    case "late":
      return "Too late: the fish let go.";
    case "snapped":
      return "The line broke. Let go sooner when it is near breaking, or try a stronger line.";
    case "slack":
      return "The line went slack and the fish shook free. Keep the line tight.";
    case "spooled":
      return "The fish ran off all the line on the reel. Reel in between its runs, or use gear that holds more line.";
    case "paused":
      return "Paused at a bite: the fish did not wait.";
    case "hook":
      return "The hook pulled free: it was too small for this fish.";
    case "heap":
      return "The line landed in a heap. Cast again, letting go in the marked band.";
    case "drifted":
      return "The fly drifted past with nothing. Cast again.";
    case "retrieved":
      return "The lure is back with nothing. Cast again, and wind at a steady pace.";
    case "nothing":
      return nothing ? `Nothing took the bait. ${NOTHING_WORDS[nothing]}` : "Nothing took the bait this time. Cast again.";
    case "missed":
      return "A fish took the bait while you were away, waited a while, and went off with it. No matter: bait up and cast again.";
    case "busy":
      return "A bite came while you were playing a fish, and let go. It happens; cast again when you are ready.";
  }
}

export interface Landed {
  bite: Bite;
  first: boolean;
  best: boolean;
  /** How many kinds are in the log now, and in all. */
  kinds: number;
  of: number;
}

export function landedWords(landed: Landed, species: Species | undefined): string {
  const name = species?.name ?? "fish";
  const size = sizeWords(landed.bite);
  const more = landed.first
    ? ` A new kind for your log: ${landed.kinds} of ${landed.of}.`
    : landed.best
      ? " Your best of its kind yet."
      : "";
  const back =
    species && isThreatened(species.status)
      ? ` It is ${STATUS_NAMES[species.status!].toLowerCase()}, so it went straight back.`
      : " It goes back in the water.";
  return `Landed: ${name}${size ? `, ${size}` : ""}.${more}${back}`;
}

/** Where and how a fish is found, in a line, for a kind not yet caught. */
export function hintWords(species: Species): string {
  const habitats = listWords(species.habitats.slice(0, 3).map((habitat) => HABITAT_NAMES[habitat]));
  const regions = listWords(species.regions.slice(0, 3).map((region) => REGION_NAMES[region]));
  const how = species.methods.filter((method): method is MethodId => method in METHOD_NAMES).slice(0, 2);
  const methods = how.length > 0 ? `; ${listWords(how.map((method) => METHOD_NAMES[method].toLowerCase()))}` : "";
  const baits = species.baits.length > 0 ? `, with ${listWords(species.baits.slice(0, 2))}` : "";
  return `${habitats.charAt(0).toUpperCase()}${habitats.slice(1)} in ${regions}${methods}${baits}.`;
}

/** A rod's state in a word or two, for its button: "Waiting", "A knock", "Fish on". */
export function rodStateWords(round: Round): string {
  switch (round.phase) {
    case "ready":
      return "Not cast";
    case "charging":
      return "Casting";
    case "waiting":
      return round.clock >= round.trembleAt && round.setup.pools[round.cast]!.length > 0 && !rulesOf(round).retrieve
        ? rulesOf(round).signal === "float"
          ? "A tremble"
          : "A knock"
        : rulesOf(round).retrieve
          ? "Lure out"
          : "Waiting";
    case "bite":
      return onWallClock(round) ? "Fish on" : "A bite!";
    case "playing":
      return "Playing";
    case "landed":
      return "Landed";
    case "lost":
      return round.lost === "missed" || round.lost === "busy" ? "Bait gone" : "Nothing";
  }
}

export function methodName(data: FishData | null, method: string): string {
  return METHOD_NAMES[method as MethodId] ?? data?.methods.get(method)?.name ?? method;
}
