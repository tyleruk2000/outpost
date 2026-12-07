import type { ExplainOverview } from "@outpost/shared";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LengthHistogram } from "./lengths";

const overview: ExplainOverview = {
  entities: { document: 2, note: 1, catalog: 4 },
  chunks: 9,
  chunkLengths: [
    { from: 0, to: 150, count: 4 },
    { from: 900, to: 1050, count: 3 },
    { from: 1050, to: 1200, count: 2 },
  ],
  settings: { chunkSize: 1200, chunkOverlap: 150, rrfK: 60, keywordWeight: 1, semanticWeight: 1 },
  vectors: { source: "demonstration", modelId: "demo:word-counts", dimensions: 256, reason: "", embedded: 0, total: 9 },
};

describe("the passage lengths figure", () => {
  it("makes room on the left for the widest count beside the axis, at the text size in use", () => {
    // Twice the usual text size, and a library with tens of thousands of passages in a band.
    document.documentElement.style.fontSize = "32px";
    try {
      const big: ExplainOverview = { ...overview, chunkLengths: [{ from: 0, to: 150, count: 24_000 }, ...overview.chunkLengths.slice(1)] };
      const { container } = render(<LengthHistogram overview={big} />);
      const counts = [...container.querySelectorAll('svg text[text-anchor="end"]')].filter((text) =>
        /^[\d,]+$/.test(text.textContent ?? ""),
      );
      expect(counts.map((text) => text.textContent)).toContain("20,000");
      for (const text of counts) {
        // As wide as a label is taken to be where it cannot be measured (charts/measure.ts): its left end is in the drawing.
        const width = (text.textContent ?? "").length * 0.6875 * 32 * 0.53;
        expect(Number(text.getAttribute("x")) - width, text.textContent ?? "").toBeGreaterThanOrEqual(0);
      }
      // The lengths under the axis too: the last one, under the drawing's right edge, is moved in, not cut.
      const svgWidth = Number(container.querySelector("svg")?.getAttribute("width"));
      const lengths = [...container.querySelectorAll('svg text[text-anchor="middle"]')];
      expect(lengths.length).toBeGreaterThan(0);
      for (const text of lengths) {
        const half = ((text.textContent ?? "").length * 0.6875 * 32 * 0.53) / 2;
        const at = Number(text.getAttribute("x"));
        expect(at - half, text.textContent ?? "").toBeGreaterThanOrEqual(0);
        expect(at + half, text.textContent ?? "").toBeLessThanOrEqual(svgWidth);
      }
    } finally {
      document.documentElement.style.fontSize = "";
    }
  });

  it("draws no rectangle with a negative size, and each column's area to press is the plot's full height", () => {
    const { container } = render(<LengthHistogram overview={overview} />);
    const rects = [...container.querySelectorAll("svg rect")];
    expect(rects.length).toBeGreaterThanOrEqual(overview.chunkLengths.length);
    for (const rect of rects) {
      expect(Number(rect.getAttribute("height"))).toBeGreaterThan(0);
      expect(Number(rect.getAttribute("width"))).toBeGreaterThan(0);
    }
    // The area that takes the pointer for a column runs the plot's height, whatever the column's own.
    const areas = rects.filter((rect) => rect.getAttribute("fill") === "transparent").map((rect) => Number(rect.getAttribute("height")));
    expect(new Set(areas).size).toBe(1);
    expect(areas[0]).toBeGreaterThan(100);
  });
});
