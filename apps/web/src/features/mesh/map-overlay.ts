/**
 * The mesh radios on the map, as every map takes them (features/maps/map/overlay-entry.ts). They are drawn among what
 * the household's receivers heard, in a source and layers that are that overlay's (features/heard/map-overlay.ts), so
 * this half draws nothing: it is here for the hook that fills them (map-overlay-screen.tsx).
 */
import { mapOverlay } from "@/features/maps/map/overlay-entry";

export const meshOverlay = mapOverlay({ id: "mesh", sources: [] });
