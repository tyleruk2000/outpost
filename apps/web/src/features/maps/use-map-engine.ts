/**
 * The map itself: the engine (MapLibre) started once what is installed is known, the style it is drawn in, the view
 * kept in the address and on the device as the map comes to rest, and what the engine reports (turned from north, a
 * part that could not be loaded). The engine is the screen's state, handed in, because the sections called before this
 * one draw on it too.
 */
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import type { useHome } from "@/features/households/home";
import { errorMessage } from "@/lib/api";
import { readStored } from "@/lib/device-storage";
import type { StyleInput } from "@/lib/map/style";
import { regionsCacheKey } from "@/lib/map/tiles";
import { type CameraView, DEFAULT_VIEW, isCameraView, parseView, STORAGE_KEYS, withView, writeStored } from "@/lib/map/view";
import type { useMapOverview, useMapSources } from "./data";
import { type useMapTheme, useOnceTrue } from "./hooks";
import type { MapEngine } from "./map/engine";
import type { LayerState } from "./state/layers";
import type { SheetState } from "./state/sheet";

type MapStatus = "loading" | "ready" | "unsupported" | "failed";

export function useMapEngine({
  container,
  sheet,
  layers,
  sources,
  overview,
  currentHousehold,
  flavour,
  theme,
  satelliteOn,
}: {
  /** The element the map is drawn in. */
  container: RefObject<HTMLDivElement | null>;
  /** The engine, which this sets once it has started. */
  sheet: Pick<SheetState, "engine" | "setEngine">;
  /** What the style is drawn with. */
  layers: Pick<LayerState, "hillshade" | "contours" | "mapStyle" | "roadNumbers">;
  sources: ReturnType<typeof useMapSources>;
  overview: ReturnType<typeof useMapOverview>;
  /** The household whose home a first visit opens on. */
  currentHousehold: ReturnType<typeof useHome>;
  flavour: ReturnType<typeof useMapTheme>["flavour"];
  theme: ReturnType<typeof useMapTheme>["theme"];
  satelliteOn: boolean;
}) {
  const { engine, setEngine } = sheet;
  const { hillshade, contours, mapStyle, roadNumbers } = layers;
  const directionsHome = currentHousehold.home;
  const [rotated, setRotated] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [mapStatus, setMapStatus] = useState<MapStatus>("loading");
  const [mapError, setMapError] = useState<string>();

  const cacheKey = useMemo(() => regionsCacheKey(overview.data?.regions ?? []), [overview.data]);
  const styleInput = useMemo<Omit<StyleInput, "overlays">>(
    () => ({
      sources: sources.data,
      flavour,
      theme,
      hillshade,
      contours,
      satellite: satelliteOn,
      mapStyle,
      roadNumbers,
      origin: window.location.origin,
      cacheKey,
    }),
    [sources.data, flavour, theme, hillshade, contours, satelliteOn, mapStyle, roadNumbers, cacheKey],
  );
  const latestStyle = useRef(styleInput);
  latestStyle.current = styleInput;
  const appliedStyle = useRef<typeof styleInput | undefined>(undefined);

  /** Where the map opens: the address, else where it was last left. Null means "wherever the installed maps are". */
  const [startView] = useState<CameraView | null>(
    () =>
      parseView(new URLSearchParams(window.location.search)) ??
      readStored<CameraView | null>(STORAGE_KEYS.view, (value): value is CameraView => isCameraView(value), null),
  );
  const startBounds = useRef(sources.data?.bounds ?? null);
  startBounds.current = sources.data?.bounds ?? null;
  // A first visit opens on the household's home, at the scale of a county, rather than on the whole world.
  const startHome = useRef(directionsHome);
  startHome.current = directionsHome;

  // The first style needs to know what is installed; wait for that, but not for ever: a failed answer still gets the outline map.
  // A first visit waits for the household too, for its home.
  const settled = useOnceTrue(!sources.isPending && !overview.isPending && (startView !== null || !currentHousehold.isPending));
  useEffect(() => {
    if (!settled || !container.current) return;
    let cancelled = false;
    let created: MapEngine | undefined;
    import("./map/engine")
      .then(({ MapEngine, MapUnsupportedError }) => {
        if (cancelled || !container.current) return;
        const home = startHome.current;
        // With a detailed map, home at the scale of a county; with only the outline of the world, at a country's,
        // where there is still a coast to see.
        const firstView = startView ?? (home ? { lat: home.lat, lon: home.lon, zoom: startBounds.current ? 9 : 5 } : DEFAULT_VIEW);
        try {
          created = new MapEngine(container.current, firstView, latestStyle.current);
        } catch (error) {
          setMapStatus(error instanceof MapUnsupportedError ? "unsupported" : "failed");
          setMapError(errorMessage(error));
          return;
        }
        appliedStyle.current = latestStyle.current;
        // First visit with no home and maps installed: open on them rather than on a default view.
        const bounds = startBounds.current;
        if (!startView && !home && bounds && bounds[2] - bounds[0] < 300) created.fitBounds(bounds, { animate: false, maxZoom: 11 });
        setEngine(created);
        setMapStatus("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setMapStatus("failed");
        setMapError("The map library could not be loaded. Check that the Outpost server is running, then reload.");
      });
    return () => {
      cancelled = true;
      created?.destroy();
      setEngine(null);
    };
  }, [settled, startView, container, setEngine]);

  useEffect(() => {
    if (!engine || appliedStyle.current === styleInput) return;
    appliedStyle.current = styleInput;
    engine.setStyle(styleInput);
  }, [engine, styleInput]);

  // Camera → address bar and storage, once the map comes to rest. Written straight to
  // the history entry so that panning does not re-render the app through the router.
  useEffect(() => {
    if (!engine) return;
    let timer: number | undefined;
    const off = engine.on("moveend", (view) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        writeStored(STORAGE_KEYS.view, view);
        if (window.location.pathname !== "/maps") return;
        const params = new URLSearchParams(window.location.search);
        params.delete("marker");
        params.delete("track");
        for (const key of ["range", "station", "name"]) params.delete(key);
        window.history.replaceState(window.history.state, "", `${window.location.pathname}?${withView(params, view).toString()}`);
      }, 250);
    });
    return () => {
      window.clearTimeout(timer);
      off();
    };
  }, [engine]);

  useEffect(() => {
    if (!engine) return;
    const offRotated = engine.on("rotated", setRotated);
    let quiet: number | undefined;
    const offError = engine.on("loaderror", (message) => {
      // A screenful of tiles fails together; say it once.
      window.clearTimeout(quiet);
      quiet = window.setTimeout(() => setLoadError(message), 400);
    });
    return () => {
      offRotated();
      offError();
      window.clearTimeout(quiet);
    };
  }, [engine]);

  return { styleInput, mapStatus, mapError, rotated, loadError, setLoadError };
}
