import type { ExplainOverview } from "@outpost/shared";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LengthHistogram } from "../figures/lengths";
import { SaturationCurve } from "../figures/words";

/** The figures as drawn at a width, with the text at a size (16 px is 100%, 32 px is 200%). */
function at(width: number, rootPx: number) {
  document.documentElement.style.fontSize = `${rootPx}px`;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width, height: 200 } as DOMRect);
}

afterEach(() => {
  document.documentElement.style.fontSize = "";
  vi.restoreAllMocks();
});

const svgText = (container: HTMLElement) => [...container.querySelectorAll("svg text")].map((text) => text.textContent);

describe("labels in the figures of How search works", () => {
  const overview = {
    settings: { chunkSize: 1200 },
    chunkLengths: [
      { from: 0, to: 200, count: 12 },
      { from: 200, to: 400, count: 5 },
      { from: 1000, to: 1200, count: 30 },
    ],
  } as unknown as ExplainOverview;

  it("names the ceiling on its line where it fits, and in the legend, whole, where it would be cut", () => {
    at(640, 16);
    const wide = render(<SaturationCurve />);
    expect(svgText(wide.container)).toContain("Ceiling: 2.2, never reached");
    wide.unmount();

    at(310, 32);
    const { container } = render(<SaturationCurve />);
    expect(svgText(container)).not.toContain("Ceiling: 2.2, never reached");
    expect(screen.getByText("Ceiling: 2.2, never reached")).toBeInTheDocument();
  });

  it("measures again when the text size is changed with the figure on screen", async () => {
    at(310, 16);
    const { container } = render(<SaturationCurve />);
    expect(svgText(container)).toContain("Ceiling: 2.2, never reached");
    document.documentElement.style.fontSize = "32px";
    await waitFor(() => expect(svgText(container)).not.toContain("Ceiling: 2.2, never reached"));
    expect(screen.getByText("Ceiling: 2.2, never reached")).toBeInTheDocument();
  });

  it("names the target length beside its line where it fits, and above the drawing where it would be cut", () => {
    at(640, 16);
    const wide = render(<LengthHistogram overview={overview} />);
    expect(svgText(wide.container)).toContain("Target size: 1,200 characters");
    wide.unmount();

    at(310, 32);
    const { container } = render(<LengthHistogram overview={overview} />);
    expect(svgText(container)).not.toContain("Target size: 1,200 characters");
    expect(screen.getByText("Target size: 1,200 characters: the upright line.")).toBeInTheDocument();
  });
});
