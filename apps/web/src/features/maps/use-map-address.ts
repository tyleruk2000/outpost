import { useEffect, useRef } from "react";
import type { Location, NavigateFunction } from "react-router";
import { passFromParams, type useSatellitesOnMap } from "@/features/satellites/map";
import { parseView } from "@/lib/map/view";
import { notify } from "@/lib/notify";
import type { useBrowse } from "./browse/use-browse";
import type { useMarkers, useTracks } from "./data";
import type { Directions } from "./directions/use-directions";
import type { MapEngine } from "./map/engine";
import type { Tool } from "./map-chrome";
import { isNearestKind } from "./nearest/nearest";
import { readPointRangePath, type usePointRange } from "./radio/point-range";
import type { useReach } from "./reach/reach-tool";
import { type Detent, PANEL_TABS, type PanelTab } from "./side-panel";
import type { AskState } from "./state/asks";
import type { HandState } from "./state/hand";
import type { SheetState } from "./state/sheet";
import type { useOpenThings } from "./use-open-things";

type Opening = ReturnType<typeof useOpenThings>;

/** A tab, a saved place, a route or a view named in the address. */
export function useAddressOpens({
  location,
  navigate,
  markers,
  tracks,
  openMarker,
  openTrack,
  showPanel,
  directions,
  browse,
  sheet,
  hand,
  asks,
}: {
  location: Location;
  navigate: NavigateFunction;
  markers: Pick<ReturnType<typeof useMarkers>, "data">;
  tracks: Pick<ReturnType<typeof useTracks>, "data">;
  openMarker: Opening["openMarker"];
  openTrack: Opening["openTrack"];
  showPanel: Opening["showPanel"];
  directions: Pick<Directions, "start">;
  browse: Pick<ReturnType<typeof useBrowse>, "setDrawingArea">;
  sheet: Pick<SheetState, "engine" | "setPanel" | "setDetent">;
  hand: Pick<HandState, "setFinding">;
  asks: Pick<AskState, "setPrintAsked" | "setOfflineIntent">;
}) {
  const { engine, setPanel, setDetent } = sheet;
  const { setFinding } = hand;
  const { setPrintAsked, setOfflineIntent } = asks;
  // A tab named in the address (/maps?tab=layers, from the quick search) is opened, once for each arrival; with
  // road=1, the Routes tab opens at Road route, and print=1 takes up the page to print once the map is drawn.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each arrival, not on every change of the panel
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const tab = params.get("tab");
    if (tab === "routes" && params.get("road") === "1") {
      setFinding(false);
      // Directions itself: its bar on a phone, the head of the panel on a wide screen.
      setPanel((current) => ({ ...current, open: true }));
      return directions.start({});
    }
    // On a phone, places, routes and sun open that page of the sheet, layers and offline the Layers sheet (showPanel).
    if (tab && (PANEL_TABS as readonly string[]).includes(tab)) showPanel(tab as PanelTab);
    if (params.get("print") === "1") setPrintAsked(true);
    // /maps?offline=region&preset=… opens Offline maps at that region, offline=draw at drawing one, offline=imagery at
    // satellite pictures. Place names and roads for routes are on Map data now: the older links lead there.
    const offline = new URLSearchParams(location.search).get("offline");
    if (offline === "places") navigate("/maps/data?names=1", { replace: true });
    else if (offline === "roads") navigate("/maps/data?add=1&kinds=roads", { replace: true });
    else if (offline === "draw") {
      // An area is drawn on the map with its card in the sheet's place, not inside the Layers sheet or popover over it.
      browse.setDrawingArea(true);
      setDetent("peek");
    } else if (offline === "region" || offline === "imagery") {
      const preset = new URLSearchParams(location.search).get("preset");
      setOfflineIntent(offline === "imagery" ? { type: "imagery" } : { type: "add", ...(preset ? { presetId: preset } : {}) });
      showPanel("offline");
    }
  }, [location.key]);

  // Links from the app-wide search: /maps?marker=… and /maps?track=…, and plain camera links.
  const handledLink = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!engine || handledLink.current === location.key) return;
    const params = new URLSearchParams(location.search);
    const markerId = params.get("marker");
    const linkedTrack = params.get("track");
    if (markerId) {
      if (!markers.data) return;
      handledLink.current = location.key;
      const marker = markers.data.find((item) => item.id === markerId);
      if (marker) openMarker(marker);
      else notify.error("That saved place no longer exists.");
    } else if (linkedTrack) {
      if (!tracks.data) return;
      handledLink.current = location.key;
      const track = tracks.data.find((item) => item.id === linkedTrack);
      if (track) openTrack(track);
      else notify.error("That route no longer exists.");
    } else {
      const first = handledLink.current === undefined;
      handledLink.current = location.key;
      const view = parseView(params);
      // The first address was already used to place the map.
      if (view && !first) engine.jumpTo(view);
    }
  }, [engine, location.key, location.search, markers.data, tracks.data, openMarker, openTrack]);
}

/** The page to print, and the nearest of a kind, asked for in the address. */
export function useAddressAsks({
  location,
  engine,
  changeTool,
  asks,
}: {
  location: Location;
  engine: MapEngine | null;
  changeTool: (next: Tool) => void;
  asks: Pick<AskState, "printAsked" | "setPrintAsked" | "setNearestKind" | "setNearestOpen">;
}) {
  const { printAsked, setPrintAsked, setNearestKind, setNearestOpen } = asks;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the map is there to print from
  useEffect(() => {
    if (!printAsked || !engine) return;
    setPrintAsked(false);
    changeTool("print");
  }, [printAsked, engine]);

  // A link to the nearest of a kind (/maps?nearest=pharmacy, from search): the list opens on it, and the address forgets it.
  const nearestLinked = new URLSearchParams(location.search).get("nearest");
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each arrival
  useEffect(() => {
    if (!nearestLinked) return;
    if (isNearestKind(nearestLinked)) setNearestKind(nearestLinked);
    setNearestOpen(true);
    const params = new URLSearchParams(location.search);
    params.delete("nearest");
    const rest = params.toString();
    window.history.replaceState(window.history.state, "", `${location.pathname}${rest ? `?${rest}` : ""}`);
  }, [nearestLinked, location.key]);
}

/**
 * A shared estimated range (/maps?lat=…&lon=…&range=1.5&station=handheld, from its QR code): drawn from the point with
 * the heights it came with, once for each arrival. The camera link has already put the map there.
 */
export function useAddressRange({
  location,
  engine,
  pointRange,
}: {
  location: Location;
  engine: MapEngine | null;
  pointRange: Pick<ReturnType<typeof usePointRange>, "start">;
}) {
  const handledRange = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!engine || handledRange.current === location.key) return;
    handledRange.current = location.key;
    const shared = readPointRangePath(new URLSearchParams(location.search));
    if (shared) pointRange.start(shared);
  }, [engine, location.key, location.search, pointRange.start]);
}

/**
 * "Reachable from here" from the quick search (/maps?reach=1, from the middle of the map; with mode=walk, on foot, as
 * the walking reach that was once a tool of its own was opened).
 */
export function useAddressReach({
  location,
  engine,
  pointRange,
  reachable,
  setDetent,
}: {
  location: Location;
  engine: MapEngine | null;
  pointRange: Pick<ReturnType<typeof usePointRange>, "stop">;
  reachable: Pick<ReturnType<typeof useReach>, "start">;
  setDetent: (detent: Detent) => void;
}) {
  const handledReach = useRef<string | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each arrival, when the map is there
  useEffect(() => {
    if (!engine || handledReach.current === location.key) return;
    handledReach.current = location.key;
    const params = new URLSearchParams(location.search);
    if (params.get("reach") !== "1") return;
    pointRange.stop();
    const way = params.get("mode");
    reachable.start(engine.getCenter(), null, way === "walk" || way === "cycle" || way === "drive" ? way : undefined);
    setDetent("peek");
  }, [engine, location.key]);
}

/** /maps?satellite=<NORAD number>, from "Show on the map" on Radio → Satellites: once for each arrival. */
export function useAddressSatellite({
  location,
  focusSatellite,
}: {
  location: Location;
  focusSatellite: ReturnType<typeof useSatellitesOnMap>["focus"];
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each arrival, not on every change
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const noradId = Number(params.get("satellite"));
    if (Number.isInteger(noradId) && noradId > 0) focusSatellite(noradId, passFromParams(params));
  }, [location.key]);
}
