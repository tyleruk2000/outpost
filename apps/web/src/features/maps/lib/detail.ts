/** How much a map shows, in plain words, by the deepest zoom it was downloaded to. */
import { mapDetailLabel } from "@outpost/shared";

/** What a map downloaded to this zoom shows, in plain words. */
export const detailLabel = mapDetailLabel;

/**
 * The detail levels offered: the standard four, plus the area's recommended one when it is not among them.
 * One level for each name a person reads: where two zooms would be called the same ("Roads and towns" for 10
 * and 11), the recommended one stays and the other goes.
 */
export function detailChoices(recommended: number | undefined): number[] {
  const zooms = new Set([10, 12, 14, 15]);
  if (recommended !== undefined) zooms.add(recommended);
  const byName = new Map<string, number>();
  for (const zoom of [...zooms].sort((a, b) => a - b)) {
    const name = detailLabel(zoom);
    if (!byName.has(name) || zoom === recommended) byName.set(name, zoom);
  }
  return [...byName.values()].sort((a, b) => a - b);
}
