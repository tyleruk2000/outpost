/**
 * Reads KML text into the GeoJSON Outpost stores, in one pass.
 *
 * The file is walked with `XmlTokenizer`, which builds nothing, as GPX files are. Only
 * what Outpost keeps is read: each Placemark's name and description, and its geometry.
 *
 *   Placemark > name, description
 *   Placemark > Point > coordinates                       a place
 *   Placemark > LineString > coordinates                  a line of the route
 *   Placemark > gx:Track > gx:coord                       a line of the route (a recording)
 *   Placemark > Polygon > outer/innerBoundaryIs >
 *               LinearRing > coordinates                  an outline: a closed line
 *   Placemark > LinearRing > coordinates                  an outline
 *   Placemark > MultiGeometry / gx:MultiTrack > …         any of these, nested
 *   kml > Document (or Folder) > name, description        the file's own name
 *   Folder > name, description                            a route's name, when lines are in more than one folder
 *   gx:Track > when                                       a time for each point, when every point has one
 *   … > ExtendedData > Data[name^="outpost:"] > value     Outpost's own marks, in a file Outpost wrote (`map-marks.ts`)
 *
 * A file's lines and outlines are one route, as a GPX file's are, unless they lie in
 * more than one Folder: then each Folder that holds any is a route of its own, named
 * after it, holding what lies in it and not in a Folder inside it. What lies outside
 * every Folder is a route too, named after the file. Points are places either way.
 *
 * A file Outpost wrote says so in its Document's ExtendedData, and then each route's Folder carries its number and
 * colour and each place its colour, icon and whether it is a favourite: it reads back as the same routes, each with
 * its own waypoints, and the same places, its text as it was written rather than taken for HTML (outpost-b77z).
 *
 * Elements are matched by their local name, whatever namespace they are in, so files
 * written to KML 2.0, 2.1 and 2.2, with or without the Google extensions, are read the
 * same way. A NetworkLink, an overlay's image or any other reference to another file
 * is not followed: Outpost reads what is in the file and nothing else.
 */
import type { Position } from "geojson";
import { badRequest } from "../../core/errors.ts";
import type { RouteMark, TrackFeature, TrackProperties } from "./gpx.ts";
import { cleanPosition } from "./gpx-reader.ts";
import { XML_CLOSE, XML_END, XML_OPEN, XML_TEXT, XmlLimitError, XmlSyntaxError, XmlTokenizer } from "./gpx-xml.ts";
import { MAP_FILE_LIMITS, type ParsedMapFile, plainName, plainText } from "./map-file-limits.ts";
import { markColor, ownRoutes, ownText, placeMark, routeNumber } from "./map-marks.ts";

const NOT_WELL_FORMED = "That file is not well-formed XML, so it cannot be read as KML.";
const NOT_KML = "That file is XML but not KML. Export it as KML, KMZ or GeoJSON and try again.";
const count = (value: number) => value.toLocaleString("en-GB");
const SPLIT = "Split it into smaller files and import them one at a time.";
const TOO_MANY = {
  linePoints: `That file has more than ${count(MAP_FILE_LIMITS.linePoints)} points in its lines and outlines. ${SPLIT}`,
  places: `That file has more than ${count(MAP_FILE_LIMITS.places)} points. ${SPLIT}`,
  lines: `That file has more than ${count(MAP_FILE_LIMITS.lines)} lines and outlines. ${SPLIT}`,
  depth: "That file has elements nested more deeply than KML ever needs, so Outpost will not read it.",
  attributes: "That file has an element with more attributes than KML ever needs, so Outpost will not read it.",
  namespaces: "That file declares more XML namespaces in one place than KML ever needs, so Outpost will not read it.",
  run: "That file has a single piece of text longer than the file may be, so Outpost will not read it.",
} as const;

// What an open element is. Anything else, and anything inside it, is OTHER.
const OTHER = 0;
const ROOT = 1;
const CONTAINER = 2;
const PLACEMARK = 3;
const POINT = 4;
const LINE = 5;
const RING = 6;
const POLYGON = 7;
const BOUNDARY = 8;
const MULTI = 9;
const TRACK = 10;
const FIELD = 11;
/** The owner of a name being gathered that is a Folder's. */
const FOLDER_NAME = 12;
const EXTENDED = 13;
const DATA = 14;

type Field = "name" | "description" | "coordinates" | "coord" | "when" | "value";
type Data = Record<string, string>;

/**
 * Reads KML text. Throws a `bad_request` with a plain explanation for anything that is
 * not a KML file Outpost is willing to read. The caller has already refused files that
 * are too large or declare a DOCTYPE.
 */
export function readKml(source: string): ParsedMapFile {
  // A KML file keeps a whole line in one `coordinates` element, so the text of one
  // element may be as long as the file itself (already capped by the caller).
  const xml = new XmlTokenizer(source, { run: source.length + 1 });
  const kinds = new Uint8Array(MAP_FILE_LIMITS.depth + 2);
  let isKml: boolean | undefined;

  let fileName: string | undefined;
  let fileDescription: string | undefined;
  let containerDepth = 0;
  // The containers open, innermost last: a Folder's group, or -1 for a Document. Group 0 is what lies in no Folder.
  const containers: number[] = [];
  const groupNames: Array<string | undefined> = [undefined];
  const groupDescriptions: Array<string | undefined> = [undefined];
  // Outpost's own marks (`map-marks.ts`): the file's, each group's, and where the Data being read goes.
  let own = false;
  const fileData: Data = {};
  const groupData: Data[] = [{}];
  let dataTarget: Data = fileData;
  let dataName = "";
  const group = () => {
    for (let index = containers.length - 1; index >= 0; index -= 1) if (containers[index]! > 0) return containers[index]!;
    return 0;
  };
  // Which group each line and outline belongs to, in the order they are kept.
  const lineGroups: number[] = [];
  const outlineGroups: number[] = [];

  const places: TrackFeature[] = [];
  const lines: TrackFeature[] = [];
  const outlines: TrackFeature[] = [];
  let linePointCount = 0;
  let lineCount = 0;

  // The Placemark being read.
  let placemark: { name?: string; description?: string; data: Data } = { data: {} };
  let placemarkPoints: Position[] = [];
  let placemarkLines: Position[][] = [];
  // The times of each line, for a gx:Track with one for every point; undefined for any other line.
  let placemarkTimes: Array<string[] | undefined> = [];
  let placemarkRings: Position[][] = [];
  let track: Position[] = [];
  let trackTimes: Array<string | undefined> = [];

  // The text of one element being gathered.
  let captureField: Field = "name";
  let captureFor = 0;
  let captured = "";
  let capturedTooMuch = false;
  // What the coordinates being gathered belong to.
  let coordinatesOf = OTHER;

  const capture = (field: Field, owner: number): number => {
    captureField = field;
    captureFor = owner;
    captured = "";
    capturedTooMuch = false;
    return FIELD;
  };

  const gather = () => {
    if (capturedTooMuch) return;
    const piece = xml.text();
    const limit = captureField === "coordinates" || captureField === "coord" ? Number.POSITIVE_INFINITY : MAP_FILE_LIMITS.textLength * 4;
    if (captured.length + piece.length > limit) {
      captured += piece.slice(0, limit - captured.length);
      capturedTooMuch = true;
      return;
    }
    captured += piece;
  };

  const countLine = (points: number) => {
    lineCount += 1;
    if (lineCount > MAP_FILE_LIMITS.lines) throw badRequest(TOO_MANY.lines);
    linePointCount += points;
    if (linePointCount > MAP_FILE_LIMITS.linePoints) throw badRequest(TOO_MANY.linePoints);
  };

  /** Positions from KML's "lon,lat[,alt]" tuples, separated by white space. */
  const tuples = (text: string): Position[] => {
    const positions: Position[] = [];
    // Some writers put a space after each comma; a tuple is still one position.
    const pattern = /[^\s,]+(?:\s*,\s*[^\s,]+){1,2}/g;
    for (const match of text.matchAll(pattern)) {
      const parts = match[0].split(",");
      const position = cleanPosition(
        Number.parseFloat(parts[0]!),
        Number.parseFloat(parts[1]!),
        parts[2] === undefined ? Number.NaN : Number.parseFloat(parts[2]),
      );
      if (position) positions.push(position);
      // Counted as read, kept or not, so a file cannot hold more than the limit of anything.
      if (positions.length > MAP_FILE_LIMITS.linePoints) throw badRequest(TOO_MANY.linePoints);
    }
    return positions;
  };

  const endCapture = () => {
    const text = captured;
    captured = "";
    switch (captureField) {
      case "value":
        // Only Outpost's own: nothing else in ExtendedData is read.
        if (dataName.startsWith("outpost:") && dataTarget[dataName] === undefined) {
          dataTarget[dataName] = ownText(text);
          if (dataTarget === fileData && dataName === "outpost:file") own = true;
        }
        return;
      case "when": {
        const time = text.trim();
        trackTimes.push(time && !Number.isNaN(Date.parse(time)) ? time : undefined);
        if (trackTimes.length > MAP_FILE_LIMITS.linePoints) throw badRequest(TOO_MANY.linePoints);
        return;
      }
      case "name":
      case "description": {
        // A name is not HTML; a description often is, except in a file Outpost wrote, which holds what was typed.
        const value = own ? ownText(text) : captureField === "name" ? plainName(text) : plainText(text);
        if (captureFor === FOLDER_NAME) {
          if (captureField === "name") {
            groupNames[group()] ??= value || undefined;
            if (containerDepth <= 1) fileName ??= value;
          } else {
            groupDescriptions[group()] ??= value || undefined;
            if (containerDepth <= 1) fileDescription ??= value;
          }
        } else if (captureFor === PLACEMARK) {
          if (placemark[captureField] === undefined) placemark[captureField] = value;
        } else if (captureField === "name") fileName ??= value;
        else fileDescription ??= value;
        return;
      }
      case "coord": {
        // gx:coord is "lon lat alt", separated by spaces.
        const [lon, lat, ele] = text.trim().split(/\s+/);
        const position = cleanPosition(Number.parseFloat(lon ?? ""), Number.parseFloat(lat ?? ""), Number.parseFloat(ele ?? ""));
        if (position) track.push(position);
        if (track.length > MAP_FILE_LIMITS.linePoints) throw badRequest(TOO_MANY.linePoints);
        return;
      }
      case "coordinates": {
        const positions = tuples(text);
        if (coordinatesOf === POINT) {
          if (positions.length === 0) return;
          if (places.length + placemarkPoints.length >= MAP_FILE_LIMITS.places) throw badRequest(TOO_MANY.places);
          placemarkPoints.push(positions[0]!);
        } else if (coordinatesOf === LINE) {
          if (positions.length < 2) return;
          countLine(positions.length);
          placemarkLines.push(positions);
          placemarkTimes.push(undefined);
        } else if (coordinatesOf === RING) {
          if (positions.length < 3) return;
          // A ring is closed: its last position is its first. Close one a writer left open.
          const first = positions[0]!;
          const last = positions[positions.length - 1]!;
          if (first[0] !== last[0] || first[1] !== last[1]) positions.push(first);
          countLine(positions.length);
          placemarkRings.push(positions);
        }
        return;
      }
    }
  };

  const describe = (): TrackProperties => {
    const properties: TrackProperties = {};
    if (placemark.name) properties.name = placemark.name;
    if (placemark.description) properties.desc = placemark.description;
    if (own) {
      const data = placemark.data;
      if (data["outpost:sym"]) properties.sym = data["outpost:sym"];
      const time = data["outpost:time"];
      if (time && !Number.isNaN(Date.parse(time))) properties.time = time;
      const route = routeNumber(groupData[group()]?.["outpost:route"]);
      if (route !== undefined) properties._route = route;
    }
    return properties;
  };

  const endPlacemark = () => {
    const data = placemark.data;
    for (const coordinates of placemarkPoints) {
      const properties = describe();
      if (own && data["outpost:place"]) {
        properties._place = placeMark(data["outpost:color"], data["outpost:icon"], data["outpost:favourite"]);
        delete properties._route;
      }
      places.push({ type: "Feature", properties, geometry: { type: "Point", coordinates } });
    }
    if (placemarkLines.length > 0) lineGroups.push(group());
    if (placemarkRings.length > 0) outlineGroups.push(group());
    const lineProperties = (): TrackProperties => {
      const properties = describe();
      if (own && data["outpost:recorded"]) properties._recorded = true;
      if (placemarkTimes.some((times) => times !== undefined)) {
        properties.coordinateProperties = {
          times:
            placemarkLines.length === 1
              ? placemarkTimes[0]!
              : placemarkLines.map((line, index) => placemarkTimes[index] ?? line.map(() => null)),
        };
      }
      return properties;
    };
    if (placemarkLines.length === 1) {
      lines.push({ type: "Feature", properties: lineProperties(), geometry: { type: "LineString", coordinates: placemarkLines[0]! } });
    } else if (placemarkLines.length > 1) {
      lines.push({ type: "Feature", properties: lineProperties(), geometry: { type: "MultiLineString", coordinates: placemarkLines } });
    }
    if (placemarkRings.length > 0) {
      const properties: TrackProperties = { ...describe(), _outline: true };
      outlines.push(
        placemarkRings.length === 1
          ? { type: "Feature", properties, geometry: { type: "LineString", coordinates: placemarkRings[0]! } }
          : { type: "Feature", properties, geometry: { type: "MultiLineString", coordinates: placemarkRings } },
      );
    }
  };

  /** A geometry element inside a Placemark or a MultiGeometry. */
  const geometry = (): number => {
    if (xml.is("Point")) return POINT;
    if (xml.is("LineString")) return LINE;
    if (xml.is("LinearRing")) return RING;
    if (xml.is("Polygon")) return POLYGON;
    if (xml.is("MultiGeometry") || xml.is("MultiTrack")) return MULTI;
    if (xml.is("Track")) {
      track = [];
      trackTimes = [];
      return TRACK;
    }
    return OTHER;
  };

  const classify = (parent: number): number => {
    switch (parent) {
      case ROOT:
      case CONTAINER:
        if (xml.is("Document") || xml.is("Folder")) {
          containerDepth += 1;
          if (xml.is("Folder")) {
            containers.push(groupNames.length);
            groupNames.push(undefined);
            groupDescriptions.push(undefined);
            groupData.push({});
          } else containers.push(-1);
          return CONTAINER;
        }
        if (xml.is("Placemark")) {
          placemark = { data: {} };
          placemarkPoints = [];
          placemarkLines = [];
          placemarkTimes = [];
          placemarkRings = [];
          return PLACEMARK;
        }
        // A Folder's own name; the file's own name is the first container's, or one written straight under <kml>.
        if (parent === CONTAINER && xml.is("name") && containers.at(-1)! > 0) return capture("name", FOLDER_NAME);
        if (parent === CONTAINER && xml.is("description") && containers.at(-1)! > 0) return capture("description", FOLDER_NAME);
        if (parent === CONTAINER && xml.is("ExtendedData")) {
          dataTarget = containers.at(-1)! > 0 ? groupData[group()]! : fileData;
          return EXTENDED;
        }
        if (containerDepth <= 1 && xml.is("name")) return capture("name", ROOT);
        if (containerDepth <= 1 && xml.is("description")) return capture("description", ROOT);
        return OTHER;
      case PLACEMARK:
        if (xml.is("name")) return capture("name", PLACEMARK);
        if (xml.is("description")) return capture("description", PLACEMARK);
        if (xml.is("ExtendedData")) {
          dataTarget = placemark.data;
          return EXTENDED;
        }
        return geometry();
      case EXTENDED:
        if (!xml.is("Data")) return OTHER;
        dataName = xml.attribute("name") ?? "";
        return DATA;
      case DATA:
        return xml.is("value") ? capture("value", DATA) : OTHER;
      case MULTI:
        return geometry();
      case POLYGON:
        return xml.is("outerBoundaryIs") || xml.is("innerBoundaryIs") ? BOUNDARY : OTHER;
      case BOUNDARY:
        return xml.is("LinearRing") ? RING : OTHER;
      case POINT:
      case LINE:
      case RING:
        if (!xml.is("coordinates")) return OTHER;
        coordinatesOf = parent;
        return capture("coordinates", parent);
      case TRACK:
        if (xml.is("when")) return capture("when", TRACK);
        return xml.is("coord") ? capture("coord", TRACK) : OTHER;
      default:
        return OTHER;
    }
  };

  try {
    for (;;) {
      const event = xml.next();
      if (event === XML_TEXT) {
        if (kinds[xml.depth] === FIELD) gather();
      } else if (event === XML_OPEN) {
        const depth = xml.depth;
        if (depth > MAP_FILE_LIMITS.depth) throw new XmlLimitError("depth");
        if (depth === 1) {
          isKml = xml.is("kml");
          kinds[1] = isKml ? ROOT : OTHER;
        } else {
          const parent = kinds[depth - 1]!;
          kinds[depth] = parent === OTHER || parent === FIELD ? OTHER : classify(parent);
        }
      } else if (event === XML_CLOSE) {
        const kind = kinds[xml.depth + 1]!;
        kinds[xml.depth + 1] = OTHER;
        if (kind === FIELD) endCapture();
        else if (kind === PLACEMARK) endPlacemark();
        else if (kind === CONTAINER) {
          containerDepth -= 1;
          containers.pop();
        } else if (kind === TRACK && track.length >= 2) {
          countLine(track.length);
          placemarkLines.push(track);
          // Times only when there is one for every point kept, each of them a time.
          const times =
            trackTimes.length === track.length && trackTimes.every((time) => time !== undefined) ? (trackTimes as string[]) : undefined;
          placemarkTimes.push(times);
          track = [];
        }
      } else if (event === XML_END) {
        break;
      }
    }
  } catch (error) {
    if (error instanceof XmlLimitError) throw badRequest(isKml === false ? NOT_KML : TOO_MANY[error.limit]);
    if (error instanceof XmlSyntaxError) throw badRequest(NOT_WELL_FORMED);
    throw error;
  }
  if (!isKml) throw badRequest(NOT_KML);

  const features = [...lines, ...outlines, ...places];
  if (features.length === 0) throw badRequest("That KML file has no points, lines or outlines in it.");
  const name = fileName || lines[0]?.properties.name || outlines[0]?.properties.name || null;
  const used = [...new Set([...lineGroups, ...outlineGroups])].sort((a, b) => a - b);
  // A file Outpost wrote: a route for each Folder that has a route's number, holding its waypoints too.
  const routeMarks: Array<RouteMark | undefined> = [];
  if (own) {
    for (const [index, data] of groupData.entries()) {
      const number = routeNumber(data["outpost:route"]);
      if (number === undefined || routeMarks[number]) continue;
      const color = markColor(data["outpost:color"]);
      routeMarks[number] = {
        name: groupNames[index] || `Route ${number + 1}`,
        ...(groupDescriptions[index] ? { description: groupDescriptions[index] } : {}),
        ...(color ? { color } : {}),
      };
    }
  }
  const routes = own
    ? ownRoutes(features, routeMarks, name ?? "Imported route")
    : used.length > 1
      ? used.map((index, order) => ({
          // What lies in no Folder takes the file's name; a Folder with none is numbered.
          name: (index === 0 ? name : groupNames[index]) || `${name ?? "Folder"} (${order + 1})`,
          features: [...lines.filter((_, at) => lineGroups[at] === index), ...outlines.filter((_, at) => outlineGroups[at] === index)],
        }))
      : undefined;
  return {
    collection: { type: "FeatureCollection", features },
    name,
    description: fileDescription || null,
    lines: lines.length,
    outlines: outlines.length,
    waypoints: places.length,
    ...(own ? { outpost: true as const } : {}),
    ...(routes ? { routes } : {}),
  };
}
