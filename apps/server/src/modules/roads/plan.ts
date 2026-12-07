/**
 * Planning a road route: join each point to the network, find the quickest path from
 * each to the next with the crossing asked for, and write the directions. Works from
 * the graph in memory alone.
 */
import type {
  RoadCrossingOnRoute,
  RoadDataCredit,
  RoadDistanceUnit,
  RoadLeg,
  RoadMissingCountry,
  RoadRouteProblem,
  RoadRouteRequest,
  RoadRouteResult,
  RoadSnappedPoint,
} from "@outpost/shared";
import { roadDistanceText, countryAt as smallestBoxAt } from "@outpost/shared";
import { AppError } from "../../core/errors.ts";
import { COUNTRIES, countryOf } from "../layers/countries.ts";
import { OSM_CREDIT } from "../maps/route-finder/sources.ts";
import { simplifyIndices } from "./build.ts";
import { countryOfPoint, inNorthernIreland } from "./countries.ts";
import { type CountryAt, countriesInOrder, missingCountry, samplesAlong } from "./coverage.ts";
import { buildDirections, type CountryLookup } from "./directions.ts";
import { edgeShape, type Graph, type GraphNetwork } from "./graph.ts";
import { chooseJoins, crossingFilter, quickestPath, SNAP_WITHIN_M, type SnapCandidate, type Step, snapCandidates } from "./route.ts";

/** A join further than this from the point asked is said in the warnings. */
const FAR_JOIN_M = 5_000;
/** Data older than this is said to be old. */
const OLD_DATA_MS = 365 * 86_400_000;
const GEOMETRY_TOLERANCE_M = 25;

export interface PlanPoint {
  lat: number;
  lon: number;
  name: string | null;
}

/**
 * A point's name as given, unless it is only a word for its role ("via", "Via 1", "start") or
 * its position ("Point at 51.7520, -1.2577", as a point pressed on the map is called): then
 * none, so its place is named instead. Used for main-road and street routes alike.
 */
export function ownName(name: string | null | undefined): string | null {
  const text = name?.trim() ?? "";
  if (!text || /^(via|via point|point|start|end|from|to|stop)( ?\d+)?$/i.test(text)) return null;
  return /^point at -?\d/i.test(text) ? null : text;
}

/** Which country a point is in: by Natural Earth's outlines, else the network's own country, else the smallest box that holds it. */
export const countryLookup: CountryLookup = (lat, lon, hint) => countryOfPoint(lat, lon) ?? hint ?? smallestBoxAt({ lat, lon }, COUNTRIES);

const countryName = (code: string | null) => (code ? (countryOf(code)?.name ?? code) : null);

/**
 * A point as a sentence names it: by its own name; else by its role and where it is. A point
 * pressed on the map has no name of its own (see `ownName`), and "the end" alone does not say
 * which point is meant on a route with several, so its place is given too: the main road it
 * joined, when the sentence is about the route past the join, which a person reads on the map;
 * else its coordinates, as the map showed them when it was pressed.
 */
function pointWords(point: PlanPoint, index: number, count: number, road?: string | null): string {
  if (point.name) return `“${point.name}”`;
  const role = index === 0 ? "the start" : index === count - 1 ? "the end" : `via point ${index}`;
  if (road) return `${role} (on ${/^[A-Z]+\d/.test(road) ? "the " : ""}${road})`;
  return `${role} (${point.lat.toFixed(4)}, ${point.lon.toFixed(4)})`;
}

/** The first road of a node, by its number ("A40") else its name: the road a point joined. */
function roadAt(graph: Graph, node: number): string | null {
  for (let i = graph.offsets[node]!; i < graph.offsets[node + 1]!; i += 1) {
    const edge = graph.adjacency[i]! >>> 1;
    const road = (graph.strings[graph.ref[edge]!] ?? "").split(";")[0] || graph.strings[graph.name[edge]!] || null;
    if (road) return road;
  }
  return null;
}

const capitalised = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

const listWords = (words: string[]) => (words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

export function roadCredit(networks: GraphNetwork[]): RoadDataCredit {
  const dates = [...new Set(networks.map((n) => n.dataDate).filter((d): d is string => Boolean(d)))].sort();
  const when = dates.length === 0 ? "" : dates.length === 1 ? ` as of ${dates[0]}` : ` as of ${dates[0]} to ${dates.at(-1)}`;
  return {
    attribution: OSM_CREDIT.attribution,
    license: OSM_CREDIT.license,
    licenseUrl: OSM_CREDIT.licenseUrl,
    url: OSM_CREDIT.url,
    line: `Road data ${OSM_CREDIT.attribution}, ${OSM_CREDIT.license}${when}, from Geofabrik's extracts: ${OSM_CREDIT.url}`,
  };
}

export function planRoute(
  graph: Graph,
  points: PlanPoint[],
  options: {
    crossing: string;
    units: RoadDistanceUnit;
    request: RoadRouteRequest;
    now?: number;
    /** Geofabrik's id for a whole country, where its list is kept: given with a missing country. */
    regionOf?: (code: string) => string | null;
    /** Which country's roads a point needs (coverage.ts `countryAmong`); the outlines alone when not given. */
    countryAt?: CountryAt;
    /** Whether a country's whole roads are kept (Geofabrik's region for all of it): then none are asked for. */
    wholeCountry?: (code: string) => boolean;
  },
): RoadRouteResult {
  const { crossing, units } = options;
  const regionOf = options.regionOf ?? (() => null);
  const warnings: string[] = [];
  const installed = new Set(graph.networks.map((n) => n.country).filter((c): c is string => Boolean(c)));
  // The countries the route needs and has no roads for: the points' own and those the straight lines between them cross.
  const missingAlong = (): RoadMissingCountry[] =>
    countriesInOrder(samplesAlong(points, options.countryAt).samples)
      .filter((code) => !installed.has(code))
      .map((code) => missingCountry(code, regionOf));
  const refuse = (message: string, problem: RoadRouteProblem): never => {
    throw new AppError("bad_request", message, problem as unknown as Record<string, unknown>);
  };
  const addWords = (missing: RoadMissingCountry[]) => {
    const names = listWords(missing.map((m) => m.name));
    return `${names} ${missing.length === 1 ? "has" : "have"} no roads yet. Add roads for ${names}, then plan again.`;
  };

  if (graph.nodeCount === 0) {
    const missing = missingAlong();
    refuse(
      missing.length > 0
        ? addWords(missing)
        : "No roads for routes are kept on this device yet. Add roads for the countries the route runs through.",
      { missing, far: [], reason: "empty" },
    );
  }

  // Join each point.
  // A point in Northern Ireland never joins a road in Great Britain: the sea is between (Donaghadee is 35 km from Portpatrick).
  const onBritain = (node: number) =>
    countryLookup(graph.lat[node]!, graph.lon[node]!, null) === "GB" && !inNorthernIreland(graph.lat[node]!, graph.lon[node]!);
  const candidates: SnapCandidate[][] = points.map((point) => {
    const near = snapCandidates(graph, point.lat, point.lon);
    return inNorthernIreland(point.lat, point.lon) ? near.filter((c) => !onBritain(c.node)) : near;
  });
  const lost = points.map((point, index) => ({ point, index })).filter(({ index }) => candidates[index]!.length === 0);
  if (lost.length > 0) {
    const missing = missingAlong();
    const far: RoadRouteProblem["far"] = [];
    const sentences: string[] = [];
    for (const { point, index } of lost) {
      const code = countryLookup(point.lat, point.lon, null);
      if (code && !installed.has(code)) continue;
      const where = pointWords(point, index, points.length);
      if (code === "GB" && inNorthernIreland(point.lat, point.lon)) {
        // Northern Ireland's roads come with the whole United Kingdom's (Geofabrik's), not Great Britain's.
        far.push({ index, name: point.name, country: missingCountry("GB", regionOf), distanceM: SNAP_WITHIN_M });
        sentences.push(
          `${capitalised(where)} is in Northern Ireland, and Northern Ireland's roads are not held: those kept are Great Britain's. Add roads for all of the United Kingdom, which hold Northern Ireland's.`,
        );
        continue;
      }
      // All of the country's roads kept already: the point is simply far from them, and nothing is to be added.
      const whole = code !== null && (options.wholeCountry?.(code) ?? false);
      const parts = whole ? [] : graph.networks.filter((n) => n.country === code).map((n) => n.name);
      far.push({ index, name: point.name, country: code && !whole ? missingCountry(code, regionOf) : null, distanceM: SNAP_WITHIN_M });
      const kept = parts.length > 0 ? `: only ${listWords(parts)} ${parts.length === 1 ? "is" : "are"} kept` : "";
      const next =
        code && !whole
          ? ` Add roads for all of ${countryName(code)}, or choose a point nearer a main road.`
          : " Choose a point nearer a main road.";
      sentences.push(
        `${capitalised(where)} is more than ${roadDistanceText(SNAP_WITHIN_M, units)} from any main road kept${code ? ` for ${countryName(code)}` : ""}${kept}.${next}`,
      );
    }
    refuse([...(missing.length > 0 ? [addWords(missing)] : []), ...sentences].join(" "), { missing, far, reason: "point" });
  }
  const found = chooseJoins(graph, candidates);
  if (!found) {
    const missing = missingAlong();
    return refuse(
      missing.length > 0
        ? `The roads kept do not join these points. ${addWords(missing)}`
        : "The roads kept do not join these points: a country or region between them is missing, or a sea crossing reaches only one side.",
      { missing, far: [], reason: "between" },
    );
  }
  const joins = found;

  // The quickest path from each point to the next.
  const allowed = crossingFilter(graph, crossing);
  const segments: Array<{ steps: Step[] }> = [];
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = joins[i]!.node;
    const b = joins[i + 1]!.node;
    if (a === b) {
      segments.push({ steps: [] });
      continue;
    }
    const found = quickestPath(graph, a, b, allowed);
    if (!found) {
      const anyWay = crossing !== "any" ? quickestPath(graph, a, b, () => true) : null;
      if (anyWay) {
        const chosen =
          crossing === "eurotunnel"
            ? "the Channel Tunnel shuttle"
            : (graph.crossings.find((c) => c.id === crossing)?.name ?? "the crossing chosen");
        throw new AppError(
          "bad_request",
          `There is no way by ${chosen} with the networks installed: it does not reach both sides. Choose another crossing or let Outpost choose.`,
        );
      }
      // Both points have joined a road by now: an unnamed one is told by that road, which the map shows.
      const words = `${pointWords(points[i]!, i, points.length, roadAt(graph, a))} and ${pointWords(points[i + 1]!, i + 1, points.length, roadAt(graph, b))}`;
      throw new AppError(
        "bad_request",
        `No road route joins ${words} with the networks installed (one-way roads or a missing piece between them).`,
      );
    }
    segments.push({ steps: found.steps });
  }

  // Where each point joined.
  const snapped: RoadSnappedPoint[] = points.map((point, index) => {
    const join = joins[index]!;
    const node = join.node;
    const road = roadAt(graph, node);
    const country = countryLookup(graph.lat[node]!, graph.lon[node]!, graph.networks[graph.nodeNetwork[node]!]?.country ?? null);
    if (join.distanceM > FAR_JOIN_M)
      warnings.push(
        `${capitalised(pointWords(point, index, points.length))} is ${roadDistanceText(join.distanceM, units)} in a straight line from the nearest main road the networks hold; the directions ${index === 0 ? "start" : "pass"} there.`,
      );
    return {
      input: { lat: point.lat, lon: point.lon, name: point.name },
      lat: graph.lat[node]!,
      lon: graph.lon[node]!,
      distanceM: Math.round(join.distanceM),
      road,
      country,
    };
  });

  const legs: RoadLeg[] = buildDirections({
    graph,
    segments,
    viaNames: points.slice(1, -1).map((p) => p.name),
    targetNames: points.slice(1).map((p) => p.name),
    units,
    country: countryLookup,
    snapDistances: joins.map((j) => Math.round(j!.distanceM)),
  });

  // Geometry: each segment as one simplified line.
  const coordinates: Array<Array<[number, number]>> = [];
  for (const segment of segments) {
    const line: Array<[number, number]> = [];
    for (const step of segment.steps) {
      const shape = edgeShape(graph, step.edge, step.backward);
      line.push(...(line.length > 0 ? shape.slice(1) : shape));
    }
    if (line.length < 2) continue;
    const flat: number[] = [];
    for (const [lon, lat] of line) flat.push(Math.round(lat * 1e7), Math.round(lon * 1e7));
    const keep = simplifyIndices(flat, GEOMETRY_TOLERANCE_M);
    coordinates.push(keep.map((i) => [Math.round(line[i]![0] * 1e5) / 1e5, Math.round(line[i]![1] * 1e5) / 1e5]));
  }

  const crossings: RoadCrossingOnRoute[] = legs.filter((leg) => leg.crossing).map((leg) => leg.crossing!);
  if (crossing !== "any") {
    const chosenKey = crossing === "eurotunnel" ? "eurotunnel" : graph.crossings.find((c) => c.id === crossing)?.key;
    const used = crossings.some(
      (c) => (c.kind === "shuttle" ? "eurotunnel" : graph.crossings.find((g) => g.id === c.id)?.key) === chosenKey,
    );
    if (!used) warnings.push("The route does not use the crossing chosen: it needs no sea crossing, or none of its way is by that one.");
  }
  if (crossings.length > 0)
    warnings.push("Crossings are booked and timetabled: book ahead, and allow for check-in and waiting, which the time does not include.");
  const now = options.now ?? Date.now();
  for (const network of graph.networks) {
    if (network.dataDate && now - Date.parse(network.dataDate) > OLD_DATA_MS)
      warnings.push(
        `The road data for ${network.name} is from ${network.dataDate}: roads may have changed since. Update it in Offline maps.`,
      );
  }

  const countries: string[] = [];
  for (const leg of legs) for (const c of leg.countries) if (!countries.includes(c)) countries.push(c);
  const used = new Set<number>();
  for (const segment of segments) for (const step of segment.steps) if (graph.network[step.edge]! >= 0) used.add(graph.network[step.edge]!);
  return {
    legs,
    summary: {
      distanceM: legs.reduce((sum, leg) => sum + leg.distanceM, 0),
      durationS: legs.reduce((sum, leg) => sum + leg.durationS, 0),
      countries,
      crossings,
    },
    geometry: { type: "MultiLineString", coordinates },
    snapped,
    warnings,
    credit: roadCredit(graph.networks),
    request: options.request,
    plannedAt: now,
    networks: [...used]
      .sort((a, b) => a - b)
      .map((s) => ({ id: graph.networks[s]!.id, name: graph.networks[s]!.name, dataDate: graph.networks[s]!.dataDate })),
  };
}
