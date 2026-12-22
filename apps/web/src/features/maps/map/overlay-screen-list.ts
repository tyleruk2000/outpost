/**
 * What the Maps screen does with the listed overlays (overlay-screen.tsx): the screen halves, in the order of the
 * drawn list (overlay-list.ts), whose order they keep for their hooks, rows, cards and switches. Read by the Maps
 * screen alone, so that what other screens with a map load stays the drawn halves.
 */
import { celnavScreen } from "@/features/celestial-navigation/map-overlay-screen";
import { heardScreen } from "@/features/heard/map-overlay-screen";
import { householdsScreen } from "@/features/households/map-overlay-screen";
import { referenceScreen } from "@/features/layers/map-overlay-screen";
import { meshScreen } from "@/features/mesh/map-overlay-screen";
import { repeatersScreen } from "@/features/repeaters/map-overlay-screen";
import { satellitesScreen } from "@/features/satellites/map-overlay-screen";
import type { AnyMapOverlayScreen } from "./overlay-screen";

export const MAP_OVERLAY_SCREENS = [
  celnavScreen,
  repeatersScreen,
  referenceScreen,
  heardScreen,
  meshScreen,
  satellitesScreen,
  householdsScreen,
] as const satisfies readonly AnyMapOverlayScreen[];
