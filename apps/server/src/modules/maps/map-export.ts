/**
 * Routes and places written as KML 2.2 and as GeoJSON (RFC 7946), beside the GPX that
 * `gpx.ts` writes. What is exported is the same in all three: each route's lines, its
 * outlines and its waypoints, and the saved places when asked.
 *
 * KML puts each route in a `Folder` of its own, named after it and in its colour, and the
 * saved places in one more, so that Outpost reads the file back as the same routes (one
 * route per folder, `kml-reader.ts`). An outline, kept as closed lines, is written as the
 * polygon it was, its rings gathered by `outlineAreas`: in GPX it stays a closed line,
 * since GPX has no areas.
 *
 * Both carry Outpost's own marks (`map-marks.ts`), as the GPX does: KML in `ExtendedData`, GeoJSON in an `outpost`
 * member. Read back by Outpost, each file gives the same routes, with their names, descriptions, colours and
 * waypoints, and the same places, with their colours, icons and favourites (outpost-b77z). Other apps pass them over.
 */
import { escapeXml, MARKER_COLOR_HEX, type MarkerColor, outlineAreas } from "@outpost/shared";
import type { Position } from "geojson";
import { decimal, type GpxDocument, type GpxWaypoint, gpxTime } from "./gpx.ts";

export interface ExportRoute {
  name: string;
  description: string;
  color: MarkerColor;
  lines: GpxDocument["lines"];
  waypoints: GpxWaypoint[];
}

/**
 * What a file is written from. The routes are named up front and their lines and waypoints asked for one route at a
 * time, as the file is written, so that the whole export (`export-all`) never holds more than one route (outpost-spx9).
 */
export interface ExportBundle {
  name: string;
  /** A sentence for the whole file: whose data it holds, when any of it is another party's. */
  description?: string;
  routes: Array<Pick<ExportRoute, "name" | "description" | "color">>;
  /** Route `index`'s lines and waypoints. */
  content(index: number): Pick<ExportRoute, "lines" | "waypoints">;
  /** The saved places, when they were asked for. */
  places: GpxWaypoint[];
}

export type ExportFormat = "kml" | "geojson";

// ── Shared ──

/** A line's segments, and whether it is an outline. */
function segmentsOf(line: GpxDocument["lines"][number]): Position[][] {
  return line.geometry.type === "LineString" ? [line.geometry.coordinates] : line.geometry.coordinates;
}

/** The text a line or place carries: its own description, then where it came from. */
const describe = (...parts: Array<string | undefined>) => parts.filter(Boolean).join("\n\n");

// ── KML ──

const kmlText = (tag: string, value: string | undefined, indent: string) =>
  value ? `${indent}<${tag}>${escapeXml(value)}</${tag}>\n` : "";

/** Outpost's marks, as KML's ExtendedData: each a `Data` named `outpost:…`; those with no value are left out. */
function kmlData(marks: Record<string, string | number | boolean | undefined>, indent: string): string {
  const data = Object.entries(marks)
    .filter(([, value]) => value !== undefined && value !== false && value !== "")
    .map(([name, value]) => `<Data name="outpost:${name}"><value>${escapeXml(String(value))}</value></Data>`);
  return data.length > 0 ? `${indent}<ExtendedData>${data.join("")}</ExtendedData>\n` : "";
}

/** "lon,lat[,ele]" tuples, as KML wants them. */
function kmlCoordinates(positions: Position[]): string {
  return positions
    .map(([lon, lat, ele]) => {
      const pair = `${decimal(lon!, 7)},${decimal(lat!, 7)}`;
      return typeof ele === "number" && Number.isFinite(ele) ? `${pair},${decimal(ele, 2)}` : pair;
    })
    .join(" ");
}

/** A colour as KML writes it: alpha, blue, green, red. */
function kmlColor(hex: string, alpha: string): string {
  const [r, g, b] = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)];
  return `${alpha}${b}${g}${r}`.toLowerCase();
}

function kmlPoint(place: GpxWaypoint, indent: string): string {
  const position: Position = place.elevation === undefined ? [place.lon, place.lat] : [place.lon, place.lat, place.elevation];
  const mark = place.place;
  const data = kmlData(
    mark
      ? { place: 1, color: mark.color, icon: mark.icon, favourite: mark.favorite, sym: place.sym }
      : { sym: place.sym, time: gpxTime(place.time) },
    `${indent}  `,
  );
  return `${indent}<Placemark>\n${kmlText("name", place.name, `${indent}  `)}${kmlText("description", place.description, `${indent}  `)}${data}${indent}  <Point><coordinates>${kmlCoordinates([position])}</coordinates></Point>\n${indent}</Placemark>\n`;
}

/** A segment with a time at every point, as a gx:Track; undefined for one without. */
function kmlTrack(segment: Position[], times: Array<string | null> | undefined): string | undefined {
  if (!times || times.length !== segment.length) return undefined;
  const whens = times.map((time) => gpxTime(time));
  if (whens.some((when) => when === undefined)) return undefined;
  const coords = segment.map(([lon, lat, ele]) =>
    typeof ele === "number" && Number.isFinite(ele)
      ? `${decimal(lon!, 7)} ${decimal(lat!, 7)} ${decimal(ele, 2)}`
      : `${decimal(lon!, 7)} ${decimal(lat!, 7)}`,
  );
  return `<gx:Track>${whens.map((when) => `<when>${escapeXml(when!)}</when>`).join("")}${coords.map((coord) => `<gx:coord>${coord}</gx:coord>`).join("")}</gx:Track>`;
}

function kmlPolygon(area: Position[][]): string {
  const [outer, ...holes] = area;
  const inner = holes.map(
    (hole) => `<innerBoundaryIs><LinearRing><coordinates>${kmlCoordinates(hole)}</coordinates></LinearRing></innerBoundaryIs>`,
  );
  return `<Polygon><outerBoundaryIs><LinearRing><coordinates>${kmlCoordinates(outer!)}</coordinates></LinearRing></outerBoundaryIs>${inner.join("")}</Polygon>`;
}

function kmlLine(line: GpxDocument["lines"][number], style: string, indent: string): string {
  const segments = segmentsOf(line);
  let geometry: string[];
  if (line.properties._outline) {
    geometry = outlineAreas(segments).map(kmlPolygon);
    // Rings too short to be areas stay lines.
    if (geometry.length === 0)
      geometry = segments.map((segment) => `<LineString><coordinates>${kmlCoordinates(segment)}</coordinates></LineString>`);
  } else {
    // A recording's times go with it, as a gx:Track for each segment that has one at every point.
    const times = line.properties.coordinateProperties?.times;
    const timesOf = (index: number) =>
      (line.geometry.type === "LineString" ? times : (times as Array<Array<string | null>> | undefined)?.[index]) as
        | Array<string | null>
        | undefined;
    geometry = segments.map(
      (segment, index) =>
        kmlTrack(segment, timesOf(index)) ??
        `<LineString><tessellate>1</tessellate><coordinates>${kmlCoordinates(segment)}</coordinates></LineString>`,
    );
  }
  const shape = geometry.length === 1 ? geometry[0] : `<MultiGeometry>${geometry.join("")}</MultiGeometry>`;
  const data = kmlData({ recorded: line.properties._recorded, time: gpxTime(line.properties.time) }, `${indent}  `);
  return `${indent}<Placemark>\n${kmlText("name", line.properties.name, `${indent}  `)}${kmlText("description", describe(line.properties.desc, line.properties.src), `${indent}  `)}${indent}  <styleUrl>#${style}</styleUrl>\n${data}${indent}  ${shape}\n${indent}</Placemark>\n`;
}

/** A KML file in pieces, a route at a time: joined, the file. */
export function* writeKml(bundle: ExportBundle): Generator<string> {
  let xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">\n<Document>\n';
  xml += kmlText("name", bundle.name, "  ") + kmlText("description", bundle.description, "  ");
  const colors = [...new Set(bundle.routes.map((route) => route.color))];
  for (const color of colors) {
    const hex = MARKER_COLOR_HEX[color];
    xml += `  <Style id="route-${color}"><LineStyle><color>${kmlColor(hex, "ff")}</color><width>3</width></LineStyle><PolyStyle><color>${kmlColor(hex, "40")}</color></PolyStyle></Style>\n`;
  }
  // After the styles, as KML orders a feature's parts, and before the folders, so a reader knows whose file it is.
  xml += kmlData({ file: 1 }, "  ");
  yield xml;
  for (const [index, route] of bundle.routes.entries()) {
    const { lines, waypoints } = bundle.content(index);
    let folder = `  <Folder>\n${kmlText("name", route.name, "    ")}${kmlText("description", route.description, "    ")}${kmlData({ route: index, color: route.color }, "    ")}`;
    for (const line of lines) folder += kmlLine(line, `route-${route.color}`, "    ");
    for (const waypoint of waypoints) folder += kmlPoint(waypoint, "    ");
    yield `${folder}  </Folder>\n`;
  }
  if (bundle.places.length > 0) {
    let folder = `  <Folder>\n    <name>Saved places</name>\n${kmlData({ places: 1 }, "    ")}`;
    for (const place of bundle.places) folder += kmlPoint(place, "    ");
    yield `${folder}  </Folder>\n`;
  }
  yield "</Document>\n</kml>\n";
}

// ── GeoJSON ──

/** Positions as RFC 7946 asks: longitude, latitude, then height, no more than seven places. */
const round = (positions: Position[]) =>
  positions.map((position) => position.map((value, index) => Number(value.toFixed(index < 2 ? 7 : 2))));

const pointFeature = (place: GpxWaypoint, properties: Record<string, unknown>, outpost: Record<string, unknown>, time?: string) => ({
  type: "Feature",
  geometry: {
    type: "Point",
    coordinates: round([place.elevation === undefined ? [place.lon, place.lat] : [place.lon, place.lat, place.elevation]])[0],
  },
  properties: {
    ...properties,
    name: place.name,
    description: place.description ?? "",
    ...(place.sym ? { sym: place.sym } : {}),
    ...(time ? { time } : {}),
    outpost,
  },
});

/** A line's own marks, and its times (as `coordinateProperties`, the way other GeoJSON writers put them). */
const lineExtras = (line: GpxDocument["lines"][number], index: number) => {
  const time = gpxTime(line.properties.time);
  const times = line.properties.coordinateProperties?.times;
  return {
    ...(time ? { time } : {}),
    ...(times ? { coordinateProperties: { times } } : {}),
    outpost: { route: index, ...(line.properties._recorded ? { recorded: true } : {}) },
  };
};

/**
 * A GeoJSON file in pieces, a route at a time: joined, the same text as `JSON.stringify` gives the whole collection.
 * Outpost's routes are named in the `outpost` member before the features, so a reader knows them as it reaches them.
 */
export function* writeGeoJson(bundle: ExportBundle): Generator<string> {
  // Outpost's routes, by number: what each feature's `outpost.route` says it is part of.
  const outpost = { routes: bundle.routes.map((route) => ({ name: route.name, description: route.description, color: route.color })) };
  yield `{"type":"FeatureCollection","name":${JSON.stringify(bundle.name)}${bundle.description ? `,"description":${JSON.stringify(bundle.description)}` : ""},"outpost":${JSON.stringify(outpost)},"features":[`;
  let separator = "";
  const each = (features: unknown[]) => {
    let text = "";
    for (const feature of features) {
      text += separator + JSON.stringify(feature);
      separator = ",";
    }
    return text;
  };
  for (const [index, route] of bundle.routes.entries()) {
    const features: unknown[] = [];
    const { lines, waypoints } = bundle.content(index);
    const about = { route: route.name, color: MARKER_COLOR_HEX[route.color] };
    for (const line of lines) {
      const segments = segmentsOf(line);
      const properties = {
        ...about,
        name: line.properties.name ?? route.name,
        description: describe(line.properties.desc, line.properties.src),
        ...lineExtras(line, index),
      };
      const areas = line.properties._outline ? outlineAreas(segments) : [];
      if (areas.length > 0) {
        features.push({
          type: "Feature",
          geometry:
            areas.length === 1
              ? { type: "Polygon", coordinates: areas[0]!.map(round) }
              : { type: "MultiPolygon", coordinates: areas.map((area) => area.map(round)) },
          properties: { kind: "area", ...properties },
        });
        continue;
      }
      features.push({
        type: "Feature",
        geometry:
          segments.length === 1
            ? { type: "LineString", coordinates: round(segments[0]!) }
            : { type: "MultiLineString", coordinates: segments.map(round) },
        properties: { kind: "route", ...properties },
      });
    }
    for (const waypoint of waypoints)
      features.push(pointFeature(waypoint, { kind: "waypoint", ...about }, { route: index }, gpxTime(waypoint.time)));
    const text = each(features);
    if (text) yield text;
  }
  const features: unknown[] = [];
  for (const place of bundle.places) {
    const mark = place.place ?? {};
    features.push(
      pointFeature(place, { kind: "place" }, { place: { color: mark.color, icon: mark.icon, favourite: mark.favorite === true } }),
    );
  }
  yield `${each(features)}]}\n`;
}

export const EXPORT_TYPES: Record<
  ExportFormat,
  { extension: string; contentType: string; write: (bundle: ExportBundle) => Generator<string> }
> = {
  kml: { extension: "kml", contentType: "application/vnd.google-earth.kml+xml; charset=utf-8", write: writeKml },
  geojson: { extension: "geojson", contentType: "application/geo+json; charset=utf-8", write: writeGeoJson },
};
