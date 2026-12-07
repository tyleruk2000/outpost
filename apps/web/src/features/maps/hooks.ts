/** Small hooks shared by the maps screen's components. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTheme } from "@/lib/theme";
import { mixOklch, oklchToHex, parseOklch, tokenToHex } from "./lib/color";
import { FALLBACK_NIGHT, FALLBACK_THEME } from "./lib/palette";
import type { MapFlavour, MapTheme } from "./lib/style";
import { readStored, writeStored } from "./lib/view";

/**
 * Where Maps has its wide layout, the panel beside the map: from 1024 px, and from 768 px with a mouse or a trackpad.
 * An iPad held upright (768 to 1023 px, a finger) has the phone's bar, map and sheet, the sheet at its leading edge
 * (docs/development/maps-redesign.md, part 4).
 */
export const MAPS_WIDE = "(min-width: 64rem), (min-width: 48rem) and (pointer: fine), (min-width: 48rem) and (pointer: none)";

/** Whether Maps has its wide layout just now, for a choice made once inside a press or a link. */
export const isWideNow = () => window.matchMedia(MAPS_WIDE).matches;

function useMatches(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    setMatches(media.matches);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

/** True where Maps has the side panel and the named buttons over the map (`MAPS_WIDE`); false for the phone's model. */
export function useIsDesktop(): boolean {
  return useMatches(MAPS_WIDE);
}

/**
 * The phone's model on a screen 768 px wide or more (an iPad held upright): its sheet is a 24rem panel at the leading
 * edge of the map rather than across the foot, and there is no bar of screens at the foot to make room for.
 */
export function useSheetAtSide(): boolean {
  const wide = useIsDesktop();
  const tabletWidth = useMatches("(min-width: 48rem)");
  return tabletWidth && !wide;
}

/**
 * True from the first time `value` is, whatever it is after. The map waits for what is installed and the household
 * before it is made; asked for again (a household switched on another device resets every query, a reconnect), they
 * are pending once more, and the map, the view, the task and the place in hand must not go with them.
 */
export function useOnceTrue(value: boolean): boolean {
  const [once, setOnce] = useState(value);
  if (value && !once) setOnce(true);
  return once || value;
}

/** State that is remembered in this browser. */
export function useStoredState<T>(
  key: string,
  isValid: (value: unknown) => value is T,
  fallback: T,
): [T, (next: T | ((current: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => readStored(key, isValid, fallback));
  const set = useCallback(
    (next: T | ((current: T) => T)) =>
      setValue((current) => {
        const resolved = typeof next === "function" ? (next as (current: T) => T)(current) : next;
        writeStored(key, resolved);
        return resolved;
      }),
    [key],
  );
  return [value, set];
}

/** The map's base colours, read from the design tokens as the browser has resolved them. */
export function readMapTheme(): { flavour: MapFlavour; theme: MapTheme } {
  const flavour: MapFlavour = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  const fallback = FALLBACK_THEME[flavour];
  const styles = getComputedStyle(document.documentElement);
  const token = (name: string) => styles.getPropertyValue(name);
  const hex = (name: string, otherwise: string) => tokenToHex(token(name), otherwise);

  // Water in the light theme is a wash of the verdigris primary; in the dark theme it is the spine itself.
  const soft = parseOklch(token("--primary-soft"));
  const primary = parseOklch(token("--primary"));
  const water =
    flavour === "dark" ? hex("--spine", fallback.water) : soft && primary ? oklchToHex(mixOklch(soft, primary, 0.2)) : fallback.water;

  // Contour lines are the earth brown of a printed map: the hue of the warning token, which is the
  // only warm token that is not the lamp, quietened towards the muted ink so that a hillside of
  // lines never reads as a screenful of amber.
  const warm = parseOklch(token("--warning"));
  const muted = parseOklch(token("--ink-muted"));
  const contour = warm && muted ? oklchToHex({ l: (warm.l + muted.l) / 2, c: warm.c * 0.65, h: warm.h }) : fallback.contour;

  return {
    flavour,
    theme: {
      land: hex(flavour === "dark" ? "--surface" : "--surface-strong", fallback.land),
      water,
      outline: hex("--border-strong", fallback.outline),
      road: flavour === "dark" ? hex("--border-strong", fallback.road) : hex("--page", fallback.road),
      roadCasing: flavour === "dark" ? hex("--page", fallback.roadCasing) : hex("--border-strong", fallback.roadCasing),
      path: hex("--ink-faint", fallback.path),
      page: hex("--page", fallback.page),
      ink: hex("--ink", fallback.ink),
      inkMuted: hex("--ink-muted", fallback.inkMuted),
      primary: hex("--primary", fallback.primary),
      lamp: hex("--lamp", fallback.lamp),
      contour,
      effects: {
        fireball: hex("--map-effect-fireball", fallback.effects.fireball),
        blast: hex("--map-effect-blast", fallback.effects.blast),
        heat: hex("--map-effect-heat", fallback.effects.heat),
        radiation: hex("--map-effect-radiation", fallback.effects.radiation),
        fallout: hex("--map-effect-fallout", fallback.effects.fallout),
      },
      range: hex("--map-range", fallback.range),
      rangeTypical: hex("--map-range-typical", fallback.rangeTypical),
      walk: hex("--map-walk", fallback.walk),
      reach: fallback.reach.map((otherwise, index) => hex(`--map-reach-${index + 1}`, otherwise)),
      night: {
        range: hex("--map-range-night", FALLBACK_NIGHT.range),
        rangeTypical: hex("--map-range-typical-night", FALLBACK_NIGHT.rangeTypical),
        walk: hex("--map-walk-night", FALLBACK_NIGHT.walk),
      },
      heard: {
        mesh: hex("--chart-1", fallback.primary),
        aprs: hex("--chart-2", fallback.lamp),
        adsb: hex("--chart-3", fallback.primary),
        ais: hex("--chart-4", fallback.primary),
      },
    },
  };
}

/**
 * The map theme for the app's current theme. The theme provider writes `data-theme`
 * on the root in an effect of its own, so the tokens are re-read when that attribute
 * changes rather than when the choice does.
 */
export function useMapTheme(): { flavour: MapFlavour; theme: MapTheme } {
  const { resolved } = useTheme();
  const [value, setValue] = useState(readMapTheme);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `resolved` re-runs the read when the app theme changes
  useEffect(() => {
    const update = () =>
      setValue((current) => {
        const next = readMapTheme();
        return JSON.stringify(next) === JSON.stringify(current) ? current : next;
      });
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, [resolved]);
  return value;
}

/** Whether the map on screen is drawn in the night style, which paints its shading in its own reds. Set by the maps screen. */
let nightShading = false;
const nightListeners = new Set<() => void>();

export function setNightShading(night: boolean): void {
  if (night === nightShading) return;
  nightShading = night;
  for (const listener of nightListeners) listener();
}

const subscribeNight = (listener: () => void) => {
  nightListeners.add(listener);
  return () => nightListeners.delete(listener);
};
const isNightShading = () => nightShading;

/** A shading colour as the map on screen draws it: the theme's, or the night style's red for it. */
function shadeColourOf(which: "range" | "walk", night: boolean): string {
  const { theme } = readMapTheme();
  return night ? (theme.night ?? FALLBACK_NIGHT)[which] : theme[which];
}

/**
 * One of the map's shading colours (`--map-range`, `--map-walk`), for what paints a picture in it: read again when the
 * app's theme changes, and in the night style's reds (`--map-range-night`, `--map-walk-night`) while the map is drawn
 * in that style. Needs no theme provider, so a hook used outside the maps screen can use it.
 */
export function useShadeColour(which: "range" | "walk"): string {
  const night = useSyncExternalStore(subscribeNight, isNightShading, isNightShading);
  const [value, setValue] = useState(() => shadeColourOf(which, night));
  useEffect(() => {
    const update = () => setValue(shadeColourOf(which, night));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, [which, night]);
  return value;
}

/** The ramp a radio's reach is shaded in for the theme in use, or null in the night style (one red, graded by depth). */
function reachRampOf(night: boolean): readonly string[] | null {
  if (night) return null;
  const { theme, flavour } = readMapTheme();
  return theme.reach ?? FALLBACK_THEME[flavour].reach;
}

/**
 * The ramp of a radio's reach (`--map-reach-1` to `-7`), read as the coverage shades are (`readShades`): again when
 * the app's theme changes, and null while the map is drawn in the night style, which keeps its one red.
 */
export function useReachRamp(): readonly string[] | null {
  const night = useSyncExternalStore(subscribeNight, isNightShading, isNightShading);
  const [value, setValue] = useState(() => reachRampOf(night));
  useEffect(() => {
    const update = () =>
      setValue((current) => {
        const next = reachRampOf(night);
        return next?.join() === current?.join() ? current : next;
      });
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, [night]);
  return value;
}

export interface PositionFix {
  lat: number;
  lon: number;
  /** Radius in metres the device claims to be within. */
  accuracy: number;
  /** When the device gave it (ms); a position not renewed for a while is not where the device is now. */
  at?: number;
}

export type LocateState = "off" | "waiting" | "following";

const LOCATION_ERRORS: Record<number, string> = {
  1: "Outpost was not allowed to use this device's location. Allow it in the browser's site settings, then try again.",
  2: "This device could not work out where it is. Outdoors, with a clear view of the sky, GPS usually finds a position within a minute.",
  3: "Finding a position took too long. Try again where the sky is in view.",
};

/**
 * The device's own position, while the person asks for it. Works without a connection
 * wherever the device has GPS. Browsers only share location with pages loaded over
 * HTTPS or from localhost, so over plain HTTP on a home network this says so.
 */
export function useGeolocation(onFix: (fix: PositionFix, first: boolean) => void, onError: (message: string) => void) {
  const supported = typeof navigator !== "undefined" && "geolocation" in navigator;
  const [state, setState] = useState<LocateState>("off");
  const [fix, setFix] = useState<PositionFix | null>(null);
  const watch = useRef<number | undefined>(undefined);
  const callbacks = useRef({ onFix, onError });
  callbacks.current = { onFix, onError };

  const stop = useCallback(() => {
    if (watch.current !== undefined) navigator.geolocation.clearWatch(watch.current);
    watch.current = undefined;
    setState("off");
    setFix(null);
  }, []);

  const start = useCallback(() => {
    if (!supported || watch.current !== undefined) return;
    if (!window.isSecureContext) {
      callbacks.current.onError(
        "Browsers only share a device's location with pages opened over HTTPS or on the device itself. Turn on Settings → HTTPS on your network, then open Outpost at its https address.",
      );
      return;
    }
    let first = true;
    setState("waiting");
    watch.current = navigator.geolocation.watchPosition(
      (position) => {
        const next = {
          lat: position.coords.latitude,
          lon: position.coords.longitude,
          accuracy: position.coords.accuracy,
          at: position.timestamp || Date.now(),
        };
        setFix(next);
        setState("following");
        callbacks.current.onFix(next, first);
        first = false;
      },
      (error) => {
        callbacks.current.onError(LOCATION_ERRORS[error.code] ?? "This device's location is not available.");
        stop();
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    );
  }, [supported, stop]);

  useEffect(
    () => () => {
      if (watch.current !== undefined) navigator.geolocation.clearWatch(watch.current);
    },
    [],
  );

  return { supported, state, fix, start, stop };
}

/** Re-exported for the radio layer, which imports it from here. */
export { copyText } from "@/lib/clipboard";
