/**
 * What stands on the map besides the household's own places and routes, each from the part of Outpost that owns it:
 * where the device is, a position found from bearings, lines of position, an estimated radio range and what is
 * reachable from a point, repeaters, what the radios heard, satellites, households' homes and the reference layers.
 * They are called here in the order the screen called them, with the three address links that stand between them
 * (use-map-address.ts), so that their effects keep their order. What a card's buttons take up (a tool, a found point)
 * is the screen's state, handed in.
 */
import { homeLabel } from "@outpost/shared";
import { useCallback, useEffect, useMemo } from "react";
import type { Location, NavigateFunction } from "react-router";
import { heardScreen } from "@/features/heard/map-overlay-screen";
import type { useHome } from "@/features/households/home";
import { referenceScreen } from "@/features/layers/map-overlay-screen";
import type { SightStart } from "@/features/repeaters/map/use-repeaters-on-map";
import { repeatersScreen } from "@/features/repeaters/map-overlay-screen";
import { satellitesScreen } from "@/features/satellites/map-overlay-screen";
import { notify } from "@/lib/notify";
import type { useBrowse } from "./browse/use-browse";
import type { useMarkers } from "./data";
import type { Directions } from "./directions/use-directions";
import type { useFindInLayers } from "./find-layers/use-find-in-layers";
import { useGeolocation } from "./hooks";
import { formatPosition } from "./lib/coords";
import { type MapCardTools, type MapOverlayContext, type OverlaysOnMap, onMapOf, useOverlayStage } from "./map/overlay-screen";
import { MAP_OVERLAY_SCREENS } from "./map/overlay-screen-list";
import { locationData } from "./map/overlays";
import type { Tool } from "./map-chrome";
import type { useMeasure } from "./measure/use-measure";
import type { OfflineIntent } from "./panels/offline";
import { usePointRange } from "./radio/point-range";
import { useReach } from "./reach/reach-tool";
import { useResection } from "./resection/resection-card";
import { addRoadsLink } from "./road-route/route-needs";
import type { AskState } from "./state/asks";
import type { HandState } from "./state/hand";
import type { LayerState } from "./state/layers";
import type { SheetState } from "./state/sheet";
import type { phoneTaskOf } from "./task/task";
import { useAddressRange, useAddressReach, useAddressSatellite } from "./use-map-address";
import type { useOpenThings } from "./use-open-things";
import type { useToolSwitch } from "./use-tool-switch";

export function useMapThings({
  location,
  navigate,
  isDesktop,
  sheet,
  hand,
  layers,
  asks,
  markers,
  directions,
  directionsHome,
  browsing,
  phoneTask,
  browse,
  findLayers,
  measure,
  leave,
  startPlace,
  startRoadRoute,
  changeTool,
  openOffline,
}: {
  location: Location;
  navigate: NavigateFunction;
  isDesktop: boolean;
  sheet: Pick<SheetState, "engine" | "setDetent">;
  /** The tool, and what a card's buttons take up or put down: line of sight's start, a place's form, a found point. */
  hand: Pick<HandState, "tool" | "setTool" | "setSightStart" | "setDraft" | "setMoving" | "setPin">;
  /** How a position is written. */
  layers: Pick<LayerState, "format">;
  /** Where I am taken up again brings its card back. */
  asks: Pick<AskState, "setHereDismissed">;
  markers: Pick<ReturnType<typeof useMarkers>, "data">;
  directions: Pick<Directions, "takeHere" | "findingHere">;
  directionsHome: ReturnType<typeof useHome>["home"];
  /** Whether a press on the map's layers (repeaters, what was heard, reference records) opens their card. */
  browsing: boolean;
  phoneTask: ReturnType<typeof phoneTaskOf>;
  browse: Pick<ReturnType<typeof useBrowse>, "setLayersAt">;
  findLayers: Pick<ReturnType<typeof useFindInLayers>, "start">;
  measure: Pick<ReturnType<typeof useMeasure>, "begin">;
  /** The one gate for ending the place in hand from outside it (place/use-place-task.ts). */
  leave: (then: () => void) => unknown;
  startPlace: ReturnType<typeof useOpenThings>["startPlace"];
  startRoadRoute: ReturnType<typeof useToolSwitch>["startRoadRoute"];
  changeTool: (next: Tool) => void;
  openOffline: (intent: OfflineIntent) => void;
}) {
  const { engine, setDetent } = sheet;
  const { tool, setTool, setSightStart, setDraft, setMoving, setPin } = hand;
  const { format } = layers;
  const { setHereDismissed } = asks;
  const locate = useGeolocation(
    (fix, first) => {
      if (first) engine?.flyTo(fix, Math.max(engine.getZoom(), 14));
    },
    (message) => {
      directions.takeHere(null);
      notify.error(message);
    },
  );
  useEffect(() => {
    engine?.setOverlay("o-location", locationData(locate.fix));
  }, [engine, locate.fix]);
  // "Where I am" in the picker: the point is taken as soon as the device says where it is, if it is still wanted then.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the position arrives for the point waiting
  useEffect(() => {
    if (directions.findingHere && locate.fix) directions.takeHere(locate.fix);
  }, [directions.findingHere, locate.fix]);
  /** Where the device is, while it is being followed: the start of Directions before the household's home. */
  const hereNow = () => (locate.state !== "off" && locate.fix ? { lat: locate.fix.lat, lon: locate.fix.lon } : null);
  const toggleLocate = () => {
    setHereDismissed(false);
    if (locate.state === "off") locate.start();
    else locate.stop();
  };

  // Where you are from compass bearings to landmarks: its card hears presses on the map for itself.
  const resection = useResection({
    engine,
    active: tool === "resection",
    markers: markers.data ?? [],
    where: (position) => formatPosition(position.lat, position.lon, format).text,
    onSave: (position) => startPlace(position, "Found from bearings"),
    onDone: () => setTool("browse"),
  });
  // What other parts of Outpost draw (map/overlay-screen-list.ts): each entry's hook is called at its stage, where it always
  // stood among the hooks here, and what it returned is kept by the entry's id.
  const onMap = new Map<string, unknown>();
  // Lines of position from Celestial navigation, when the map is opened from it (?celnav=1).
  useOverlayStage(MAP_OVERLAY_SCREENS, "before-range", { engine }, onMap);
  const pointRange = usePointRange({
    engine,
    where: (position) => formatPosition(position.lat, position.lon, format, engine?.getZoom()).text,
    onOpenOffline: () => openOffline({ type: "add" }),
  });
  // A shared estimated range (/maps?lat=…&lon=…&range=1.5&station=handheld, from its QR code).
  useAddressRange({ location, engine, pointRange });
  // "Reachable from here", from the same menu and the quick search (/maps?reach=1, from the middle of the map; with
  // mode=walk, on foot, as the walking reach that was once a tool of its own was opened).
  const reachable = useReach({
    engine,
    where: (position) => formatPosition(position.lat, position.lon, format, engine?.getZoom()).text,
    onOpenStreets: (country) => navigate(`/maps/data?streets=1${country ? `&country=${country}` : ""}`),
    onOpenNetworks: (countries) => navigate(addRoadsLink(countries)),
    onOpenOffline: () => openOffline({ type: "add" }),
    onPrint: () => changeTool("print"),
  });
  useAddressReach({ location, engine, pointRange, reachable, setDetent });

  // What the hooks of the listed overlays are given from here on (map/overlay-screen.tsx, `MapOverlayContext`).
  // "Near home" is the current household's home: its saved place, or where a portable household was last said to be.
  const homeMarker = useMemo(
    () => (directionsHome ? { lat: directionsHome.lat, lon: directionsHome.lon, name: homeLabel(directionsHome, Date.now()) } : null),
    [directionsHome],
  );
  // The map's tools, from a card's buttons (what was heard, a receiver's range).
  const cardTools = useMemo<MapCardTools>(
    () => ({
      measure: (position) => {
        setTool("measure");
        measure.begin([position]);
        setDetent("peek");
      },
      sight: (position) => {
        setSightStart([null, { position }]);
        setTool("sight");
      },
      range: (position, name) =>
        leave(() => {
          setDraft(null);
          setMoving(null);
          setPin(null);
          pointRange.start({ position, name });
          setDetent("peek");
        }),
      sun: (position, name) =>
        leave(() => {
          setDraft(null);
          setMoving(null);
          setPin({ title: name, detail: "Heard on the radio", position, sun: true });
          setDetent("peek");
        }),
    }),
    [pointRange.start, measure.begin, leave, setTool, setDetent, setSightStart, setDraft, setMoving, setPin],
  );
  const checkSight = useCallback(
    (start: SightStart) => {
      setSightStart(start);
      setTool("sight");
    },
    [setSightStart, setTool],
  );
  const { setLayersAt } = browse;
  // On a phone the raised sheet hid the map that moved to a record found in the layers, and its card with it; the Layers
  // sheet it was found from goes too.
  const showMap = useCallback(() => {
    setDetent("peek");
    setLayersAt(null);
  }, [setLayersAt, setDetent]);
  const context: MapOverlayContext = {
    engine,
    onMap,
    browsing,
    // While finding in layers the chosen record's card is the task's sheet.
    findingInLayers: phoneTask === "find-layers",
    here: locate.fix,
    home: homeMarker,
    tools: cardTools,
    checkSight,
    rangeOutline: pointRange.outline,
    openOffline: () => openOffline({ type: "add" }),
    directions: {
      from: directionsHome ? { name: directionsHome.name || "home", lat: directionsHome.lat, lon: directionsHome.lon } : null,
      to: (to) => startRoadRoute("to", { ...to, from: "search" }),
    },
    sheet: {
      findInLayers: isDesktop
        ? undefined
        : () => {
            browse.setLayersAt(null);
            findLayers.start("", engine?.getCenter() ?? null);
          },
      showMap,
    },
    navigate,
  };

  // Repeaters held on this device (features/repeaters/map-overlay-screen.tsx): drawn when switched on, opened by a press,
  // handed to the line-of-sight check, with the estimated range from a point drawn among their ranges. Then the mesh
  // radios (features/mesh/map-overlay-screen.tsx) and satellites now (features/satellites/map-overlay-screen.tsx), worked out in the
  // browser while switched on.
  useOverlayStage(MAP_OVERLAY_SCREENS, "after-reach", context, onMap);
  const repeaters = onMapOf(onMap, repeatersScreen);
  const satellitesLayer = onMapOf(onMap, satellitesScreen);
  // /maps?satellite=<NORAD number>, from "Show on the map" on Radio → Satellites.
  useAddressSatellite({ location, focusSatellite: satellitesLayer.focus });
  // Every household's home is drawn, labelled with its name (features/households/map-overlay-screen.tsx).
  useOverlayStage(MAP_OVERLAY_SCREENS, "after-links", context, onMap);
  // What the household's receivers heard and a receiver's range (features/heard/map-overlay-screen.tsx).
  useOverlayStage(MAP_OVERLAY_SCREENS, "late", context, onMap);
  const heard = onMapOf(onMap, heardScreen);
  const rangeCard = heard.rangeCard;
  // Reference layers (features/layers/map-overlay-screen.tsx): published data drawn when switched on in the Layers tab,
  // opened by a press.
  useOverlayStage(MAP_OVERLAY_SCREENS, "last", context, onMap);
  const reference = onMapOf(onMap, referenceScreen);

  return {
    ...{ locate, hereNow, toggleLocate, resection, pointRange, reachable, repeaters },
    ...{ heard, rangeCard, reference },
    /** What each listed overlay's hook returned (map/overlay-screen.tsx, `onMapOf`). */
    onMap: onMap as OverlaysOnMap,
  };
}
