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
