/**
 * What the map on screen shows, for the overlays that put the same marks on paper: the route from Directions,
 * repeaters, nearby places and households (print/overlays.ts and each feature's map-print.ts).
 */
import type { FeatureCollection } from "@/lib/map/feature-collection";
import type { OverlaySource } from "../map/overlays";
import type { PrintContext } from "./overlays";

/** The features an overlay source holds on screen whose extent meets the page, with those `keep` refuses left out. */
export function onScreenHere(
  context: PrintContext,
  source: OverlaySource,
  keep: (feature: FeatureCollection["features"][number]) => boolean = () => true,
): FeatureCollection["features"] {
  const [west, south, east, north] = context.bbox;
  return (context.onScreen?.(source)?.features ?? []).filter((feature) => {
    if (!keep(feature)) return false;
    const extent = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = (coordinates: unknown): void => {
      if (!Array.isArray(coordinates)) return;
      if (typeof coordinates[0] === "number" && typeof coordinates[1] === "number") {
        extent[0] = Math.min(extent[0]!, coordinates[0]);
        extent[1] = Math.min(extent[1]!, coordinates[1]);
        extent[2] = Math.max(extent[2]!, coordinates[0]);
        extent[3] = Math.max(extent[3]!, coordinates[1]);
      } else for (const part of coordinates) grow(part);
    };
    grow((feature.geometry as { coordinates?: unknown } | null)?.coordinates);
    return extent[0]! <= east && extent[2]! >= west && extent[1]! <= north && extent[3]! >= south;
  });
}
