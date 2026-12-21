/**
 * Short lessons drawn from the game itself: why fish would hold at a spot, from its depth, weed
 * and current and from what the rules make likely there; and when a fish is most likely taken, in
 * the game, stating only what the rules do. General knowledge, kept to the plain and well known;
 * nothing specific to a species that is not in the data.
 */
import { listWords } from "@outpost/shared";
import type { FishData, Species } from "./data";
import { REGION_NAMES } from "./data";
import { PACE } from "./engine";
import type { Place, PlaceSpot } from "./place";
import { type PoolEntry, usualGrams } from "./tackle";

/** Why fish would be at a spot, from what it is like: the first that fits of weed, current and depth. */
export function spotReason(spot: PlaceSpot, kind: Place["kind"]): string {
  if (spot.weed === "thick") return "Thick weed gives small fish shelter and food, and the fish that hunt them wait along its edge.";
  if (spot.current === "strong")
    return "The current brings food past: fish lie in the slacker water beside it, behind rocks or in the deeper run, and dart out to feed.";
  if (kind === "ice")
    return spot.depthM >= 8
      ? "In winter many fish gather in deeper water, where it stays a little warmer under the ice."
      : "Weed and shallows hold food even under ice, and some fish feed there through the winter.";
  if (spot.depthM >= 8) return "Deep water stays cooler in summer and steadier in winter, and bigger fish often hold there.";
  if (spot.weed === "some") return "Patches of weed hold insects and small fish, and give cover close to open water.";
  if (spot.current === "gentle") return "A gentle flow carries food along without tiring the fish, so they can sit and wait for it.";
  return spot.depthM < 2
    ? "Shallow water warms first and holds food, but fish there are easily startled."
    : "Open water at middle depth: fish move through it, often following food.";
}

/**
 * What the rules make likely at a spot with the tackle chosen: the fish that bite most often, by name,
 * and how many that take the bait are out of their depth here and so bite rarely.
 */
export function spotLikely(data: FishData, spot: PlaceSpot, pool: readonly PoolEntry[]): string {
  if (pool.length === 0) return "";
  const top = [...pool]
    .sort((a, b) => b.chance - a.chance)
    .slice(0, 2)
    .map((entry) => data.byId.get(entry.id)?.name)
    .filter((name): name is string => !!name);
  const outOfDepth = pool.filter((entry) => {
    const depth = data.byId.get(entry.id)?.depthM;
    return depth && (spot.depthM > depth.max || (depth.min !== null && spot.depthM < depth.min));
  }).length;
  const likely = top.length > 0 ? `With this tackle, the likeliest here: ${listWords(top)}.` : "";
  const depth =
    outOfDepth > 0
      ? ` ${outOfDepth === 1 ? "One fish" : `${outOfDepth} fish`} that take this bait ${outOfDepth === 1 ? "lives" : "live"} at other depths, so ${outOfDepth === 1 ? "bites" : "bite"} rarely here.`
      : "";
  return `${likely}${depth}`;
}

/** Where a pool is known, the share of bites a species gets in it: for tests and words. */
export const shareOf = (pool: readonly PoolEntry[], id: string): number => {
  const total = pool.reduce((sum, entry) => sum + entry.chance, 0);
  return total > 0 ? (pool.find((entry) => entry.id === id)?.chance ?? 0) / total : 0;
};

/** A big fish, for the game's sums: it bites less often than small ones and keeps you waiting longer at a long pace. */
const BIG_G = 5000;

/**
 * When a fish is most likely taken in this game, in a few lines, each stating only what the rules do: the
 * time of day (the same for every fish), its depth where the data gives one, its native waters, and its size.
 * There are no seasons in the game, so none is said.
 */
export function whenWords(species: Species): string[] {
  const lines = [
    `As for every fish in the game, bites come a little sooner at dawn and dusk. At the Unhurried and Patient paces the waits are shortest then (about ${Math.round(PACE.period.dawn * 100)}% of the usual) and longest at night.`,
  ];
  if (species.depthM) {
    const range =
      species.depthM.min !== null ? `${species.depthM.min} and ${species.depthM.max} m` : `the surface and ${species.depthM.max} m`;
    lines.push(`It bites most at spots between ${range} deep, the depth its sources give; at other depths it bites rarely.`);
  }
  const introduced = species.regions.filter((region) => !species.native.includes(region));
  if (introduced.length > 0)
    lines.push(
      `Where people brought it (${listWords(introduced.map((region) => REGION_NAMES[region]))}), it bites less often than in its native waters.`,
    );
  if (usualGrams(species) >= BIG_G)
    lines.push("A big fish: it bites less often than smaller ones, and at a long pace keeps you waiting longer.");
  return lines;
}
