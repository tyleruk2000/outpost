/**
 * How the Maps screen is laid out: the panel beside the map on a wide screen (Directions at its head and the Maps list
 * under it, or Line of sight), the map with the furniture over it (search, tools, notices, cards, the readout), the
 * cross at the centre, the map's menu at a point, the phone's task bars and sheets, the Layers and Tools sheets, and
 * the dialogs kept beside the map.
 *
 * It holds no state and has no effects (CQ-1): what it shows is the page's state (state/), handed in, and the hooks the
 * page wires to the engine. It renders when the page does, and only then.
 */
import type { Bbox, MarkerDto } from "@outpost/shared";
import type { ComponentProps, ReactNode, RefObject } from "react";
import type { NavigateFunction } from "react-router";
import { tidesAt } from "@/features/tides/words";
import { cn } from "@/lib/utils";
import { PhoneMapButtons, WideMapButtons } from "./browse/map-buttons";
import type { toolListsOf } from "./browse/tool-lists";
import type { useBrowse } from "./browse/use-browse";
import type { usePhoneBrowse } from "./browse/use-phone-browse";
import { CentreMark } from "./centre-mark";
import type { useDeleteMarker, useMapOverview, useMapSources, useMarkers, useSaveMarker } from "./data";
import { DirectionsPanel } from "./directions/directions-panel";
import type { Directions } from "./directions/use-directions";
import { directionsBounds } from "./directions/words";
import type { useDraw } from "./draw/use-draw";
import type { useGreyLine } from "./grey-line/grey-line";
import { formatPosition } from "./lib/coords";
import { ContextMenu } from "./map-chrome";
import { MapDialogs } from "./map-dialogs";
import { MapFurniture } from "./map-furniture";
import { DropHint, LoadNotice, MapStatusNotice } from "./map-notices";
import { MapFoot, MapSearchBar } from "./map-slots";
import { PhoneTasks } from "./map-tasks";
import type { useMeasure } from "./measure/use-measure";
import type { usePlaceTask } from "./place/use-place-task";
import { locatorOf } from "./radio/locator";
import { SightPanel } from "./radio/sight-panel";
import type { useSight } from "./radio/use-sight";
import { TrackRecording } from "./recording/record-ui";
import { addRoadsLink } from "./road-route/route-needs";
import { pointName } from "./road-route/words";
import { DesktopPanel } from "./side-panel";
import type { AskState } from "./state/asks";
import type { HandState } from "./state/hand";
import type { LayerState } from "./state/layers";
import type { SheetState } from "./state/sheet";
import type { useMapDrop } from "./use-map-drop";
import type { useMapEngine } from "./use-map-engine";
import type { useMapThings } from "./use-map-things";
import type { useMovePlace } from "./use-move-place";
import type { useOpenThings } from "./use-open-things";
import type { useToolSwitch } from "./use-tool-switch";

type Tasks = ComponentProps<typeof PhoneTasks>;
type Furniture = ComponentProps<typeof MapFurniture>;
type Engine = ReturnType<typeof useMapEngine>;
type Things = ReturnType<typeof useMapThings>;
type Opening = ReturnType<typeof useOpenThings>;
type Moving = ReturnType<typeof useMovePlace>;
type Switching = ReturnType<typeof useToolSwitch>;

export interface MapsBodyProps {
  layers: LayerState;
  sheet: SheetState;
  hand: HandState;
  asks: AskState;
  isDesktop: boolean;
  /** An iPad held upright: the phone's model, its sheet a panel at the leading edge of the map. */
  side: boolean;
  /** The task in hand on a phone, and whether there is one. */
  phoneTask: Tasks["phoneTask"];
  inTask: boolean;
  phoneDirections: boolean;
  /** The part of the screen the map has, and the element the map is drawn in. */
  area: RefObject<HTMLDivElement | null>;
  container: RefObject<HTMLDivElement | null>;
  drop: ReturnType<typeof useMapDrop>;
  mapStatus: Engine["mapStatus"];
  mapError: Engine["mapError"];
  styleInput: Engine["styleInput"];
  loadError: Engine["loadError"];
  setLoadError: Engine["setLoadError"];
  dockRoom: Furniture["dockRoom"];
  onClear: Furniture["onClear"];
  /** A card in hand, or a recording's open card, has the lowered sheet's place at the foot (maps-page.tsx). */
  docked: boolean;
  /** The card of what is in hand, else the resting card. */
  card: ReactNode;
  /** On a wide screen with the panel open, the card of a tool that acts on the map (Measure, Print) is in the panel. */
  cardInPanel: boolean;
  mapHasKeyboard: boolean;
  /** Places can be picked up: the map's menu offers to move the one under it. */
  placesMovable: boolean;
  sources: ReturnType<typeof useMapSources>;
  overview: ReturnType<typeof useMapOverview>;
  markers: ReturnType<typeof useMarkers>;
  allTracks: ComponentProps<typeof MapSearchBar>["allTracks"];
  savedDraft: MarkerDto | undefined;
  movingMarker: MarkerDto | undefined;
  saveDraft: () => void;
  saveMarker: ReturnType<typeof useSaveMarker>;
  deleteMarker: ReturnType<typeof useDeleteMarker>;
  credits: ComponentProps<typeof MapFoot>["credits"];
  sunLine: boolean;
  terrainBounds: Bbox | null;
  page: Tasks["sheet"]["page"];
  navigate: NavigateFunction;
  browse: ReturnType<typeof useBrowse>;
  phone: ReturnType<typeof usePhoneBrowse>;
  lists: ReturnType<typeof toolListsOf>;
  greyLine: ReturnType<typeof useGreyLine>;
  directions: Directions;
  directionsHome: Tasks["directionsHome"];
  findLayers: Tasks["findLayers"];
  keepMap: Tasks["keepMap"];
  placeTask: ReturnType<typeof usePlaceTask>;
  drawing: ReturnType<typeof useDraw>;
  measure: ReturnType<typeof useMeasure>;
  sight: ReturnType<typeof useSight>;
  sightOffline: () => void;
  sightFromMeasure: () => void;
  locate: Things["locate"];
  hereNow: Things["hereNow"];
  reference: Things["reference"];
  repeaters: Things["repeaters"];
  openMarker: Opening["openMarker"];
  openTrack: Opening["openTrack"];
  startPlace: Opening["startPlace"];
  startMove: Moving["startMove"];
  saveMove: Moving["saveMove"];
  cancelMove: Moving["cancelMove"];
  leaveTool: Switching["leaveTool"];
  startRoadRoute: Switching["startRoadRoute"];
  chooseResult: ComponentProps<typeof MapSearchBar>["chooseResult"];
  openOffline: ComponentProps<typeof MapFoot>["openOffline"];
}

export function MapsBody(props: MapsBodyProps) {
  const { layers, sheet, hand, asks, isDesktop, side, phoneTask, inTask, phoneDirections, area, container, drop } = props;
  const { mapStatus, mapError, styleInput, loadError, setLoadError, dockRoom, onClear, docked, card, cardInPanel, mapHasKeyboard } = props;
  const { placesMovable, sources, overview, markers, allTracks, savedDraft, movingMarker, saveDraft, saveMarker } = props;
  const { deleteMarker, credits, sunLine, terrainBounds, page, navigate, browse, phone, lists, greyLine, directions } = props;
  const { directionsHome, findLayers, keepMap, placeTask, drawing, measure, sight, sightOffline, sightFromMeasure } = props;
  const { locate, hereNow, reference, repeaters, openMarker, openTrack, startPlace, startMove, saveMove, cancelMove } = props;
  const { leaveTool, startRoadRoute, chooseResult, openOffline } = props;
  const { mapStyle, format, setFormat } = layers;
  const { panel, setPanel, detent, setDetent, setPeekHeight, compact, engine, setTaskBar, panelBox, setPanelBox } = sheet;
  const { taskHeight, taskFull, taskFrame, phoneSaved, showSun } = sheet;
  const { tool, setTool, draft, setDraft, moving, setFinding, setRoutePreview } = hand;
  const { contextMenu, setContextMenu, importFiles, setImportFiles, nearestOpen, setNearestOpen, nearestKind, setNearestKind } = asks;
  const { tools, layersList, toolsList } = lists;
  const { startDrawing } = drawing;

  /** What finds roads, streets or a turn for Directions, on a phone and in the wide panel alike. */
  const routeHelp = {
    onOpenNetworks: (countries?: readonly string[]) => navigate(addRoadsLink(countries)),
    onOpenStreets: (country?: string | null) => navigate(`/maps/data?streets=1${country ? `&country=${country}` : ""}`),
    onFitLine: ({ at: [lon, lat] }: { at: [number, number] }) =>
      engine?.fitBounds([lon - 0.002, lat - 0.0013, lon + 0.002, lat + 0.0013], { maxZoom: 17 }),
  };

  /**
   * What the panel beside the map holds: Directions at its head and the Maps list under it (or the page it leads to),
   * or Line of sight, which takes it over. On a phone, the sheet's Maps list or page (Line of sight is a task there).
   */
  const panelBody = !isDesktop ? (
    phone.sheetBody
  ) : tool === "sight" ? (
    <SightPanel sight={sight} format={format} mapReady={Boolean(engine)} engine={engine} onDone={leaveTool} onOpenOffline={sightOffline} />
  ) : cardInPanel ? (
    // Over the middle of the map it covered what it acts on: the page box's handles, the points being measured
    // (outpost-22bx). In the panel, as Line of sight is, it leaves the map whole.
    <div className="outpost-panel-card flex min-h-0 flex-1 flex-col">{card}</div>
  ) : (
    <>
      <DirectionsPanel
        directions={directions}
        help={routeHelp}
        hereNow={hereNow}
        onWhole={() => {
          directions.setStep(null);
          if (directions.result) engine?.fitBounds(directionsBounds(directions.result));
        }}
      />
      <div className="flex min-h-[18rem] flex-1 flex-col">{phone.sheetBody}</div>
    </>
  );

  /** The saved place under a right-click, when places can be moved: the menu offers to move it. */
  const contextPlace =
    placesMovable && contextMenu?.hit?.type === "marker" ? markers.data?.find((marker) => marker.id === contextMenu.hit?.id) : undefined;

  /**
   * On a phone, whether a page that has a way back of its own has the sheet: a saved road route's. (A place, a route
   * being drawn and Find a route are tasks, with sheets of their own.)
   */
  const formInSheet = !isDesktop && panel.tab === "routes" && phoneSaved !== null;

  const mapNotice =
    loadError || sources.isError ? <LoadNotice sources={sources} overview={overview} setLoadError={setLoadError} /> : undefined;

  /** Whether the task in hand on a phone puts a point where the cross is. */
  const taskCross =
    phoneTask === "directions"
      ? directions.choosing !== null
      : phoneTask === "sight"
        ? sight.picking !== null
        : phoneTask === "place"
          ? !draft || placeTask.choosing || moving !== null
          : phoneTask === "measure" || phoneTask === "draw";
  /** The cross at the centre is drawn: always on a wide screen; on a phone not under a raised sheet, nor in a task that puts no point there. */
  const crossDrawn = isDesktop || (inTask ? taskCross && (side || !taskFull) : side || detent !== "full");

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: files dropped beside the map are taken for the import, not opened by the browser
    <div
      data-map-style={mapStyle}
      // The sheet at the leading edge (an iPad held upright): maps.css lays it, a task's sheet and the map's furniture out.
      data-sheet-side={side ? "" : undefined}
      // On a phone Maps has the whole height: no app bar at the top (ownsTopBar in components/shell-bars.ts), the room of
      // a notch kept in the spine's colour, and the bar of screens at the foot unless a task has put it away. An iPad
      // held upright has the phone's model beside the rail of screens, with no bar at the foot.
      className={cn(
        "outpost-fill relative isolate flex h-dvh overflow-hidden",
        !isDesktop && "bg-spine pt-[env(safe-area-inset-top)]",
        inTask ? !isDesktop && "flex-col" : !isDesktop && !side && "pb-[var(--mobile-nav-height,calc(3.5rem+env(safe-area-inset-bottom)))]",
      )}
      onDragOver={drop.page.onDragOver}
      onDrop={drop.page.onDrop}
    >
      {/* The bar of the task in hand on a phone is put here by the task (task/frame.tsx). */}
      {isDesktop ? null : <div ref={setTaskBar} className="contents" />}
      {/* The panel beside the map comes first in the page, and with Directions and the Maps list in it Tab took some 60
          stops to reach the map: the first stop on Maps goes straight to it, as Skip to content does to the page (outpost-deh2).
          Placed in the screen, over the panel's head: the screen is a stacking context of its own (isolate), and fixed to
          the window the link was drawn under the app's sidebar. */}
      {isDesktop && panel.open && engine ? (
        <button
          type="button"
          onClick={() => engine.focus()}
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-(--z-tooltip) focus:rounded-control focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-ink"
        >
          Skip to the map
        </button>
      ) : null}
      {isDesktop && panel.open ? (
        <DesktopPanel ref={setPanelBox} onCollapse={() => setPanel((current) => ({ ...current, open: false }))}>
          {panelBody}
        </DesktopPanel>
      ) : null}

      {/* biome-ignore lint/a11y/noStaticElementInteractions: a place to drop files, not a control; the same import is a button in the Routes tab */}
      <div
        ref={area}
        data-compact={compact ? "" : undefined}
        className="outpost-touch relative min-w-0 flex-1 bg-surface"
        onDragEnter={drop.onDragEnter}
        onDragOver={drop.onDragOver}
        onDragLeave={drop.onDragLeave}
        onDrop={drop.onDrop}
      >
        {!isDesktop || !panel.open ? <h1 className="sr-only">Maps</h1> : null}
        {/* MapLibre makes its container position: relative, so the sizing lives on a wrapper. */}
        <div className="absolute inset-0">
          <div ref={container} className="outpost-map size-full" />
        </div>

        <MapStatusNotice mapStatus={mapStatus} mapError={mapError} isDesktop={isDesktop} />

        {/* The point "the centre of the map" means, wherever something on screen is reading it: the readout while it
            says "Centre", the Sun tab, and a route drawn from the keyboard, where it is where the next point will go. */}
        {/* Not over a route being read: only while a point of it is chosen on the map, where the cross is the point. */}
        {engine && crossDrawn ? (
          <CentreMark
            engine={engine}
            always={
              (inTask && taskCross) ||
              (panel.tab === "sun" && (isDesktop ? panel.open : detent !== "peek")) ||
              (tool === "draw" && mapHasKeyboard)
            }
          />
        ) : null}

        <MapFurniture
          phone={!isDesktop || compact}
          covered={!isDesktop && !side && (inTask ? taskFull : detent === "full")}
          docked={docked && !inTask}
          dockRoom={dockRoom}
          onClear={onClear}
          search={
            inTask ? null : (
              <MapSearchBar
                {...{ isDesktop, engine, markers, allTracks, overview, reference, findLayers, browse, panel, setPanel }}
                {...{ chooseResult, navigate, setNearestKind, setNearestOpen }}
              />
            )
          }
          tools={
            isDesktop ? (
              // A wide screen's column of named buttons: Layers, Tools, Where I am, North up, the zooms.
              <WideMapButtons
                className={cn("pointer-events-auto ml-auto", compact && "flex-1")}
                view={tools}
                layers={layersList}
                tools={toolsList}
                onZoomIn={() => engine?.zoomIn()}
                onZoomOut={() => engine?.zoomOut()}
                disabled={!engine}
              />
            ) : (
              // On a phone: Where I am, North up and Tools; the layers are behind the Layers button at the end of the
              // search bar. While a task is in hand Tools is put away with the search bar.
              // They keep clear of the cross while one is drawn (outpost-yhga).
              <PhoneMapButtons tools={tools} onTools={() => browse.setToolsOpen(true)} task={inTask} engine={crossDrawn ? engine : null} />
            )
          }
          notice={
            // The grey line's key is one of the things under the search box, on every screen: laid over the map at a
            // fixed place, it covered the column of buttons on a narrow map, Layers among them, so it could not be
            // switched off with a mouse, and it is remembered (outpost-oqir).
            mapNotice || greyLine.legend || repeaters.notice ? (
              <>
                {mapNotice}
                {greyLine.legend}
                {/* The repeaters' ranges left on the map with no card open: whose they are, their key, and Hide. */}
                {repeaters.notice}
              </>
            ) : undefined
          }
          cards={
            <>
              <TrackRecording engine={engine} onShowTrack={(track) => openTrack(track, false)} />
              {inTask || cardInPanel ? null : card}
            </>
          }
          footer={
            <MapFoot
              {...{ isDesktop, engine, format, setFormat, credits, inTask, side, area, taskHeight, sources, openOffline }}
              {...{ sunLine, showSun, repeaters, tool }}
            />
          }
        />

        {contextMenu && area.current ? (
          <ContextMenu
            point={contextMenu.point}
            bounds={{ width: area.current.clientWidth, height: area.current.clientHeight }}
            coordinates={formatPosition(contextMenu.position.lat, contextMenu.position.lon, format, engine?.getZoom()).text}
            locator={format === "maidenhead" ? undefined : locatorOf(contextMenu.position)}
            place={contextPlace ? { name: contextPlace.name, onMove: () => startMove(contextPlace, "map") } : undefined}
            onSave={() => startPlace(contextMenu.position)}
            onMeasure={() => {
              setContextMenu(null);
              setTool("measure");
              measure.begin([contextMenu.position]);
              setDetent("peek");
            }}
            onDraw={() => startDrawing([contextMenu.position])}
            onRoadRoute={(role) => {
              const { lat, lon } = contextMenu.position;
              startRoadRoute(role, { name: contextPlace?.name ?? pointName({ lat, lon }), lat, lon, from: "map" });
            }}
            onSun={() => phone.atPoint.sun(contextMenu.position, "A point chosen on the map")}
            onTides={() => navigate(tidesAt(contextMenu.position))}
            onRange={() => phone.atPoint.range(contextMenu.position, contextPlace?.name)}
            onReach={() => phone.atPoint.reach(contextMenu.position, contextPlace?.name)}
            onClose={() => {
              setContextMenu(null);
              if (contextMenu.keyboard) engine?.focus();
            }}
            onLeft={contextMenu.keyboard ? () => engine?.focus() : undefined}
          />
        ) : null}

        {drop.dropping ? <DropHint /> : null}

        <PhoneTasks
          {...{ isDesktop, phoneTask, phoneDirections, taskFrame, engine, format, styleInput, navigate, tool, leaveTool }}
          {...{ directions, routeHelp, hereNow, terrainBounds, setFinding, setRoutePreview, openTrack, startPlace }}
          {...{ keepMap, browse, findLayers, reference, directionsHome, placeTask, drawing, sight, sightOffline }}
          {...{ sightFromMeasure, measure, setNearestOpen }}
          place={{
            ...{ draft, setDraft, savedDraft, saveDraft, saveMarker, deleteMarker, moving, movingMarker, saveMove, cancelMove },
            closePlaceForm: phone.closePlaceForm,
          }}
          sheet={{ detent, setDetent, setPeekHeight, docked, formInSheet, page }}
        >
          {panelBody}
        </PhoneTasks>
      </div>

      {!isDesktop ? (
        <>
          {layersList}
          {toolsList}
        </>
      ) : null}

      <MapDialogs
        {...{ isDesktop, engine, panelBox, directions, markers, locate, nearestOpen, setNearestOpen, nearestKind, setNearestKind }}
        {...{ directionsHome, startRoadRoute, reference, setDetent, draft, savedDraft, moving, movingMarker, placeTask, drawing }}
        {...{ importFiles, setImportFiles, openTrack, openMarker }}
      />
    </div>
  );
}
