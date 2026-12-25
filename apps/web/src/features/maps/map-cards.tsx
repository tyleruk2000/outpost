/**
 * The card over the map on the Maps screen: of what is in hand (a tool, a point found, a place being moved, a thing
 * opened on the map), or, with nothing in hand, of where the device is or of a first use. Each is worked out from the
 * screen's state as a value, not drawn as a component, because the screen asks whether there is a card at all (to dock
 * it on a phone, to fold a recording's card) before it draws one.
 */
import { haversineMeters, type MarkerDto } from "@outpost/shared";
import { type Dispatch, lazy, type ReactNode, type SetStateAction, Suspense } from "react";
import type { NavigateFunction } from "react-router";
import { Button } from "@/components/ui/button";
import { formatDistance, type LatLon } from "@/lib/map/geo";
import type { useBrowse } from "./browse/use-browse";
import type { useSaveMarker } from "./data";
import type { useDraw } from "./draw/use-draw";
import type { useGeolocation } from "./hooks";
import type { useKeepMap } from "./keep/use-keep-map";
import type { ReadoutFormat } from "./lib/coords";
import { redo, undo } from "./lib/route-edit";
import type { MapEngine } from "./map/engine";
import { type OverlaysOnMap, overlayCardOf } from "./map/overlay-screen";
import { MAP_OVERLAY_SCREENS } from "./map/overlay-screen-list";
import { DrawCard, MapCard, MeasureCard, MoveCard, PinCard, type Tool } from "./map-chrome";
import type { useMeasure } from "./measure/use-measure";
import { SightCard } from "./radio/sight-card";
import type { useSight } from "./radio/use-sight";
import { pointName } from "./road-route/words";
import type { Detent } from "./side-panel";
import type { useMapEngine } from "./use-map-engine";
import type { PlaceMove, useMovePlace } from "./use-move-place";
import type { PanelState, useOpenThings } from "./use-open-things";
import type { useToolSwitch } from "./use-tool-switch";

/** "Print or save as PDF", fetched when it is first asked for. */
export const PrintTool = lazy(() => import("./print/print-tool"));
/** On a phone, the card of an area being drawn on the map to keep offline: from the same module, fetched when asked for. */
const DrawAreaCard = lazy(() => import("./panels/offline").then((module) => ({ default: module.DrawAreaCard })));

/** Where the keyboard goes back to when a card closes: the search box for a place found there, else the map. */
const searchField = () => document.querySelector<HTMLElement>('input[aria-label="Search the map"]');
const mapCanvas = () => document.querySelector<HTMLElement>(".outpost-map .maplibregl-canvas");

/** A found position that has not been saved. */
export interface Pin {
  title: string;
  detail?: string;
  position: LatLon;
  /** Dropped to see its sun times, so they start unfolded. */
  sun?: boolean;
  /** Chosen from the search list, which has gone: its card takes the keyboard. */
  focus?: boolean;
}

/** Something that may have a card to show over the map. */
interface WithCard {
  card?: ReactNode;
}

/** The card of what is in hand: a tool, a point found, a place being moved. On a phone it takes the sheet's place. */
export function handCardOf({
  onMap,
  resection,
  reachable,
  pointRange,
  phone,
  tool,
  isDesktop,
  engine,
  format,
  styleInput,
  measure,
  sight,
  sightFromMeasure,
  panelVisible,
  editorVisible,
  drawing,
  moving,
  movingMarker,
  saveMarker,
  saveMove,
  endMove,
  browse,
  pin,
  setPin,
  setPanel,
  setDetent,
  showPanel,
  startPlace,
  startRoadRoute,
  leaveTool,
}: {
  /** What the listed overlays' hooks returned, for their cards (map/overlay-screen-list.ts). */
  onMap: OverlaysOnMap;
  resection: WithCard;
  reachable: WithCard;
  pointRange: WithCard;
  /** On a phone, the card of a saved place or route that was picked. */
  phone: { pickedCard: ReactNode };
  tool: Tool;
  isDesktop: boolean;
  engine: MapEngine | null;
  format: ReadoutFormat;
  styleInput: ReturnType<typeof useMapEngine>["styleInput"];
  measure: ReturnType<typeof useMeasure>;
  sight: ReturnType<typeof useSight>;
  sightFromMeasure: () => void;
  /** Whether the panel (on a phone, the raised sheet) is on screen, and whether the drawing tool's is. */
  panelVisible: boolean;
  editorVisible: boolean;
  drawing: Pick<
    ReturnType<typeof useDraw>,
    "routeDraft" | "startDrawing" | "stepRoute" | "addAtCentre" | "setNameRequested" | "closeDrawing"
  >;
  moving: PlaceMove | null;
  movingMarker: MarkerDto | undefined;
  saveMarker: Pick<ReturnType<typeof useSaveMarker>, "isPending">;
  saveMove: ReturnType<typeof useMovePlace>["saveMove"];
  endMove: ReturnType<typeof useMovePlace>["endMove"];
  browse: Pick<ReturnType<typeof useBrowse>, "drawingArea" | "setDrawingArea">;
  pin: Pin | null;
  setPin: (pin: Pin | null) => void;
  setPanel: (next: (current: PanelState) => PanelState) => void;
  setDetent: Dispatch<SetStateAction<Detent>>;
  showPanel: ReturnType<typeof useOpenThings>["showPanel"];
  startPlace: ReturnType<typeof useOpenThings>["startPlace"];
  startRoadRoute: ReturnType<typeof useToolSwitch>["startRoadRoute"];
  leaveTool: () => void;
}): ReactNode {
  const { routeDraft, startDrawing, stepRoute, addAtCentre, setNameRequested, closeDrawing } = drawing;
  return (
    // A card another part of Outpost has open (map/overlay-screen-list.ts): the lines of position, anything heard or a
    // receiver's range, a repeater, a record of the reference layers.
    overlayCardOf(MAP_OVERLAY_SCREENS, onMap) ??
    (tool === "resection" ? (
      resection.card
    ) : tool === "measure" ? (
      <MeasureCard
        points={measure.points}
        onAddAtCentre={measure.addCentre}
        onUndo={measure.undo}
        onClear={measure.clear}
        onDone={leaveTool}
        onSaveAsRoute={() => startDrawing(measure.points)}
        onSight={sightFromMeasure}
      />
    ) : tool === "sight" ? (
      // The whole answer is in the panel; the card stands in for it while a point is chosen and while the panel is out of sight.
      // On a phone the panel is the sheet, which says what the card would while it is raised; lowered, the card has its place.
      (isDesktop && sight.picking) || !panelVisible ? (
        <SightCard
          sight={sight}
          onUseCentre={engine ? () => sight.place({ position: engine.getCenter() }) : undefined}
          onShowDetails={() => {
            setPanel((current) => ({ ...current, open: true }));
            setDetent((current) => (current === "peek" ? "half" : current));
          }}
          onDone={leaveTool}
        />
      ) : null
    ) : tool === "print" && engine && isDesktop ? (
      <Suspense fallback={null}>
        <PrintTool engine={engine} style={styleInput} format={format} onClose={leaveTool} />
      </Suspense>
    ) : moving && movingMarker ? (
      <MoveCard
        name={movingMarker.name}
        movedMeters={haversineMeters(movingMarker.lat, movingMarker.lon, moving.lat, moving.lon)}
        saving={saveMarker.isPending}
        onSave={saveMove}
        onCancel={endMove}
      />
    ) : routeDraft && !editorVisible ? (
      <DrawCard
        edit={routeDraft.edit}
        reshaping={Boolean(routeDraft.trackId)}
        onUndo={() => stepRoute(undo)}
        onRedo={() => stepRoute(redo)}
        onAddAtCentre={addAtCentre}
        onOpenPanel={() => {
          showPanel("routes");
          // On a phone, all the room there is: a name is about to be typed, with the keyboard up.
          setDetent("full");
          setNameRequested(true);
        }}
        onClose={() => closeDrawing()}
      />
    ) : reachable.card ? (
      reachable.card
    ) : pointRange.card ? (
      pointRange.card
    ) : browse.drawingArea ? (
      <Suspense fallback={null}>
        <DrawAreaCard engine={engine} onDone={() => browse.setDrawingArea(false)} />
      </Suspense>
    ) : phone.pickedCard ? (
      phone.pickedCard
    ) : pin ? (
      <PinCard
        // A pin dropped for its sun times opens them, even when the pin before it had them folded.
        key={pin.sun ? "sun" : pin.focus ? `found ${pin.position.lat},${pin.position.lon}` : "pin"}
        title={pin.title}
        detail={pin.detail}
        position={pin.position}
        format={format}
        sunOpen={pin.sun}
        focusOnOpen={pin.focus}
        returnTo={pin.focus ? searchField : mapCanvas}
        onSave={() => startPlace(pin.position, /^[-\d.,\s]+$/.test(pin.title) ? "" : pin.title)}
        onRoadRoute={() =>
          startRoadRoute("to", {
            name: /^[-\d.,\s]+$/.test(pin.title) ? pointName(pin.position) : pin.title,
            lat: pin.position.lat,
            lon: pin.position.lon,
            from: pin.focus ? "search" : "map",
          })
        }
        onClose={() => setPin(null)}
      />
    ) : null)
  );
}

/** A card that is there while nothing is in hand: where the device is, while it is followed; the first use. */
export function restingCardOf({
  locate,
  hereDismissed,
  setHereDismissed,
  firstUse,
  setFirstUseDismissed,
  isDesktop,
  engine,
  format,
  navigate,
  keepMap,
  startPlace,
}: {
  locate: Pick<ReturnType<typeof useGeolocation>, "fix">;
  hereDismissed: boolean;
  setHereDismissed: (dismissed: boolean) => void;
  /** No detailed map is held, and nothing else says so. */
  firstUse: boolean;
  setFirstUseDismissed: (dismissed: boolean) => void;
  isDesktop: boolean;
  engine: MapEngine | null;
  format: ReadoutFormat;
  navigate: NavigateFunction;
  keepMap: Pick<ReturnType<typeof useKeepMap>, "start">;
  startPlace: ReturnType<typeof useOpenThings>["startPlace"];
}): ReactNode {
  return locate.fix && !hereDismissed ? (
    // Where the device is, while it is being followed: its position to copy or save, and its sun times.
    <PinCard
      title="Where you are"
      detail={`To within about ${formatDistance(locate.fix.accuracy)}`}
      position={locate.fix}
      format={format}
      closeLabel="Hide this card"
      back={false}
      onSave={() => locate.fix && startPlace({ lat: locate.fix.lat, lon: locate.fix.lon })}
      onClose={() => setHereDismissed(true)}
    />
  ) : firstUse ? (
    <MapCard
      title="No detailed maps on this device yet"
      onClose={() => setFirstUseDismissed(true)}
      closeLabel="Dismiss"
      back={false}
      // On the title's line, so that it is in sight however short the card is on a phone (the words under it may
      // scroll). It opens Keep a map on Offline maps: where, then what for it, then its size. Nothing starts here.
      action={
        <Button
          size="sm"
          variant="primary"
          onClick={() => (isDesktop ? navigate("/maps/data?add=1") : keepMap.start(engine?.getCenter() ?? null))}
          className="-mt-1"
        >
          Keep a map of…
        </Button>
      }
    >
      <p className="mt-1 text-small text-ink-muted">
        What you see is an outline of the world that comes with Outpost. Keep a map of a place, anywhere, and it works with no connection.
      </p>
    </MapCard>
  ) : null;
}
