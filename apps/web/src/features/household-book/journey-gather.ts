/**
 * The offline map under each journey of the household book, drawn on this device before
 * the book is made: the light basemap from the regions installed, by the same off-screen
 * map as the page of home and the meeting points and the repeaters' maps
 * (household-papers/binder-map.ts). A journey no installed region covers gets no map, and
 * the book says so on its page. Nothing is asked of the internet.
 */
import type { Bbox, BookAnswers, BookFacts, InstalledRegion, MapSources } from "@outpost/shared";
import { creditsFor } from "@/features/maps/map-footer";
import { type Coverage, mapCoverage } from "@/features/maps/print/coverage";
import { printedCredits } from "@/features/maps/print/credits";
import { GET_A_MAP } from "@/features/nuclear/print-figures";
import type { DrawMap } from "@/features/nuclear/print-maps";
import { type BookJourneyMap, JOURNEY_MAPS_MOST, type JourneyRoute, journeyMapFrame, journeyMapMostHeight } from "./journey-map";

/** Why a journey has no map, by the journey's place; said on its page. */
export type JourneyMapsMissing = Record<string, string>;

export const NO_MAP_INSTALLED = `No offline map is installed on this Outpost, so there is no map under this journey. ${GET_A_MAP.replace("the PDF", "the book")}`;
export const NO_MAP_HERE = `No offline map region installed on this Outpost covers this journey, so there is no map under it. ${GET_A_MAP.replace("the PDF", "the book")}`;
export const NO_MAP_DRAWN = "This device could not draw the offline map under this journey. Made on a computer, the book may have it.";
export const NO_MAP_TOO_MANY = `Only the first ${JOURNEY_MAPS_MOST} journeys are given a map.`;

/** Each journey as the book draws it: from home, with the fit pace's night stops, and the most its map may be high. */
export function journeyRoutes(
  answers: Pick<BookAnswers, "paper" | "vehicles">,
  facts: Pick<BookFacts, "home" | "journeys">,
): Array<{ route: JourneyRoute; mostHeight: number }> {
  const home = facts.home;
  if (!home) return [];
  return facts.journeys.map((journey, index) => {
    const stops = journey.walks.find((walk) => walk.pace === "standard")?.stops ?? [];
    return {
      route: { home, journey, stops },
      mostHeight: journeyMapMostHeight({
        paper: answers.paper,
        first: index === 0,
        nights: stops.length,
        vehicles: answers.vehicles.length,
        routed: (journey.route ?? null) !== null,
      }),
    };
  });
}

/** The offline map under each journey, at the frame the book draws it in, and why any has none. */
export async function gatherJourneyMaps(
  routes: ReadonlyArray<{ route: JourneyRoute; mostHeight: number }>,
  input: { sources: MapSources | undefined; regions: InstalledRegion[]; cacheKey: string; origin: string },
  measure: number,
  /** Draws the offline map; MapLibre on this device unless a test gives its own. */
  draw?: DrawMap,
): Promise<{ maps: Record<string, BookJourneyMap>; missing: JourneyMapsMissing }> {
  const maps: Record<string, BookJourneyMap> = {};
  const missing: JourneyMapsMissing = {};
  const hasTiles = input.sources?.hasTiles ?? false;
  if (!hasTiles) {
    for (const { route } of routes) missing[route.journey.destinationId] = NO_MAP_INSTALLED;
    return { maps, missing };
  }
  const { drawWithMapLibre, placesStyle } = await import("@/features/household-papers/binder-map");
  const attributions = input.sources?.attributions ?? [];
  const credits = printedCredits(creditsFor(attributions, { hasTiles, terrain: false }), attributions);
  for (const [index, { route, mostHeight }] of routes.entries()) {
    const key = route.journey.destinationId;
    if (index >= JOURNEY_MAPS_MOST) {
      missing[key] = NO_MAP_TOO_MANY;
      continue;
    }
    const { bbox, size, frame } = journeyMapFrame(route, measure, mostHeight);
    const covered = coverageOf(bbox, input.regions, frame.zoom);
    if (covered.none > 0.995) {
      missing[key] = NO_MAP_HERE;
      continue;
    }
    try {
      const drawn = await (draw ?? drawWithMapLibre)(placesStyle(input), frame, size.pixels);
      const scale = size.width / size.pixels.width;
      const pictures = new Map<string, string>();
      const pieces = drawn.pieces.map((piece, at) => {
        const id = `journey-${index + 1}-${at + 1}`;
        pictures.set(id, `data:image/jpeg;base64,${base64Of(piece.jpeg)}`);
        return { id, x: piece.x * scale, y: piece.y * scale, width: piece.width * scale, height: piece.height * scale };
      });
      maps[key] = {
        pieces,
        pictures,
        credits,
        uncovered: coverageWords(covered),
      };
    } catch {
      missing[key] = NO_MAP_DRAWN;
    }
  }
  return { maps, missing };
}

/** How much of a picture the installed regions cover; a picture across the 180° meridian is measured on both sides of it. */
function coverageOf(bbox: Bbox, regions: InstalledRegion[], zoom: number): Coverage {
  const here = mapCoverage(bbox, regions, zoom);
  if (bbox[0] >= -180 && bbox[2] <= 180) return here;
  const turn = bbox[2] > 180 ? -360 : 360;
  const there = mapCoverage([bbox[0] + turn, bbox[1], bbox[2] + turn, bbox[3]], regions, zoom);
  const full = Math.min(1, here.full + there.full);
  const coarser = Math.min(1 - full, here.coarser + there.coarser);
  const zooms = [here.coarserZoom, there.coarserZoom].filter((each): each is number => each !== null);
  return {
    neededZoom: here.neededZoom,
    full,
    coarser,
    none: Math.max(0, 1 - full - coarser),
    coarserZoom: zooms.length > 0 ? Math.max(...zooms) : null,
  };
}

/** What the picture lacks, as sentences: a part with no offline map, a part kept in less detail than the map's scale needs. */
function coverageWords(covered: Coverage): string | null {
  const share = (fraction: number) => (fraction > 0.995 ? "All" : `About ${Math.max(1, Math.round(fraction * 100))}%`);
  const words: string[] = [];
  if (covered.none >= 0.02)
    words.push(`${share(covered.none)} of this map's area has no offline map installed and shows only coastlines and borders.`);
  if (covered.coarser >= 0.02)
    words.push(
      `${share(covered.coarser)} of ${words.length > 0 ? "it" : "this map's area"} is drawn from a region kept in less detail than this scale needs (to zoom ${covered.coarserZoom}), so with fewer roads and names.`,
    );
  return words.length > 0 ? words.join(" ") : null;
}

function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
