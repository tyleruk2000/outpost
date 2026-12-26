/**
 * The radio papers on the print kit: the drawings say what their sources say, the chart
 * draws only the engine's figures, the coverage grid and the list of frequencies carry
 * their words, and each made PDF holds them as text a reader finds.
 *
 * Set OUTPOST_PRINT_SAMPLES to a folder to have each paper written there, to look at.
 */
import fs from "node:fs";
import path from "node:path";
import { RADIO_FREQUENCIES } from "@outpost/shared/radio-frequencies-data";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { type Anchor, labelBox, overlaps } from "@/features/diagrams/geometry";
import { frequenciesPrint } from "@/features/frequencies/print";
import { contentText, measureOf, printDocument, renderPdf } from "@/lib/print-kit";
import { writeSample } from "@/lib/print-kit/samples";
import { comparisonOf, dayOfPrediction, mapOf, matrixOf, planOf } from "../print-fixtures";
import { comparisonPrint } from "./comparison-print";
import { coveragePrint, gridDrawing } from "./coverage-print";
import { planPrint } from "./plan-print";
import { predictionPrint } from "./prediction-print";
import { greatCircle, greyLineSketch, nvisDiagram, pathSection, REGIONS, skyWaveDiagram } from "./radio-diagrams";
import { darkSpans, heatKey, shareLevel, usableFrequencyChart } from "./radio-parts";
import { readPdf } from "./read-pdf";

const words = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]).join(" | ");
/** Each word written on a drawing, with the box it takes: a bold name is about a tenth wider than textWidth's plain letters; its baseline is y. */
const textBoxes = (svg: string) =>
  [...svg.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"[^>]*font-size="([\d.]+)"[^>]*text-anchor="(\w+)"[^>]*>([^<]*)<\/text>/g)].map(
    ([, x, y, size, anchor, text]) => {
      const font = Number(size);
      return { text: text!, box: labelBox(Number(x), Number(y) - font * 0.35, text!, font * 1.1, anchor as Anchor) };
    },
  );
/** The dots of the places on the world sketch. */
const dots = (svg: string) =>
  [...svg.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="2.8"/g)].map(([, x, y]) => ({
    x: Number(x) - 3,
    y: Number(y) - 3,
    width: 6,
    height: 6,
  }));
const land = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../../../../public/world/land.json"), "utf8"));

describe("the drawings of how HF travels", () => {
  it("puts the regions at the Bureau of Meteorology's heights", () => {
    expect(REGIONS.map((region) => [region.id, region.from, region.to])).toEqual([
      ["D", 50, 90],
      ["E", 90, 140],
      ["F1", 140, 210],
      ["F2", 210, 400],
    ]);
    const sky = words(skyWaveDiagram(500).svg);
    for (const label of [
      "D, 50 to 90 km: absorbs, by day only",
      "F2, over 210 km: day and night",
      "skip zone",
      "ground wave",
      "second hop",
    ])
      expect(sky).toContain(label);
    expect(words(nvisDiagram(240).svg)).toContain("comes down all round: no skip zone");
  });

  it("draws the engine's own path: its hops, its virtual height and its take-off angle", () => {
    const { drawing, stretch } = pathSection(500, {
      distanceKm: 2400,
      hops: 2,
      virtualHeightKm: 310,
      takeoffDeg: 9,
      layer: "F2",
      from: "London",
      to: "Lisbon",
    });
    const said = words(drawing.svg);
    expect(said).toContain("F2 at 310 km (virtual height)");
    expect(said).toContain("9° up");
    expect(said).toContain("2400 km, 2 hops of 1200 km");
    // Heights are stretched against distances, and the caption gives by how much.
    expect(stretch).toBeGreaterThan(1);
  });

  it("draws the world with day, night, the Sun and the path", () => {
    const sketch = greyLineSketch(
      500,
      Date.UTC(2026, 10, 16, 13),
      [
        { name: "London", lat: 51.5, lon: -0.13 },
        { name: "Tokyo", lat: 35.7, lon: 139.7 },
      ],
      land,
    );
    expect(words(sketch.svg)).toBe("London | Tokyo");
    // The great circle from London to Tokyo runs north of Moscow's latitude.
    expect(
      Math.max(...greatCircle({ name: "a", lat: 51.5, lon: -0.13 }, { name: "b", lat: 35.7, lon: 139.7 }).map(([, lat]) => lat)),
    ).toBeGreaterThan(60);
  });

  it("names stations close together on the world without one name over another", () => {
    // A plan's three stations, two of them 15 km apart: on the world they are one point, and the second and third names
    // were both written under it, one over the other ("Summit shelter" through "Aunt's house").
    const sketch = greyLineSketch(
      500,
      Date.UTC(2026, 10, 16, 8),
      [
        { name: "Car park", lat: 54.45, lon: -3.02 },
        { name: "Summit shelter", lat: 54.53, lon: -3.21 },
        { name: "Aunt's house", lat: 51.5, lon: -0.12 },
      ],
      land,
    );
    const boxes = textBoxes(sketch.svg);
    expect(boxes.map((item) => item.text)).toEqual(["Car park", "Summit shelter", "Aunt's house"]);
    for (const [index, a] of boxes.entries())
      for (const b of boxes.slice(index + 1)) expect(overlaps(a.box, b.box), `${a.text} over ${b.text}`).toBe(false);
  });

  it("always names the two ends of the path, even where no clear place is left for a name", () => {
    // Two stations at one point in the plate's top right corner: the first name goes below and to the left, and the
    // second has nowhere clear. It is written where it always was rather than left out.
    const sketch = greyLineSketch(
      500,
      Date.UTC(2026, 10, 16, 8),
      [
        { name: "Far north station", lat: 79.9, lon: 179.9 },
        { name: "Its neighbour", lat: 79.9, lon: 179.8 },
        { name: "A third close by", lat: 79.8, lon: 179.85 },
      ],
      null,
    );
    expect(words(sketch.svg)).toContain("Far north station");
    expect(words(sketch.svg)).toContain("Its neighbour");
  });

  it("marks a crowded third or later station with its number in the table of stations where its name has no room", () => {
    // Seven stations a few kilometres apart in the Lake District: one point on the world. Past the first few, no clear
    // place is left beside it for a name, and a name was left out with nothing on the world to say the station is there.
    const names = [
      "Car park at the foot",
      "Summit shelter",
      "Youth hostel by the tarn",
      "Mountain rescue base",
      "Farm at the head of the dale",
      "Campsite by the lake",
      "Bothy on the far ridge",
    ];
    const places = names.map((name, index) => ({ name, lat: 54.45 + index * 0.02, lon: -3.02 - index * 0.02 }));
    const sketch = greyLineSketch(500, Date.UTC(2026, 10, 16, 8), places, land);
    const written = textBoxes(sketch.svg);
    const said = written.map((item) => item.text);
    // The two ends by name, always; every other station by its name or, where that has no room, by its number.
    expect(said).toContain(names[0]);
    expect(said).toContain(names[1]);
    expect(sketch.marks.slice(0, 2)).toEqual([null, null]);
    names.forEach((name, index) => {
      const mark = sketch.marks[index];
      expect(said.includes(name) || (mark === String(index + 1) && said.includes(mark)), `station ${index + 1}, ${name}`).toBe(true);
    });
    // The case is crowded enough that some are marked, and the mark is never also a name.
    expect(sketch.marks.filter(Boolean).length).toBeGreaterThan(0);
    for (const [index, mark] of sketch.marks.entries()) if (mark) expect(said).not.toContain(names[index]);
    // Nothing written over anything else, or over a station's dot.
    const taken = dots(sketch.svg);
    expect(taken).toHaveLength(names.length);
    for (const [index, a] of written.entries()) {
      for (const b of written.slice(index + 1)) expect(overlaps(a.box, b.box), `${a.text} over ${b.text}`).toBe(false);
      for (const dot of taken) expect(overlaps(a.box, dot), `${a.text} over a dot`).toBe(false);
    }
  });

  it("gives each marked station its number before its name in the plan's table of stations, and says what the numbers are", async () => {
    const names = [
      "Car park at the foot",
      "Summit shelter",
      "Youth hostel by the tarn",
      "Mountain rescue base",
      "Farm at the head of the dale",
      "Campsite by the lake",
      "Bothy on the far ridge",
    ];
    const base = planOf();
    const plan = planOf({
      stations: names.map((name, index) => ({
        ...base.stations[0]!,
        id: `s${index}`,
        name,
        lat: 54.45 + index * 0.02,
        lon: -3.02 - index * 0.02,
      })),
    });
    const marks = greyLineSketch(
      measureOf("a4"),
      Date.parse(`${plan.date}T00:00:00Z`) + plan.fromUtc * 3_600_000,
      plan.stations,
      land,
    ).marks;
    const marked = marks.flatMap((mark, index) => (mark ? [index] : []));
    expect(marked.length).toBeGreaterThan(0);
    const { text: laid } = await readPdf((await renderPdf(planPrint(plan, matrixOf(), new Date(Date.UTC(2026, 10, 16)), { land }))).bytes);
    const text = laid.replace(/\s+/g, " ");
    for (const index of marked) expect(text).toContain(`${index + 1} · ${names[index]}`);
    // The number takes no room from the short columns: no locator or heading is broken over two lines.
    for (const locator of ["IO84LK", "IO84LM", "IO84KM", "IO84KN"]) expect(text).toContain(` ${locator} `);
    expect(text).toContain("Station Position Locator Power Antenna Noise");
    // A station named on the map has no number in the table.
    expect(text).not.toMatch(/\d · Car park at the foot/);
    expect(text).toContain("A number on the map is a station with no room there for its name");
    // A plan whose stations all have their names on the map numbers none of them.
    const plain = (await readPdf((await renderPdf(planPrint(planOf(), matrixOf(), new Date(Date.UTC(2026, 10, 16)), { land }))).bytes))
      .text;
    expect(plain).not.toContain(" · Home base");
    expect(plain).not.toContain("A number on the map");
  }, 60_000);
});

describe("the usable frequencies chart", () => {
  it("draws the engine's MUF, FOT and LUF, the frequency asked about, and the dark hours mid-path", () => {
    const result = dayOfPrediction();
    const said = words(usableFrequencyChart(result, 500).svg);
    for (const label of ["MUF: open half the days", "FOT: 9 days in 10", "LUF", "14.18 MHz asked", "Sun down mid-path"])
      expect(said).toContain(label);
    // In London in November the Sun is down at midnight and up at noon.
    const dark = darkSpans("2026-11-16", { lat: 53.7, lon: -1.6 });
    expect(dark.some((span) => span.from <= 24 && span.to >= 24)).toBe(true);
    expect(dark.some((span) => span.from <= 12 && span.to >= 12)).toBe(false);
  });

  it("keeps each entry of the key to the shares on one line, on both papers", async () => {
    // "10 to 29%" was set as "10 to" with "29%" on a second line under it.
    const entries = ["Share of days:", "under 10%", "10 to 29%", "30 to 49%", "50 to 69%", "70 to 89%", "90% or more"];
    for (const paper of ["a4", "letter"] as const) {
      const made = await renderPdf(
        printDocument({
          paper,
          title: "Key",
          made: new Date(Date.UTC(2026, 10, 16)),
          footerName: "Key",
          footerRight: "",
          parts: [{ kind: "section", running: "Key", content: [heatKey(measureOf(paper))] }],
        }),
      );
      const document = await getDocument({ data: made.bytes.slice() }).promise;
      const items = (await (await document.getPage(1)).getTextContent()).items.flatMap((item) =>
        "str" in item && item.str.trim()
          ? [{ text: item.str.trim(), x: item.transform[4] as number, y: Math.round(item.transform[5] as number), width: item.width }]
          : [],
      );
      const key = items.slice(items.findIndex((item) => item.text === entries[0]));
      expect(
        key.slice(0, entries.length).map((item) => item.text),
        paper,
      ).toEqual(entries);
      expect(new Set(key.slice(0, entries.length).map((item) => item.y)).size, paper).toBe(1);
      // Side by side, each clear of the next, and all within the measure.
      for (const [index, item] of key.slice(1, entries.length).entries())
        expect(item.x, `${item.text} on ${paper}`).toBeGreaterThan(key[index]!.x + key[index]!.width);
      const last = key[entries.length - 1]!;
      expect(last.x + last.width).toBeLessThan(key[0]!.x + measureOf(paper));
    }
  }, 60_000);

  it("puts a share of days in the coverage map's classes", () => {
    expect([null, 0.05, 0.1, 0.35, 0.55, 0.75, 0.95].map(shareLevel)).toEqual([null, 0, 1, 2, 3, 4, 5]);
  });
});

describe("the radio papers", () => {
  it("print a place in another script in its own letters, on the world too", async () => {
    const sketch = greyLineSketch(
      500,
      Date.UTC(2026, 10, 16, 13),
      [
        { name: "Αθήνα", lat: 37.98, lon: 23.73 },
        { name: "北京", lat: 39.9, lon: 116.4 },
      ],
      null,
    );
    const doc = { content: [{ svg: sketch.svg, width: 500 }], defaultStyle: { font: "Atkinson" } };
    const { text } = await readPdf((await renderPdf(doc as never)).bytes);
    expect(text).toContain("Αθήνα");
    expect(text).toContain("北京");
  }, 60_000);

  it("lay the coverage grid out cell by cell, with each cell's class written in it", () => {
    const said = words(gridDrawing(mapOf(), "reliability", 12, 500).svg);
    // Drawn from the south row up (it is placed at the bottom): 55% (class 3) and 5% (class 0), then no answer and no path.
    expect(said).toBe("51.50 | 3 | 0 | 56.50 | x | -");
    const text = contentText(coveragePrint({ result: mapOf(), quantity: "reliability", utcHour: 12, paper: "a4", picture: null }).content);
    expect(text).toContain("London, 7.10 MHz (40 m)");
    expect(text).toContain("The same grid, cell by cell");
    expect(text).toContain("What this map rests on");
  });

  it("set the list of frequencies out on the ITU's dial, kind by kind", () => {
    const entries = RADIO_FREQUENCIES.slice(0, 14);
    const doc = frequenciesPrint({ entries, chosen: "United Kingdom", today: "2026-11-22", written: new Date(Date.UTC(2026, 10, 22)) });
    const text = contentText(doc.content);
    for (const label of [
      "Where they are on the dial",
      "LF",
      "MF",
      "HF",
      "VHF",
      "UHF",
      "Time signals",
      "setting a clock by it",
      "Where each came from",
    ])
      expect(text).toContain(label);
  });

  it("are PDFs whose words a reader finds", async () => {
    const at = new Date(Date.UTC(2026, 10, 16));
    const made = {
      "hf-prediction": await renderPdf(predictionPrint(dayOfPrediction(), "a4", { land })),
      "hf-comparison": await renderPdf(comparisonPrint(dayOfPrediction(), comparisonOf(), "a4")),
      "communication-plan": await renderPdf(planPrint(planOf(), matrixOf(), at, { land })),
      "hf-coverage": await renderPdf(coveragePrint({ result: mapOf(), quantity: "reliability", utcHour: 12, paper: "a4", picture: null })),
      frequencies: await renderPdf(
        frequenciesPrint({ entries: RADIO_FREQUENCIES.slice(0, 14), chosen: "United Kingdom", today: "2026-11-22", written: at }),
      ),
    };
    for (const [name, printed] of Object.entries(made)) writeSample(`${name}-after`, printed.bytes);
    const found = {
      prediction: (await readPdf(made["hf-prediction"].bytes)).text,
      coverage: (await readPdf(made["hf-coverage"].bytes)).text,
      frequencies: (await readPdf(made.frequencies.bytes)).text,
    };
    expect(found.prediction).toContain("Usable frequencies through the day");
    expect(found.prediction).toContain("skip zone");
    expect(found.coverage).toContain("The same grid, cell by cell");
    expect(found.frequencies).toContain("Where they are on the dial");
  });
});
