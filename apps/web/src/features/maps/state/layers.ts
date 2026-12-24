/**
 * The Maps screen's layers: what the map is drawn in and with, kept on this device. Its style, the hill shading,
 * contour lines and road numbers, the saved routes hidden from it, and how the readout writes a position.
 *
 * Plain state and no effects (CQ-1), so that where it is called cannot change the order of the screen's effects. The
 * layers that draw themselves (the grids, the grey line, imagery, line of sight) are hooks of their own with effects,
 * called in the page where those effects stand.
 */
import { toast } from "sonner";
import { isBoolean, useStoredFlag } from "@/lib/device-storage";
import { contoursSupported } from "@/lib/map/contours";
import {
  DEFAULT_MAP_STYLE,
  isMapStyleId,
  MAP_STYLE_KEY,
  MAP_STYLES,
  type MapStyleId,
  NIGHT_STYLE_NOTE,
  ROAD_NUMBERS_KEY,
} from "@/lib/map/map-styles";
import { STORAGE_KEYS } from "@/lib/map/view";
import { useStoredState } from "../hooks";
import { isReadoutFormat, type ReadoutFormat } from "../lib/coords";

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

export function useLayerState({ hasTerrain }: { hasTerrain: boolean }) {
  const [format, setFormat] = useStoredState<ReadoutFormat>(STORAGE_KEYS.coordinateFormat, isReadoutFormat, "decimal");
  const [hillshade, setHillshade] = useStoredState(STORAGE_KEYS.hillshade, isBoolean, true);
  const [contours, setContours] = useStoredFlag(STORAGE_KEYS.contours);
  /** The map's style and road numbers (lib/map-styles.ts): the standard map without numbers unless chosen. */
  const [mapStyle, setMapStyle] = useStoredState<MapStyleId>(MAP_STYLE_KEY, isMapStyleId, DEFAULT_MAP_STYLE);
  const [roadNumbers, setRoadNumbers] = useStoredFlag(ROAD_NUMBERS_KEY);
  const [hiddenTracks, setHiddenTracks] = useStoredState(STORAGE_KEYS.hiddenTracks, isStringArray, []);

  /** A style may switch on what it is made to show (the walking map its hill shading and contours); each can be switched off again. */
  const changeMapStyle = (next: MapStyleId) => {
    setMapStyle(next);
    // The night style is dim on purpose, its names under the contrast the rest of the app keeps (docs/testing-status.md):
    // said when it is chosen, with the readable style a press away.
    if (next === "night" && mapStyle !== "night")
      toast(NIGHT_STYLE_NOTE, {
        id: NIGHT_STYLE_NOTE,
        duration: 12_000,
        action: { label: "Use High contrast", onClick: () => setMapStyle("high-contrast") },
      });
    const turnsOn = MAP_STYLES[next].turnsOn;
    if (turnsOn?.hillshade) setHillshade(true);
    if (turnsOn?.contours && hasTerrain && contoursSupported()) setContours(true);
    if (turnsOn?.roadNumbers) setRoadNumbers(true);
  };

  return {
    ...{ format, setFormat, hillshade, setHillshade, contours, setContours, mapStyle, changeMapStyle },
    ...{ roadNumbers, setRoadNumbers, hiddenTracks, setHiddenTracks },
  };
}

export type LayerState = ReturnType<typeof useLayerState>;
