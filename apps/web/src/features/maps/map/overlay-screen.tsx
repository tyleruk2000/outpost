/**
 * What the Maps screen does with what another part of Outpost draws, and what the print dialog prints of it: the
 * halves of an overlay that only those read (overlay-entry.ts says how a feature declares itself).
 *
 * A screen half (`MapOverlayScreen`, in a feature's `map-overlay-screen.tsx`) may have, and has only what it needs of:
 *
 * - `useOnMap`: the hook that draws it while the map is open, with `stage`, which says where among the screen's own
 *   hooks it is called (see `OverlayStage`). What it returns is read by the screen with `onMapOf`. Write it before
 *   the facets that are given what it returned, or name that type in them: TypeScript takes the type from the hook
 *   only when the hook comes first;
 * - `layerRows`: its rows in the Layers sheet, given what its hook returned, with `rowsAt`, which says where among the
 *   sheet's rows they stand (`LayerRowsPlace`);
 * - `card`: its card over the map, given what its hook returned, with `cardAt`, which says which cards it gives way to
 *   when more than one is open (`CardPlace`);
 * - `switches`: its switches among the map's buttons, given what its hook returned (`OverlaySwitch`).
 *
 * A print half (`MapOverlayPrint`, in a feature's `map-print.ts`) has `print`, its tick boxes in "Print or save as
 * PDF", with `printAt`, which says where among the map's own they stand (`PrintPlace`).
 *
 * This file holds types and functions over a list it is handed. It imports nothing that is drawn.
 */
import type { SightRange } from "@outpost/shared";
import { Fragment, type ReactNode } from "react";
import type { NavigateFunction } from "react-router";
import type { LatLon } from "@/lib/map/geo";
import type { PrintOverlay } from "../print/overlays";
import type { SightEnd } from "../radio/use-sight";
import type { MapEngine } from "./engine";
import type { MapOverlay } from "./overlay-entry";

/**
 * Where among the screen's own hooks an entry's hook is called (use-map-things.ts), so that effects keep the order
 * they have always run in:
 *
 * - before-range: after the resection card, before the estimated range from a point. Only the engine is made by
 *   then, so a hook here is given `EarlyOverlayContext`;
 * - after-reach: after "Reachable from here" and its address link, before the address link for a satellite;
 * - after-links: after the last of the address links;
 * - late: after those of after-links;
 * - last: after those of late, at the very end.
 *
 * Within a stage, hooks are called in the order of the list. A press on the map is heard by each overlay's handler in
 * the order the hooks were called, which is why late and last are two stages and not one.
 */
export interface OverlayStageContexts {
  "before-range": EarlyOverlayContext;
  "after-reach": MapOverlayContext;
  "after-links": MapOverlayContext;
  late: MapOverlayContext;
  last: MapOverlayContext;
}
export type OverlayStage = keyof OverlayStageContexts;

/** What a hook called before the estimated range from a point is given: the engine, which is all there is by then. */
export interface EarlyOverlayContext {
  engine: MapEngine | null;
}

/** A point with the name a card gives it ("12 km from Home"). */
export interface NamedPoint {
  lat: number;
  lon: number;
  name: string;
}

/** The map's tools as a card's buttons take them up, at the point the card is for. */
export interface MapCardTools {
  measure(position: LatLon): void;
  sight(position: LatLon): void;
  range(position: LatLon, name: string): void;
  sun(position: LatLon, name: string): void;
}

/**
 * What every entry's hook is given, from the screen (use-map-things.ts), besides the engine. Each is a value or a
 * verb the screen already had for itself; none is the screen's state to set.
 */
export interface MapOverlayContext extends EarlyOverlayContext {
  /** What the hooks of earlier stages returned, by entry (`onMapOf`): one overlay may draw what another's found. */
  onMap: OverlaysOnMap;
  /** Whether a press on the map's layers opens their card: no tool, place or task is in hand. */
  browsing: boolean;
  /** On a phone, finding by name in the layers is the task in hand: the record chosen has its card as the task's sheet. */
  findingInLayers: boolean;
  /** Where the device is, once it has said; the screen's own fix, as it was given. */
  here: LatLon | null;
  /** The current household's home as a card names it: its saved place, or where a portable household last said it was. */
  home: NamedPoint | null;
  /** The map's tools, as a card's buttons take them up. */
  tools: MapCardTools;
  /** Takes up the line-of-sight tool with these two ends; the first is null when the person is to choose it on the map. */
  checkSight: (ends: [SightEnd | null, SightEnd]) => void;
  /** The estimated range from a point, once it is known: drawn by an overlay with ranges of its own. */
  rangeOutline: { range: SightRange; name: string; dim?: boolean } | null;
  /** Opens the part of the map's panel where offline maps and terrain are added. */
  openOffline: () => void;
  /** Directions to a point: where from (the household's home, named as Directions names it), and the way to start them. */
  directions: { from: NamedPoint | null; to: (to: NamedPoint) => void };
  /** The phone's sheet: */
  sheet: {
    /** Starts finding by name in the layers, from the bar. Undefined on a wide screen, where the panel has its own field. */
    findInLayers: (() => void) | undefined;
    /** Lowers the sheet and closes the Layers sheet, so that the map, and a card on it, show. */
    showMap: () => void;
  };
  /** Goes to another screen of Outpost. */
  navigate: NavigateFunction;
}

/**
 * Where an entry's rows stand in the Layers sheet: at its head (the default), in the order of the list; or at its
 * foot, after every row at the head, in the order of the list. A long panel of its own belongs at the foot.
 */
export type LayerRowsPlace = "head" | "foot";
const ROW_PLACES: readonly LayerRowsPlace[] = ["head", "foot"];

/**
 * Where an entry's tick boxes stand in "Print or save as PDF", among the map's own (print/overlays.ts): at the end,
 * after all of them (the default); or among the ranges, after the grey line and before the areas reachable from a
 * point. Within a place, in the order of the list.
 */
export type PrintPlace = "ranges" | "end";

/**
 * Which card shows when more than one overlay has a card open: a card at the front (the default) before any behind,
 * and within a place the first in the order of the list. Every overlay's card comes before the cards of the map's own
 * tools (map-cards.tsx).
 */
export type CardPlace = "front" | "behind";
const CARD_PLACES: readonly CardPlace[] = ["front", "behind"];

/**
 * A switch of an entry's among the map's buttons (map-chrome.tsx, `mapTools`), for something it draws over the map.
 * It stands in the radio group, after the grey line and before satellite imagery, with the map's own switches round
 * it; another place is for when an entry needs one.
 */
export interface OverlaySwitch {
  id: string;
  /** The button's accessible name, its tooltip and the words in the menu. */
  label: string;
  icon: ReactNode;
  on: boolean;
  set: (on: boolean) => void;
}

export interface MapOverlayScreen<OnMap = unknown, Stage extends OverlayStage = OverlayStage> {
  /** The drawn half this is for: its id is this half's. */
  overlay: MapOverlay;
  id: string;
  layerRows?: (onMap: OnMap) => ReactNode;
  rowsAt?: LayerRowsPlace;
  card?: (onMap: OnMap) => ReactNode;
  cardAt?: CardPlace;
  switches?: (onMap: OnMap) => OverlaySwitch[];
  stage?: Stage;
  useOnMap?: (context: OverlayStageContexts[Stage]) => OnMap;
}

/**
 * Writes the screen half of a drawn entry, so that what its hook returns and what its stage gives the hook are kept
 * as types.
 */
export const mapOverlayScreen = <OnMap, const Stage extends OverlayStage = OverlayStage>(
  overlay: MapOverlay,
  screen: Omit<MapOverlayScreen<OnMap, Stage>, "overlay" | "id">,
): MapOverlayScreen<OnMap, Stage> => ({ overlay, id: overlay.id, ...screen });

// biome-ignore lint/suspicious/noExplicitAny: a list of entries whose hooks each return something of their own
export type AnyMapOverlayScreen = MapOverlayScreen<any, any>;

export interface MapOverlayPrint {
  /** The drawn half this is for: its id is this half's. */
  overlay: MapOverlay;
  id: string;
  print: PrintOverlay[];
  printAt?: PrintPlace;
}

/** Writes the print half of a drawn entry. */
export const mapOverlayPrint = (overlay: MapOverlay, print: Omit<MapOverlayPrint, "overlay" | "id">): MapOverlayPrint => ({
  overlay,
  id: overlay.id,
  ...print,
});

/** The listed entries' tick boxes on a printed map that stand at one place among the map's own, in the order of the list. */
export const printEntriesOf = (list: readonly MapOverlayPrint[], place: PrintPlace): PrintOverlay[] =>
  list.flatMap((entry) => ((entry.printAt ?? "end") === place ? entry.print : []));

/** What each entry's hook returned on this render, by the entry's id. */
export type OverlaysOnMap = ReadonlyMap<string, unknown>;

/** What one entry's hook returned. The entry must be in the list and its stage must have been called. */
export function onMapOf<OnMap, Stage extends OverlayStage>(results: OverlaysOnMap, entry: MapOverlayScreen<OnMap, Stage>): OnMap {
  if (!results.has(entry.id)) throw new Error(`The map overlay "${entry.id}" is not in the list, or its hook has not been called.`);
  return results.get(entry.id) as OnMap;
}

/**
 * Calls the hooks of the listed entries that belong to one stage, in the order of the list, and adds what each
 * returned to `results`. The list never changes while the app runs, so the same hooks are called in the same order
 * on every render, which is all React asks of a hook.
 */
export function useOverlayStage<Stage extends OverlayStage>(
  list: readonly AnyMapOverlayScreen[],
  stage: Stage,
  context: OverlayStageContexts[Stage],
  results: Map<string, unknown>,
): void {
  for (const entry of list) {
    if (entry.stage !== stage || !entry.useOnMap) continue;
    // biome-ignore lint/correctness/useHookAtTopLevel: the list and each entry's stage are fixed, so the calls never change
    results.set(entry.id, entry.useOnMap(context));
  }
}

/** The listed entries' rows in the Layers sheet: those at its head, then those at its foot, each in the order of the list. */
export const overlayLayerRows = (list: readonly AnyMapOverlayScreen[], results: OverlaysOnMap): ReactNode[] =>
  ROW_PLACES.flatMap((place) =>
    list.flatMap((entry) =>
      entry.layerRows && (entry.rowsAt ?? "head") === place
        ? [<Fragment key={entry.id}>{entry.layerRows(onMapOf(results, entry))}</Fragment>]
        : [],
    ),
  );

/** The card the listed entries have open over the map, the first by place and then by the order of the list; or null. */
export function overlayCardOf(list: readonly AnyMapOverlayScreen[], results: OverlaysOnMap): ReactNode {
  for (const place of CARD_PLACES)
    for (const entry of list) {
      if (!entry.card || (entry.cardAt ?? "front") !== place) continue;
      const card = entry.card(onMapOf(results, entry));
      if (card !== null && card !== undefined) return card;
    }
  return null;
}

/** The listed entries' switches among the map's buttons, in the order of the list. */
export const overlaySwitchesOf = (list: readonly AnyMapOverlayScreen[], results: OverlaysOnMap): OverlaySwitch[] =>
  list.flatMap((entry) => (entry.switches ? entry.switches(onMapOf(results, entry)) : []));
