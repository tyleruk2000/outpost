/**
 * The map of a journey in the household book: the offline map installed on this device,
 * the full width of the text, with the straight line from home to the place the household
 * would go to drawn over it, both ends named and each night's stop numbered, and under the
 * line the route saved from home to the place where there is one, drawn as the route card
 * draws a route (bold ink on a white casing). The frame,
 * the scale bar and north are the nuclear, binder and repeater maps' own
 * (`mapFigureBlock`), and the picture under it is drawn by the same off-screen map
 * (journey-gather.ts).
 *
 * The frame takes in home, the place and every night's stop with a margin, and is then
 * widened or deepened to the shape of the picture, so a journey of any length and any
 * direction fits. The zoom follows from that; the screen checks it against the regions
 * installed before it draws.
 *
 * Pure: the picture comes in as data; nothing is fetched.
 */
import { type Bbox, type BookJourney, type BookStop, greatCirclePoint } from "@outpost/shared";
import type { Content } from "pdfmake/interfaces";
import { mapFigureBlock } from "@/features/nuclear/print-figures";
import { frameFor, type PictureSize, pictureSize } from "@/features/nuclear/print-frames";
import { type Frame, latitudeAt, longitudeAt, mercatorX, mercatorY } from "@/lib/map/scale";
import { PT_PER_MAP_PX } from "@/lib/pdf/paper";
import { PRINT_COLOURS as C, escapeSvg, figure, round, sheetItemsToSvg, svgText } from "@/lib/print-kit";
import { type BookRepeaterMap, type Box, type LabelWanted, labelSvg, type PlacedLabel, placeLabels, wordsWidth } from "./repeater-figure";

/** The offline map under a journey, drawn on the screen before the book is made. */
export interface BookJourneyMap extends BookRepeaterMap {
  /** A part of the picture with no offline map installed, said as a sentence; null where all of it is covered. */
  uncovered: string | null;
}

export interface JourneyRoute {
  home: { name: string; lat: number; lon: number };
  journey: BookJourney;
  /** Each night's stop at the fit pace. */
  stops: readonly BookStop[];
}

/** The most journeys given a map of their own: each is a map drawn off screen. Further ones keep the drawing. */
export const JOURNEY_MAPS_MOST = 12;
/** The least a journey's map is high, in points, however full its page. */
export const JOURNEY_MAP_LEAST_HEIGHT = 200;
/** How much lower the least is for a journey with a saved route drawn: its key row and words take the room. */
const ROUTED_LESS = 40;
/** The least it is high where the page has the room: lower than this, a map of a journey running east or west shows too little ground beside it. */
export const JOURNEY_MAP_USUAL_HEIGHT = 290;
/** The least ground a map shows across: about 3 km, so that a walk to the next street still has a map round it. */
const LEAST_SPAN_METERS = 3_000;
/** The margin round the journey, as a share of its span: room for the names at either end. */
const MARGIN = 0.16;
/** A name on the map is cut to this many letters; the page's heading has it whole. */
const LABEL_LETTERS = 34;

const NAME = 8.5;
const KEY = 6.5;
const KEY_ROW = 12;

/** A longitude brought to within half the world of another, so that a journey across the antimeridian is not drawn the long way round. */
const near = (lon: number, to: number) => lon - Math.round((lon - to) / 360) * 360;

/** A name short enough to sit on the map. */
export function shortName(name: string, letters = LABEL_LETTERS): string {
  const all = [...name.trim()];
  if (all.length <= letters) return all.join("");
  const cut = all.slice(0, letters - 3).join("");
  const space = cut.lastIndexOf(" ");
  return `${(space > letters / 2 ? cut.slice(0, space) : cut).trimEnd()}...`;
}

/**
 * How high a journey's map may be for the whole journey to stay on one page: the page's
 * height less what else the page holds (the heading and summary, the tables with a row for
 * each night, the vehicles, the key and caption), and less the section's title and its
 * note on the first journey's page.
 */
export function journeyMapMostHeight(input: {
  paper: "a4" | "letter";
  first: boolean;
  nights: number;
  vehicles: number;
  /** A saved route is drawn: a row more in the key, and a longer caption. */
  routed?: boolean;
}): number {
  const page = input.paper === "letter" ? 684 : 734;
  const rest =
    342 +
    Math.max(0, input.nights - 2) * 15 +
    input.nights * 1.5 +
    Math.max(0, input.vehicles - 1) * 14 +
    (input.first ? 148 : 0) +
    (input.routed ? ROUTED_LESS : 0);
  // A saved route's key row and words come out of the map on the fullest page: lower, but never less than a map can be read.
  return Math.max(JOURNEY_MAP_LEAST_HEIGHT - (input.routed ? ROUTED_LESS : 0), Math.min(360, Math.floor(page - rest)));
}

/** The points of the saved route drawn on a journey, where it has one. */
export const savedRoutePoints = (journey: BookJourney): Array<{ lat: number; lon: number }> =>
  (journey.route?.lines ?? []).flat().map(([lon, lat]) => ({ lat, lon }));

/** The ground a journey's map shows: home, the place, the night stops and any saved route, with a margin, in the shape of the picture. */
export function journeyMapBbox(route: JourneyRoute, aspect?: number): Bbox {
  const { home, journey } = route;
  const points = [home, journey, ...route.stops, ...savedRoutePoints(journey)].map((point) => ({
    lat: point.lat,
    lon: near(point.lon, home.lon),
  }));
  const lats = points.map((point) => point.lat);
  const lons = points.map((point) => point.lon);
  const [south, north, west, east] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const cos = Math.max(0.2, Math.cos((((south + north) / 2) * Math.PI) / 180));
  const least = LEAST_SPAN_METERS / 111_320;
  const padLat = Math.max((north - south) * MARGIN, least / 2 - (north - south) / 2);
  const padLon = Math.max((east - west) * MARGIN, least / cos / 2 - (east - west) / 2);
  const box: Bbox = [west - padLon, Math.max(-85, south - padLat), east + padLon, Math.min(85, north + padLat)];
  return aspect ? shaped(box, aspect) : box;
}

/**
 * A box grown about its middle to the shape of the picture (`aspect` is its width over its height on the map), holding
 * everything it held. East or west may run past the 180° meridian, as the map draws a journey across it; north and
 * south are slid back inside the map's limits.
 */
function shaped(box: Bbox, aspect: number): Bbox {
  const [left, right, top, bottom] = [mercatorX(box[0]), mercatorX(box[2]), mercatorY(box[3]), mercatorY(box[1])];
  const width = Math.min(1, Math.max(right - left, (bottom - top) * aspect));
  const height = width / aspect;
  const middleX = (left + right) / 2;
  const edge = mercatorY(90);
  const middleY = Math.min(Math.max((top + bottom) / 2, edge + height / 2), 1 - edge - height / 2);
  return [
    longitudeAt(middleX - width / 2),
    latitudeAt(middleY + height / 2),
    longitudeAt(middleX + width / 2),
    latitudeAt(middleY - height / 2),
  ];
}

/**
 * A journey's map: its picture's size on the page and the view it is drawn at. The picture is the full width of the
 * text and as high as the journey's own shape asks, between the least and `mostHeight`: a journey running north is
 * given a tall map, one running east a low one, and either way more ground is shown beside it, never a sliver.
 */
export function journeyMapFrame(route: JourneyRoute, measure: number, mostHeight: number): { bbox: Bbox; size: PictureSize; frame: Frame } {
  // A few points in from each side, so that the scale bar's 0 under the left edge is not cut.
  const width = measure - 8;
  const own = journeyMapBbox(route);
  const shape = (mercatorX(own[2]) - mercatorX(own[0])) / Math.max(1e-12, mercatorY(own[1]) - mercatorY(own[3]));
  // Not lower than the page has room for, up to `JOURNEY_MAP_USUAL_HEIGHT`: a journey running east would leave half its page empty.
  const height = Math.max(Math.min(mostHeight, JOURNEY_MAP_USUAL_HEIGHT), Math.min(mostHeight, width / shape));
  const bbox = journeyMapBbox(route, width / height);
  const size = pictureSize(bbox, width, height);
  return { bbox, size, frame: frameFor(bbox, size.pixels) };
}

export interface JourneyFigureInput {
  route: JourneyRoute;
  /** The picture drawn for this journey; null leaves the frame empty (the book prints its drawing of the line instead). */
  map: BookJourneyMap | null;
  measure: number;
  mostHeight: number;
}

/** The figure, with its title and caption. */
export function journeyFigure(input: JourneyFigureInput, caption: string): Content {
  const { svg } = journeyMapSvg(input);
  return figure(svg, { title: `Map: ${input.route.home.name || "Home"} to ${input.route.journey.name}`, caption, width: input.measure });
}

export function journeyMapSvg(input: JourneyFigureInput): {
  svg: string;
  height: number;
  /** Where the map is on the page, where each mark is and where each label went: for the tests. */
  frame: Box;
  marks: Array<{ what: "home" | "end" | "stop"; x: number; y: number }>;
  labels: PlacedLabel[];
} {
  const { route, measure } = input;
  const { home, journey } = route;
  const { size, frame } = journeyMapFrame(route, measure, input.mostHeight);
  const block = mapFigureBlock(
    { part: "overview", width: size.width, height: size.height, frame, pieces: input.map?.pieces ?? [], captions: [] },
    measure,
  );
  if (block.kind !== "drawing") throw new Error("A map figure is a drawing.");
  const left = (measure - size.width) / 2;
  const box: Box = { x: left, y: 0, width: size.width, height: size.height };
  const world = 512 * 2 ** frame.zoom * PT_PER_MAP_PX;
  const at = (lat: number, lon: number): [number, number] => {
    const across = mercatorX(lon) - mercatorX(frame.center.lon);
    return [
      left + size.width / 2 + (across - Math.round(across)) * world,
      size.height / 2 + (mercatorY(lat) - mercatorY(frame.center.lat)) * world,
    ];
  };

  const out: string[] = [];
  const clip = `jc-${journey.destinationId.replace(/[^A-Za-z0-9_-]/g, "")}`;
  out.push(`<g clip-path="url(#${clip})">`);

  // The saved route, under the line: as the route card draws a route, bold ink on a white casing, so the two read
  // apart in grey (outpost-61zt).
  const saved = (journey.route?.lines ?? [])
    .filter((each) => each.length >= 2)
    .map((each) => `M${each.map(([lon, lat]) => at(lat, lon).map(round).join(",")).join(" L")}`)
    .join(" ");
  if (saved)
    out.push(
      `<path d="${saved}" fill="none" stroke="${C.paper}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`,
      `<path data-route="${escapeSvg(journey.route!.id)}" d="${saved}" fill="none" stroke="${C.ink}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
    );

  // The line: the great circle the stops were placed along, which on a long journey is not straight on the map.
  const samples = 48;
  const line = Array.from({ length: samples + 1 }, (_, index) => {
    const point = greatCirclePoint(home, journey, index / samples);
    return at(point.lat, point.lon);
  });
  const d = `M${line.map(([x, y]) => `${round(x)},${round(y)}`).join(" L")}`;
  out.push(
    `<path d="${d}" fill="none" stroke="#ffffff" stroke-width="4.6" stroke-opacity="0.85" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<path data-line="${escapeSvg(journey.destinationId)}" d="${d}" fill="none" stroke="${C.act}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
  );

  const marks: Array<{ what: "home" | "end" | "stop"; x: number; y: number }> = [];
  const markBoxes: Box[] = [];
  const markBox = (x: number, y: number, r: number): Box => ({ x: x - r, y: y - r, width: r * 2, height: r * 2 });
  for (const stop of route.stops) {
    const [x, y] = at(stop.lat, stop.lon);
    out.push(
      `<circle cx="${round(x)}" cy="${round(y)}" r="6" fill="#ffffff" stroke="${C.ink}" stroke-width="1.2"/>`,
      svgText(x, y + 2.5, String(stop.day), { size: 7, bold: true, anchor: "middle" }),
    );
    marks.push({ what: "stop", x, y });
    markBoxes.push(markBox(x, y, 6));
  }
  const [hx, hy] = at(home.lat, home.lon);
  const [ex, ey] = at(journey.lat, journey.lon);
  out.push(
    `<rect x="${round(hx - 5)}" y="${round(hy - 5)}" width="10" height="10" fill="${C.ink}" stroke="#ffffff" stroke-width="1"/>`,
    `<circle cx="${round(ex)}" cy="${round(ey)}" r="5.5" fill="#ffffff" stroke="${C.ink}" stroke-width="1.6"/>`,
    `<circle cx="${round(ex)}" cy="${round(ey)}" r="2.2" fill="${C.ink}"/>`,
  );
  marks.unshift({ what: "home", x: hx, y: hy }, { what: "end", x: ex, y: ey });
  markBoxes.push(markBox(hx, hy, 5.5), markBox(ex, ey, 5.5));
  // Each name on the side away from the other end, so that it does not lie along the line.
  const eastward = ex >= hx;
  const wanted: LabelWanted[] = [
    { x: hx, y: hy, radius: 6, words: shortName(home.name || "Home"), size: NAME, bold: true, prefer: eastward ? "left" : "right" },
    { x: ex, y: ey, radius: 6.5, words: shortName(journey.name), size: NAME, bold: true, prefer: eastward ? "right" : "left" },
  ];
  // The line counts as marks to keep clear of, a little square at a time.
  const lineBoxes = line.filter((_, index) => index % 2 === 0).map(([x, y]) => markBox(x, y, 3));
  const routeBoxes = savedRoutePoints(journey)
    .filter((_, index, all) => index % Math.max(1, Math.ceil(all.length / 48)) === 0)
    .map((point) => markBox(...at(point.lat, point.lon), 3));
  const labels = placeLabels(wanted, box, [...markBoxes, ...lineBoxes, ...routeBoxes]);
  out.push(...labels.map(labelSvg));
  out.push("</g>");

  // The key, under the scale bar.
  const rows: Array<{ mark: string; words: string }> = [
    { mark: `<rect x="4" y="-7.5" width="8" height="8" fill="${C.ink}"/>`, words: "Where you set out" },
    {
      mark: `<circle cx="8" cy="-3.5" r="4" fill="#ffffff" stroke="${C.ink}" stroke-width="1.3"/><circle cx="8" cy="-3.5" r="1.6" fill="${C.ink}"/>`,
      words: "Where you are going",
    },
    {
      mark: `<line x1="0" y1="-3" x2="16" y2="-3" stroke="${C.act}" stroke-width="2"/>`,
      words: "The straight line, not the way on the ground",
    },
    ...(saved
      ? [
          {
            mark: `<line x1="0" y1="-3" x2="16" y2="-3" stroke="${C.ink}" stroke-width="3"/>`,
            words: "The saved route",
          },
        ]
      : []),
    ...(route.stops.length > 0
      ? [
          {
            mark: `<circle cx="8" cy="-3.5" r="4.4" fill="#ffffff" stroke="${C.ink}" stroke-width="1"/>${svgText(8, -1.4, "1", { size: 5.5, bold: true, anchor: "middle" })}`,
            words: "Where a day's walking ends",
          },
        ]
      : []),
  ];
  let keyX = left;
  let keyY = block.height + KEY_ROW - 4;
  for (const row of rows) {
    const width = 20 + wordsWidth(row.words, KEY) + 10;
    if (keyX > left && keyX + width - 10 > left + size.width) {
      keyX = left;
      keyY += KEY_ROW;
    }
    out.push(`<g transform="translate(${round(keyX)} ${round(keyY)})">${row.mark}</g>`, svgText(keyX + 20, keyY, row.words, { size: KEY }));
    keyX += width;
  }
  const height = keyY + 4;

  const base = sheetItemsToSvg(block.draw(left, 0, size.width), { x: 0, y: 0, width: measure, height }, input.map?.pictures ?? new Map());
  const defs = `<defs><clipPath id="${clip}"><rect x="${round(left)}" y="0" width="${round(size.width)}" height="${round(size.height)}"/></clipPath></defs>`;
  const svg = base.replace(/<\/svg>$/, `${defs}${out.join("")}</svg>`);
  return { svg, height, frame: box, marks, labels };
}
