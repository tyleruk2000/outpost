/**
 * What another part of Outpost draws on the map, as one entry: the half every map reads.
 *
 * A feature that draws on the map (households' homes, satellites, what the radios heard) declares itself beside its
 * own code, in up to three files that stand together in its folder:
 *
 * - `map-overlay.ts`, what is drawn (this file's `MapOverlay`): `sources`, the GeoJSON sources it fills, each by the
 *   name it gives `engine.setOverlay`; and `layers`, its layers by the place in the map's stack they are drawn at
 *   (`OverlaySlot`). Listed in `overlay-list.ts`, read by `overlays.ts`, so by the engine of every map in Outpost:
 *   this half is kept light, with nothing but layers and the names of sources;
 * - `map-overlay-screen.tsx`, what the Maps screen does with it (overlay-screen.tsx, `MapOverlayScreen`): its hook,
 *   its rows in the Layers sheet, its card and its switches. Listed in `overlay-screen-list.ts`, read by the Maps
 *   screen alone;
 * - `map-print.ts`, its tick boxes on a printed map (overlay-screen.tsx, `MapOverlayPrint`). Listed in
 *   `overlay-print-list.ts`, read by the print dialog alone, which is fetched when it is first asked for.
 *
 * A screen half and a print half are each written for their drawn half (`mapOverlayScreen(drawn, ...)`), so neither
 * can exist without it and both share its id. overlay-list.test.ts fails when a half is not listed, when a listed
 * half's drawn half is not, or when a list is out of the drawn list's order.
 *
 * Within a place in the stack, entries are drawn in the order of the list. To add an overlay, write its entry (and
 * any other half) and add each to its list: nothing else needs to change.
 *
 * This file holds types and functions over a list it is handed. It imports nothing that is drawn, so an entry may
 * import it from anywhere.
 */

import type { MapTheme } from "@/lib/map/style";
import type { LayerSpecification } from "@/lib/map/style-types";

/**
 * The places in the map's stack where a feature's layers may stand, from the ground up. Each is a fixed point among
 * the map's own layers in `overlayLayers` (overlays.ts):
 *
 * - ground: beneath everything else drawn over the map;
 * - cells: over the night shading, under the grey line's own lines and the grids;
 * - things: over the measuring line and what is reachable, under a line-of-sight path;
 * - fixes: over the lines of a resection, under a track being recorded and the device's own position;
 * - homes: over saved places and their names, under the point on a route's profile.
 */
export type OverlaySlot = "ground" | "cells" | "things" | "fixes" | "homes";

export interface OverlaySourceEntry<Name extends string = string> {
  id: Name;
  /** More for the source than its data: gathering points into counts, say. */
  options?: Record<string, unknown>;
}

export interface MapOverlay<Source extends string = string> {
  id: string;
  sources: ReadonlyArray<OverlaySourceEntry<Source>>;
  layers?: Partial<Record<OverlaySlot, (theme: MapTheme) => LayerSpecification[]>>;
}

/** Writes an entry so that the names of its sources are kept as types. */
export const mapOverlay = <const Source extends string>(entry: MapOverlay<Source>): MapOverlay<Source> => entry;

export type AnyMapOverlay = MapOverlay<string>;

/** The layers the listed entries draw at one place in the stack, in the order of the list. */
export const layersAt = (list: readonly AnyMapOverlay[], slot: OverlaySlot, theme: MapTheme): LayerSpecification[] =>
  list.flatMap((entry) => entry.layers?.[slot]?.(theme) ?? []);

/** Every source the listed entries fill, in the order of the list. */
export const sourcesOf = (list: readonly AnyMapOverlay[]): OverlaySourceEntry[] => list.flatMap((entry) => entry.sources);
