/**
 * The printed map's page with whatever is ticked: the notes under the map, the credits, and a long title. Everything
 * drawn stays on the paper, inside the margin below the map, and the credits are always on the map's page, whole.
 */
import type { Bbox } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { graticule } from "@/lib/map/graticule";
import { boxAtScale, frameOfBox, scaleOfBox } from "@/lib/map/scale";
import { monoWidth } from "./courier";
import { textWidth } from "./helvetica";
import { MARGIN, type Orientation, type PaperId, PT_PER_MM, pageGeometry } from "./paper";
import { fitPage, layoutPages, layoutSheet, printedTitle, type Sheet, type SheetItem, sheetNotes, sheetWords } from "./sheet";

const CREDITS =
  "Protomaps © OpenStreetMap, openstreetmap.org/copyright · © Mapterhorn, mapterhorn.com/attribution · Outlines: Natural Earth, naturalearthdata.com";
/** With satellite imagery as well, as a page in the imagery style credits it. */
const LONG_CREDITS = `${CREDITS} · Imagery: Sentinel-2 cloudless by EOX IT Services GmbH, s2maps.eu (contains modified Copernicus Sentinel data 2024) · USGS National Map, usgs.gov`;

/** What the radio overlays and the rest say about themselves on paper (repeaters/map-print.ts, heard/map-print.ts and the rest). */
const RANGE =
  "Estimated radio range of a 2 m handheld: an estimate from the radio's usual figures, with the same kind of set at both ends. Shaded by strength from violet, weak (may be scratchy; a few steps can lose it), through blue and cyan to green, good, and yellow, orange and red, strong; clear ground is out of reach. Being indoors or in a car and a poor aerial take some away. The dashed circle is the usual reach, how far out at least half of all directions are still within reach; the grey rings give the distance.";
const REPEATERS =
  "Estimated repeater range: where a 2 m handheld or 70 cm handheld should get into the repeater, from a handheld's usual figures, with an aerial a little better than a handheld's at the repeater. Where reaches overlap, the colour is the strongest of them. Shaded by strength from violet, weak (may be scratchy; a few steps can lose it), through blue and cyan to green, good, and yellow, orange and red, strong; clear ground is out of reach. Being indoors or in a car and a poor aerial take some away. The dashed circle is the usual reach, how far out at least half of all directions are still within reach; the grey rings give the distance.";
const PROMISE = "Shaded where it should get through at about 9 places in 10; at the others a few steps may find it.";
const BUILDINGS = "Buildings and woods are counted where the installed map shows them.";
const HEARD = "Heard on the radio as at 24 December 2026, 14:02; each mark gives its age at that time.";
const UTM = "UTM grid every 1 km in zone 30U (WGS 84). Figures are eastings and northings in kilometres.";
const GREY =
  "Day and night are drawn for 24 Dec 2026, 14:02 UTC. The line is where the Sun rises or sets; the shading deepens at 6°, 12° and 18° below the horizon.";
const WALK =
  "Reachable on foot within 1 h from 53.07000, −4.07000 (the ringed dot), as far as 4.2 km straight-line. Rings every 15 min. For a fit adult with no load, by Tobler's hiking function over the installed terrain; it knows nothing of paths, fences, rivers or crops.";

const NOTE_SETS: Record<string, string[]> = {
  none: [],
  "one range": [RANGE, PROMISE, BUILDINGS],
  "several overlays": [UTM, GREY, REPEATERS, RANGE, PROMISE, BUILDINGS, WALK, HEARD],
  // More than fits under any useful map: the rest goes on a page of its own.
  "a great many": [
    UTM,
    GREY,
    REPEATERS,
    RANGE,
    PROMISE,
    BUILDINGS,
    WALK,
    HEARD,
    REPEATERS,
    RANGE,
    WALK,
    GREY,
    REPEATERS,
    RANGE,
    WALK,
    HEARD,
  ].map((note, index) => `${index + 1}. ${note}`),
};

const TITLES = {
  short: "Llyn Prawf",
  long: "Llyn Prawf, Bryn Prawf and the whole of the valley below Capel Prawf, for the walk on Boxing Day with everyone",
  none: "",
};

const PAPERS_HERE: Array<[PaperId, Orientation]> = [
  ["a4", "portrait"],
  ["a4", "landscape"],
  ["letter", "portrait"],
  ["letter", "landscape"],
  ["a3", "portrait"],
];

/** The box drawn on the map for the paper, as "Print or save as PDF" makes it before anything is ticked. */
const chosenBox = (paper: PaperId, orientation: Orientation, scale = 90_000): Bbox =>
  boxAtScale({ lat: 53.07, lon: -4.07 }, scale, pageGeometry(paper, orientation).mapPixels);

function pages(paper: PaperId, orientation: Orientation, notes: string[], title: string, credits = CREDITS, magnetic = false) {
  const bbox = chosenBox(paper, orientation);
  const words = {
    scale: 90_000,
    title,
    date: "24 December 2026",
    credits,
    notes,
    magnetic: magnetic ? { declination: -1.2, annualChange: 0.18, model: "WMM2025", lines: true } : null,
  };
  const fit = fitPage({ paper, orientation, bbox, ...words });
  const sheets = layoutPages({
    ...words,
    geometry: fit.geometry,
    bbox: fit.bbox,
    graticule: graticule(fit.bbox, fit.geometry.map, "dms"),
    pictures: [{ id: "map", x: 0, y: 0, ...fit.geometry.mapPixels }],
  });
  return { fit, sheets, chosen: bbox };
}

/** The ink an item puts on the page, as a box in points from the top-left corner. */
function extent(item: SheetItem): { left: number; right: number; top: number; bottom: number } {
  switch (item.kind) {
    case "text": {
      const width = item.mono ? monoWidth(item.text, item.size) : textWidth(item.text, item.size, item.bold);
      if (item.upward) return { left: item.x - item.size * 0.75, right: item.x + item.size * 0.25, top: item.y - width, bottom: item.y };
      const left = item.anchor === "end" ? item.x - width : item.anchor === "middle" ? item.x - width / 2 : item.x;
      return { left, right: left + width, top: item.y - item.size * 0.75, bottom: item.y + item.size * 0.25 };
    }
    case "line":
      return {
        left: Math.min(item.x1, item.x2) - item.width / 2,
        right: Math.max(item.x1, item.x2) + item.width / 2,
        top: Math.min(item.y1, item.y2),
        bottom: Math.max(item.y1, item.y2),
      };
    case "polygon": {
      const xs = item.points.map((point) => point[0]);
      const ys = item.points.map((point) => point[1]);
      return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    }
    default: {
      const half = item.kind === "rect" && item.stroke ? (item.lineWidth ?? 0.5) / 2 : 0;
      return { left: item.x - half, right: item.x + item.width + half, top: item.y - half, bottom: item.y + item.height + half };
    }
  }
}

/**
 * Nothing drawn outside the page; nothing within 6 mm of its edge, which desktop printers do not reach (the figures of
 * the graticule stand in the margin round the map, as on any printed map, and no further out); and everything under
 * the map, and every continuation page, inside the 10 mm margin.
 */
function expectOnThePaper(sheet: Sheet, mapBottom: number | null, label: string) {
  const reach = 6 * PT_PER_MM;
  for (const item of sheet.items) {
    if (item.kind === "text" && item.hidden) continue;
    const box = extent(item);
    const what = `${label}: ${item.kind === "text" ? item.text : item.kind}`;
    expect(box.left, what).toBeGreaterThanOrEqual(reach);
    expect(box.top, what).toBeGreaterThanOrEqual(reach);
    expect(box.right, what).toBeLessThanOrEqual(sheet.width - reach);
    expect(box.bottom, what).toBeLessThanOrEqual(sheet.height - reach);
    if (mapBottom === null || box.top >= mapBottom + 4) {
      expect(box.left, what).toBeGreaterThanOrEqual(MARGIN - 0.01);
      expect(box.right, what).toBeLessThanOrEqual(sheet.width - MARGIN + 0.01);
      expect(box.bottom, what).toBeLessThanOrEqual(sheet.height - MARGIN + 0.01);
    }
  }
}

const flowed = (sheet: Sheet) => sheetWords(sheet).join(" ");

describe("the printed map's page, with whatever is ticked", () => {
  it("never draws below the margin or drops the credits, even on the page the paper alone was laid out for", () => {
    // The old fixed strip: one radio range on A4 portrait pushed the credits off the paper.
    const geometry = pageGeometry("a4", "portrait");
    const bbox = chosenBox("a4", "portrait");
    const [first] = layoutPages({
      geometry,
      bbox,
      scale: 90_000,
      title: TITLES.short,
      date: "24 December 2026",
      credits: CREDITS,
      notes: NOTE_SETS["one range"],
      graticule: graticule(bbox, geometry.map, "dms"),
      pictures: [{ id: "map", x: 0, y: 0, ...geometry.mapPixels }],
    });
    expectOnThePaper(first!, geometry.map.y + geometry.map.height, "fixed strip");
    expect(flowed(first!)).toContain(CREDITS);
  });

  for (const [paper, orientation] of PAPERS_HERE) {
    for (const [set, notes] of Object.entries(NOTE_SETS)) {
      for (const [kind, title] of Object.entries(TITLES)) {
        it(`${paper} ${orientation}, ${set}, ${kind} title: on the paper, every note whole, the credits whole on the map's page`, () => {
          const { fit, sheets } = pages(paper, orientation, notes, title, kind === "long" ? LONG_CREDITS : CREDITS, set !== "none");
          const credits = kind === "long" ? LONG_CREDITS : CREDITS;
          const [first, ...rest] = sheets;
          const mapBottom = fit.geometry.map.y + fit.geometry.map.height;
          expectOnThePaper(first!, mapBottom, `${paper} ${orientation} page 1`);
          rest.forEach((sheet, index) => {
            expectOnThePaper(sheet, null, `${paper} ${orientation} page ${index + 2}`);
            expect([sheet.width, sheet.height]).toEqual([first!.width, first!.height]);
          });
          // The credits: on the map's page, all of them, after every note on it.
          expect(flowed(first!)).toContain(credits);
          // Every note, whole, on one page or the next; none twice.
          const everything = sheets.map(flowed).join(" ");
          for (const note of notes) expect(everything, note.slice(0, 40)).toContain(note);
          // A page of notes is said on the map's page.
          if (rest.length > 0) expect(flowed(first!)).toContain("The notes continue on page 2.");
          else expect(flowed(first!)).not.toContain("continue on page");
          // The map is still most of the page, and at the scale and about the middle that were chosen.
          expect(fit.geometry.map.height).toBeGreaterThanOrEqual((fit.geometry.height - 2 * MARGIN) * 0.6);
          expect(scaleOfBox(fit.bbox, fit.geometry.mapPixels)).toBeCloseTo(90_000, 0);
          const centre = frameOfBox(fit.bbox, fit.geometry.mapPixels).center;
          expect(centre.lat).toBeCloseTo(53.07, 6);
          expect(centre.lon).toBeCloseTo(-4.07, 6);
        });
      }
    }
  }

  it("leaves a page with nothing ticked exactly as it was: the map the box on the screen drew, one page", () => {
    for (const [paper, orientation] of PAPERS_HERE) {
      const { fit, sheets, chosen } = pages(paper, orientation, [], TITLES.short);
      expect(fit.geometry).toEqual(pageGeometry(paper, orientation));
      expect(fit.bbox).toEqual(chosen);
      expect(sheets).toHaveLength(1);
    }
  });

  it("gives the map less height, not less width, when the notes need the room, and only as much as they need", () => {
    const { fit } = pages("a4", "portrait", NOTE_SETS["several overlays"]!, TITLES.short);
    const plain = pageGeometry("a4", "portrait");
    expect(fit.geometry.map.width).toBe(plain.map.width);
    expect(fit.geometry.map.height).toBeLessThan(plain.map.height);
    // The last line under the map ends within a line's height of the margin: no empty band is left.
    const [first] = pages("a4", "portrait", NOTE_SETS["several overlays"]!, TITLES.short).sheets;
    const lowest = Math.max(...first!.items.map((item) => extent(item).bottom));
    expect(lowest).toBeGreaterThan(fit.geometry.height - MARGIN - 12);
  });

  it("puts what does not fit under a useful map on a second page headed with the title, in the order ticked", () => {
    const { sheets } = pages("a4", "landscape", NOTE_SETS["a great many"]!, TITLES.short);
    expect(sheets.length).toBeGreaterThanOrEqual(2);
    const second = flowed(sheets[1]!);
    expect(second).toMatch(/^Llyn Prawf: notes to the map/);
    const everything = sheets.map(flowed).join(" ");
    const order = NOTE_SETS["a great many"]!.map((note) => everything.indexOf(note));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("keeps the map's page as layoutSheet gives it, for the pages that print one sheet", () => {
    const { fit, sheets } = pages("a4", "portrait", NOTE_SETS["one range"]!, TITLES.short);
    const sheet = layoutSheet({
      geometry: fit.geometry,
      bbox: fit.bbox,
      scale: 90_000,
      title: TITLES.short,
      date: "24 December 2026",
      credits: CREDITS,
      notes: NOTE_SETS["one range"],
      graticule: graticule(fit.bbox, fit.geometry.map, "dms"),
      pictures: [{ id: "map", x: 0, y: 0, ...fit.geometry.mapPixels }],
    });
    expect(sheetWords(sheet)).toEqual(sheetWords(sheets[0]!));
  });
});

describe("what the page says about its own scale", () => {
  const metric = { meters: 100, length: 70, ticks: [], unit: "m" };

  it("gives the scale along the top and the bottom edge where they differ", () => {
    const tall = boxAtScale({ lat: 54.5, lon: -3.1 }, 250_000, pageGeometry("a4", "portrait").mapPixels);
    expect(sheetNotes(tall, 250_000, metric)[0]).toMatch(
      /It changes with latitude: 1:[\d,]+ along the top edge and 1:[\d,]+ along the bottom, [\d.]+% at most\./,
    );
  });

  it("does not give two figures that read the same: it says the scale is the same to within the difference", () => {
    // A small box: the top and bottom edges both round to the middle's 1:3,840, 0.01% apart.
    const small = boxAtScale({ lat: 54.5, lon: -3.1 }, 3_840, pageGeometry("a4", "portrait").mapPixels);
    const [first] = sheetNotes(small, 3_840, metric);
    expect(first).not.toMatch(/along the top edge/);
    expect(first).toMatch(/Across this sheet it is the same to within 0\.0\d%\./);
  });
});

describe("the title as printed", () => {
  it("is what the page prints, so the dialog can say a long one is cut short before the PDF is made", () => {
    for (const magnetic of [false, true]) {
      const { fit, sheets } = pages("a4", "portrait", [], TITLES.long!, CREDITS, magnetic);
      const printed = printedTitle({
        geometry: fit.geometry,
        scale: 90_000,
        title: TITLES.long!,
        magnetic: magnetic ? { declination: -1.2, annualChange: 0.18, model: "WMM2025", lines: true } : null,
      });
      expect(printed).toMatch(/…$/);
      expect(printed.length).toBeLessThan(TITLES.long!.length);
      expect(sheets[0]!.items.some((item) => item.kind === "text" && item.text === printed)).toBe(true);
    }
    const { fit } = pages("a4", "portrait", [], TITLES.short!);
    expect(printedTitle({ geometry: fit.geometry, scale: 90_000, title: ` ${TITLES.short!} ` })).toBe(TITLES.short);
  });
});
