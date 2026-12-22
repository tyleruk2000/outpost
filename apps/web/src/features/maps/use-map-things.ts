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
import { celnavOverlay } from "@/features/celestial-navigation/map-overlay";
import type { HeardTools } from "@/features/heard/card";
import { useHeardOnMap } from "@/features/heard/use-heard-on-map";
import { useRangeOnMap } from "@/features/heard/use-range-on-map";
import type { useHome } from "@/features/households/home";
import { useReferenceLayers } from "@/features/layers/use-reference-layers";
import { meshOverlay } from "@/features/mesh/map-overlay";
import type { SightStart } from "@/features/repeaters/map/use-repeaters-on-map";
import { repeatersOverlay } from "@/features/repeaters/map-overlay";
import { satellitesOverlay } from "@/features/satellites/map-overlay";
import { notify } from "@/lib/notify";
import type { useBrowse } from "./browse/use-browse";
import type { useMarkers } from "./data";
import type { Directions } from "./directions/use-directions";
import type { useFindInLayers } from "./find-layers/use-find-in-layers";
import { useGeolocation } from "./hooks";
import { formatPosition, type ReadoutFormat } from "./lib/coords";
import type { MapEngine } from "./map/engine";
import { type MapOverlayContext, type OverlaysOnMap, onMapOf, useOverlayStage } from "./map/overlay-entry";
import { MAP_OVERLAYS } from "./map/overlay-list";
import { locationData } from "./map/overlays";
import type { Pin } from "./map-cards";
import type { Tool } from "./map-chrome";
import type { useMeasure } from "./measure/use-measure";
import type { OfflineIntent } from "./panels/offline";
import { usePointRange } from "./radio/point-range";
import { useReach } from "./reach/reach-tool";
import { useResection } from "./resection/resection-card";
import { addRoadsLink } from "./road-route/route-needs";
import type { Detent } from "./side-panel";
import type { phoneTaskOf } from "./task/task";
import { useAddressRange, useAddressReach, useAddressSatellite } from "./use-map-address";
import type { useOpenThings } from "./use-open-things";
import type { useToolSwitch } from "./use-tool-switch";

export function useMapThings({
  engine,
  location,
  navigate,
  isDesktop,
  tool,
  setTool,
  format,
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
  setSightStart,
  setDetent,
  setDraft,
  setMoving,
  setPin,
  setHereDismissed,
}: {
  engine: MapEngine | null;
  location: Location;
  navigate: NavigateFunction;
  isDesktop: boolean;
  tool: Tool;
  setTool: (tool: Tool) => void;
  format: ReadoutFormat;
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
  setSightStart: (start: SightStart | null) => void;
  setDetent: (detent: Detent) => void;
  setDraft: (draft: null) => void;
  setMoving: (moving: null) => void;
  setPin: (pin: Pin | null) => void;
  setHereDismissed: (dismissed: boolean) => void;
}) {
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
  // What other parts of Outpost draw (map/overlay-list.ts): each entry's hook is called at its stage, where it always
  // stood among the hooks here, and what it returned is kept by the entry's id.
  const onMap = new Map<string, unknown>();
  // Lines of position from Celestial navigation, when the map is opened from it (?celnav=1).
  useOverlayStage(MAP_OVERLAYS, "before-range", { engine }, onMap);
  const celnav = onMapOf(onMap, celnavOverlay);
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

  // What the hooks of the listed overlays are given from here on (map/overlay-entry.tsx, `MapOverlayContext`).
  // "Near home" is the current household's home: its saved place, or where a portable household was last said to be.
  const homeMarker = useMemo(
    () => (directionsHome ? { lat: directionsHome.lat, lon: directionsHome.lon, name: homeLabel(directionsHome, Date.now()) } : null),
    [directionsHome],
  );
  // The map's tools, from a card's buttons (what was heard, a receiver's range).
  const heardTools = useMemo<HeardTools>(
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
  // On a phone the raised sheet hid the map that moved to the record, and its card with it.
  // On a phone the Layers sheet it was found from goes too.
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
    tools: heardTools,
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

  // Repeaters held on this device (features/repeaters/map-overlay.ts): drawn when switched on, opened by a press,
  // handed to the line-of-sight check, with the estimated range from a point drawn among their ranges. Then the mesh
  // radios (features/mesh/map-overlay.ts) and satellites now (features/satellites/map-overlay.tsx), worked out in the
  // browser while switched on.
  useOverlayStage(MAP_OVERLAYS, "after-reach", context, onMap);
  const repeaters = onMapOf(onMap, repeatersOverlay);
  const heardMesh = onMapOf(onMap, meshOverlay);
  const satellitesLayer = onMapOf(onMap, satellitesOverlay);
  // /maps?satellite=<NORAD number>, from "Show on the map" on Radio → Satellites.
  useAddressSatellite({ location, focusSatellite: satellitesLayer.focus });
  // Every household's home is drawn, labelled with its name (features/households/map-overlay.ts).
  useOverlayStage(MAP_OVERLAYS, "after-links", context, onMap);
  // APRS, aircraft and ships (features/heard), and the one card for anything heard, with the map's tools from there.
  const heard = useHeardOnMap({
    engine,
    browsing,
    meshRadios: heardMesh.radios,
    home: homeMarker ? { lat: homeMarker.lat, lon: homeMarker.lon, name: homeMarker.name } : null,
    tools: heardTools,
  });
  const heardHome = homeMarker ? { lat: homeMarker.lat, lon: homeMarker.lon, name: homeMarker.name } : null;
  const rangeCard = useRangeOnMap({ engine, home: heardHome, tools: heardTools });
  // Reference layers (features/layers): published data drawn when switched on in the Layers tab, opened by a press.
  const reference = useReferenceLayers({
    engine,
    browsing: browsing || context.findingInLayers,
    onFind: context.sheet.findInLayers,
    // Places to find are added and looked after on Map data; an older link (/maps?reference=manage) leads there too.
    onManage: useCallback(() => {
      const fromLink = new URLSearchParams(window.location.search).get("reference") === "manage";
      navigate(fromLink ? "/maps/data" : "/maps/data?get=places", { replace: fromLink });
    }, [navigate]),
    onFound: showMap,
    way: { from: context.directions.from, onDirections: context.directions.to },
  });

  return {
    ...{ locate, hereNow, toggleLocate, resection, celnav, pointRange, reachable, repeaters },
    ...{ heardMesh, heard, rangeCard, reference },
    /** What each listed overlay's hook returned (map/overlay-entry.tsx, `onMapOf`). */
    onMap: onMap as OverlaysOnMap,
  };
}
