/**
 * What the listed overlays put on a printed map (overlay-screen.tsx, `MapOverlayPrint`): the print halves, in the
 * order of the drawn list (overlay-list.ts). Read by the print dialog's list (print/overlays.ts) alone, which is
 * fetched when it is first asked for.
 */
import { heardPrint } from "@/features/heard/map-print";
import { householdsPrint } from "@/features/households/map-print";
import { referencePrint } from "@/features/layers/map-print";
import { repeatersPrint } from "@/features/repeaters/map-print";
import type { MapOverlayPrint } from "./overlay-screen";

export const MAP_OVERLAY_PRINTS: readonly MapOverlayPrint[] = [repeatersPrint, referencePrint, heardPrint, householdsPrint];
