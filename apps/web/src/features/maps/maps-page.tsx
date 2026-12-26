/**
 * The Maps screen: an offline map that fills the content area, with search, saved
 * places, routes (drawn here or imported as GPX), a measuring tool and the download
 * manager for map regions.
 *
 * This file wires the screen's state to the map engine and to the hooks beside it. The
 * state is four groups, each a hook of plain state (state/: layers, sheet, hand, asks);
 * how the screen is laid out is maps-body.tsx. The engine (MapLibre) is loaded on demand;
 * until it arrives, and if it cannot start at all, the lists in the panel still work.
 */
import "./maps.css";
import { ACTIVE_DOWNLOAD_STATES, type MarkerDto } from "@outpost/shared";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { useHideBottomBar } from "@/components/shell-bars";
import { useDownloads } from "@/features/downloads/use-downloads";
import { useHome } from "@/features/households/home";
import type { LatLon } from "@/lib/map/geo";
import { useBackLayer, useBackStack } from "./back/use-back";
import { phonePage } from "./browse/sheet-page";
import { toolListsOf } from "./browse/tool-lists";
import { useBrowse } from "./browse/use-browse";
import { usePhoneBrowse } from "./browse/use-phone-browse";
import { useDeleteMarker, useMapOverview, useMapSources, useMarkers, useSaveMarker, useSaveRoute, useTracks } from "./data";
import { useShownLines } from "./directions/shown-line";
import { useDirections } from "./directions/use-directions";
import { useDraw } from "./draw/use-draw";
import { useFindInLayers } from "./find-layers/use-find-in-layers";
import { anyFoundRoute, ROUTE_CREDIT } from "./find-route/source-credit";
import { useGreyLine } from "./grey-line/grey-line";
import { setNightShading, useIsDesktop, useMapTheme, useSheetAtSide } from "./hooks";
import { useSatellite } from "./imagery/use-satellite";
import { useKeepMap } from "./keep/use-keep-map";
import type { SearchResult } from "./lib/search";
import { useUtmGrid } from "./lib/use-utm-grid";
import { useMagneticLines } from "./magnetic/use-magnetic-lines";
import { handCardOf, restingCardOf } from "./map-cards";
import { creditsFor } from "./map-footer";
import { MapsBody } from "./maps-body";
import { useMeasure } from "./measure/use-measure";
import type { OfflineIntent } from "./panels/offline";
import { focusSavedPlace } from "./panels/places";
import { usePlaceTask } from "./place/use-place-task";
import { useLocatorGrid } from "./radio/use-locator-grid";
import { useSight } from "./radio/use-sight";
import { foldRecordingCard, useRecordTool } from "./recording/record-ui";
import { useAskState } from "./state/asks";
import { useHandState } from "./state/hand";
import { useLayerState } from "./state/layers";
import { useSheetState } from "./state/sheet";
import { useRemovedElsewhere } from "./task/removed-elsewhere";
import { phoneTaskOf, pressMovesCross } from "./task/task";
import { useTaskFocus } from "./task/use-task-focus";
import { useContourLines } from "./use-contour-lines";
import { useAddressAsks, useAddressOpens } from "./use-map-address";
import { useMapDrop } from "./use-map-drop";
import { useMapEngine } from "./use-map-engine";
import { useMapGestures } from "./use-map-gestures";
import { useMapInHand } from "./use-map-in-hand";
import { useClearSpace, useCompactMap } from "./use-map-layout";
import { useMapOverlays } from "./use-map-overlays";
import { useMapThings } from "./use-map-things";
import { useMovePlace } from "./use-move-place";
import { useOpenThings } from "./use-open-things";
import { useToolSwitch } from "./use-tool-switch";

export default function MapsPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  /** An iPad held upright: the phone's model, its sheet a panel at the leading edge of the map. */
  const side = useSheetAtSide();
  const { flavour, theme } = useMapTheme();

  const sources = useMapSources();
  const overview = useMapOverview();
  const markers = useMarkers();
  const tracks = useTracks();
  const downloads = useDownloads();
  const recordTool = useRecordTool();
  const saveMarker = useSaveMarker();
  const deleteMarker = useDeleteMarker();
  const saveRoute = useSaveRoute();

  /** The map's style, shading, contours, road numbers, hidden routes and readout format (state/layers.ts). */
  const layers = useLayerState({ hasTerrain: sources.data?.hasTerrain ?? false });
  const { format, hillshade, setHillshade, contours, mapStyle, changeMapStyle } = layers;
  const { roadNumbers, setRoadNumbers, hiddenTracks, setHiddenTracks } = layers;
  // The night style paints the shading (the range, the walk) in its own reds; the pictures are painted in the page.
  useEffect(() => {
    setNightShading(mapStyle === "night");
    return () => setNightShading(false);
  }, [mapStyle]);
  /** The panel or the sheet, how high it stands, the layout, a task's frame and the engine (state/sheet.ts). */
  const sheet = useSheetState();
  const { panel, setPanel, detent, setDetent, compact, engine, phoneSaved, setPhoneSaved, lowerSheet, raiseSheet, showSun } = sheet;
  /** The page of the sheet, or of the wide panel under Directions: the Maps list, Places, Routes or Sun. */
  const page = phonePage(panel.tab);
  /** Browsing on a phone: the Layers and Tools sheets, and the card of a saved place or route that was picked. */
  const browse = useBrowse();
  /** On a phone: how much of the map the search box and the readout take; `inHand` is set further down, read when a measurement arrives. */
  const { clear, onClear, inHand } = useClearSpace();
  /** The tool, a place being saved or moved, a found point, the open route, Find a route (state/hand.ts). */
  const hand = useHandState();
  const { tool, setTool, setReveal, sightStart, setSightStart, draft, setDraft, moving, setMoving, pin, setPin } = hand;
  const { setTrackId, finding, setFinding, routePreview, setRoutePreview, setProfilePoint } = hand;
  /** The page to print asked for, the map's menu, files dropped, Offline maps' intent, Nearest (state/asks.ts). */
  const asks = useAskState();
  const { setContextMenu, setImportFiles, offlineIntent, setOfflineIntent } = asks;
  const { clearIntent, firstUseDismissed, setFirstUseDismissed, hereDismissed, setHereDismissed } = asks;
  /** The lines Directions and a saved road route's page or card draw, each its own (directions/shown-line.ts). */
  const lines = useShownLines();
  const showRoadRoute = lines.showSaved;

  const area = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const currentHousehold = useHome();
  const directionsHome = currentHousehold.home;
  /** Directions (directions/): its own bar and sheet on a phone, in place of the search bar; the wide panel's head. */
  const directions = useDirections({
    engine,
    home: directionsHome ? { name: directionsHome.name, lat: directionsHome.lat, lon: directionsHome.lon, at: directionsHome.at } : null,
    onShow: lines.showPlanned,
  });
  const phoneDirections = !isDesktop && directions.active;
  // Back closes the last thing opened on Maps (back/use-back.ts) on every screen. It was attached on a phone only, and on
  // a wide screen Back left Maps in the middle of Print, Measure or a route being drawn (outpost-tsev).
  useBackStack(true);
  /** The task in hand on a phone (task/): its bar at the top in place of the search bar, its sheet at the foot. */
  /** Find in layers on a phone (find-layers/): a field in the bar with its rows under it, the record's card in the sheet. */
  const findLayers = useFindInLayers();
  /** "Keep a map of…" on a phone (keep/): Keep a map's first step with its field in the bar, the rest in the sheet. */
  const keepMap = useKeepMap();
  const phoneTask = phoneTaskOf({
    isDesktop,
    directions: directions.active,
    tool,
    place: draft !== null || moving !== null,
    findLayers: findLayers.active,
    keep: keepMap.active,
    findRoute: finding,
  });
  const savedDraft = draft?.id ? markers.data?.find((marker) => marker.id === draft.id) : undefined;
  const movingMarker = moving ? markers.data?.find((marker) => marker.id === moving.id) : undefined;
  const placeTask = usePlaceTask({ engine, phone: !isDesktop, draft, setDraft, moving, setMoving, saved: savedDraft ?? movingMarker });
  /** The one gate for every way of ending the place in hand from outside it (place/use-place-task.ts `leave`). */
  const { leave } = placeTask;
  const measure = useMeasure({ engine, active: tool === "measure" });
  useHideBottomBar(phoneTask !== null);
  const inTask = phoneTask !== null;
  useTaskFocus(phoneTask);
  const [locatorGrid, setLocatorGrid] = useLocatorGrid(engine);
  const [magneticLines, setMagneticLines] = useMagneticLines(engine);
  const [utmGridOn, setUtmGrid] = useUtmGrid(engine);
  const greyLine = useGreyLine(engine);
  const satellite = useSatellite({ engine, imagery: sources.data?.imagery, onGetImagery: () => openOffline({ type: "imagery" }) });
  const sight = useSight({ engine, active: tool === "sight", markers: markers.data ?? [], start: sightStart });
  // Enter on the map puts the end being chosen at the centre, as "Use the centre of the map" does (use-map-gestures.ts).
  const placeSight = sight.place;
  const sightAtCentre = useCallback((position: LatLon) => placeSight({ position }), [placeSight]);

  // ── The map itself ──

  const { styleInput, mapStatus, mapError, rotated, loadError, setLoadError } = useMapEngine({
    ...{ container, sheet, layers, sources, overview, currentHousehold, flavour, theme },
    satelliteOn: satellite.on,
  });

  // ── Opening things ──

  const { showPanel, editMarker, openMarker, openTrack, startPlace } = useOpenThings({
    isDesktop,
    browse,
    leave,
    sheet,
    hand,
    layers,
    asks,
  });

  // ── Drawing a route ──

  /** Puts down what is in hand at a point: the menu, a place being changed or moved, a found point, an area being drawn. */
  const clearHand = () => {
    setContextMenu(null);
    setDraft(null);
    setMoving(null);
    setPin(null);
    // The area's box and a route's points both take presses on the map: one at a time.
    browse.setDrawingArea(false);
  };

  /** Drawing a route, or changing a saved one's shape (draw/use-draw.ts). */
  const drawing = useDraw({
    engine,
    saveRoute,
    setTool,
    setPanel,
    setDetent,
    clearHand,
    leave,
    openTrack,
  });
  const { routeDraft, setRouteDraft, nameRequested, nameShown } = drawing;
  const { startDrawing, closeDrawing, addRoutePoint, addAtCentre, stepRoute, saveDrawnRoute, latestDraft } = drawing;

  // What the address asks for (use-map-address.ts), each where its effects stood: a tab, a saved place, a route, a view.
  useAddressOpens({
    ...{ location, navigate, markers, tracks, openMarker, openTrack, showPanel, directions, browse },
    ...{ sheet, hand, asks },
  });

  // ── What is drawn over the map ──

  const offlineVisible = browse.layersAt === "offline" || browse.drawingArea;
  const { allTracks, geometries, selectedTrack, roadShown, mapHasKeyboard } = useMapOverlays({
    ...{ container, markers: markers.data, tracks: tracks.data, offlineVisible, overview: overview.data, movingMarker },
    ...{ sheet, layers, hand, primary: theme.primary, following: placeTask.following },
    // The route whose shape is being changed is drawn by the drawing tool instead, with its points.
    reshapingId: routeDraft?.trackId ?? null,
    road: { saved: lines.saved, planned: lines.planned, active: directions.active, points: directions.points },
  });

  // ── Moving a saved place without opening it ──

  const { startMove, endMove, cancelMove, cancelMoveNow, saveMove } = useMovePlace({
    ...{ isDesktop, leave, movingMarker, markers: markers.data, saveMarker, sheet, hand, asks },
  });
  const deletingHere = deleteMarker.isIdle || deleteMarker.isError ? undefined : deleteMarker.variables;
  useRemovedElsewhere({ draft, setDraft, markers: markers.data, routeDraft, setRouteDraft, tracks: tracks.data, deletingHere });

  // Places can be picked up only while nothing else is in hand: not mid-route, not while another place is open.
  const placesMovable = tool === "browse" && !draft && !moving && !inTask;
  /** Whether a press on the map's layers (repeaters, what was heard, reference records) opens their card. */
  const browsing = tool === "browse" && !moving && !draft && !inTask;
  // What the map does for what is in hand (use-map-in-hand.ts): "fit" and "fly" land in the part of it that is not under the chrome.
  const dockRoom = useMapInHand({ placesMovable, area, isDesktop, side, clear, inTask, phoneDirections, directions, sheet, hand });

  // ── What the person does on the map ──

  const movesCross = pressMovesCross(phoneTask, directions.choosing !== null, placeTask.following);
  const { leaveTool, startRoadRoute, changeTool } = useToolSwitch({
    ...{ isDesktop, leave, browse, directions, startDrawing, closeDrawing, sheet, hand, asks },
    // Defined further down, with the device's position.
    hereNow: () => hereNow(),
  });

  // On a wide screen a card stands for most tools, and Back closes it as its close button does (MapCard). Line of sight has the panel
  // once its points are chosen, and a route being drawn has it while Routes shows: no card, so the tool itself is what
  // Back puts down (on a phone each is a task with a bar, which does the same: radio/sight-task.tsx, draw/draw-task.tsx).
  // Print's card arrives a moment after the tool is taken up (it is fetched then): the tool takes the Tools popover's
  // entry in the same step, as on a phone (map-tasks.tsx), or the popover's entry was taken back and Print had none.
  useBackLayer(isDesktop && (tool === "sight" || tool === "print") ? `task:${tool}` : null, leaveTool);
  useBackLayer(isDesktop && routeDraft ? "task:draw" : null, () => closeDrawing());

  useMapGestures({
    ...{ sheet, hand, asks, inTask, movesCross, markers: markers.data, tracks: tracks.data, openMarker, openTrack, startPlace },
    ...{ startMove, saveMove, cancelMoveNow, leaveTool, measureAdd: measure.add, addRoutePoint, closeDrawing, stepRoute },
    ...{ sightPicking: sight.picking, sightAdd: sightAtCentre },
    ...{ addAtCentre, latestDraft, setRouteDraft },
  });

  // The page to print (/maps?print=1) and the nearest of a kind (/maps?nearest=pharmacy).
  useAddressAsks({ location, engine, changeTool, asks });

  const things = useMapThings({
    ...{ location, navigate, isDesktop, sheet, hand, layers, asks, markers, directions, directionsHome, browsing, phoneTask },
    ...{ browse, findLayers, measure, leave, startPlace, startRoadRoute, changeTool },
    // Defined further down, with the layout.
    openOffline: (intent) => openOffline(intent),
  });
  const { locate, hereNow, toggleLocate, resection, pointRange, reachable, repeaters } = things;
  const { heard, rangeCard, reference } = things;

  /**
   * On a phone, today's sunrise and sunset are written under the readout while the sheet is lowered and nothing
   * is being done on the map: a tool's card, the card of a point that was found or is being moved, or of a repeater
   * or a record opened on the map, needs the room and has the person's attention (and a found point's card has sun
   * times of its own). A repeater's estimated range on a phone with large text was drawn about 70 px across for
   * want of it.
   */
  const cardOpen = Boolean(heard.card ?? rangeCard ?? repeaters.card ?? reference.card);
  // On a phone, while the sheet is lowered and nothing else is in hand. On a wide screen there is room for it
  // always, except while the Sun tab itself is open beside the map and says the same and more.
  const sunLine = isDesktop
    ? !(panel.open && panel.tab === "sun")
    : !inTask && detent === "peek" && tool === "browse" && !pin && !moving && !cardOpen;
  inHand.current = tool !== "browse" || Boolean(pin) || Boolean(moving);
  // A record opened from the Layers tab (found by name) comes up as a card over the map: on a phone the sheet is
  // lowered for it, as for a found place, or the card had a strip of map and showed none of an airport's frequencies.
  const recordOpen = Boolean(reference.card ?? heard.card);
  useEffect(() => {
    if (recordOpen && !isDesktop) setDetent("peek");
  }, [recordOpen, isDesktop, setDetent]);

  const chooseResult = (result: SearchResult) => {
    setContextMenu(null);
    // The list it was chosen from has gone: the card it opens has the keyboard.
    if (result.kind === "marker") return openMarker(result.marker, true, true);
    if (result.kind === "track") return openTrack(result.track, true, true);
    const position = result.position;
    if (!position) return;
    leave(() => {
      setDraft(null);
      setMoving(null);
      setTrackId(null);
      setPin({ title: result.title, detail: result.detail, position, focus: true });
      setDetent("peek");
      engine?.flyTo(position, result.kind === "place" ? Math.max(engine.getZoom(), 12) : Math.max(engine.getZoom(), 14));
    });
  };

  // ── Saving places ──

  const saveDraft = () => {
    if (!draft) return;
    saveMarker.mutate(
      {
        id: draft.id,
        name: draft.name.trim(),
        note: draft.note,
        color: draft.color,
        icon: draft.icon,
        isFavorite: draft.isFavorite,
        lat: draft.lat,
        lon: draft.lon,
      },
      {
        onSuccess: ({ marker }) => {
          toast.success(draft.id ? `Saved “${marker.name}”.` : `“${marker.name}” is saved to your places.`);
          setDraft(null);
          if (isDesktop) focusSavedPlace(marker.id);
          // On a phone a place changed through Edit on its card has its card back, as it now is.
          if (draft.id && !isDesktop) {
            browse.pick({ kind: "place", id: marker.id });
            return setDetent("peek");
          }
          if (!draft.id) {
            // The sheet may have been raised for the keyboard: lower it so that the new place can be seen.
            if (!isDesktop) setDetent((current) => (current === "full" ? "half" : current));
            setReveal({ lat: marker.lat, lon: marker.lon });
          }
        },
      },
    );
  };

  // ── Dropping map files on the map ──

  const drop = useMapDrop({ onFiles: setImportFiles });

  // ── Layout ──

  const hasTiles = sources.data?.hasTiles ?? false;
  const mapDownloading = (downloads.data ?? []).some(
    (download) => download.kind === "map" && ACTIVE_DOWNLOAD_STATES.includes(download.state),
  );
  const credits = useMemo(() => {
    // Contour lines are drawn from the same terrain as the hill shading, and credit it the same way.
    const base = creditsFor(sources.data?.attributions ?? [], {
      hasTiles,
      terrain: (hillshade || contours) && (sources.data?.hasTerrain ?? false),
    });
    // A route found in OpenStreetMap is credited while it is on the map, whatever the map beneath it is.
    const withImagery = [...satellite.credits, ...reference.credits, ...base];
    return routePreview || (roadShown && !("ends" in roadShown)) || anyFoundRoute(geometries)
      ? [...withImagery, ROUTE_CREDIT]
      : withImagery;
  }, [sources.data, hasTiles, hillshade, contours, geometries, routePreview, roadShown, satellite.credits, reference.credits]);
  // Not while a route is being planned: that panel says what it needs itself.
  const firstUse = sources.isSuccess && !hasTiles && !mapDownloading && !firstUseDismissed && !offlineVisible && !directions.active;
  const openOffline = (intent: OfflineIntent) => {
    setOfflineIntent(intent);
    showPanel("offline");
  };

  // ── Contour lines ──

  const { reach, changeContours } = useContourLines({
    ...{ engine, overview: overview.data, layers },
    onOpenOffline: () => openOffline({ type: "add" }),
  });

  /** From the list: whatever tool is in hand is put down first, asking if that would lose a route. */
  const moveFromList = (marker: MarkerDto) => {
    if (tool === "draw") return closeDrawing(() => startMove(marker, "list"));
    leaveTool();
    startMove(marker, "list");
  };
  const terrainBounds = sources.data?.sources.terrain?.bounds ?? null;
  /** Whether the drawing tool's panel is on screen; when it is not, a card over the map stands in for it. */
  const editorVisible = panel.tab === "routes" && (isDesktop ? panel.open : detent !== "peek");

  /** Browsing, wired (browse/use-phone-browse.tsx): the panel's bodies, the phone's sheet, a picked thing's card. */
  const phone = usePhoneBrowse({
    isDesktop,
    browse,
    page,
    busy: tool !== "browse" || Boolean(pin || moving || draft) || inTask,
    map: { engine, format, markers, tracks, allTracks, detent },
    ui: { setPanel, setDetent, raiseSheet, lowerSheet, showSun },
    open: { openMarker, editMarker, openTrack, startMove, moveFromList, startRoadRoute, changeTool, hereNow },
    place: { draft, setDraft, savedDraft, saveDraft, saveMarker, deleteMarker },
    route: {
      ...{ routeDraft, setRouteDraft, saveRoute, terrainBounds, nameRequested, nameShown, addAtCentre, saveDrawnRoute, closeDrawing },
      ...{ startDrawing, showRoadRoute, phoneSaved, setPhoneSaved, directions },
      ...{
        finding,
        setFinding,
        setRoutePreview,
        selectedTrack,
        setTrackId,
        hiddenTracks,
        setHiddenTracks,
        setProfilePoint,
        setImportFiles,
      },
    },
    layers: {
      onMap: things.onMap,
    },
    offline: {
      ...{ overview, offlineIntent, clearIntent },
      onKeep: () => {
        browse.setLayersAt(null);
        keepMap.start(engine?.getCenter() ?? null);
      },
    },
    sun: { locate, toggleLocate, home: directionsHome },
    hand: { clearHand, leave, setPin, reachable, pointRange },
  });

  const panelVisible = isDesktop ? panel.open : detent !== "peek";
  // On a phone the sheet would cover the map a point is about to be chosen on, and says the same as the card does.
  const pickingSight = tool === "sight" && Boolean(sight.picking);
  useEffect(() => {
    if (!isDesktop && pickingSight) setDetent("peek");
  }, [isDesktop, pickingSight, setDetent]);
  const sightFromMeasure = () => {
    setSightStart([{ position: measure.points[0]! }, { position: measure.points.at(-1)! }]);
    setTool("sight");
  };
  const sightOffline = () => {
    leaveTool();
    openOffline({ type: "add" });
  };
  /** The card of what is in hand: a tool, a point found, a place being moved. On a phone it takes the sheet's place. */
  const handCard = handCardOf({
    ...{ onMap: things.onMap, resection, reachable, pointRange, phone },
    ...{ tool, isDesktop, engine, format, styleInput, measure, sight, sightFromMeasure, panelVisible, editorVisible },
    ...{ drawing, moving, movingMarker, saveMarker, saveMove, endMove, browse, pin, setPin, setPanel, setDetent },
    ...{ showPanel, startPlace, startRoadRoute, leaveTool },
  });
  /** A card that is there while nothing is in hand: where the device is, while it is followed; the first use. */
  const restingCard = restingCardOf({
    ...{ locate, hereDismissed, setHereDismissed, firstUse, setFirstUseDismissed },
    ...{ isDesktop, engine, format, navigate, keepMap, startPlace },
  });
  const card = handCard ?? restingCard;
  /** On a wide screen with the panel open, Measure's and Print's cards are in the panel, clear of what they act on. */
  const cardInPanel = isDesktop && panel.open && Boolean(handCard) && (tool === "measure" || tool === "print");
  /**
   * On a phone a card in hand, or a recording's open card, takes the lowered sheet's place at the foot: one thing at a time,
   * with the room it needs. Not for the page to print (it has the sheet), nor while the sheet is raised (a route named).
   */
  const docked =
    (!isDesktop && Boolean(handCard || recordTool?.cardOpen) && detent === "peek" && tool !== "print") ||
    (compact && Boolean(handCard) && !cardInPanel);
  // The map does not move for it: the room kept at the foot is what it was before the card came up.
  if (docked) inHand.current = true;

  // Every place the map's tools are shown is drawn from one list, and the Layers and Tools lists from it (browse/tool-lists.tsx).
  const lists = toolListsOf({
    ...{ isDesktop, inTask, engine, browse, phone, tool, changeTool, rotated, locate, toggleLocate, sources },
    ...{ hillshade, setHillshade, contours, reach, changeContours, locatorGrid, setLocatorGrid, greyLine, satellite },
    ...{ onMap: things.onMap, mapStyle, changeMapStyle, roadNumbers, setRoadNumbers, magneticLines, setMagneticLines },
    ...{ utmGridOn, setUtmGrid, recordTool },
  });

  // Whether the wide screen's map is compact (see `compact`), measured (use-map-layout.ts).
  useCompactMap({ area, isDesktop, sheet });

  // On a phone, a recording's open card gives way to the card of whatever is taken up next, by folding to its one line.
  const cardUp = Boolean(card);
  useEffect(() => {
    if (cardUp && !isDesktop) foldRecordingCard();
  }, [cardUp, isDesktop]);

  return (
    <MapsBody
      {...{ layers, sheet, hand, asks, isDesktop, side, phoneTask, inTask, phoneDirections, area, container, drop }}
      {...{ mapStatus, mapError, styleInput, loadError, setLoadError, dockRoom, onClear, docked, card, cardInPanel, mapHasKeyboard }}
      {...{ placesMovable, sources, overview, markers, allTracks, savedDraft, movingMarker, saveDraft, saveMarker }}
      {...{ deleteMarker, credits, sunLine, terrainBounds, page, navigate, browse, phone, greyLine, directions }}
      {...{ directionsHome, findLayers, keepMap, placeTask, drawing, measure, sight, sightOffline, sightFromMeasure }}
      {...{ locate, hereNow, reference, repeaters, openMarker, openTrack, startPlace, startMove, saveMove, cancelMove }}
      {...{ leaveTool, startRoadRoute, chooseResult, openOffline, lists }}
    />
  );
}
