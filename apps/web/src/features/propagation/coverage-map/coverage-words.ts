/** Distances and grids of a coverage map, in words. */
import { type CoverageArea, type CoverageResolution, coverageGrid } from "@outpost/shared";
import { formatNumber } from "@/lib/utils";

export const km = (value: number) => (value >= 100 ? `${Math.round(value)} km` : `${value.toFixed(1)} km`);

/** What the grid of a resolution would be over an area, in words: the count and the size of a cell. */
export function gridWords(area: CoverageArea, resolution: CoverageResolution): string {
  const grid = coverageGrid(area, resolution);
  return `${grid.columns} × ${grid.rows} = ${formatNumber(grid.columns * grid.rows)} cells, each about ${km(grid.cellWidthKm)} by ${km(grid.cellHeightKm)}`;
}
