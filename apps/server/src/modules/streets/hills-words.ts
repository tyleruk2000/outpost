/**
 * What a walk's or a ride's time allows for, and whether hills are in the streets built: the sentences the
 * streets service puts beside a route and on Offline maps.
 */
import type { StreetsRouteHills, StreetsTileset } from "@outpost/shared";
import { VALHALLA_TIMES_HILLS } from "./client.ts";
import { OLD_FOR_HILLS } from "./tiles.ts";

/**
 * What the time of a walk or a ride allows for. With terrain, hills are counted (hills.ts); without, it says so plainly.
 */
export function hillsWarning(mode: "walk" | "cycle", hills: StreetsRouteHills | null, terrainInstalled: boolean): string {
  const pace = mode === "walk" ? "a steady walking pace" : "a steady cycling pace";
  if (!hills)
    return terrainInstalled
      ? `No terrain is installed along this route, so hills aren't counted: the time is at ${pace} on the flat, with no stops.`
      : `No terrain on this Outpost, so hills aren't counted: the time is at ${pace} on the flat, with no stops.`;
  const how =
    mode === "walk"
      ? "The time counts the hills over the installed terrain (Tobler's hiking function), but no stops or rests."
      : "The time counts the hills over the installed terrain, but no stops.";
  return hills.coverage === "partial" ? `${how} Terrain runs out along part of the way; there it is timed as on the flat.` : how;
}

/**
 * The same, as a ride's time is said where the streets were built with heights and the streets service's own time
 * counts the hills; then how the way itself was chosen: with the hills in mind (streets built with heights), or as
 * on the flat although terrain is installed along it (built before the terrain was added: building again adds them).
 */
export function hillsWarnings(
  mode: "walk" | "cycle",
  hills: StreetsRouteHills | null,
  terrainInstalled: boolean,
  builtWithHills: boolean,
): string[] {
  const servicesTime = builtWithHills && VALHALLA_TIMES_HILLS[mode];
  const time = servicesTime
    ? `The time counts the hills, from the heights walking and cycling were built with, but no stops${mode === "walk" ? " or rests" : ""}.`
    : hillsWarning(mode, hills, terrainInstalled);
  if (builtWithHills) return [time, "The way was chosen with the hills in mind: a gentler way is taken where it costs little."];
  if (hills)
    return [
      time,
      "The way itself was chosen as if the ground were flat: hills are not in the walking and cycling built here. Build it again on Offline maps to have them.",
    ];
  return [time];
}

/** Whether hills are in the streets in use, and what to do where they are not: one sentence for Offline maps. */
export function hillsBuildNote(tileset: StreetsTileset, terrainNow: boolean, oldService = false): string {
  if (tileset.hills) {
    const from = tileset.hills.terrain.length === 1 ? `“${tileset.hills.terrain[0]}”` : "the installed hills and heights";
    return `Hills are in this build: walks and rides prefer gentler ways, from the heights of ${from} when it was built.`;
  }
  const flat = "Hills are not in this build: walks and rides are chosen as if the ground were flat.";
  if (terrainNow && oldService)
    return `${flat} Hills and heights are installed now, but ${OLD_FOR_HILLS}, then build walking and cycling again, to have them.`;
  return terrainNow
    ? `${flat} Hills and heights are installed now: build walking and cycling again to have them.`
    : `${flat} Add hills and heights for the place, then build walking and cycling again, to have them.`;
}
