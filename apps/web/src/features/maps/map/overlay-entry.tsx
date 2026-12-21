/**
 * What another part of Outpost puts on the map, as one entry.
 *
 * A feature that draws on the map (households' homes, satellites, what the radios heard) says so once, in a file of
 * its own (`features/<name>/map-overlay.tsx`), and `overlay-list.ts` lists the entries. The map's style, the printed
 * map, the Layers sheet and the screen each read that list, so none of them names a feature and they cannot disagree
 * about what there is. To add an overlay, write its entry and add it to the list: nothing else needs to change.
 *
 * An entry may have, and has only what it needs of:
 *
 * - `sources`: the GeoJSON sources it fills, each by the name it gives `engine.setOverlay`;
 * - `layers`: its layers, by the place in the map's stack they are drawn at (`OverlaySlot`). Within a place, entries
 *   are drawn in the order of the list;
 * - `print`: its tick boxes in "Print or save as PDF", after the map's own;
 * - `layerRows`: its rows in the Layers sheet, given what its hook returned;
 * - `useOnMap`: the hook that draws it while the map is open, with `stage`, which says where among the screen's own
 *   hooks it is called (see `OverlayStage`). What it returns is read by the screen with `onMapOf`.
 *
 * This file holds types and functions over a list it is handed. It imports nothing that is drawn, so an entry may
 * import it from anywhere.
 */
import { Fragment, type ReactNode } from "react";
import type { MapTheme } from "../lib/style";
import type { LayerSpecification } from "../lib/style-types";
import type { PrintOverlay } from "../print/overlays";
import type { MapEngine } from "./engine";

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

/**
 * Where among the screen's own hooks an entry's hook is called (use-map-things.ts), so that effects keep the order
 * they have always run in:
 *
 * - before-range: after the resection card, before the estimated range from a point;
 * - after-reach: after "Reachable from here" and its address link, before the address link for a satellite;
 * - after-links: after the last of the address links.
 */
export type OverlayStage = "before-range" | "after-reach" | "after-links";

/** What every entry's hook is given. */
export interface MapOverlayContext {
  engine: MapEngine | null;
}

export interface OverlaySourceEntry<Name extends string = string> {
  id: Name;
  /** More for the source than its data: gathering points into counts, say. */
  options?: Record<string, unknown>;
}

export interface MapOverlay<OnMap = unknown, Source extends string = string> {
  id: string;
  sources: ReadonlyArray<OverlaySourceEntry<Source>>;
  layers?: Partial<Record<OverlaySlot, (theme: MapTheme) => LayerSpecification[]>>;
  print?: PrintOverlay[];
  layerRows?: (onMap: OnMap) => ReactNode;
  stage?: OverlayStage;
  useOnMap?: (context: MapOverlayContext) => OnMap;
}

/** Writes an entry so that the names of its sources and what its hook returns are kept as types. */
export const mapOverlay = <OnMap, const Source extends string>(entry: MapOverlay<OnMap, Source>): MapOverlay<OnMap, Source> => entry;

// biome-ignore lint/suspicious/noExplicitAny: a list of entries whose hooks each return something of their own
export type AnyMapOverlay = MapOverlay<any, string>;

/** The layers the listed entries draw at one place in the stack, in the order of the list. */
export const layersAt = (list: readonly AnyMapOverlay[], slot: OverlaySlot, theme: MapTheme): LayerSpecification[] =>
  list.flatMap((entry) => entry.layers?.[slot]?.(theme) ?? []);

/** Every source the listed entries fill, in the order of the list. */
export const sourcesOf = (list: readonly AnyMapOverlay[]): OverlaySourceEntry[] => list.flatMap((entry) => entry.sources);

/** The listed entries' tick boxes on a printed map, in the order of the list. */
export const printEntriesOf = (list: readonly AnyMapOverlay[]): PrintOverlay[] => list.flatMap((entry) => entry.print ?? []);

/** What each entry's hook returned on this render, by the entry's id. */
export type OverlaysOnMap = ReadonlyMap<string, unknown>;

/** What one entry's hook returned. The entry must be in the list and its stage must have been called. */
export function onMapOf<OnMap>(results: OverlaysOnMap, entry: MapOverlay<OnMap, string>): OnMap {
  if (!results.has(entry.id)) throw new Error(`The map overlay "${entry.id}" is not in the list, or its hook has not been called.`);
  return results.get(entry.id) as OnMap;
}

/**
 * Calls the hooks of the listed entries that belong to one stage, in the order of the list, and adds what each
 * returned to `results`. The list never changes while the app runs, so the same hooks are called in the same order
 * on every render, which is all React asks of a hook.
 */
export function useOverlayStage(
  list: readonly AnyMapOverlay[],
  stage: OverlayStage,
  context: MapOverlayContext,
  results: Map<string, unknown>,
): void {
  for (const entry of list) {
    if (entry.stage !== stage || !entry.useOnMap) continue;
    // biome-ignore lint/correctness/useHookAtTopLevel: the list and each entry's stage are fixed, so the calls never change
    results.set(entry.id, entry.useOnMap(context));
  }
}

/** The listed entries' rows in the Layers sheet, in the order of the list. */
export const overlayLayerRows = (list: readonly AnyMapOverlay[], results: OverlaysOnMap): ReactNode[] =>
  list.flatMap((entry) => (entry.layerRows ? [<Fragment key={entry.id}>{entry.layerRows(onMapOf(results, entry))}</Fragment>] : []));
