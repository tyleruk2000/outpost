/**
 * The one place the maps screen holds literal colours, with the fixed palettes of the
 * map styles other than the standard one (map-styles.ts).
 *
 * Markers and tracks are drawn by MapLibre on top of a map that may be light or dark,
 * so their colours have to hold against both and cannot follow the theme. Each is a
 * mid-lightness colour that keeps 3:1 against the light and the dark land colour; the
 * casing drawn around it (the page colour, read from the tokens) does the rest.
 * "teal" is the verdigris primary and "amber" the lamp, at map-safe lightness.
 */
import { MARKER_COLOR_HEX, type MarkerColor } from "@outpost/shared";

export const MARKER_HEX: Record<MarkerColor, string> = MARKER_COLOR_HEX;

/** Magnetic north lines on the map on screen: the blue of the printed sheet's lines, at map-safe lightness. */
export const MAGNETIC_HEX = "#3a66d1";

export const MARKER_COLOR_NAMES: Record<MarkerColor, string> = {
  teal: "Teal",
  amber: "Amber",
  red: "Red",
  green: "Green",
  blue: "Blue",
  violet: "Violet",
  slate: "Slate",
};

/** The night style's range, typical-range circle and walk, when the tokens cannot be read (as `--map-*-night`). */
export const FALLBACK_NIGHT = { range: "#c81300", rangeTypical: "#e61600", walk: "#a00f00" } as const;

/** Used when the token cannot be read (no stylesheet, as in tests). */
export const FALLBACK_THEME = {
  light: {
    land: "#ecefef",
    water: "#c5dcdf",
    outline: "#b9c4c6",
    road: "#ffffff",
    roadCasing: "#b9c4c6",
    path: "#6f7c81",
    page: "#ffffff",
    ink: "#161e21",
    inkMuted: "#4d595e",
    primary: "#1c6a70",
    lamp: "#e6a23c",
    contour: "#74532b",
    effects: { fireball: "#888d18", blast: "#5373ef", heat: "#873d08", radiation: "#7343a6", fallout: "#b3628c" },
    range: "#13905a",
    rangeTypical: "#a3229a",
    walk: "#c8620f",
    reach: ["#7328ae", "#2d74d9", "#00a4c0", "#1eab53", "#e1b000", "#ee7400", "#d72828"],
  },
  dark: {
    land: "#1c2224",
    water: "#0d1719",
    outline: "#404a4d",
    road: "#4a5558",
    roadCasing: "#141a1c",
    path: "#818c90",
    page: "#141a1c",
    ink: "#e9edee",
    inkMuted: "#a7b1b4",
    primary: "#6cc3c4",
    lamp: "#edb354",
    contour: "#d2b27e",
    effects: { fireball: "#9a9235", blast: "#3f9bcf", heat: "#b1530f", radiation: "#7260c4", fallout: "#e25b95" },
    range: "#3cc48f",
    rangeTypical: "#cc55c4",
    walk: "#f08a3c",
    reach: ["#9d57de", "#539af2", "#43cfe5", "#53d277", "#f4dc4b", "#fd9836", "#f8564a"],
  },
} as const;
