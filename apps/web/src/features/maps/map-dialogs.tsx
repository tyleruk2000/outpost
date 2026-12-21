/**
 * What the Maps screen keeps mounted beside the map: the picker of a point for Directions, Nearest, the questions asked
 * before a place or a route in hand is left, and the import of map files. Drawn after the map and its sheets, in the
 * order the screen had them.
 */
import type { MarkerDto, NearestKind } from "@outpost/shared";
import { ConfirmDialog } from "@/components/ui/dialog";
import type { useHome } from "@/features/households/home";
import type { useReferenceLayers } from "@/features/layers/use-reference-layers";
import { plural } from "@/lib/utils";
import { keepOpen } from "./back/use-back";
import type { useMarkers } from "./data";
import { DirectionsPicker } from "./directions/picker";
import type { Directions } from "./directions/use-directions";
import { whereIAmState } from "./directions/words";
import type { useDraw } from "./draw/use-draw";
import type { useGeolocation } from "./hooks";
import type { MapEngine } from "./map/engine";
import { NearestDialog } from "./nearest/nearest";
import { ImportMapFilesDialog } from "./panels/import-map-files";
import type { PlaceDraft } from "./panels/places";
import { PlaceLeaveGuard, PlaceQuestion } from "./place/place-task";
import type { usePlaceTask } from "./place/use-place-task";
import type { Detent } from "./side-panel";
import type { PlaceMove } from "./use-move-place";
import type { useOpenThings } from "./use-open-things";
import type { useToolSwitch } from "./use-tool-switch";

export function MapDialogs({
  isDesktop,
  engine,
  panelBox,
  directions,
  markers,
  locate,
  nearestOpen,
  setNearestOpen,
  nearestKind,
  setNearestKind,
  directionsHome,
  startRoadRoute,
  reference,
  setDetent,
  draft,
  savedDraft,
  moving,
  movingMarker,
  placeTask,
  drawing,
  importFiles,
  setImportFiles,
  openTrack,
  openMarker,
}: {
  isDesktop: boolean;
  engine: MapEngine | null;
  /** The panel beside the map on a wide screen, which the picker of a route's point lies over. */
  panelBox: HTMLElement | null;
  directions: Directions;
  markers: Pick<ReturnType<typeof useMarkers>, "data">;
  locate: ReturnType<typeof useGeolocation>;
  nearestOpen: boolean;
  setNearestOpen: (open: boolean) => void;
  nearestKind: NearestKind;
  setNearestKind: (kind: NearestKind) => void;
  directionsHome: ReturnType<typeof useHome>["home"];
  startRoadRoute: ReturnType<typeof useToolSwitch>["startRoadRoute"];
  reference: Pick<ReturnType<typeof useReferenceLayers>, "open">;
  setDetent: (detent: Detent) => void;
  draft: PlaceDraft | null;
  savedDraft: MarkerDto | undefined;
  moving: PlaceMove | null;
  movingMarker: MarkerDto | undefined;
  placeTask: ReturnType<typeof usePlaceTask>;
  drawing: Pick<ReturnType<typeof useDraw>, "discarding" | "setDiscarding" | "lastDiscarding" | "stopDrawing">;
  importFiles: File[] | null;
  setImportFiles: (files: File[] | null) => void;
  openTrack: ReturnType<typeof useOpenThings>["openTrack"];
  openMarker: ReturnType<typeof useOpenThings>["openMarker"];
}) {
  const { discarding, setDiscarding, lastDiscarding, stopDrawing } = drawing;
  return (
    <>
      {/* Mounted before it is wanted, so that it is shown and focused inside the press that asks for it (directions/picker.tsx).
        On a wide screen it lies over the panel, its field where the From and To rows are. */}
      <DirectionsPicker
        over={isDesktop ? panelBox : null}
        directions={directions}
        markers={markers.data ?? []}
        home={directions.home}
        getCenter={() => engine?.getCenter() ?? null}
        whereIAm={whereIAmState({ supported: locate.supported, secure: window.isSecureContext, finding: directions.findingHere })}
        onWhereIAm={(target) => {
          directions.waitForHere(target);
          if (locate.state === "off") locate.start();
        }}
      />

      <NearestDialog
        open={nearestOpen}
        onOpenChange={setNearestOpen}
        kind={nearestKind}
        onKind={setNearestKind}
        home={
          directionsHome ? { name: directionsHome.name, lat: directionsHome.lat, lon: directionsHome.lon, at: directionsHome.at } : null
        }
        centre={nearestOpen ? (engine?.getCenter() ?? null) : null}
        onDirections={(hit) => {
          setNearestOpen(false);
          startRoadRoute("to", { name: hit.name || hit.kindLabel, lat: hit.lat, lon: hit.lon, from: "search" });
        }}
        onShow={(hit, layer) => {
          setNearestOpen(false);
          reference.open(hit.id, layer, null);
          if (!isDesktop) setDetent("peek");
          // Close in, where the place is not lost under home's mark, and clear of the card that opens over the foot of the map.
          engine?.flyTo({ lat: hit.lat, lon: hit.lon }, Math.max(engine.getZoom(), 16), isDesktop ? 340 : 290);
        }}
      />

      {/* A place changed and not saved is not left behind by going to another screen (Back, a link) unasked. A route
        being drawn needs no question: it is kept in the tab and comes back with Maps (use-draw.ts). */}
      <PlaceLeaveGuard draft={draft} saved={savedDraft ?? movingMarker} moving={moving} phone={!isDesktop} />
      <PlaceQuestion saved={savedDraft ?? movingMarker} task={placeTask} />
      <ConfirmDialog
        open={discarding !== null}
        onOpenChange={(open) => {
          if (open) return;
          setDiscarding(null);
          keepOpen();
        }}
        title={lastDiscarding.current?.reshaping ? `Discard the changes to “${lastDiscarding.current.reshaping}”?` : "Discard this route?"}
        description={
          lastDiscarding.current?.reshaping
            ? "The route stays as it was last saved. The changes you made to its shape are lost."
            : `The ${plural(lastDiscarding.current?.points ?? 0, "point")} you placed ${lastDiscarding.current?.points === 1 ? "has" : "have"} not been saved and will be lost.`
        }
        confirmLabel={lastDiscarding.current?.reshaping ? "Discard changes" : "Discard route"}
        cancelLabel={lastDiscarding.current?.reshaping ? "Keep editing" : "Keep drawing"}
        onConfirm={() => {
          const then = discarding?.then;
          stopDrawing();
          then?.();
        }}
      />

      <ImportMapFilesDialog
        files={importFiles}
        onClose={() => setImportFiles(null)}
        onShow={(track, saved) => {
          setImportFiles(null);
          if (track) openTrack(track);
          else if (saved[0]) openMarker(saved[0]);
        }}
      />
    </>
  );
}
