/** What the shades of a coverage map mean, how many cells are in each at the chosen hour, and what the grid is. */
import { type CoverageQuantity, type CoverageResult, coverageClasses, coverageClassOf, coverageValue } from "@outpost/shared";
import { useMemo } from "react";
import { formatNumber } from "@/lib/utils";
import { quantityMeaning } from "./coverage-document";
import { km } from "./coverage-words";

export function Legend({ result, quantity, utcHour }: { result: CoverageResult; quantity: CoverageQuantity; utcHour: number }) {
  const classes = coverageClasses(quantity);
  const counts = useMemo(() => {
    const tally = { classes: classes.map(() => 0), below: 0, noPath: 0 };
    for (const cell of result.cells) {
      if (!cell) continue;
      const value = coverageValue(cell, quantity, utcHour, result.mode.requiredSnrDbHz);
      if (value === null) tally.noPath += 1;
      else {
        const level = coverageClassOf(classes, value);
        if (level < 0) tally.below += 1;
        else tally.classes[level]! += 1;
      }
    }
    return tally;
  }, [result, quantity, utcHour, classes]);
  const below = quantity === "reliability" ? "Under 10%" : quantity === "snr" ? "More than 20 dB short" : "Below S1";
  const { grid } = result;
  const cells = (count: number) => `${formatNumber(count)} ${count === 1 ? "cell" : "cells"}`;
  return (
    <div className="mt-3 text-small text-ink-muted">
      {result.approximate ? (
        // The map's every figure is approximate: said first in the legend, where the shades are read.
        <p data-approximate className="mb-2 max-w-[75ch] rounded-control border border-dashed border-ink px-3 py-2 text-ink">
          <strong className="font-semibold">≈ Approximate map.</strong> {result.approximate}
        </p>
      ) : null}
      <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2" aria-label="What the shades mean, and how many cells are in each at this hour">
        {[...classes.entries()].reverse().map(([index, item]) => (
          <li key={item.label} className="flex items-center gap-2">
            {/* Over the land colour and as see-through as a cell, so that it is the shade the map shows. */}
            <span aria-hidden className="size-4 shrink-0 overflow-hidden rounded-[3px] border border-border-strong bg-surface-strong">
              <span
                className="block size-full"
                style={{ background: `var(--map-coverage-${index + 1})`, opacity: "var(--map-coverage-opacity)" }}
              />
            </span>
            <span className="text-ink">{item.label}</span>
            <span className="tabular ml-auto">{cells(counts.classes[index]!)}</span>
          </li>
        ))}
        <li className="flex items-center gap-2">
          <span aria-hidden className="size-4 shrink-0 rounded-[3px] border border-dashed border-border-strong" />
          <span className="text-ink">{below}: no shade</span>
          <span className="tabular ml-auto">{cells(counts.below)}</span>
        </li>
        {counts.noPath > 0 ? (
          <li className="flex items-center gap-2">
            <span aria-hidden className="size-4 shrink-0 rounded-[3px] border border-dashed border-border-strong" />
            <span className="text-ink">No path found at this hour: no shade</span>
            <span className="tabular ml-auto">{cells(counts.noPath)}</span>
          </li>
        ) : null}
        {result.unanswered.length > 0 ? (
          <li className="flex items-center gap-2">
            <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0 rounded-[3px] border border-border-strong text-ink">
              <path d="M2 2 14 14M14 2 2 14" stroke="currentColor" strokeWidth="1.4" />
            </svg>
            <span className="text-ink">Not answered by the engine</span>
            <span className="tabular ml-auto">{cells(result.unanswered.length)}</span>
          </li>
        ) : null}
      </ul>
      <p className="mt-3 max-w-[75ch]">{quantityMeaning(result, quantity)}</p>
      <p className="mt-2 max-w-[75ch]">
        The grid is {grid.columns} × {grid.rows} cells of {grid.lonStep.toFixed(2)}° of longitude by {grid.latStep.toFixed(2)}° of latitude,
        about {km(grid.cellWidthKm)} by {km(grid.cellHeightKm)} in the middle of the area, inside the dashed line. Each cell is one answer
        from the engine, for a receiver at the cell's centre. Nothing is smoothed and nothing is filled in between cells.
      </p>
    </div>
  );
}
