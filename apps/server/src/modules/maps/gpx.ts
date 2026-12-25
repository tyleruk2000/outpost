/**
 * GPX in and out.
 *
 * Reading: a GPX file is XML from who knows where, so it is checked before it is read
 * (its size, no DOCTYPE, no entity declarations) and then read in one pass into
 * GeoJSON, which is what the map draws and what is stored. The reading itself is in
 * `gpx-reader.ts`, on top of the small XML reader in `gpx-xml.ts`; nothing here builds
 * a tree of the file. Writing: GPX 1.1 built by hand from that GeoJSON, with every
 * piece of text escaped.
 */
import { Worker } from "node:worker_threads";
import type { Bbox, MarkerColor, MarkerIcon, RouteElevation, TrackSource } from "@outpost/shared";
import { ASCENT_THRESHOLD_METERS, escapeXml, haversineMeters } from "@outpost/shared";
import type { Feature, FeatureCollection, LineString, MultiLineString, Point, Position } from "geojson";
import { AppError, badRequest, conflict } from "../../core/errors.ts";
import { workerUrl } from "../../core/paths.ts";
import { readGpx } from "./gpx-reader.ts";
import type { ParsedMapFile } from "./map-file-limits.ts";
import { OUTPOST_NS } from "./map-marks.ts";

export const MAX_GPX_BYTES = 20_000_000;

export type TrackFeature = Feature<LineString | MultiLineString | Point, TrackProperties>;
/**
 * A stored track. `source` is there for a route found in a route source (see
 * `route-finder/`): where it came from and the credit it must keep.
 */
export type TrackCollection = FeatureCollection<LineString | MultiLineString | Point, TrackProperties> & { source?: TrackSource };

export interface TrackProperties {
  name?: string;
  desc?: string;
  /** "trk" or "rte" for lines; absent for waypoints. */
  _gpxType?: "trk" | "rte";
  /** Waypoint or track timestamp, ISO 8601. */
  time?: string;
  sym?: string;
  /** Per-point timestamps: one array per line, or one per segment for multi-segment tracks. */
  coordinateProperties?: { times?: Array<string | null> | Array<Array<string | null>> };
  /**
   * Set on a closed line that was a polygon's ring in a KML or GeoJSON file. It is drawn
   * like any line, and left out of the route's distance and climb.
   */
  _outline?: true;
  /** Set on a line that was drawn on the map rather than imported. See `drawn-route.ts`. */
  _drawn?: true;
  /** Set on a line that was recorded on the map as its maker walked it, rather than imported from a file. */
  _recorded?: true;
  /** For a drawn line: whether its heights could be read from installed terrain. */
  _elevation?: RouteElevation;
  /** For a drawn line: the line sampled between its points, with heights. Never exported. */
  _profile?: Position[];
  /** Set only while a file is written: where the line's points came from (`<src>`) and a page about it (`<link>`). */
  src?: string;
  link?: GpxLink;
  /**
   * Set only while a file Outpost wrote is written or read (`OUTPOST_NS`): which of the file's routes a line or a
   * waypoint is part of, counted from 0. Never stored.
   */
  _route?: number;
  /** Set only while a file Outpost wrote is read: a point that was a saved place, with what it was saved with. Never stored. */
  _place?: PlaceMark;
}

/**
 * What a saved place holds beyond a waypoint's name, description and symbol, written into a file Outpost makes so that
 * reading the file back gives the same place (outpost-b77z).
 */
export interface PlaceMark {
  color?: MarkerColor;
  icon?: MarkerIcon;
  favorite?: boolean;
}

/** A route as a file Outpost writes names it, apart from its lines and waypoints. */
export interface RouteMark {
  name: string;
  description?: string;
  color?: MarkerColor;
}

export interface GpxLink {
  href: string;
  text: string;
}

export interface TrackStats {
  distanceMeters: number;
  ascentMeters: number | null;
  pointCount: number;
  bounds: Bbox | null;
}

export interface ParsedGpx {
  collection: TrackCollection;
  /** The file's own name for itself, from its metadata or its first track. */
  name: string | null;
  description: string | null;
  lines: number;
  waypoints: number;
  /**
   * The routes the file holds, when it says (a KML file's folders, or a file Outpost wrote): each with its lines,
   * outlines and, for a file Outpost wrote, its waypoints. `collection` still holds them all, and the places.
   */
  routes?: Array<RouteMark & { features: TrackFeature[] }>;
  /** A file Outpost wrote: its points that were saved places carry `_place`, and every other point is on a route. */
  outpost?: true;
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * Parses GPX text into GeoJSON. Throws a `bad_request` with a plain explanation for
 * anything that is not a GPX file Outpost is willing to read, including a file that
 * holds more than `GPX_LIMITS` allows.
 *
 * This runs on the thread that calls it. Anything that arrives from outside goes
 * through `parseGpxSafely` instead.
 */
export function parseGpx(source: string): ParsedGpx {
  if (Buffer.byteLength(source) > MAX_GPX_BYTES) throw badRequest("That GPX file is larger than 20 MB. Split it into smaller files.");
  // Entity declarations are how XML files are made to balloon in memory or pull in
  // other files. GPX has no use for them, so a file with a DOCTYPE is refused unread.
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) {
    throw badRequest("That file declares a DOCTYPE or entities, which GPX files do not need and Outpost does not accept.");
  }
  // Uploads are read as UTF-8. A file saved as UTF-16 arrives with a NUL beside every
  // character, after two unreadable ones if it began with a byte-order mark.
  const first = source.charCodeAt(0) === 0xfffd && source.charCodeAt(1) === 0xfffd ? 2 : 0;
  const pair = [source.charCodeAt(first), source.charCodeAt(first + 1)];
  if ((pair[0] === 0x3c && pair[1] === 0) || (pair[0] === 0 && pair[1] === 0x3c)) {
    throw badRequest("That file is saved as UTF-16 text, which Outpost cannot read. Save or export it as UTF-8 and try again.");
  }
  return readGpx(source);
}

/** Every line of a collection as plain arrays of positions, one per segment; outlines only when asked for. */
function segmentsOf(collection: TrackCollection, outlines = false): Position[][] {
  const segments: Position[][] = [];
  for (const feature of collection.features) {
    if (feature.properties?._outline && !outlines) continue;
    if (feature.geometry.type === "LineString") segments.push(feature.geometry.coordinates);
    else if (feature.geometry.type === "MultiLineString") for (const segment of feature.geometry.coordinates) segments.push(segment);
  }
  return segments;
}

/**
 * Length, climb, size and extent of a set of lines. Climb is the sum of rises, counted
 * only once the elevation has moved by a few metres from the last counted point, so
 * the wobble of a GPS standing still does not add up to a mountain.
 */
export function trackStats(collection: TrackCollection): TrackStats {
  let distance = 0;
  let ascent = 0;
  let hasElevation = false;
  let pointCount = 0;
  for (const segment of segmentsOf(collection)) {
    let reference: number | undefined;
    for (let i = 0; i < segment.length; i += 1) {
      const [lon, lat, ele] = segment[i] as [number, number, number | undefined];
      if (i > 0) distance += haversineMeters(segment[i - 1]![1]!, segment[i - 1]![0]!, lat, lon);
      if (ele === undefined) continue;
      hasElevation = true;
      if (reference === undefined) reference = ele;
      else if (ele - reference >= ASCENT_THRESHOLD_METERS) {
        ascent += ele - reference;
        reference = ele;
      } else if (reference - ele >= ASCENT_THRESHOLD_METERS) {
        reference = ele;
      }
    }
  }

  let bounds: Bbox | null = null;
  const extend = ([lon, lat]: Position) => {
    bounds = bounds
      ? [Math.min(bounds[0], lon!), Math.min(bounds[1], lat!), Math.max(bounds[2], lon!), Math.max(bounds[3], lat!)]
      : [lon!, lat!, lon!, lat!];
  };
  // The spans of longitude each line and point covers, a step over the 180° meridian taken the short way: for a line
  // over it, where plain least and greatest give the whole world.
  const spans: Array<[number, number]> = [];
  let crosses = false;
  for (const feature of collection.features) {
    if (feature.geometry.type !== "Point") continue;
    extend(feature.geometry.coordinates);
    spans.push([feature.geometry.coordinates[0]!, feature.geometry.coordinates[0]!]);
  }
  // Outlines count for the points and the extent, though not for the distance.
  for (const segment of segmentsOf(collection, true)) {
    pointCount += segment.length;
    if (segment.length === 0) continue;
    let along = segment[0]![0]!;
    let west = along;
    let east = along;
    for (let i = 0; i < segment.length; i += 1) {
      extend(segment[i]!);
      if (i === 0) continue;
      let step = segment[i]![0]! - segment[i - 1]![0]!;
      // A jump of most of the way round that is a short step the other way (179.99° E to 179.99° W) is a step over
      // the meridian; any other jump is taken as it is drawn.
      if (Math.abs(step) > 180 && 360 - Math.abs(step) < 90) {
        crosses = true;
        step -= Math.sign(step) * 360;
      }
      along += step;
      west = Math.min(west, along);
      east = Math.max(east, along);
    }
    spans.push([west, east]);
  }
  if (crosses && bounds) {
    const [west, east] = narrowestSpan(spans);
    bounds = [west, (bounds as Bbox)[1], east, (bounds as Bbox)[3]];
  }
  return { distanceMeters: round(distance, 1), ascentMeters: hasElevation ? round(ascent, 1) : null, pointCount, bounds };
}

/**
 * The narrowest span of longitude holding every one of `spans` (each west to east, unwrapped), round the world either
 * way: its west in -180 to 180 and its east past 180 when it crosses the meridian, as the map fits such a box.
 */
function narrowestSpan(spans: Array<[number, number]>): [number, number] {
  const normal = spans
    .map(([west, east]): [number, number] => {
      const turns = Math.floor((west + 180) / 360);
      return [west - turns * 360, east - turns * 360];
    })
    .sort((a, b) => a[0] - b[0]);
  if (normal.some(([west, east]) => east - west >= 360)) return [-180, 180];
  const merged: Array<[number, number]> = [];
  for (const [west, east] of normal) {
    const last = merged[merged.length - 1];
    if (last && west <= last[1]) last[1] = Math.max(last[1], east);
    else merged.push([west, east]);
  }
  // The widest gap between one span's east and the next one's west, round the world: the box is everything else.
  let widest = 0;
  let after = -1;
  for (let i = 0; i < merged.length; i += 1) {
    const next = i + 1 < merged.length ? merged[i + 1]![0] : merged[0]![0] + 360;
    const gap = next - merged[i]![1];
    if (gap > widest) {
      widest = gap;
      after = i;
    }
  }
  if (after < 0) return [-180, 180];
  let west = merged[(after + 1) % merged.length]![0];
  let east = merged[after]![1];
  if (east < west) east += 360;
  if (west >= 180) {
    west -= 360;
    east -= 360;
  }
  return [west, east];
}

// ── Writing ─────────────────────────────────────────────────────────────────

export interface GpxWaypoint {
  name: string;
  description?: string;
  lat: number;
  lon: number;
  elevation?: number;
  time?: string;
  sym?: string;
  /** Which of the document's `routes` the waypoint is on. */
  route?: number;
  /** For a saved place: what else it holds. */
  place?: PlaceMark;
}

export interface GpxDocument {
  name: string;
  description?: string;
  /** Whose the contents are and under what licence, when all of the file is one party's data. */
  copyright?: { author: string; year: string; license: string };
  /** Where the credit is explained. */
  link?: GpxLink;
  waypoints: GpxWaypoint[];
  /** Line features; `_gpxType: "rte"` ones are written as routes, the rest as tracks. */
  lines: Array<Feature<LineString | MultiLineString, TrackProperties>>;
  /**
   * The routes the lines (`_route`) and waypoints (`route`) belong to. Given when Outpost exports what it saved: then
   * each is written with its name, description and colour in `<extensions>`, so reading the file back gives the same.
   */
  routes?: RouteMark[];
}

const element = (tag: string, value: string | undefined, indent: string) =>
  value ? `${indent}<${tag}>${escapeXml(value)}</${tag}>\n` : "";

const linkXml = (link: GpxLink | undefined, indent: string) =>
  link ? `${indent}<link href="${escapeXml(link.href)}">\n${element("text", link.text, `${indent}  `)}${indent}</link>\n` : "";

/**
 * A number as GPX wants it: plain decimal digits. JavaScript writes very small numbers
 * as "5e-8", which the format does not allow and other apps refuse.
 */
export function decimal(value: number, digits: number): string {
  if (!Number.isFinite(value)) return "0";
  const fixed = value.toFixed(digits);
  const trimmed = fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
  return trimmed === "-0" ? "0" : trimmed;
}

/**
 * A longitude as GPX 1.1 allows it: from -180 up to, but not including, 180. The schema
 * leaves 180 itself out, and 180 east is the same meridian as 180 west, so that is how
 * it is written. Checked after rounding, since 179.99999996 rounds to 180.
 */
export function gpxLongitude(lon: number): string {
  const text = decimal(lon, 7);
  return text === "180" ? "-180" : text;
}

const XSD_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;

/**
 * A time as GPX 1.1 allows it (the schema's `xsd:dateTime`), or undefined for one that
 * cannot be read as a time. One already in that form is written as it is, with its zone
 * and its fractions of a second. The reader keeps whatever time a file gave that can be
 * read as a date, "2026-03-01 12:30:00" for one; those are written as the same moment
 * in UTC. (A time with no zone that is not in GPX's own form is taken as the local time
 * of the computer Outpost runs on, which is how JavaScript reads it.)
 */
export function gpxTime(time: string | null | undefined): string | undefined {
  if (!time) return undefined;
  const moment = Date.parse(time);
  if (Number.isNaN(moment)) return undefined;
  if (XSD_DATE_TIME.test(time)) return time;
  const utc = new Date(moment).toISOString();
  // A year before 0 or after 9999 is written with a sign, which the schema does not read.
  return XSD_DATE_TIME.test(utc) ? utc : undefined;
}

function pointXml(tag: string, position: Position, time: string | null | undefined, indent: string, extra = ""): string {
  const [lon, lat, ele] = position;
  const when = gpxTime(time);
  const inner = `${typeof ele === "number" && Number.isFinite(ele) ? `${indent}  <ele>${decimal(ele, 2)}</ele>\n` : ""}${when ? `${indent}  <time>${escapeXml(when)}</time>\n` : ""}${extra}`;
  const open = `${indent}<${tag} lat="${decimal(lat!, 7)}" lon="${gpxLongitude(lon!)}"`;
  return inner ? `${open}>\n${inner}${indent}</${tag}>\n` : `${open}/>\n`;
}

/** A GPX 1.1 document. Element order follows the schema: metadata, waypoints, routes, tracks. */
export function buildGpx(document: GpxDocument): string {
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  const own = document.routes !== undefined;
  xml += `<gpx version="1.1" creator="Outpost" xmlns="http://www.topografix.com/GPX/1/1"${own ? ` xmlns:outpost="${OUTPOST_NS}"` : ""}>\n`;
  // The schema fixes the order: name, desc, author, copyright, link.
  const copyright = document.copyright
    ? `    <copyright author="${escapeXml(document.copyright.author)}">\n${element("year", document.copyright.year, "      ")}${element("license", document.copyright.license, "      ")}    </copyright>\n`
    : "";
  // Outpost's routes, by number: what the lines and waypoints below say they are part of.
  const routeList = (document.routes ?? [])
    .map(
      (route, index) =>
        `      <outpost:route n="${index}"${route.color ? ` color="${route.color}"` : ""}>\n${element("outpost:name", route.name, "        ")}${element("outpost:desc", route.description, "        ")}      </outpost:route>\n`,
    )
    .join("");
  const ownMetadata = own ? `    <extensions>\n      <outpost:file/>\n${routeList}    </extensions>\n` : "";
  xml += `  <metadata>\n${element("name", document.name, "    ")}${element("desc", document.description, "    ")}${copyright}${linkXml(document.link, "    ")}${ownMetadata}  </metadata>\n`;
  /** A line's own marks, in `<extensions>` before its points. */
  const lineMarks = (properties: TrackProperties) =>
    own && (properties._route !== undefined || properties._recorded || properties._outline)
      ? `    <extensions>${properties._route === undefined ? "" : `<outpost:route>${properties._route}</outpost:route>`}${properties._recorded ? "<outpost:recorded/>" : ""}${properties._outline ? "<outpost:outline/>" : ""}</extensions>\n`
      : "";

  for (const waypoint of document.waypoints) {
    const place = waypoint.place;
    const marks = !own
      ? ""
      : place
        ? `    <extensions><outpost:place${place.color ? ` color="${place.color}"` : ""}${place.icon ? ` icon="${place.icon}"` : ""}${place.favorite ? ' favourite="true"' : ""}/></extensions>\n`
        : waypoint.route !== undefined
          ? `    <extensions><outpost:route>${waypoint.route}</outpost:route></extensions>\n`
          : "";
    const extra =
      element("name", waypoint.name, "    ") + element("desc", waypoint.description, "    ") + element("sym", waypoint.sym, "    ") + marks;
    const position: Position =
      waypoint.elevation === undefined ? [waypoint.lon, waypoint.lat] : [waypoint.lon, waypoint.lat, waypoint.elevation];
    xml += pointXml("wpt", position, waypoint.time, "  ", extra);
  }

  const routes = document.lines.filter((line) => line.properties._gpxType === "rte");
  const tracks = document.lines.filter((line) => line.properties._gpxType !== "rte");
  const segmentsAndTimes = (
    line: Feature<LineString | MultiLineString, TrackProperties>,
  ): Array<{ coordinates: Position[]; times: Array<string | null> | undefined }> => {
    const times = line.properties.coordinateProperties?.times;
    if (line.geometry.type === "LineString") {
      return [{ coordinates: line.geometry.coordinates, times: times as Array<string | null> | undefined }];
    }
    return line.geometry.coordinates.map((coordinates, index) => ({
      coordinates,
      times: (times as Array<Array<string | null>> | undefined)?.[index],
    }));
  };

  for (const route of routes) {
    xml += `  <rte>\n${element("name", route.properties.name, "    ")}${element("desc", route.properties.desc, "    ")}${element("src", route.properties.src, "    ")}${linkXml(route.properties.link, "    ")}${lineMarks(route.properties)}`;
    for (const segment of segmentsAndTimes(route)) {
      segment.coordinates.forEach((position, index) => {
        xml += pointXml("rtept", position, segment.times?.[index], "    ");
      });
    }
    xml += "  </rte>\n";
  }
  for (const track of tracks) {
    xml += `  <trk>\n${element("name", track.properties.name, "    ")}${element("desc", track.properties.desc, "    ")}${element("src", track.properties.src, "    ")}${linkXml(track.properties.link, "    ")}${lineMarks(track.properties)}`;
    for (const segment of segmentsAndTimes(track)) {
      xml += "    <trkseg>\n";
      segment.coordinates.forEach((position, index) => {
        xml += pointXml("trkpt", position, segment.times?.[index], "      ");
      });
      xml += "    </trkseg>\n";
    }
    xml += "  </trk>\n";
  }
  return `${xml}</gpx>\n`;
}

/** The lines and waypoints of a stored track, split the way `buildGpx` wants them. */
export function splitCollection(collection: TrackCollection): Pick<GpxDocument, "lines" | "waypoints"> {
  const lines: GpxDocument["lines"] = [];
  const waypoints: GpxWaypoint[] = [];
  for (const feature of collection.features) {
    if (feature.geometry.type === "Point") {
      const [lon, lat, ele] = feature.geometry.coordinates as [number, number, number | undefined];
      waypoints.push({
        name: feature.properties.name ?? "Waypoint",
        description: feature.properties.desc,
        lat,
        lon,
        elevation: ele,
        time: feature.properties.time,
        sym: feature.properties.sym,
      });
    } else {
      lines.push(feature as Feature<LineString | MultiLineString, TrackProperties>);
    }
  }
  return { lines, waypoints };
}

// ── Parsing off the main thread ─────────────────────────────────────────────

/**
 * Heap a GPX parse may use, and how long it may take. The reader's own limits
 * (`GPX_LIMITS`) are what keep a file within these: the largest file it accepts needs
 * well under half this heap. The two numbers here are the last line, for a mistake in
 * the reader, and nothing is meant to reach them.
 */
const GPX_WORKER_HEAP_MB = 384;
export const GPX_WORKER_TIMEOUT_MS = 30_000;
/**
 * How long a worker may take to start (to load its modules) before the reading's own limit
 * begins. Apart, so that a loaded machine starting it slowly does not count against the file.
 */
export const GPX_WORKER_START_MS = 60_000;
const TOO_COMPLEX = "That GPX file is too complex to read. If it holds many routes, export them one at a time and import them separately.";
/**
 * Files read at once, and files that may wait behind them. A read holds the text of
 * the file and what is kept of it, a few hundred megabytes for the largest file there
 * can be, so a burst of uploads takes turns instead of adding up.
 */
export const GPX_READS_AT_ONCE = 2;
export const GPX_READS_WAITING = 6;
const BUSY = "Outpost is already reading several map files. Wait for those to finish, then import this one again.";

let reading = 0;
const waiting: Array<() => void> = [];

/** How many files are being read and how many are waiting, for tests and for anyone looking into a slow import. */
export const gpxReads = () => ({ reading, waiting: waiting.length });

/** Runs `work` when a place is free. Refuses at once, with a `conflict`, when the line is already full. */
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (reading < GPX_READS_AT_ONCE) reading += 1;
  else if (waiting.length >= GPX_READS_WAITING) throw conflict(BUSY);
  // Whoever finishes hands its place straight to the first in line, so `reading` stays as it is.
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else reading -= 1;
  }
}

/** What one parse cost its worker. */
export interface GpxWorkerUsage {
  /** Heap the worker had claimed when it finished: the text of the file, what was kept of it, and working room. */
  heapBytes: number;
  /** Time spent reading, not counting starting the worker. */
  milliseconds: number;
}

export interface GpxWorkerOptions {
  /** A tighter heap than usual, for tests that prove how little a file needs. */
  heapMb?: number;
  /** How long the reading may take, counted once the worker has started (`GPX_WORKER_START_MS` is apart). */
  timeoutMs?: number;
  /** Told what the parse cost, whether it ended in a result or a refusal. */
  onUsage?: (usage: GpxWorkerUsage) => void;
}

type GpxWorkerMessage =
  | { ready: true }
  | (({ ok: true; parsed: unknown } | { ok: false; code: string; message: string }) & { usage: GpxWorkerUsage });

/**
 * `parseGpx` in a worker thread with limits of its own. Use this for anything that
 * arrives from outside: the server's own thread stays free to answer while a large
 * file is read, and a file that somehow got past the reader's limits costs one worker.
 * Only `GPX_READS_AT_ONCE` files are read at a time; the rest wait their turn.
 */
export function parseGpxSafely(source: string, options: GpxWorkerOptions = {}): Promise<ParsedGpx> {
  return inTurn(() => gpxWorker.read<ParsedGpx>(source, "gpx", options));
}

/**
 * The same for KML (a KMZ already opened into its KML) and GeoJSON, read by their own
 * readers in the same worker, in the same turns as GPX files.
 */
export function parseMapFileSafely(source: string, format: "kml" | "geojson", options: GpxWorkerOptions = {}): Promise<ParsedMapFile> {
  return inTurn(() => gpxWorker.read<ParsedMapFile>(source, format, options));
}

/**
 * What reads a file once its turn has come. The seam the tests of the turns stand in for, so
 * that they hold turns open as long as they like rather than racing real workers.
 */
export const gpxWorker = { read: readInWorker };

function readInWorker<T>(source: string, format: "gpx" | "kml" | "geojson", options: GpxWorkerOptions): Promise<T> {
  const tooComplex =
    format === "gpx" ? TOO_COMPLEX : "That file is too complex to read. Split it into smaller files and import them one at a time.";
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl(new URL("./gpx.worker.ts", import.meta.url), "gpx"), {
      workerData: { source, format },
      resourceLimits: { maxOldGenerationSizeMb: options.heapMb ?? GPX_WORKER_HEAP_MB },
    });
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      finish();
    };
    const tooLong = () => settle(() => reject(badRequest(tooComplex)));
    // First the start, then the reading, each with its own limit.
    let timer = setTimeout(tooLong, GPX_WORKER_START_MS);
    worker.on("message", (message: GpxWorkerMessage) => {
      if ("ready" in message) {
        clearTimeout(timer);
        if (!settled) timer = setTimeout(tooLong, options.timeoutMs ?? GPX_WORKER_TIMEOUT_MS);
        return;
      }
      options.onUsage?.(message.usage);
      settle(() => (message.ok ? resolve(message.parsed as T) : reject(new AppError(message.code as never, message.message))));
    });
    // Running out of its memory allowance ends the worker with an error or a non-zero exit.
    worker.once("error", () => settle(() => reject(badRequest(tooComplex))));
    worker.once("exit", (code) => {
      if (code !== 0) settle(() => reject(badRequest(tooComplex)));
    });
  });
}
