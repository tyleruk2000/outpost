/**
 * What a phone has at the foot and the top of the Maps screen: the bar and sheet of the task in hand (Directions, Find a
 * route, Keep a map, Find in layers, a place, a route being drawn, the page to print, Line of sight, measuring), or,
 * with no task, the sheet of the Maps list and its pages. One at a time, in one place in the tree, as the screen had it.
 */
import { haversineMeters, type MarkerDto } from "@outpost/shared";
import { Radar, Route as RouteIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, Suspense } from "react";
import type { NavigateFunction } from "react-router";
import { Button } from "@/components/ui/button";
import type { useHome } from "@/features/households/home";
import type { useReferenceLayers } from "@/features/layers/use-reference-layers";
import type { LatLon } from "@/lib/map/geo";
import { useBackLayer } from "./back/use-back";
import type { phonePage } from "./browse/sheet-page";
import type { useBrowse } from "./browse/use-browse";
import type { useDeleteMarker, useSaveMarker } from "./data";
import { DirectionsBar } from "./directions/route-bar";
import { DirectionsSheet } from "./directions/route-sheet";
import type { Directions } from "./directions/use-directions";
import { DrawBar, DrawSheet } from "./draw/draw-task";
import type { useDraw } from "./draw/use-draw";
import { FindLayersBar, FindLayersSheet } from "./find-layers/find-layers-task";
import type { useFindInLayers } from "./find-layers/use-find-in-layers";
import { FindRoutePanel } from "./find-route/find-route-panel";
import { KeepBar, KeepSheet } from "./keep/keep-task";
import type { useKeepMap } from "./keep/use-keep-map";
import type { ReadoutFormat } from "./lib/coords";
import type { MapEngine } from "./map/engine";
import { PrintTool } from "./map-cards";
import type { Tool } from "./map-chrome";
import { MeasureBar, MeasureSheet } from "./measure/measure-task";
import type { useMeasure } from "./measure/use-measure";
import type { PlaceDraft } from "./panels/places";
import { PlaceBar, type PlaceInHand, PlaceSheet } from "./place/place-task";
import type { usePlaceTask } from "./place/use-place-task";
import { SightBar, SightSheet } from "./radio/sight-task";
import type { useSight } from "./radio/use-sight";
import { type Detent, MobileSheet } from "./side-panel";
import { TaskFrameProvider } from "./task/frame";
import type { phoneTaskOf } from "./task/task";
import type { useMapEngine } from "./use-map-engine";
import type { PlaceMove, useMovePlace } from "./use-move-place";
import type { useOpenThings } from "./use-open-things";

/** Registers a thing with Back while it is drawn, for one whose own parts arrive later (a lazy tool). */
function BackEntry({ name, onBack }: { name: string; onBack: () => void }): null {
  useBackLayer(name, onBack);
  return null;
}

export function PhoneTasks({
  isDesktop,
  phoneTask,
  phoneDirections,
  taskFrame,
  engine,
  format,
  styleInput,
  navigate,
  tool,
  leaveTool,
  directions,
  routeHelp,
  hereNow,
  terrainBounds,
  setFinding,
  setRoutePreview,
  openTrack,
  startPlace,
  keepMap,
  browse,
  findLayers,
  reference,
  directionsHome,
  placeTask,
  place,
  drawing,
  sight,
  sightOffline,
  sightFromMeasure,
  measure,
  sheet,
  setNearestOpen,
  children,
}: {
  isDesktop: boolean;
  phoneTask: ReturnType<typeof phoneTaskOf>;
  /** Directions is the task in hand on a phone. */
  phoneDirections: boolean;
  /** Where a task's bar goes, and what hears its sheet's height. */
  taskFrame: ComponentProps<typeof TaskFrameProvider>["value"];
  engine: MapEngine | null;
  format: ReadoutFormat;
  styleInput: ReturnType<typeof useMapEngine>["styleInput"];
  navigate: NavigateFunction;
  tool: Tool;
  leaveTool: () => void;
  directions: Directions;
  /** What finds roads, streets or a turn for Directions. */
  routeHelp: Omit<ComponentProps<typeof DirectionsSheet>, "directions">;
  hereNow: () => LatLon | null;
  terrainBounds: ComponentProps<typeof FindRoutePanel>["terrain"];
  setFinding: (finding: boolean) => void;
  setRoutePreview: NonNullable<ComponentProps<typeof FindRoutePanel>["onPreview"]>;
  openTrack: ReturnType<typeof useOpenThings>["openTrack"];
  startPlace: ReturnType<typeof useOpenThings>["startPlace"];
  keepMap: ReturnType<typeof useKeepMap>;
  browse: Pick<ReturnType<typeof useBrowse>, "setDrawingArea">;
  findLayers: ReturnType<typeof useFindInLayers>;
  reference: ReturnType<typeof useReferenceLayers>;
  directionsHome: ReturnType<typeof useHome>["home"];
  placeTask: ReturnType<typeof usePlaceTask>;
  /** The place in hand, as the screen holds it, and what its task's buttons do. */
  place: {
    draft: PlaceDraft | null;
    setDraft: (draft: PlaceDraft | null) => void;
    savedDraft: MarkerDto | undefined;
    saveDraft: () => void;
    saveMarker: Pick<ReturnType<typeof useSaveMarker>, "isPending">;
    deleteMarker: Pick<ReturnType<typeof useDeleteMarker>, "isPending" | "mutate">;
    moving: PlaceMove | null;
    movingMarker: MarkerDto | undefined;
    saveMove: ReturnType<typeof useMovePlace>["saveMove"];
    cancelMove: ReturnType<typeof useMovePlace>["cancelMove"];
    /** Closes the place's form on a phone (browse/use-phone-browse.tsx). */
    closePlaceForm: PlaceInHand["onClose"];
  };
  drawing: ReturnType<typeof useDraw>;
  sight: ReturnType<typeof useSight>;
  sightOffline: () => void;
  sightFromMeasure: () => void;
  measure: ReturnType<typeof useMeasure>;
  /** The sheet under the tasks: its height, whether a card has its place, and the page it opens on. */
  sheet: {
    detent: Detent;
    setDetent: (detent: Detent) => void;
    setPeekHeight: (height: number) => void;
    docked: boolean;
    formInSheet: boolean;
    page: ReturnType<typeof phonePage>;
  };
  setNearestOpen: (open: boolean) => void;
  /** What the sheet holds while no task is in hand. */
  children: ReactNode;
}) {
  const { draft, setDraft, savedDraft, saveDraft, saveMarker, deleteMarker, moving, movingMarker, saveMove, cancelMove } = place;
  const { detent, setDetent, setPeekHeight, docked, formInSheet, page } = sheet;
  const { startDrawing } = drawing;
  /** On a phone, the place in hand for its task (place/place-task.tsx). */
  const placeInHand: PlaceInHand = {
    adding: tool === "add-place",
    ...{ draft, saved: savedDraft, saving: saveMarker.isPending, deleting: deleteMarker.isPending, format },
    setDraft: (next) => setDraft(next),
    moving:
      moving && movingMarker
        ? { name: movingMarker.name, movedMeters: haversineMeters(movingMarker.lat, movingMarker.lon, moving.lat, moving.lon) }
        : null,
    onUseCentre: () => engine && startPlace(engine.getCenter()),
    ...{ onLeave: leaveTool, onClose: place.closePlaceForm, onSave: saveDraft, onSaveMove: saveMove, onCancelMove: cancelMove },
    onDelete: () => draft?.id && deleteMarker.mutate(draft.id, { onSuccess: () => setDraft(null) }),
  };

  return phoneDirections ? (
    <TaskFrameProvider value={taskFrame}>
      <DirectionsBar directions={directions} />
      <DirectionsSheet directions={directions} {...routeHelp} />
    </TaskFrameProvider>
  ) : phoneTask === "find-route" ? (
    <TaskFrameProvider value={taskFrame}>
      <FindRoutePanel
        phone
        engine={engine}
        terrain={terrainBounds}
        onClose={() => setFinding(false)}
        onPreview={setRoutePreview}
        onAdded={(track) => {
          setFinding(false);
          openTrack(track, false);
        }}
      />
    </TaskFrameProvider>
  ) : phoneTask === "keep" ? (
    <TaskFrameProvider value={taskFrame}>
      <KeepBar keep={keepMap} onClose={keepMap.stop} />
      <KeepSheet
        keep={keepMap}
        centre={keepMap.centre}
        onDraw={() => {
          keepMap.stop();
          browse.setDrawingArea(true);
        }}
        onImport={() => navigate("/maps/data?import=1")}
      />
    </TaskFrameProvider>
  ) : phoneTask === "find-layers" ? (
    <TaskFrameProvider value={taskFrame}>
      <FindLayersBar
        find={findLayers}
        installed={reference.installed}
        colours={reference.colours}
        near={directionsHome ? { lat: directionsHome.lat, lon: directionsHome.lon } : findLayers.from}
        nearHome={Boolean(directionsHome)}
        onOpen={(hit) => reference.open(hit.id, hit.layer, hit.lat !== null && hit.lon !== null ? { lat: hit.lat, lon: hit.lon } : null)}
        onClose={() => {
          reference.close();
          findLayers.stop();
        }}
        cardOpen={reference.card !== null}
      />
      <FindLayersSheet
        card={reference.card}
        held={reference.installed.length > 0}
        ready={reference.summaryReady}
        nearHome={Boolean(directionsHome)}
        searching={findLayers.rowsOpen && findLayers.text.trim().length >= 2}
      />
    </TaskFrameProvider>
  ) : phoneTask === "place" ? (
    <TaskFrameProvider value={taskFrame}>
      <PlaceBar place={placeInHand} task={placeTask} formId="place-task-form" />
      <PlaceSheet place={placeInHand} task={placeTask} formId="place-task-form" />
    </TaskFrameProvider>
  ) : phoneTask === "draw" ? (
    <TaskFrameProvider value={taskFrame}>
      <DrawBar drawing={drawing} />
      <DrawSheet drawing={drawing} engine={engine} terrain={terrainBounds} />
    </TaskFrameProvider>
  ) : phoneTask === "print" ? (
    <TaskFrameProvider value={taskFrame}>
      {/* Back's entry in the same drawing as the task is taken up, not once the lazy tool has arrived (outpost-zt8d). */}
      <BackEntry name="task:print" onBack={leaveTool} />
      <Suspense fallback={null}>
        {engine ? <PrintTool engine={engine} style={styleInput} format={format} onClose={leaveTool} phone /> : null}
      </Suspense>
    </TaskFrameProvider>
  ) : phoneTask === "sight" ? (
    <TaskFrameProvider value={taskFrame}>
      <SightBar sight={sight} onClose={leaveTool} />
      <SightSheet sight={sight} engine={engine} onOpenOffline={sightOffline} />
    </TaskFrameProvider>
  ) : phoneTask === "measure" ? (
    <TaskFrameProvider value={taskFrame}>
      <MeasureBar measure={measure} onClose={leaveTool} />
      <MeasureSheet measure={measure} onSaveAsRoute={() => startDrawing(measure.points)} onSight={sightFromMeasure} />
    </TaskFrameProvider>
  ) : !isDesktop ? (
    <MobileSheet
      detent={detent}
      onDetentChange={setDetent}
      onPeekHeight={setPeekHeight}
      hidden={docked}
      action={
        // Directions under the thumb whenever the tabs are the sheet's first line: the reason most people open a map.
        tool === "browse" && !formInSheet ? (
          <span className="flex min-w-0 flex-wrap justify-end gap-2">
            {/* The nearest hospital, pharmacy, shelter, water or fuel, without switching a layer on. */}
            <Button size="sm" onClick={() => setNearestOpen(true)}>
              <Radar aria-hidden /> Nearest
            </Button>
            <Button variant="primary" size="sm" onClick={() => directions.start({ here: hereNow() })}>
              <RouteIcon aria-hidden /> Directions
            </Button>
          </span>
        ) : undefined
      }
      first={formInSheet ? "form" : page}
    >
      {children}
    </MobileSheet>
  ) : null;
}
