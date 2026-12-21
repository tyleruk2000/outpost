/**
 * Browsing Maps, wired: what the panel's tabs hold (on a phone, the pages of the sheet and what is
 * in the Layers sheet), the phone's sheet (the Maps list or a page of it), the card of a picked
 * thing, and what is done at a point (the long press's menu, and the Tools sheet at the centre).
 * The Maps screen hands in its state and its ways of opening things; this decides the rest.
 */
import {
  type Bbox,
  formatDecimal,
  type MapOverview,
  type MarkerDto,
  type SavedRoadRouteSummaryDto,
  type TrackDto,
  type TrackWithGeometryDto,
} from "@outpost/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import {
  type ComponentProps,
  type Dispatch,
  lazy,
  type ReactNode,
  type SetStateAction,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { HeardGroup } from "@/features/heard/heard";
import { SatellitesLayerPanel, type useSatellitesOnMap } from "@/features/satellites/map";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useBackLayer } from "../back/use-back";
import type { useDeleteMarker, useSaveMarker, useSaveRoute } from "../data";
import type { Directions } from "../directions/use-directions";
import { FindRoutePanel } from "../find-route/find-route-panel";
import type { LocateState, PositionFix } from "../hooks";
import type { ReadoutFormat } from "../lib/coords";
import type { LatLon } from "../lib/geo";
import { movePoint } from "../lib/route-edit";
import type { MapEngine } from "../map/engine";
import { type OverlaysOnMap, overlayLayerRows } from "../map/overlay-entry";
import { MAP_OVERLAYS } from "../map/overlay-list";
import type { Tool } from "../map-chrome";
import type { OfflineIntent } from "../panels/offline";
import { type PlaceDraft, PlaceEditor, PlacesList } from "../panels/places";
import { type RouteDraft, RouteEditor } from "../panels/route-editor";
import { RouteDetail, RoutesList } from "../panels/routes";
import { SunPanel } from "../panels/sun-panel";
import type { usePointRange } from "../radio/point-range";
import type { useReach } from "../reach/reach-tool";
import { useSavedRoadRoutes } from "../road-route/data";
import { SavedRoadRoutePage, SavedRoutesList, type ShownRoute } from "../road-route/saved-route-page";
import { savedRouteBounds } from "../road-route/street-words";
import type { RoutePointChoice } from "../road-route/words";
import type { Detent, PanelTab } from "../side-panel";
import { PanelLoading } from "../ui";
import { MapsList, measuredFromOf, routeCountOf } from "./maps-list";
import { PickedCard } from "./picked-card";
import { SheetPageHead } from "./sheet";
import type { SheetPage, StoredTab } from "./sheet-page";
import { type Browse, type Picked, usePickedGivesWay } from "./use-browse";

/** The Offline tab of the panel, and the Layers sheet's Offline maps page: fetched when it is first opened. */
const OfflinePanel = lazy(() => import("../panels/offline").then((module) => ({ default: module.OfflinePanel })));

type SetState<T> = Dispatch<SetStateAction<T>>;

export interface PhoneBrowseInput {
  isDesktop: boolean;
  browse: Browse;
  /** The page of the phone's sheet. */
  page: SheetPage;
  /** Something else is in hand (a tool, a found point, a place being moved or changed, Directions): a card gives way. */
  busy: boolean;
  map: {
    engine: MapEngine | null;
    format: ReadoutFormat;
    markers: UseQueryResult<MarkerDto[]>;
    tracks: UseQueryResult<TrackDto[]>;
    allTracks: TrackDto[];
    detent: Detent;
  };
  ui: {
    setPanel: (next: (current: { open: boolean; tab: StoredTab }) => { open: boolean; tab: StoredTab }) => void;
    setDetent: SetState<Detent>;
    raiseSheet: () => void;
    lowerSheet: () => void;
    showSun: () => void;
  };
  open: {
    openMarker: (marker: MarkerDto, fly?: boolean, focus?: boolean) => void;
    editMarker: (marker: MarkerDto, fly?: boolean) => void;
    openTrack: (track: TrackDto, fit?: boolean, focus?: boolean) => void;
    startMove: (marker: MarkerDto, from: "map" | "list") => void;
    moveFromList: (marker: MarkerDto) => void;
    startRoadRoute: (role: "from" | "to", point: RoutePointChoice) => void;
    changeTool: (tool: Tool) => void;
    hereNow: () => LatLon | null;
  };
  place: {
    draft: PlaceDraft | null;
    setDraft: SetState<PlaceDraft | null>;
    savedDraft: MarkerDto | undefined;
    saveDraft: () => void;
    saveMarker: ReturnType<typeof useSaveMarker>;
    deleteMarker: ReturnType<typeof useDeleteMarker>;
  };
  route: {
    routeDraft: RouteDraft | null;
    setRouteDraft: SetState<RouteDraft | null>;
    saveRoute: ReturnType<typeof useSaveRoute>;
    terrainBounds: Bbox | null;
    nameRequested: boolean;
    nameShown: () => void;
    addAtCentre: () => void;
    saveDrawnRoute: () => void;
    closeDrawing: (then?: () => void) => void;
    startDrawing: (points?: LatLon[], from?: { track: TrackDto; asCopy: boolean; replacesRecording: boolean }) => void;
    showRoadRoute: (route: ShownRoute | null, selected: number | null) => void;
    /** A saved road route whose page is open in the Routes page (its card's Details on a phone, its row on a wide screen). */
    phoneSaved: string | null;
    setPhoneSaved: SetState<string | null>;
    directions: Directions;
    finding: boolean;
    setFinding: SetState<boolean>;
    setRoutePreview: (route: TrackWithGeometryDto | null) => void;
    selectedTrack: TrackDto | null;
    setTrackId: SetState<string | null>;
    hiddenTracks: string[];
    setHiddenTracks: (next: (current: string[]) => string[]) => void;
    setProfilePoint: (point: LatLon | null) => void;
    setImportFiles: (files: File[]) => void;
  };
  layers: {
    heardSources: ComponentProps<typeof HeardGroup>["sources"];
    satellitesLayer: ReturnType<typeof useSatellitesOnMap>;
    /** What the hooks of the listed overlays returned, for their rows (map/overlay-list.ts). */
    onMap: OverlaysOnMap;
    referencePanel: ReactNode;
  };
  offline: {
    overview: UseQueryResult<MapOverview>;
    offlineIntent: OfflineIntent;
    clearIntent: () => void;
    /** On a phone: takes up "Keep a map of…". */
    onKeep?: () => void;
  };
  sun: {
    locate: { supported: boolean; state: LocateState; fix: PositionFix | null };
    toggleLocate: () => void;
    home: { name: string; lat: number; lon: number } | null;
  };
  hand: {
    /** Puts down what is in hand at a point: the menu, a place being changed or moved, a found point. */
    clearHand: () => void;
    /** The gate of a place in hand (place/use-place-task.ts): asks first when its changes would be lost. */
    leave: (then: () => void) => unknown;
    setPin: (pin: { title: string; detail: string; position: LatLon; sun: true }) => void;
    reachable: ReturnType<typeof useReach>;
    pointRange: ReturnType<typeof usePointRange>;
  };
}

/** Whether a picked thing can be shown: its list has it, its list is still on its way, or its list has lost it. */
export function pickedState(
  picked: Picked | null,
  lists: { markers?: MarkerDto[]; tracks?: TrackDto[]; roads?: SavedRoadRouteSummaryDto[] },
): "none" | "shown" | "waiting" | "gone" {
  if (!picked) return "none";
  const list = picked.kind === "place" ? lists.markers : picked.kind === "track" ? lists.tracks : lists.roads;
  if (!list) return "waiting";
  return list.some((each) => each.id === picked.id) ? "shown" : "gone";
}

/** Where keyboard focus goes as the phone's sheet changes page: to a page's way back, or back to the row that opened it. */
type SheetFocus = { head: true } | { row: Exclude<SheetPage, "maps"> } | null;

export function usePhoneBrowse(input: PhoneBrowseInput) {
  const { isDesktop, browse, page } = input;
  const { engine, format, markers, tracks, allTracks, detent } = input.map;
  const { setPanel, setDetent, raiseSheet, lowerSheet, showSun } = input.ui;
  const { openMarker, editMarker, openTrack, startMove, moveFromList, startRoadRoute, changeTool, hereNow } = input.open;
  const { draft, setDraft, savedDraft, saveDraft, saveMarker, deleteMarker } = input.place;
  const r = input.route;
  const { picked, unpick } = browse;
  const savedRoadRoutes = useSavedRoadRoutes();
  // Back closes a page of the sheet (back/use-back.ts): a route's page back to Routes, a page back to the Maps list.
  // A route's page is under its card while the card is open (the route picked out): it is its page once the card goes.
  const routePage = !isDesktop && !picked && page === "routes";
  // A page of the sheet is always under what is over it (a card in the sheet's place, a task): level 0.
  useBackLayer(!isDesktop && page !== "maps" ? `page:${page}` : null, () => setPanel((current) => ({ ...current, tab: "maps" })), 0);
  useBackLayer(routePage && r.phoneSaved ? "page:saved-route" : null, () => r.setPhoneSaved(null), 0);
  useBackLayer(routePage && !r.phoneSaved && r.selectedTrack ? "page:route" : null, () => r.setTrackId(null), 0);

  // A picked thing gives way to what is taken up next; a route picked out with its card is put back; a saved road
  // route's line goes with its card, unless its page or Directions has it now.
  usePickedGivesWay(
    browse,
    input.busy,
    () => {
      if (!r.phoneSaved) r.showRoadRoute(null, null);
    },
    (gone) => {
      if (gone.kind === "track") r.setTrackId(null);
    },
  );

  // A thing removed while its card was open (on another device, the change arriving here): the card goes, and says so,
  // rather than leaving the foot of the screen with neither a card nor the sheet.
  const state = pickedState(picked, { markers: markers.data, tracks: tracks.data, roads: savedRoadRoutes.data });
  useEffect(() => {
    if (state !== "gone" || !picked) return;
    unpick();
    if (picked.kind === "track") r.setTrackId(null);
    toast(picked.kind === "place" ? "That place was removed." : "That route was removed.");
  });

  // Cards of picked things are the phone's; a wide screen opens a saved place in its form and a route in the panel. A
  // screen that widens with a card open (a tablet turned) opens the thing the wide way.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the screen changes width, not on every change of what is picked
  useEffect(() => {
    // A place's form, a task on a phone, is in the wide panel's Places.
    if (isDesktop && draft) setPanel((current) => ({ ...current, open: true, tab: "places" }));
    if (!isDesktop || !picked) return;
    unpick();
    if (picked.kind === "place") {
      const marker = markers.data?.find((each) => each.id === picked.id);
      if (marker) editMarker(marker, false);
    } else if (picked.kind === "track") {
      const track = allTracks.find((each) => each.id === picked.id);
      if (track) openTrack(track, false);
    } else setPanel((current) => ({ ...current, open: true, tab: "routes" }));
  }, [isDesktop]);

  /** Where distances to the person's own places are measured from: where the device is, while that is fresh; else home. */
  const measuredFrom = measuredFromOf(input.sun.locate.fix, input.sun.locate.state, input.sun.home);

  // A place's form opened through Edit on its card: its way back leads to the card again, the sheet below it as it was.
  const editedFromCard = useRef<Picked | null>(null);
  // Only for that form: once it has gone however it went (saved, deleted, discarded from outside), or another place has
  // the form, the card it came from is not brought back by the next one.
  const draftId = draft?.id ?? null;
  const formOpen = draft !== null;
  useEffect(() => {
    if (!formOpen || editedFromCard.current?.id !== draftId) editedFromCard.current = null;
  }, [formOpen, draftId]);
  const closePlaceForm = () => {
    const back = editedFromCard.current;
    editedFromCard.current = null;
    setDraft(null);
    if (!back || isDesktop || !markers.data?.some((each) => each.id === back.id)) return;
    browse.pick(back);
    setDetent("peek");
  };

  const pickedCard =
    isDesktop || !picked || state !== "shown" ? null : (
      <PickedCard
        picked={picked}
        markers={markers.data ?? []}
        tracks={allTracks}
        format={format}
        from={measuredFrom}
        actions={{
          directionsTo: (marker) => startRoadRoute("to", { name: marker.name, lat: marker.lat, lon: marker.lon, from: "place" }),
          edit: (marker) => {
            editedFromCard.current = { kind: "place", id: marker.id, back: picked.back };
            editMarker(marker);
          },
          move: engine ? (marker) => startMove(marker, "map") : undefined,
          toggleFavourite: (marker) => saveMarker.mutate({ id: marker.id, isFavorite: !marker.isFavorite }),
          showAll: (track) => track.bounds && engine?.fitBounds(track.bounds),
          showRoad: (route) => {
            r.showRoadRoute(route, null);
            engine?.fitBounds(savedRouteBounds(route));
          },
          planAgain: (points, way) => {
            unpick();
            r.directions.startWith(points, way);
          },
          // The route's page in the sheet (a track's RouteDetail, a saved road route's page), its way back to Routes.
          details: (thing) => {
            if (thing.kind === "road") r.setPhoneSaved(thing.id);
            unpick();
            setPanel((current) => ({ ...current, tab: "routes" }));
            setDetent(thing.kind === "road" ? "full" : "half");
          },
          // Closed, the sheet is as it was when the thing was picked from it.
          close: (thing) => {
            unpick();
            if (thing.kind === "track") r.setTrackId(null);
            if (thing.back) setDetent(thing.back);
          },
        }}
      />
    );

  /** What each of the wide panel's tabs holds; on a phone, Places, Routes and Sun are pages of the sheet and the rest is in the Layers sheet. */
  const bodies: Record<PanelTab, ReactNode> = {
    places: draft ? (
      <PlaceEditor
        draft={draft}
        saved={savedDraft}
        format={format}
        saving={saveMarker.isPending}
        deleting={deleteMarker.isPending}
        mapReady={Boolean(engine)}
        onChange={setDraft}
        onSave={saveDraft}
        onClose={closePlaceForm}
        onDelete={() => draft.id && deleteMarker.mutate(draft.id, { onSuccess: () => setDraft(null) })}
        onNeedRoom={raiseSheet}
        onDirections={() =>
          savedDraft && startRoadRoute("to", { name: savedDraft.name, lat: savedDraft.lat, lon: savedDraft.lon, from: "place" })
        }
      />
    ) : (
      <PlacesList
        markers={markers}
        onOpen={(marker) => openMarker(marker, true, !isDesktop)}
        onToggleFavourite={(marker) => saveMarker.mutate({ id: marker.id, isFavorite: !marker.isFavorite })}
        onMove={engine ? moveFromList : undefined}
        onAdd={() => changeTool("add-place")}
        canAddOnMap={Boolean(engine)}
        onShowSun={showSun}
      />
    ),
    routes: r.routeDraft ? (
      <RouteEditor
        draft={r.routeDraft}
        terrain={r.terrainBounds}
        mapReady={Boolean(engine)}
        saving={r.saveRoute.isPending}
        error={r.saveRoute.isError ? errorMessage(r.saveRoute.error) : undefined}
        nameRequested={r.nameRequested}
        onNameShown={r.nameShown}
        onChange={r.setRouteDraft}
        onAddAtCentre={r.addAtCentre}
        onMoveToCentre={(index) => {
          const centre = engine?.getCenter();
          if (centre) r.setRouteDraft((current) => (current ? { ...current, edit: movePoint(current.edit, index, centre) } : current));
        }}
        onSave={r.saveDrawnRoute}
        onClose={() => r.closeDrawing()}
      />
    ) : r.phoneSaved ? (
      // A saved road route's page: its directions, Rename, Plan it again (into Directions), Delete.
      <SavedRoadRoutePage
        key={r.phoneSaved}
        id={r.phoneSaved}
        renameByName={!isDesktop}
        onPlanAgain={(points, way) => {
          r.setPhoneSaved(null);
          r.directions.startWith(points, way);
        }}
        engine={engine}
        onClose={() => r.setPhoneSaved(null)}
        onShow={r.showRoadRoute}
        onNeedMap={() => setDetent((current) => (current === "full" ? "half" : current))}
      />
    ) : r.finding && isDesktop ? (
      // On a phone Find a route is a task of its own (its field in the bar), drawn by the Maps screen.
      <FindRoutePanel
        engine={engine}
        terrain={r.terrainBounds}
        onClose={() => r.setFinding(false)}
        onPreview={r.setRoutePreview}
        onAdded={(track) => {
          r.setFinding(false);
          openTrack(track, false);
        }}
        onNeedMap={() => setDetent((current) => (current === "full" ? "half" : current))}
      />
    ) : r.selectedTrack ? (
      <RouteDetail
        track={r.selectedTrack}
        visible={!r.hiddenTracks.includes(r.selectedTrack.id)}
        mapReady={Boolean(engine)}
        onVisibleChange={(visible) => {
          const id = r.selectedTrack?.id;
          r.setHiddenTracks((current) => (visible ? current.filter((each) => each !== id) : id ? [...current, id] : current));
        }}
        onFit={() => {
          if (r.selectedTrack?.bounds) engine?.fitBounds(r.selectedTrack.bounds);
          if (!isDesktop) setDetent("half");
        }}
        onClose={() => r.setTrackId(null)}
        onDeleted={() => r.setTrackId(null)}
        onScrub={r.setProfilePoint}
        terrain={r.terrainBounds}
        onEditShape={(points, options) => r.selectedTrack && r.startDrawing(points, { track: r.selectedTrack, ...options })}
        renameByName={!isDesktop}
      />
    ) : (
      <RoutesList
        tracks={tracks}
        markerCount={markers.data?.length ?? 0}
        hidden={r.hiddenTracks}
        onVisibleChange={(id, visible) =>
          r.setHiddenTracks((current) => (visible ? current.filter((item) => item !== id) : [...current, id]))
        }
        onOpen={(track) => openTrack(track, true, !isDesktop)}
        onImport={r.setImportFiles}
        onDraw={() => r.startDrawing()}
        onFind={() => {
          r.setFinding(true);
          setDetent("full");
        }}
        onRoadRoute={() => r.directions.start({ here: hereNow() })}
        canDraw={Boolean(engine)}
        footer={
          // Directions plans in a bar and sheet of its own on a phone, at the head of the panel on a wide screen; the
          // routes it saved are listed here.
          <SavedRoutesList
            onOpen={(id) => {
              // A wide screen opens its page here; a phone has its card in the sheet's place, the route drawn on the map,
              // and Details on it opens the page.
              if (isDesktop) return r.setPhoneSaved(id);
              browse.pick({ kind: "road", id, focus: true, back: detent === "peek" ? undefined : detent });
              setDetent("peek");
            }}
          />
        }
      />
    ),
    layers: (
      <>
        <HeardGroup
          sources={input.layers.heardSources}
          footer={
            <p className="mt-1 text-small">
              <Link to="/radio/heard" className="text-primary underline underline-offset-2">
                Receivers, and the list of what was heard
              </Link>
            </p>
          }
        />
        <SatellitesLayerPanel layer={input.layers.satellitesLayer} />
        {overlayLayerRows(MAP_OVERLAYS, input.layers.onMap)}
        {input.layers.referencePanel}
      </>
    ),
    offline: (
      <Suspense fallback={<PanelLoading />}>
        <OfflinePanel
          overview={input.offline.overview}
          engine={engine}
          intent={input.offline.offlineIntent}
          onIntentHandled={input.offline.clearIntent}
          onNeedMap={lowerSheet}
          // On a phone Add a place's "Where?" is a task with its field in the bar: "Keep a map of…".
          onKeep={isDesktop ? undefined : input.offline.onKeep}
          // The area is drawn on the map with its card in the sheet's place (at the foot of a wide map), the Layers sheet or
          // popover put away: a popover goes as the map is pressed.
          onDraw={() => {
            browse.setLayersAt(null);
            setDetent("peek");
            // A route being drawn takes the same presses: put down first, asked about if it has points not saved.
            if (r.routeDraft) r.closeDrawing(() => browse.setDrawingArea(true));
            else browse.setDrawingArea(true);
          }}
        />
      </Suspense>
    ),
    sun: (
      <SunPanel
        engine={engine}
        format={format}
        locate={input.sun.locate.supported ? input.sun.locate.state : undefined}
        onLocate={input.sun.toggleLocate}
      />
    ),
  };

  // On a phone while browsing, the sheet is the Maps list or one of the three pages it leads to, each with "← Maps" on
  // its first line; a form or a route's page that has the sheet has its own way back on its first line instead.
  const [focus, setFocus] = useState<SheetFocus>(null);
  const routesTop = !r.routeDraft && !r.phoneSaved && !r.finding && !r.selectedTrack;
  const sheetBody =
    page === "maps" ? (
      <MapsList
        markers={markers}
        routeCount={routeCountOf(tracks, savedRoadRoutes)}
        from={measuredFrom}
        focusRow={focus && "row" in focus ? focus.row : undefined}
        onPage={(next) => {
          setFocus({ head: true });
          setPanel((current) => ({ ...current, tab: next }));
          // A list asked for has the room for its rows; the Sun's answer fits under the map at half height.
          if (next !== "sun") setDetent("full");
        }}
        onPlace={(marker) => openMarker(marker, true, true)}
      />
    ) : (
      // The page scrolls as a whole where its fixed parts and its list do not fit (a small phone, larger text); its list
      // keeps room for two rows rather than shrinking to nothing. The Sun page scrolls in itself.
      <div className={cn("flex min-h-0 flex-1 flex-col", page !== "sun" && "scroll-quiet overflow-y-auto [&_ul.overflow-y-auto]:min-h-28")}>
        {(page === "places" && !draft) || (page === "routes" && routesTop) || page === "sun" ? (
          <SheetPageHead
            back="Maps"
            title={page === "places" ? "Places" : page === "routes" ? "Routes" : "Sun"}
            focusOnOpen={Boolean(focus && "head" in focus)}
            onBack={() => {
              setFocus({ row: page });
              setPanel((current) => ({ ...current, tab: "maps" }));
            }}
          />
        ) : null}
        {bodies[page]}
      </div>
    );

  /**
   * What the menu of a long press does at a point, and the Tools sheet at the centre of the map: sun times there (a pin
   * with them open), an estimated radio range from there, what is reachable from there.
   */
  const { clearHand, leave, setPin, reachable, pointRange } = input.hand;
  const atPoint = {
    sun: (position: LatLon, detail: string) =>
      leave(() => {
        clearHand();
        setPin({ title: formatDecimal(position.lat, position.lon, 5), detail, position, sun: true });
        setDetent("peek");
      }),
    range: (position: LatLon, name?: string) =>
      leave(() => {
        clearHand();
        unpick();
        reachable.stop();
        pointRange.start({ position, name });
        setDetent("peek");
      }),
    reach: (position: LatLon, name?: string) =>
      leave(() => {
        clearHand();
        unpick();
        pointRange.stop();
        reachable.start(position, name ?? null);
        setDetent("peek");
      }),
  };

  return { bodies, sheetBody, pickedCard, atPoint, measuredFrom, closePlaceForm };
}
