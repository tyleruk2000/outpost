/**
 * An estimated radio range as files for other map apps: GPX 1.1 and KML 2.2, made on this device from the answer
 * already on screen, so nothing is fetched to make them.
 *
 * The QR code holds only the point and the heights; these hold the shape: the ground in sight itself, as the map's
 * shading has it (patches, with holes where nearer ground hides what is inside them: polygons in KML, a closed track
 * segment for each ring in GPX, which has no polygons), the outline round the furthest ground in sight on each
 * bearing, the typical-range circle and the point itself. With no terrain it is the smooth-Earth radio horizon, a
 * plain circle, and nothing is shaded.
 *
 * Given a radio's reach as the map draws it (`drawnRange`), the same shapes are of the ground within reach at weak or
 * better, traced the same way, and the files' names and words say so and name the radio; the strengths are not told
 * apart in them.
 *
 * KML writes longitude before latitude ("lon,lat"); GPX gives each as an attribute.
 */
import { escapeXml, rangeRadio, type SightRange } from "@outpost/shared";
import {
  formatHeight,
  formatKm,
  isIntoRepeater,
  isReachDrawn,
  radioAssumptions,
  rangeExtent,
  reachPromiseWords,
  reachSurroundingsWords,
  typicalOf,
  typicalStopsAtTerrain,
} from "@/features/repeaters/map/range";
import { closed, corner, type Ring, SEEN_MIN_SQUARE_METERS, SEEN_SIMPLIFY_METERS, type SeenGround, seenGround } from "./seen-ground";

export {
  pointInRing,
  type Ring,
  ringArea,
  SEEN_MAX_CORNERS,
  SEEN_MIN_SQUARE_METERS,
  type SeenGround,
  type SeenPolygon,
  seenGround,
  seenPolygons,
} from "./seen-ground";

const circle = (range: SightRange, meters: number, steps = 180): Ring =>
  closed(Array.from({ length: steps }, (_, index) => corner(range, (index * 360) / steps, meters)));

export interface RangeShapes {
  /** The furthest ground in sight on each bearing, or the smooth-Earth horizon with no terrain. */
  outline: Ring;
  /** The typical range (half the directions reach further), or null with no terrain or none in sight. */
  typical: { meters: number; ring: Ring } | null;
}

/** The shapes the files hold, or null when no ground is in sight and there is nothing to draw. */
export function rangeShapes(range: SightRange): RangeShapes | null {
  if (range.coverage === "none" || range.bearingCount === 0) {
    const meters = rangeExtent(range);
    return meters > 0 ? { outline: circle(range, meters, 96), typical: null } : null;
  }
  if (rangeExtent(range) <= 0) return null;
  const outline = closed(range.bearings.map((bearing) => corner(range, bearing.bearingDeg, bearing.furthestMeters)));
  const typical = typicalOf(range);
  // Not where the terrain held runs out first: the circle would be the terrain's edge (`typicalStopsAtTerrain`).
  return {
    outline,
    typical: typical && typical > 0 && !typicalStopsAtTerrain(range) ? { meters: typical, ring: circle(range, typical) } : null,
  };
}

/** The files and how many points the GPX's tracks hold, the ground in sight worked out once for both. */
export interface RangeFiles {
  gpx: string;
  kml: string;
  /** Every point of every track in the GPX: what a GPS unit counts against its limit. */
  trackPoints: number;
}

/**
 * Both files from one answer, the polygons traced once (or handed over, traced by the worker: range-files-worker.ts).
 * Null when there is nothing to draw.
 */
export function rangeFiles(input: RangeFileInput, seen = seenGround(input.range)): RangeFiles | null {
  const gpx = rangeGpx(input, seen);
  const kml = rangeKml(input, seen);
  if (!gpx || !kml) return null;
  return { gpx, kml, trackPoints: (gpx.match(/<trkpt /g) ?? []).length };
}

export interface RangeFileInput {
  range: SightRange;
  /** "Estimated range", or a saved place's name. */
  name: string;
  aerialMeters: number;
  /** The other station, in words: "handheld, 1.5 m". */
  station: string;
}

/** What the files say they are, in a sentence or two. */
export function rangeFileDescription({ range, aerialMeters, station }: RangeFileInput, ground?: SeenGround): string {
  const smallest = ground?.smallestSquareMeters ?? SEEN_MIN_SQUARE_METERS;
  if (isReachDrawn(range)) {
    const radio = rangeRadio(range.reach!.radio);
    const share = ground && ground.leftOutShare >= 0.005 ? `, ${Math.round(ground.leftOutShare * 100)}% of the ground within reach` : "";
    // What the reach promises and where its surroundings came from, as the answer says.
    const allowed = [
      reachPromiseWords(range.reach),
      reachSurroundingsWords(range.reach, isIntoRepeater(range) ? "the repeater's aerial" : "the aerial"),
    ]
      .map((words) => (words ? ` ${words}.` : ""))
      .join("");
    if (isIntoRepeater(range))
      return `Estimated repeater range from Outpost: where a ${radio.name} (${radioAssumptions(radio, "repeater")}) should get into the repeater, for the repeater's aerial ${formatHeight(aerialMeters)} above the ground and the handheld (${station}).${allowed} An estimate from a handheld's usual figures, not a measurement: being indoors or in a car and a poor aerial take some away. The ground within reach at weak signal or better is given as shapes, not graded by strength, with holes where it is out of reach, read along ${range.bearingCount} bearings; patches and holes under ${formatSquare(smallest)} are left out${share}, and edges simplified to within ${SEEN_SIMPLIFY_METERS} m. The outline joins the furthest reach on each bearing.`;
    return `Estimated radio range from Outpost: where a ${radio.name} (${radioAssumptions(radio)}) would reach, for an aerial ${formatHeight(aerialMeters)} above the ground and the other station (${station}).${allowed} An estimate from the radio's usual figures, not a measurement: being indoors or in a car and a poor aerial take some away. The ground within reach at weak signal or better is given as shapes, not graded by strength, with holes where it is out of reach, read along ${range.bearingCount} bearings; patches and holes under ${formatSquare(smallest)} are left out${share}, and edges simplified to within ${SEEN_SIMPLIFY_METERS} m. The outline joins the furthest reach on each bearing.`;
  }
  const estimate = `Estimated radio range from Outpost: line of sight only, for an aerial ${formatHeight(aerialMeters)} above the ground and the other station (${station}). An estimate, not a promise.`;
  if (range.coverage === "none" || range.bearingCount === 0)
    return `${estimate} No terrain was held here, so it is the smooth-Earth radio horizon, as if the ground were flat all round.`;
  const share = ground && ground.leftOutShare >= 0.005 ? `, ${Math.round(ground.leftOutShare * 100)}% of the ground in sight` : "";
  return `${estimate} The ground in sight is given as shapes, with holes where nearer ground hides it, read along ${range.bearingCount} bearings; patches and holes under ${formatSquare(smallest)} are left out${share}, and edges simplified to within ${SEEN_SIMPLIFY_METERS} m. The outline joins the furthest ground in sight on each bearing.`;
}

/** What the dashed circle is called in the files: the typical range of line of sight, or a radio's usual reach. */
const TYPICAL_NAME = (range: SightRange) => (isReachDrawn(range) ? "Usual reach" : "Typical range");

/** What the shaded ground is called in the files: in sight, or within a radio's reach. */
const GROUND_NAME = (range: SightRange) =>
  !isReachDrawn(range)
    ? "Ground in sight"
    : isIntoRepeater(range)
      ? `Where a ${rangeRadio(range.reach!.radio).name} should get into the repeater`
      : `Within reach of a ${rangeRadio(range.reach!.radio).name}`;

/** "1 ha", "2.5 ha", "12 ha". */
function formatSquare(squareMeters: number): string {
  const hectares = squareMeters / 10_000;
  return `${hectares < 10 ? Number(hectares.toFixed(1)) : Math.round(hectares)} ha`;
}

const OUTLINE_NAME = (range: SightRange) =>
  range.coverage === "none" || range.bearingCount === 0
    ? "Smooth-Earth radio horizon"
    : isReachDrawn(range)
      ? "Furthest reach"
      : "Furthest ground in sight";

/**
 * GPX 1.1: the point as a waypoint; the ground in sight as one track with a closed segment for each ring; the outline
 * and the typical range each a track of one closed segment. Null when there is nothing to draw.
 */
export function rangeGpx(input: RangeFileInput, ground = seenGround(input.range)): string | null {
  const seen = ground.polygons;
  const shapes = rangeShapes(input.range);
  if (!shapes) return null;
  const name = escapeXml(input.name);
  const description = escapeXml(rangeFileDescription(input, ground));
  const { lat, lon } = input.range.at;
  const segment = (ring: Ring) =>
    [
      "    <trkseg>\n",
      ...ring.map(([x, y]) => `      <trkpt lat="${y.toFixed(6)}" lon="${x.toFixed(6)}"></trkpt>\n`),
      "    </trkseg>\n",
    ].join("");
  const track = (title: string, ring: Ring) => `  <trk>\n    <name>${escapeXml(title)}</name>\n${segment(ring)}  </trk>\n`;
  const elevation = input.range.groundMeters;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<gpx version="1.1" creator="Outpost" xmlns="http://www.topografix.com/GPX/1/1">\n',
    `  <metadata>\n    <name>${name}</name>\n    <desc>${description}</desc>\n  </metadata>\n`,
    `  <wpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">${elevation === null ? "" : `<ele>${elevation.toFixed(1)}</ele>`}<name>${name}</name><desc>${description}</desc></wpt>\n`,
    seen.length > 0
      ? [
          isReachDrawn(input.range)
            ? `  <trk>\n    <name>${escapeXml(GROUND_NAME(input.range))}</name>\n    <desc>Each segment is one ring: the edge of a patch within reach, or of ground out of reach inside one.</desc>\n`
            : `  <trk>\n    <name>Ground in sight</name>\n    <desc>Each segment is one ring: the edge of a patch in sight, or of ground hidden inside one.</desc>\n`,
          ...seen.flatMap((polygon) => [polygon.outer, ...polygon.holes]).map(segment),
          "  </trk>\n",
        ].join("")
      : "",
    track(OUTLINE_NAME(input.range), shapes.outline),
    shapes.typical ? track(`${TYPICAL_NAME(input.range)}, ${formatKm(shapes.typical.meters)}`, shapes.typical.ring) : "",
    "</gpx>\n",
  ].join("");
}

/**
 * KML 2.2: the point, the ground in sight as filled polygons with their holes, the outline as an unfilled polygon, and
 * the typical range as a line. Null when there is nothing to draw.
 */
export function rangeKml(input: RangeFileInput, ground = seenGround(input.range)): string | null {
  const seen = ground.polygons;
  const shapes = rangeShapes(input.range);
  if (!shapes) return null;
  const name = escapeXml(input.name);
  const description = escapeXml(rangeFileDescription(input, ground));
  const coordinates = (ring: Ring) => ring.map(([x, y]) => `${x.toFixed(6)},${y.toFixed(6)}`).join(" ");
  const { lat, lon } = input.range.at;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<kml xmlns="http://www.opengis.net/kml/2.2">\n',
    `<Document>\n  <name>${name}</name>\n  <description>${description}</description>\n`,
    // The outline unfilled; the ground in sight in the range's green (#13905a, as aabbggrr), filled at 55% as on the map.
    '  <Style id="outline"><LineStyle><width>2</width></LineStyle><PolyStyle><fill>0</fill></PolyStyle></Style>\n',
    '  <Style id="seen"><LineStyle><color>ff5a9013</color><width>1</width></LineStyle><PolyStyle><color>8c5a9013</color></PolyStyle></Style>\n',
    `  <Placemark>\n    <name>${name}</name>\n    <Point><coordinates>${lon.toFixed(6)},${lat.toFixed(6)}</coordinates></Point>\n  </Placemark>\n`,
    seen.length > 0
      ? `  <Placemark>\n    <name>${escapeXml(GROUND_NAME(input.range))}</name>\n    <styleUrl>#seen</styleUrl>\n    <MultiGeometry>\n${seen
          .map(
            (polygon) =>
              `      <Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${coordinates(polygon.outer)}</coordinates></LinearRing></outerBoundaryIs>${polygon.holes
                .map(
                  (hole) => `<innerBoundaryIs><LinearRing><coordinates>${coordinates(hole)}</coordinates></LinearRing></innerBoundaryIs>`,
                )
                .join("")}</Polygon>\n`,
          )
          .join("")}    </MultiGeometry>\n  </Placemark>\n`
      : "",
    `  <Placemark>\n    <name>${escapeXml(OUTLINE_NAME(input.range))}</name>\n    <styleUrl>#outline</styleUrl>\n`,
    `    <Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${coordinates(shapes.outline)}</coordinates></LinearRing></outerBoundaryIs></Polygon>\n  </Placemark>\n`,
    shapes.typical
      ? `  <Placemark>\n    <name>${escapeXml(`${TYPICAL_NAME(input.range)}, ${formatKm(shapes.typical.meters)}`)}</name>\n    <LineString><tessellate>1</tessellate><coordinates>${coordinates(shapes.typical.ring)}</coordinates></LineString>\n  </Placemark>\n`
      : "",
    "</Document>\n</kml>\n",
  ].join("");
}

/** A name fit for a downloaded file: "Estimated range.kml", "Range from Hill top.gpx". */
export function rangeFileName(name: string, extension: "gpx" | "kml"): string {
  const cleaned = name
    .replace(/[^\p{L}\p{N} _.-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `${cleaned || "Estimated range"}.${extension}`;
}

/** Hands the browser a file to save. Made here; nothing is sent anywhere. */
export function downloadText(filename: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
