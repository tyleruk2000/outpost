/**
 * Every overlay another part of Outpost puts on the map, in one list: the halves that are drawn, read by every map
 * (overlay-entry.ts says what an entry is, and what its other halves are; overlay-screen-list.ts and
 * overlay-print-list.ts list those, in this order).
 *
 * The order matters twice. Entries that draw at the same place in the map's stack are drawn in this order, the later
 * over the earlier; and hooks of the same stage are called in this order. Both are the order the map always had.
 *
 * Import only drawn halves here: this list is in the bundle of every screen with a map.
 */
import { celnavOverlay } from "@/features/celestial-navigation/map-overlay";
import { heardOverlay } from "@/features/heard/map-overlay";
import { householdsOverlay } from "@/features/households/map-overlay";
import { referenceOverlay } from "@/features/layers/map-overlay";
import { meshOverlay } from "@/features/mesh/map-overlay";
import { nuclearOverlay } from "@/features/nuclear/map-overlay";
import { propagationOverlay } from "@/features/propagation/map-overlay";
import { repeatersOverlay } from "@/features/repeaters/map-overlay";
import { satellitesOverlay } from "@/features/satellites/map-overlay";
import type { AnyMapOverlay } from "./overlay-entry";

export const MAP_OVERLAYS = [
  propagationOverlay,
  nuclearOverlay,
  celnavOverlay,
  repeatersOverlay,
  referenceOverlay,
  heardOverlay,
  meshOverlay,
  satellitesOverlay,
  householdsOverlay,
] as const satisfies readonly AnyMapOverlay[];

/** The name of every source a listed overlay fills: `engine.setOverlay` takes these beside the map's own. */
export type ListedOverlaySource = (typeof MAP_OVERLAYS)[number]["sources"][number]["id"];
