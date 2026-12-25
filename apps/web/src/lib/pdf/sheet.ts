/**
 * The printed page as a list of things to draw: the pictures of the map, its border,
 * the ticks and figures of the graticule round it, and the strip underneath with the
 * title, date, scale bars, north and the credits.
 *
 * The list is all there is. The preview on screen draws it as SVG and the PDF writer
 * draws it as a page, so what is shown before anything is made is what is made.
 * Positions are in points from the top-left corner of the page. Text is measured with
 * the PDF's own typeface (see helvetica.ts), so lines break in the same places in both.
 *
 * Nothing is drawn below the margin. The notes and the credits are measured before the
 * map is given its height (`fitPage`); notes that would leave too little of the page
 * for the map go on a page of their own after it (`layoutPages`). The credits are a
 * licence condition, so they are always on the map's page, whole.
 */
import type { Bbox } from "@outpost/shared";
import type { Graticule } from "@/lib/map/graticule";
import { boxAtScale, formatPercent, formatScale, frameOfBox, type ScaleBar, scaleBars, scaleVariation } from "@/lib/map/scale";
import { formatNumber } from "@/lib/utils";
import { fitText, textWidth, wrapText } from "./helvetica";
import {
  MARGIN,
  type Orientation,
  type PageGeometry,
  type PaperId,
  PT_PER_MAP_PX,
  PT_PER_MM,
  pageGeometry,
  STRIP_HEIGHT,
  stripMost,
} from "./paper";

/** Red, green and blue, each from 0 to 1. Paper has no themes: these are the only colours on the page outside the map. */
export type Rgb = readonly [number, number, number];
export const INK: Rgb = [0.09, 0.12, 0.13];
export const MUTED: Rgb = [0.3, 0.35, 0.37];
export const PAPER: Rgb = [1, 1, 1];
/** The print kit's accent (print-kit/tokens.ts, #1f6470), for the sheet's title and its scale: the furniture only, never the map. */
export const ACCENT: Rgb = [0x1f / 255, 0x64 / 255, 0x70 / 255];

export type SheetItem =
  | { kind: "image"; id: string; x: number; y: number; width: number; height: number }
  | {
      kind: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      fill?: Rgb;
      stroke?: Rgb;
      lineWidth?: number;
      /** A broken outline, as for a line to cut along: the lengths of a dash and of the gap after it. */
      dash?: readonly [number, number];
    }
  | { kind: "line"; x1: number; y1: number; x2: number; y2: number; color: Rgb; width: number }
  | { kind: "polygon"; points: Array<readonly [number, number]>; fill: Rgb }
  | {
      kind: "text";
      /** Where the baseline starts, is centred or ends, according to `anchor`. */
      x: number;
      y: number;
      text: string;
      size: number;
      bold?: boolean;
      /** Set in Courier, where every character is as wide as every other (see courier.ts), so that letters stand in columns. Helvetica otherwise. */
      mono?: boolean;
      color: Rgb;
      anchor?: "start" | "middle" | "end";
      /** Turned a quarter-turn to read from the bottom of the page upwards, as figures down the side of a map do. */
      upward?: boolean;
      /**
       * In the file as text and drawn in no ink: words that say what a picture shows, for
       * a search of the file and for a reader that speaks the page. The preview leaves it out.
       */
      hidden?: boolean;
      /** The widest the line may be on the page, where it must not run on past something: a line drawn as a picture is made smaller to fit. */
      fit?: number;
    };

export type SheetText = Extract<SheetItem, { kind: "text" }>;

export interface Sheet {
  width: number;
  height: number;
  items: SheetItem[];
}

export interface SheetInput {
  geometry: PageGeometry;
  /** The ground the map shows. */
  bbox: Bbox;
  /** The 1:n at the middle of the sheet. */
  scale: number;
  title: string;
  /** Already written out: "16 November 2026". */
  date: string;
  /** One line of credits for everything drawn, written out in full (see features/maps/print/credits.ts). */
  credits: string;
  /** Sentences about what is drawn, said after the scale and before the credits (the time the grey line is for). */
  notes?: string[];
  graticule: Graticule;
  /** The pictures the map is made of, placed in the map's own pixels from its top-left corner. */
  pictures: Array<{ id: string; x: number; y: number; width: number; height: number }>;
  /** Magnetic north at the middle of the sheet on the day, from the World Magnetic Model. */
  magnetic?: MagneticNorth | null;
}

export interface MagneticNorth {
  /** Degrees east of true north (west is negative). */
  declination: number;
  /** How much it moves in a year, in degrees (east positive). */
  annualChange: number;
  /** The model it is worked out from: "WMM2025". */
  model: string;
  /** Lines across the map that point to magnetic north, to set a compass against anywhere on the sheet. */
  lines: boolean;
}

/** Magnetic north lines: a blue that is neither a road nor water on the map, and prints on a mono printer as a grey. */
const MAGNETIC: Rgb = [0.16, 0.32, 0.78];
/** How far apart the magnetic north lines are, as on orienteering maps. */
const MAGNETIC_SPACING_MM = 30;

/** Where the line through `point` along `direction` crosses into and out of the rectangle, if it does (Liang–Barsky). */
function clipToRect(
  point: readonly [number, number],
  direction: readonly [number, number],
  rect: { x: number; y: number; width: number; height: number },
): [[number, number], [number, number]] | null {
  let low = Number.NEGATIVE_INFINITY;
  let high = Number.POSITIVE_INFINITY;
  const sides: Array<[number, number, number]> = [
    [direction[0], point[0], rect.x],
    [-direction[0], -point[0], -(rect.x + rect.width)],
    [direction[1], point[1], rect.y],
    [-direction[1], -point[1], -(rect.y + rect.height)],
  ];
  for (const [d, p, edge] of sides) {
    if (Math.abs(d) < 1e-12) {
      if (p < edge) return null;
      continue;
    }
    const t = (edge - p) / d;
    if (d > 0) low = Math.max(low, t);
    else high = Math.min(high, t);
  }
  if (low >= high) return null;
  return [
    [point[0] + low * direction[0], point[1] + low * direction[1]],
    [point[0] + high * direction[0], point[1] + high * direction[1]],
  ];
}

/** The magnetic north lines across the map: one through the middle of the map, then one each spacing either side. */
export function magneticLines(
  map: { x: number; y: number; width: number; height: number },
  declination: number,
  spacing = MAGNETIC_SPACING_MM * PT_PER_MM,
): Array<[[number, number], [number, number]]> {
  const angle = (declination * Math.PI) / 180;
  // Up the page is true north; the page's y runs downwards.
  const along: [number, number] = [Math.sin(angle), -Math.cos(angle)];
  const across: [number, number] = [Math.cos(angle), Math.sin(angle)];
  const centre: [number, number] = [map.x + map.width / 2, map.y + map.height / 2];
  const reach = Math.hypot(map.width, map.height) / 2;
  const lines: Array<[[number, number], [number, number]]> = [];
  for (let k = -Math.ceil(reach / spacing); k <= Math.ceil(reach / spacing); k += 1) {
    const through: [number, number] = [centre[0] + k * spacing * across[0], centre[1] + k * spacing * across[1]];
    const segment = clipToRect(through, along, map);
    if (segment) lines.push(segment);
  }
  return lines;
}

const degrees = (value: number) => `${Number(Math.abs(value).toFixed(1)).toFixed(1)}°`;

/** What the sheet says about magnetic north, in one sentence or two. */
export function magneticNote(magnetic: MagneticNorth, date: string): string {
  const side = magnetic.declination >= 0 ? "east" : "west";
  const moving =
    Math.abs(magnetic.annualChange) < 0.05
      ? "barely moving"
      : `moving ${degrees(magnetic.annualChange)} ${magnetic.annualChange >= 0 ? "east" : "west"} a year`;
  const rule =
    Math.abs(magnetic.declination) < 0.05
      ? "A bearing from the map is the same on the compass."
      : `For a compass bearing from one taken off the map, ${magnetic.declination >= 0 ? "subtract" : "add"} ${degrees(magnetic.declination)}.`;
  const lines = magnetic.lines ? " The blue lines across the map point to magnetic north." : "";
  return `Magnetic north (MN) is ${degrees(magnetic.declination)} ${side} of true north at the middle of the sheet on ${date} (${magnetic.model}), ${moving}.${lines} ${rule}`;
}

const SMALL = 6.5;
const LEADING = 8;
const TICK = 4;

/** A bar in kilometres over one in miles, from `left`, about 28 points tall from `top`. Used by other pages that carry a map (features/nuclear). */
export function bar(items: SheetItem[], metric: ScaleBar, miles: ScaleBar, left: number, top: number): void {
  const label = (text: string, x: number, y: number): SheetItem => ({ kind: "text", x, y, text, size: 6, color: INK, anchor: "middle" });
  const last = <T>(list: T[]) => list[list.length - 1]!;

  // Kilometres: a bar of alternating black and white lengths, figures above.
  const barTop = top + 10;
  metric.ticks.slice(0, -1).forEach((tick, index) => {
    const width = metric.ticks[index + 1]!.at - tick.at;
    items.push({ kind: "rect", x: left + tick.at, y: barTop, width, height: 3, fill: index % 2 === 0 ? INK : PAPER });
  });
  items.push({ kind: "rect", x: left, y: barTop, width: metric.length, height: 3, stroke: INK, lineWidth: 0.5 });
  for (const tick of metric.ticks) {
    if (tick.label) items.push(label(tick === last(metric.ticks) ? `${tick.label} ${metric.unit}` : tick.label, left + tick.at, top + 7.5));
  }

  // Miles: a rule with ticks hanging from it, figures below.
  const rule = top + 18;
  items.push({ kind: "line", x1: left, y1: rule, x2: left + miles.length, y2: rule, color: INK, width: 0.5 });
  for (const tick of miles.ticks) {
    items.push({ kind: "line", x1: left + tick.at, y1: rule, x2: left + tick.at, y2: rule + 3, color: INK, width: 0.5 });
    if (tick.label) items.push(label(tick === last(miles.ticks) ? `${tick.label} ${miles.unit}` : tick.label, left + tick.at, rule + 9.5));
  }
}

/** "80 mm", "62.5 mm": the length a bar should measure on paper, for checking a print with a ruler. */
const millimetres = (points: number) => `${formatNumber(Number((points / PT_PER_MM).toFixed(1)))} mm`;

/** What the page says about its own scale and north. Kept apart so the dialog can say the same thing in the same words. */
export function sheetNotes(bbox: Bbox, scale: number, metric: ScaleBar, magnetic?: MagneticNorth | null, date = ""): string[] {
  const variation = scaleVariation(bbox, scale);
  const exact = (value: number) => `1:${formatNumber(Math.round(value))}`;
  const latitude = `${Math.abs(variation.latitude).toFixed(2)}°${variation.latitude < 0 ? "S" : "N"}`;
  // Two figures that read the same ("1:3,840 along the top edge and 1:3,840 along the bottom") say nothing: the sheet is
  // then the same to within the difference.
  const changes =
    variation.percent < 0.005
      ? "Across this sheet it is the same to within 0.01%."
      : exact(variation.top) === exact(variation.bottom)
        ? `Across this sheet it is the same to within ${formatPercent(variation.percent)}.`
        : `It changes with latitude: ${exact(variation.top)} along the top edge and ${exact(variation.bottom)} along the bottom, ${formatPercent(variation.percent)} at most.`;
  const length = metric.meters >= 1000 ? `${formatNumber(metric.meters / 1000)} km` : `${formatNumber(metric.meters)} m`;
  return [
    `Web Mercator projection. Scale ${formatScale(scale)} along the middle of the sheet (${latitude}). ${changes}`,
    magnetic
      ? `Printed at 100% ("actual size"), the ${length} bar is ${millimetres(metric.length)} long. True north is straight up everywhere on the sheet.`
      : `Printed at 100% ("actual size"), the ${length} bar is ${millimetres(metric.length)} long. True north is straight up everywhere on the sheet; magnetic north is not shown.`,
    ...(magnetic ? [magneticNote(magnetic, date)] : []),
  ];
}

/** Where the notes start under the strip's furniture (title, scale, north), the space before the credits, and how far a line reaches below its baseline. */
const NOTES_TOP = 38;
const CREDITS_GAP = 1;
const DESCENT = SMALL * 0.25;
const CONTINUED = "The notes continue on page 2.";

/** The scale bars the strip draws, which the notes give the length of. */
const stripBars = (geometry: PageGeometry, scale: number) => scaleBars(scale, Math.min(190, geometry.strip.width * 0.3));

/** Every note the strip has, in order: the sheet's own about the scale and north, then those about what is drawn. */
function stripNotes(input: Omit<SheetInput, "geometry" | "graticule" | "pictures">, metric: ScaleBar): string[] {
  return [...sheetNotes(input.bbox, input.scale, metric, input.magnetic, input.date), ...(input.notes ?? [])];
}

/** How tall the strip must be for this many lines of notes and of credits. */
const stripNeeds = (noteLines: number, creditLines: number) =>
  Math.ceil(NOTES_TOP + (noteLines + creditLines - 1) * LEADING + CREDITS_GAP + DESCENT);

/**
 * What goes under the map: the lines of the notes that fit above the credits, each note whole and in order, and
 * the notes left over for the next page (with a line to say so, which takes a line of the room).
 */
function stripPlan(geometry: PageGeometry, notes: string[], credits: string): { lines: string[]; rest: string[]; credits: string[] } {
  const { strip } = geometry;
  const creditLines = wrapText(credits, SMALL, strip.width);
  const wrapped = notes.map((note) => wrapText(note, SMALL, strip.width));
  const bottom = Math.min(strip.y + strip.height, geometry.height - MARGIN);
  const room = Math.floor((bottom - strip.y - NOTES_TOP - CREDITS_GAP - DESCENT) / LEADING) + 1 - creditLines.length;
  if (wrapped.flat().length <= room) return { lines: wrapped.flat(), rest: [], credits: creditLines };
  let left = room - 1;
  let fits = 0;
  while (fits < wrapped.length && wrapped[fits]!.length <= left) left -= wrapped[fits++]!.length;
  return { lines: wrapped.slice(0, fits).flat(), rest: notes.slice(fits), credits: creditLines };
}

/**
 * The page laid out for what it has to say: the strip as tall as its notes and the credits need, up to a third of
 * the room inside the margin, and the map the rest, as wide as ever and at the same scale about the same middle.
 * `bbox` is the box drawn on the map, in the shape of the page with the strip at its usual height; the box returned
 * is the ground the shorter map shows. With nothing more to say than usual, both are as they were.
 */
export function fitPage(input: Omit<SheetInput, "geometry" | "graticule" | "pictures"> & { paper: PaperId; orientation: Orientation }): {
  geometry: PageGeometry;
  bbox: Bbox;
} {
  const usual = pageGeometry(input.paper, input.orientation);
  const centre = frameOfBox(input.bbox, usual.mapPixels).center;
  const most = stripMost(input.paper, input.orientation);
  const needs = (geometry: PageGeometry, bbox: Bbox) => {
    const credits = wrapText(input.credits, SMALL, geometry.strip.width).length;
    const notes = stripNotes({ ...input, bbox }, stripBars(geometry, input.scale).metric).map(
      (note) => wrapText(note, SMALL, geometry.strip.width).length,
    );
    const all = stripNeeds(
      notes.reduce((sum, lines) => sum + lines, 0),
      credits,
    );
    // Past the most it may take, the strip keeps at least the sheet's own notes, the line that says more follow, and the credits.
    const least = stripNeeds(notes.slice(0, input.magnetic ? 3 : 2).reduce((sum, lines) => sum + lines, 0) + 1, credits);
    return Math.max(STRIP_HEIGHT, all <= most ? all : Math.max(most, least));
  };
  let height = needs(usual, input.bbox);
  if (height <= STRIP_HEIGHT) return { geometry: usual, bbox: input.bbox };
  let geometry = pageGeometry(input.paper, input.orientation, height);
  let bbox = boxAtScale(centre, input.scale, geometry.mapPixels);
  // The scale's own note gives the scale along the top and bottom edges, which have moved: measured again on the new box.
  const again = needs(geometry, bbox);
  if (again > height) {
    height = again;
    geometry = pageGeometry(input.paper, input.orientation, height);
    bbox = boxAtScale(centre, input.scale, geometry.mapPixels);
  }
  return { geometry, bbox };
}

/** The notes that did not fit under the map, on pages of their own the size of the map's, headed with the title. */
function notesPages(geometry: PageGeometry, title: string, date: string, notes: string[]): Sheet[] {
  const size = 8;
  const leading = 10.5;
  const width = geometry.width - 2 * MARGIN;
  const bottom = geometry.height - MARGIN;
  const heading = `${title.trim() || "Map"}: notes to the map`;
  const sheets: Sheet[] = [];
  let items: SheetItem[] = [];
  let baseline = 0;
  const start = () => {
    items = [];
    sheets.push({ width: geometry.width, height: geometry.height, items });
    const page = sheets.length + 1;
    items.push({ kind: "text", x: MARGIN, y: MARGIN + 12, text: fitText(heading, 13, width, true), size: 13, bold: true, color: ACCENT });
    items.push({
      kind: "text",
      x: MARGIN,
      y: MARGIN + 24,
      text: `${date ? `${date}. ` : ""}Page ${page}: continued from the map on page 1.`,
      size: 7.5,
      color: MUTED,
    });
    baseline = MARGIN + 42;
  };
  start();
  for (const note of notes) {
    for (const line of wrapText(note, size, width)) {
      if (baseline + size * 0.25 > bottom) start();
      items.push({ kind: "text", x: MARGIN, y: baseline, text: line, size, color: INK });
      baseline += leading;
    }
    baseline += 4;
  }
  return sheets;
}

/** The map's page and, when its notes do not all fit under the map, the pages of notes after it. */
export function layoutPages(input: SheetInput): Sheet[] {
  const { sheet: first, rest } = mapPage(input);
  return rest.length > 0 ? [first, ...notesPages(input.geometry, input.title, input.date, rest)] : [first];
}

/**
 * The map's page. Notes that do not fit under the map are left for the pages `layoutPages` adds after it, and the
 * page says so; a page that prints this alone must lay the page out with `fitPage` first, or use `layoutPages`.
 */
/** Where the north arrow stands in the strip: at its right-hand end, or a little in from it with magnetic north beside it. */
const northAt = (geometry: PageGeometry, magnetic: boolean) => geometry.strip.x + geometry.strip.width - (magnetic ? 22 : 5);

/** The scale bars of the strip, where they start, and where the ratio to their left ends. */
function stripScale(geometry: PageGeometry, scale: number, magnetic: boolean) {
  const { metric, miles } = stripBars(geometry, scale);
  const longest = Math.max(metric.length, miles.length);
  // Room after the bar for the last figure and its unit, which are centred on the last tick.
  const barLeft = northAt(geometry, magnetic) - 34 - 22 - longest;
  return { metric, miles, barLeft, ratioRight: barLeft - 14 };
}

/**
 * The title as the page prints it: cut short with "…" rather than run into the scale. The dialog compares it with what
 * was typed to say so before the PDF is made (outpost-x0q9).
 */
export function printedTitle(input: Pick<SheetInput, "geometry" | "scale" | "title" | "magnetic">): string {
  const { geometry } = input;
  const { ratioRight } = stripScale(geometry, input.scale, Boolean(input.magnetic));
  const ratio = formatScale(input.scale);
  const titleRoom = ratioRight - Math.max(textWidth(ratio, 11, true), textWidth("at the middle of the sheet", 6)) - 16 - geometry.strip.x;
  return fitText(input.title.trim(), 13, titleRoom, true);
}

export function layoutSheet(input: SheetInput): Sheet {
  return mapPage(input).sheet;
}

/** The map's page, and the notes it leaves for the next. */
function mapPage(input: SheetInput): { sheet: Sheet; rest: string[] } {
  const { geometry, graticule } = input;
  const { map, strip } = geometry;
  const items: SheetItem[] = [];

  // ── The map, its border and the graticule round it ──
  for (const picture of input.pictures) {
    items.push({
      kind: "image",
      id: picture.id,
      x: map.x + picture.x * PT_PER_MAP_PX,
      y: map.y + picture.y * PT_PER_MAP_PX,
      width: picture.width * PT_PER_MAP_PX,
      height: picture.height * PT_PER_MAP_PX,
    });
  }
  if (input.magnetic?.lines) {
    for (const [[x1, y1], [x2, y2]] of magneticLines(map, input.magnetic.declination)) {
      items.push({ kind: "line", x1, y1, x2, y2, color: MAGNETIC, width: 0.45 });
    }
  }
  items.push({ kind: "rect", x: map.x, y: map.y, width: map.width, height: map.height, stroke: INK, lineWidth: 0.6 });

  const right = map.x + map.width;
  const bottom = map.y + map.height;
  for (const tick of graticule.longitudes) {
    const x = map.x + tick.at * map.width;
    items.push({ kind: "line", x1: x, y1: map.y - TICK, x2: x, y2: map.y, color: INK, width: 0.5 });
    items.push({ kind: "line", x1: x, y1: bottom, x2: x, y2: bottom + TICK, color: INK, width: 0.5 });
    // Kept clear of the corner, where the figures of the other edge may be.
    const half = textWidth(tick.label, 6) / 2;
    if (x - half >= map.x - 2 && x + half <= right + 2) {
      items.push({ kind: "text", x, y: map.y - TICK - 2, text: tick.label, size: 6, color: INK, anchor: "middle" });
    }
  }
  for (const tick of graticule.latitudes) {
    const y = map.y + tick.at * map.height;
    items.push({ kind: "line", x1: map.x - TICK, y1: y, x2: map.x, y2: y, color: INK, width: 0.5 });
    items.push({ kind: "line", x1: right, y1: y, x2: right + TICK, y2: y, color: INK, width: 0.5 });
    const half = textWidth(tick.label, 6) / 2;
    if (y - half >= map.y - 2 && y + half <= bottom + 2) {
      items.push({ kind: "text", x: map.x - TICK - 2, y, text: tick.label, size: 6, color: INK, anchor: "middle", upward: true });
    }
  }

  // ── The strip: north on the right, the scale beside it, the title in the room that is left ──
  // North: an arrowhead on a stem, with its letter; beside it, magnetic north at its own angle, with "MN" to its right.
  const arrow = northAt(geometry, Boolean(input.magnetic));
  items.push({
    kind: "polygon",
    points: [
      [arrow, strip.y + 1],
      [arrow + 4.5, strip.y + 12],
      [arrow, strip.y + 9.5],
      [arrow - 4.5, strip.y + 12],
    ],
    fill: INK,
  });
  items.push({ kind: "line", x1: arrow, y1: strip.y + 9, x2: arrow, y2: strip.y + 27, color: INK, width: 0.9 });
  items.push({ kind: "text", x: arrow - 8, y: strip.y + 10, text: "N", size: 9, bold: true, color: INK, anchor: "end" });
  if (input.magnetic) {
    // Drawn at its true angle up to 35°, past which the stem would leave the strip; the note gives the figure.
    const shown = (Math.max(-35, Math.min(35, input.magnetic.declination)) * Math.PI) / 180;
    const base: [number, number] = [arrow, strip.y + 27];
    const tip: [number, number] = [base[0] + 21 * Math.sin(shown), base[1] - 21 * Math.cos(shown)];
    items.push({ kind: "line", x1: base[0], y1: base[1], x2: tip[0], y2: tip[1], color: MAGNETIC, width: 0.9 });
    // A half arrowhead, on the side away from true north, as on Ordnance Survey's diagrams.
    const back: [number, number] = [-Math.sin(shown), Math.cos(shown)];
    const side = input.magnetic.declination >= 0 ? 1 : -1;
    const barb: [number, number] = [
      tip[0] + 5 * back[0] + side * 2.6 * Math.cos(shown),
      tip[1] + 5 * back[1] + side * 2.6 * Math.sin(shown),
    ];
    items.push({ kind: "polygon", points: [tip, barb, [tip[0] + 4 * back[0], tip[1] + 4 * back[1]]], fill: MAGNETIC });
    items.push({ kind: "text", x: arrow + 7, y: strip.y + 20, text: "MN", size: 6.5, bold: true, color: MAGNETIC });
  }

  // Scale: the ratio, and a bar each for kilometres and miles.
  const { metric, miles, barLeft, ratioRight } = stripScale(geometry, input.scale, Boolean(input.magnetic));
  bar(items, metric, miles, barLeft, strip.y);
  const ratio = formatScale(input.scale);
  items.push({ kind: "text", x: ratioRight, y: strip.y + 14, text: ratio, size: 11, bold: true, color: ACCENT, anchor: "end" });
  items.push({ kind: "text", x: ratioRight, y: strip.y + 23.5, text: "at the middle of the sheet", size: 6, color: MUTED, anchor: "end" });

  // Title and date, cut short rather than run into the scale.
  const title = input.title.trim();
  if (title) {
    items.push({
      kind: "text",
      x: strip.x,
      y: strip.y + 13,
      text: printedTitle(input),
      size: 13,
      bold: true,
      color: ACCENT,
    });
    items.push({ kind: "text", x: strip.x, y: strip.y + 24, text: input.date, size: 7.5, color: MUTED });
  } else {
    items.push({ kind: "text", x: strip.x, y: strip.y + 13, text: input.date, size: 10, color: INK });
  }

  // What the scale means here and what is drawn, then the credits. The credits are a licence condition: never cut,
  // never dropped, always on this page. Notes that do not fit above them go on the next page, whole.
  const plan = stripPlan(geometry, stripNotes(input, metric), input.credits);
  let baseline = strip.y + NOTES_TOP;
  for (const line of plan.lines) {
    items.push({ kind: "text", x: strip.x, y: baseline, text: line, size: SMALL, color: MUTED });
    baseline += LEADING;
  }
  if (plan.rest.length > 0) {
    items.push({ kind: "text", x: strip.x, y: baseline, text: CONTINUED, size: SMALL, bold: true, color: INK });
    baseline += LEADING;
  }
  baseline += CREDITS_GAP;
  for (const line of plan.credits) {
    items.push({ kind: "text", x: strip.x, y: baseline, text: line, size: SMALL, color: INK });
    baseline += LEADING;
  }

  return { sheet: { width: geometry.width, height: geometry.height, items }, rest: plan.rest };
}

/** Every word on the sheet, in drawing order: for the preview's accessible description and for tests. */
export function sheetWords(sheet: Sheet): string[] {
  return sheet.items.filter((item): item is SheetText => item.kind === "text").map((item) => item.text);
}

/** The lowest point anything on the sheet reaches, to check that nothing runs off the paper. */
export function sheetBottom(sheet: Sheet): number {
  let lowest = 0;
  for (const item of sheet.items) {
    if (item.kind === "text") lowest = Math.max(lowest, item.y + item.size * 0.25);
    else if (item.kind === "line") lowest = Math.max(lowest, item.y1, item.y2);
    else if (item.kind === "polygon") lowest = Math.max(lowest, ...item.points.map((point) => point[1]));
    else lowest = Math.max(lowest, item.y + item.height);
  }
  return lowest;
}
