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
 * KML writes longitude before latitude ("lon,lat"); GPX gives each as an attribute.
 */
import { destinationPoint, rangeGrid, type SightRange } from "@outpost/shared";
import { formatHeight, formatKm, rangeExtent, typicalOf } from "@/features/repeaters/map/range";
import { escapeXml } from "../recording/gpx";

/** A closed ring of [longitude, latitude], the first corner repeated at the end. */
export type Ring = Array<[number, number]>;

const round = (value: number) => Number(value.toFixed(6));

function corner(range: SightRange, bearingDeg: number, meters: number): [number, number] {
  const at = destinationPoint(range.at, bearingDeg, meters);
  return [round(at.lon), round(at.lat)];
}

function closed(points: Array<[number, number]>): Ring {
  return points.length === 0 ? [] : [...points, points[0]!];
}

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
  return { outline, typical: typical && typical > 0 ? { meters: typical, ring: circle(range, typical) } : null };
}

/** One patch of ground in sight: its outer ring anticlockwise, and the ground hidden inside it as holes, clockwise. */
export interface SeenPolygon {
  outer: Ring;
  holes: Ring[];
}

/**
 * The shaded ground itself, as polygons: the viewshed's cells (one bearing wide, one reading deep, as the map's
 * shading reads them) joined into patches and traced round. Each reading on a bearing stands for half a step either
 * side along it (as `seenRunsOf`) and half a bearing either side across; the first reaches in to the aerial.
 *
 * Traced with the ground in sight always on the left, so that outer rings come out anticlockwise and holes clockwise,
 * as GeoJSON (RFC 7946) asks and KML advises; where two patches touch only at a corner they are kept apart, so that no
 * ring crosses or touches itself. Corners along a bearing that add nothing (straight on along it) are left out.
 * Empty with no terrain or nothing in sight.
 */
export function seenPolygons(range: SightRange): SeenPolygon[] {
  if (range.coverage === "none" || range.bearingCount === 0) return [];
  const grid = rangeGrid(range);
  const bearings = grid.bearingCount;
  const count = grid.distances.length;
  // The edges between readings: 0 at the aerial, then half way between readings, then the last reading.
  const edges = [0];
  for (let index = 1; index < count; index += 1) edges.push((grid.distances[index - 1]! + grid.distances[index]!) / 2);
  edges.push(grid.distances[count - 1] ?? 0);
  const seen = (bearing: number, index: number) => index >= 0 && index < count && grid.seen(bearing, index);

  // Directed edges between corners (x across the bearings, wrapping; y out along them), the ground in sight on the left.
  const key = (x: number, y: number) => (((x % bearings) + bearings) % bearings) * (count + 1) + y;
  const outgoing = new Map<number, Array<{ to: [number, number]; dx: number; dy: number }>>();
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const from = key(x0, y0);
    const list = outgoing.get(from) ?? [];
    list.push({ to: [x1, y1], dx: x1 - x0, dy: y1 - y0 });
    outgoing.set(from, list);
  };
  for (let x = 0; x < bearings; x += 1)
    for (let y = 0; y < count; y += 1) {
      if (!seen(x, y)) continue;
      if (!seen(x, y - 1)) add(x, y, x + 1, y);
      if (!seen(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!seen(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!seen(x - 1, y)) add(x, y + 1, x, y);
    }

  const step = 360 / bearings;
  const pointAt = (x: number, y: number): [number, number] => {
    const meters = edges[y]!;
    if (meters === 0) return [round(range.at.lon), round(range.at.lat)];
    return corner(range, ((((x - 0.5) * step) % 360) + 360) % 360, meters);
  };

  const rings: Ring[] = [];
  const width = count + 1;
  for (const [start, list] of outgoing) {
    while (list.length > 0) {
      let edge = list.pop()!;
      const corners: number[] = [start];
      // Follows the edges round until it comes back to where it began.
      for (let guard = 0; guard < 4 * bearings * width; guard += 1) {
        const at = key(edge.to[0], edge.to[1]);
        if (at === start) break;
        corners.push(at);
        const next = outgoing.get(at);
        if (!next || next.length === 0) break;
        // Where four cells meet corner to corner, the sharpest turn to the left keeps the two patches apart.
        let chosen = 0;
        let best = Number.NEGATIVE_INFINITY;
        next.forEach((option, index) => {
          const score = 2 * (edge.dx * option.dy - edge.dy * option.dx) + (edge.dx * option.dx + edge.dy * option.dy);
          if (score > best) {
            best = score;
            chosen = index;
          }
        });
        edge = next.splice(chosen, 1)[0]!;
      }
      for (const loop of splitAtRepeats(corners)) {
        // Into longitude and latitude, leaving out corners straight on along a bearing; the readings at the aerial
        // are all one point, and repeats are dropped.
        const points: Array<[number, number]> = [];
        loop.forEach((corner, index) => {
          const x = Math.floor(corner / width);
          const before = loop[(index - 1 + loop.length) % loop.length]!;
          const after = loop[(index + 1) % loop.length]!;
          if (Math.floor(before / width) === x && Math.floor(after / width) === x) return;
          const point = pointAt(x, corner % width);
          const previous = points.at(-1);
          if (!previous || previous[0] !== point[0] || previous[1] !== point[1]) points.push(point);
        });
        while (points.length > 1 && points[0]![0] === points.at(-1)![0] && points[0]![1] === points.at(-1)![1]) points.pop();
        if (points.length >= 3) rings.push(closed(points));
      }
    }
  }

  const outers = rings.filter((ring) => ringArea(ring) > 0);
  const polygons: SeenPolygon[] = outers.map((outer) => ({ outer, holes: [] }));
  for (const hole of rings.filter((ring) => ringArea(ring) < 0)) {
    // In the smallest patch round it: a hole's corners are inside its patch or on its edge, never outside it.
    const probe = ringInside(hole);
    const around = polygons.filter((polygon) => pointInRing(probe, polygon.outer)).sort((a, b) => ringArea(a.outer) - ringArea(b.outer))[0];
    around?.holes.push(hole);
  }
  return polygons;
}

/** Twice the signed area of a ring in degrees, positive anticlockwise (longitude east, latitude north). */
export function ringArea(ring: Ring): number {
  let sum = 0;
  for (let index = 0; index + 1 < ring.length; index += 1) {
    const [x0, y0] = ring[index]!;
    const [x1, y1] = ring[index + 1]!;
    sum += x0 * y1 - x1 * y0;
  }
  return sum;
}

/** Whether a point is inside a ring, by the crossings of a line due east from it. */
export function pointInRing([x, y]: [number, number], ring: Ring): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const [xi, yi] = ring[index]!;
    const [xj, yj] = ring[previous]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * A loop of corners that comes back through a corner it has passed (a patch that wraps round and touches itself) as
 * two loops that meet there, so that no ring touches itself.
 */
function splitAtRepeats(corners: number[]): number[][] {
  const loops: number[][] = [];
  const stack: number[] = [];
  const at = new Map<number, number>();
  for (const corner of corners) {
    const earlier = at.get(corner);
    if (earlier !== undefined) {
      const loop = stack.splice(earlier);
      for (const each of loop) at.delete(each);
      loops.push(loop);
    }
    at.set(corner, stack.length);
    stack.push(corner);
  }
  if (stack.length > 0) loops.push(stack);
  return loops;
}

/**
 * A point just off a hole's longest edge on the side of the ground in sight round it (on the left of every edge), to
 * find which patch holds the hole. Nudged by about 10 cm, well within the narrowest reading anywhere but at the aerial.
 */
function ringInside(ring: Ring): [number, number] {
  let longest = 0;
  let at: [number, number] = ring[0]!;
  for (let index = 0; index + 1 < ring.length; index += 1) {
    const [x0, y0] = ring[index]!;
    const [x1, y1] = ring[index + 1]!;
    const length = Math.hypot(x1 - x0, y1 - y0);
    if (length > longest) {
      longest = length;
      const nudge = 1e-6;
      at = [(x0 + x1) / 2 - ((y1 - y0) / length) * nudge, (y0 + y1) / 2 + ((x1 - x0) / length) * nudge];
    }
  }
  return at;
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
export function rangeFileDescription({ range, aerialMeters, station }: RangeFileInput): string {
  const estimate = `Estimated radio range from Outpost: line of sight only, for an aerial ${formatHeight(aerialMeters)} above the ground and the other station (${station}). An estimate, not a promise.`;
  if (range.coverage === "none" || range.bearingCount === 0)
    return `${estimate} No terrain was held here, so it is the smooth-Earth radio horizon, as if the ground were flat all round.`;
  return `${estimate} The ground in sight is given as shapes, with holes where nearer ground hides it, read along ${range.bearingCount} bearings; the outline joins the furthest ground in sight on each.`;
}

const OUTLINE_NAME = (range: SightRange) =>
  range.coverage === "none" || range.bearingCount === 0 ? "Smooth-Earth radio horizon" : "Furthest ground in sight";

/**
 * GPX 1.1: the point as a waypoint; the ground in sight as one track with a closed segment for each ring; the outline
 * and the typical range each a track of one closed segment. Null when there is nothing to draw.
 */
export function rangeGpx(input: RangeFileInput): string | null {
  const shapes = rangeShapes(input.range);
  if (!shapes) return null;
  const name = escapeXml(input.name);
  const description = escapeXml(rangeFileDescription(input));
  const { lat, lon } = input.range.at;
  const segment = (ring: Ring) =>
    [
      "    <trkseg>\n",
      ...ring.map(([x, y]) => `      <trkpt lat="${y.toFixed(6)}" lon="${x.toFixed(6)}"></trkpt>\n`),
      "    </trkseg>\n",
    ].join("");
  const track = (title: string, ring: Ring) => `  <trk>\n    <name>${escapeXml(title)}</name>\n${segment(ring)}  </trk>\n`;
  const seen = seenPolygons(input.range);
  const ground = input.range.groundMeters;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<gpx version="1.1" creator="Outpost" xmlns="http://www.topografix.com/GPX/1/1">\n',
    `  <metadata>\n    <name>${name}</name>\n    <desc>${description}</desc>\n  </metadata>\n`,
    `  <wpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">${ground === null ? "" : `<ele>${ground.toFixed(1)}</ele>`}<name>${name}</name><desc>${description}</desc></wpt>\n`,
    seen.length > 0
      ? [
          `  <trk>\n    <name>Ground in sight</name>\n    <desc>Each segment is one ring: the edge of a patch in sight, or of ground hidden inside one.</desc>\n`,
          ...seen.flatMap((polygon) => [polygon.outer, ...polygon.holes]).map(segment),
          "  </trk>\n",
        ].join("")
      : "",
    track(OUTLINE_NAME(input.range), shapes.outline),
    shapes.typical ? track(`Typical range, ${formatKm(shapes.typical.meters)}`, shapes.typical.ring) : "",
    "</gpx>\n",
  ].join("");
}

/**
 * KML 2.2: the point, the ground in sight as filled polygons with their holes, the outline as an unfilled polygon, and
 * the typical range as a line. Null when there is nothing to draw.
 */
export function rangeKml(input: RangeFileInput): string | null {
  const shapes = rangeShapes(input.range);
  if (!shapes) return null;
  const seen = seenPolygons(input.range);
  const name = escapeXml(input.name);
  const description = escapeXml(rangeFileDescription(input));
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
      ? `  <Placemark>\n    <name>Ground in sight</name>\n    <styleUrl>#seen</styleUrl>\n    <MultiGeometry>\n${seen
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
      ? `  <Placemark>\n    <name>${escapeXml(`Typical range, ${formatKm(shapes.typical.meters)}`)}</name>\n    <LineString><tessellate>1</tessellate><coordinates>${coordinates(shapes.typical.ring)}</coordinates></LineString>\n  </Placemark>\n`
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
