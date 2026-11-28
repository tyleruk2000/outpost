/**
 * The ground in sight of an estimated radio range as polygons, for the range's files (range-files.ts). Kept apart from
 * the files' words so that a worker can trace it (range-files.worker.ts): it needs nothing but the answer.
 */
import { destinationPoint, rangeGrid, type SightRange } from "@outpost/shared";

/** A closed ring of [longitude, latitude], the first corner repeated at the end. */
export type Ring = Array<[number, number]>;

export const round = (value: number) => Number(value.toFixed(6));

export function corner(range: SightRange, bearingDeg: number, meters: number): [number, number] {
  const at = destinationPoint(range.at, bearingDeg, meters);
  return [round(at.lon), round(at.lat)];
}

export function closed(points: Array<[number, number]>): Ring {
  return points.length === 0 ? [] : [...points, points[0]!];
}

/** One patch of ground in sight: its outer ring anticlockwise, and the ground hidden inside it as holes, clockwise. */
export interface SeenPolygon {
  outer: Ring;
  holes: Ring[];
}

/**
 * The smallest patch in sight, or pocket hidden inside one, that the files keep: a hectare (100 m by 100 m). Broken
 * ground can be thousands of patches of a few readings each, which made files of megabytes that other apps choke on;
 * a patch that small is under the width of a line in most apps at the scale a range is looked at.
 */
export const SEEN_MIN_SQUARE_METERS = 10_000;
/** Edges are simplified to within this many metres (half the finest reading's depth), corners that add less dropped. */
export const SEEN_SIMPLIFY_METERS = 5;
/**
 * The most corners the ground in sight is given with. Past it (very broken ground), the smallest patches and holes are
 * left out until it fits, largest kept first, and the files say how large the smallest kept is: the GPX then stays
 * near a megabyte and the KML under one.
 */
export const SEEN_MAX_CORNERS = 20_000;

/** The ground in sight as polygons, and what was left out of it to keep the files a sensible size. */
export interface SeenGround {
  polygons: SeenPolygon[];
  /** The smallest patch or hole kept, in square metres: `SEEN_MIN_SQUARE_METERS`, or more on very broken ground. */
  smallestSquareMeters: number;
  /** The share of the area of the patches in sight that is in patches left out, 0 to 1. */
  leftOutShare: number;
}

/** The ground in sight as polygons (see `seenGround`). */
export function seenPolygons(range: SightRange): SeenPolygon[] {
  return seenGround(range).polygons;
}

/**
 * The shaded ground itself, as polygons: the viewshed's cells (one bearing wide, one reading deep, as the map's
 * shading reads them) joined into patches and traced round. Each reading on a bearing stands for half a step either
 * side along it (as `seenRunsOf`) and half a bearing either side across; the first reaches in to the aerial.
 *
 * Traced with the ground in sight always on the left, so that outer rings come out anticlockwise and holes clockwise,
 * as GeoJSON (RFC 7946) asks and KML advises; where two patches touch only at a corner they are kept apart, and a ring
 * that would pass through a point twice (two hidden wedges reaching in to the aerial, where every first reading
 * meets) is split there, so that no ring crosses or touches itself. Patches and holes under
 * `SEEN_MIN_SQUARE_METERS` are left out and edges simplified to within `SEEN_SIMPLIFY_METERS`; on very broken ground
 * more of the smallest go, to keep within `SEEN_MAX_CORNERS`. Empty with no terrain or nothing in sight.
 */
export function seenGround(range: SightRange): SeenGround {
  if (range.coverage === "none" || range.bearingCount === 0)
    return { polygons: [], smallestSquareMeters: SEEN_MIN_SQUARE_METERS, leftOutShare: 0 };
  const grid = rangeGrid(range);
  const bearings = grid.bearingCount;
  const count = grid.distances.length;
  const width = count + 1;
  // The edges between readings: 0 at the aerial, then half way between readings, then the last reading.
  const edges = [0];
  for (let index = 1; index < count; index += 1) edges.push((grid.distances[index - 1]! + grid.distances[index]!) / 2);
  edges.push(grid.distances[count - 1] ?? 0);
  // Read once into a plain array: the grid's own reading decodes bits on every call.
  const cells = new Uint8Array(bearings * count);
  for (let x = 0; x < bearings; x += 1) for (let y = 0; y < count; y += 1) if (grid.seen(x, y)) cells[x * count + y] = 1;
  const seen = (x: number, y: number) => y >= 0 && y < count && cells[(((x % bearings) + bearings) % bearings) * count + y] === 1;

  // Directed edges between corners (x across the bearings, wrapping; y out along them), the ground in sight on the left.
  const key = (x: number, y: number) => (((x % bearings) + bearings) % bearings) * width + y;
  const outgoing = new Map<number, number[]>();
  // Each edge as its end and its direction, packed: [to, dx, dy].
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const from = key(x0, y0);
    let list = outgoing.get(from);
    if (!list) {
      list = [];
      outgoing.set(from, list);
    }
    list.push(key(x1, y1), x1 - x0, y1 - y0);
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
  const local = localMeters(range.at);

  let rings: Array<{ ring: Ring; area: number }> = [];
  let seenTotal = 0;
  let leftOut = 0;
  for (const [start, list] of outgoing) {
    while (list.length > 0) {
      let dx = list[list.length - 2]!;
      let dy = list[list.length - 1]!;
      let to = list[list.length - 3]!;
      list.length -= 3;
      const corners: number[] = [start];
      // Follows the edges round until it comes back to where it began.
      for (let guard = 0; guard < 4 * bearings * width; guard += 1) {
        if (to === start) break;
        corners.push(to);
        const next = outgoing.get(to);
        if (!next || next.length === 0) break;
        // Where four cells meet corner to corner, the sharpest turn to the left keeps the two patches apart.
        let chosen = 0;
        let best = Number.NEGATIVE_INFINITY;
        for (let index = 0; index < next.length; index += 3) {
          const ox = next[index + 1]!;
          const oy = next[index + 2]!;
          const score = 2 * (dx * oy - dy * ox) + (dx * ox + dy * oy);
          if (score > best) {
            best = score;
            chosen = index;
          }
        }
        to = next[chosen]!;
        dx = next[chosen + 1]!;
        dy = next[chosen + 2]!;
        next.splice(chosen, 3);
      }
      for (const loop of splitAtRepeats(corners, (corner) => corner)) {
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
        // Corners that are one point once in longitude and latitude (the aerial): split there too.
        for (const part of splitAtRepeats(points, ([x, y]) => `${x},${y}`)) {
          if (part.length < 3) continue;
          const area = ringArea(closed(part));
          if (area > 0) seenTotal += area * local.squareMetersPerDegree;
          if (Math.abs(area) * local.squareMetersPerDegree < SEEN_MIN_SQUARE_METERS) {
            if (area > 0) leftOut += area * local.squareMetersPerDegree;
            continue;
          }
          const simple = simplifyRing(part, local, SEEN_SIMPLIFY_METERS);
          if (simple.length < 3) continue;
          const ring = closed(simple);
          const simpleArea = ringArea(ring);
          // A ring that simplifying turned inside out, or shrank to nothing, is left as it was.
          rings.push(Math.sign(simpleArea) === Math.sign(area) ? { ring, area: simpleArea } : { ring: closed(part), area });
        }
      }
    }
  }

  // Within the most corners: the largest patches and holes first, until the next would not fit.
  let smallestSquareMeters = SEEN_MIN_SQUARE_METERS;
  let corners = rings.reduce((sum, each) => sum + each.ring.length, 0);
  if (corners > SEEN_MAX_CORNERS) {
    rings.sort((a, b) => Math.abs(b.area) - Math.abs(a.area));
    corners = 0;
    let kept = 0;
    while (kept < rings.length && corners + rings[kept]!.ring.length <= SEEN_MAX_CORNERS) {
      corners += rings[kept]!.ring.length;
      kept += 1;
    }
    for (const each of rings.slice(kept)) if (each.area > 0) leftOut += each.area * local.squareMetersPerDegree;
    if (kept < rings.length) smallestSquareMeters = Math.abs(rings[kept - 1]?.area ?? 0) * local.squareMetersPerDegree;
    rings = rings.slice(0, kept);
  }

  // Each hole in the smallest patch round it, looked for among those whose box holds it first.
  const outers = rings
    .filter((each) => each.area > 0)
    .sort((a, b) => a.area - b.area)
    .map((each) => ({ polygon: { outer: each.ring, holes: [] as Ring[] }, box: ringBox(each.ring) }));
  for (const { ring: hole, area } of rings) {
    if (area >= 0) continue;
    const [px, py] = ringInside(hole);
    const around = outers.find(
      ({ polygon, box }) => px >= box[0] && px <= box[2] && py >= box[1] && py <= box[3] && pointInRing([px, py], polygon.outer),
    );
    around?.polygon.holes.push(hole);
  }
  // Largest first, as the ground reads outward from the aerial.
  return {
    polygons: outers.reverse().map((each) => each.polygon),
    smallestSquareMeters,
    leftOutShare: seenTotal > 0 ? leftOut / seenTotal : 0,
  };
}

/** Metres to a degree near a point, for areas and for simplifying. */
function localMeters(at: { lat: number }) {
  const y = 111_320;
  const x = y * Math.cos((at.lat * Math.PI) / 180);
  return { x, y, squareMetersPerDegree: 0.5 * x * y };
}

/** West, south, east and north of a ring. */
function ringBox(ring: Ring): [number, number, number, number] {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ring) {
    if (x < west) west = x;
    if (x > east) east = x;
    if (y < south) south = y;
    if (y > north) north = y;
  }
  return [west, south, east, north];
}

/**
 * A ring (not closed) with the corners that lie within `tolerance` metres of the line between their neighbours left
 * out (Douglas and Peucker), split at its first corner and the one furthest from it so that the ring stays a ring.
 */
function simplifyRing(points: Array<[number, number]>, scale: { x: number; y: number }, tolerance: number): Array<[number, number]> {
  const n = points.length;
  if (n <= 4) return points;
  const [ax, ay] = points[0]!;
  let far = 1;
  let farthest = -1;
  for (let index = 1; index < n; index += 1) {
    const d = Math.hypot((points[index]![0] - ax) * scale.x, (points[index]![1] - ay) * scale.y);
    if (d > farthest) {
      farthest = d;
      far = index;
    }
  }
  const keep = new Uint8Array(n + 1);
  keep[0] = 1;
  keep[far] = 1;
  keep[n] = 1;
  const at = (index: number) => points[index % n]!;
  const stack: Array<[number, number]> = [
    [0, far],
    [far, n],
  ];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    if (last - first < 2) continue;
    const [x0, y0] = at(first);
    const [x1, y1] = at(last);
    const ex = (x1 - x0) * scale.x;
    const ey = (y1 - y0) * scale.y;
    const length = Math.hypot(ex, ey);
    let worst = -1;
    let worstAt = first;
    for (let index = first + 1; index < last; index += 1) {
      const [x, y] = at(index);
      const px = (x - x0) * scale.x;
      const py = (y - y0) * scale.y;
      const d = length === 0 ? Math.hypot(px, py) : Math.abs(px * ey - py * ex) / length;
      if (d > worst) {
        worst = d;
        worstAt = index;
      }
    }
    if (worst > tolerance) {
      keep[worstAt] = 1;
      stack.push([first, worstAt], [worstAt, last]);
    }
  }
  const kept: Array<[number, number]> = [];
  for (let index = 0; index < n; index += 1) if (keep[index]) kept.push(points[index]!);
  return kept;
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
 * A loop that comes back through a corner it has passed (a patch that wraps round and touches itself, or the aerial
 * where every first reading meets) as loops that meet there, so that no ring touches itself.
 */
function splitAtRepeats<T>(corners: T[], keyOf: (corner: T) => number | string): T[][] {
  const loops: T[][] = [];
  const stack: T[] = [];
  const at = new Map<number | string, number>();
  for (const corner of corners) {
    const name = keyOf(corner);
    const earlier = at.get(name);
    if (earlier !== undefined) {
      const loop = stack.splice(earlier);
      for (const each of loop) at.delete(keyOf(each));
      loops.push(loop);
    }
    at.set(name, stack.length);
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
