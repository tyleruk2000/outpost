/**
 * Opening things on the Maps screen: a page of the panel or the sheet, a saved place (its card on a phone, its form on
 * a wide screen), a saved route, and the form of a new place. Each puts down what else is in hand first, through the
 * place task's gate (`leave`). What is in hand is the screen's state, handed in; nothing here has an effect of its own.
 */
import type { MarkerDto, TrackDto } from "@outpost/shared";
import { useCallback } from "react";
import type { LatLon } from "@/lib/map/geo";
import { phoneTarget, type StoredTab } from "./browse/sheet-page";
import type { useBrowse } from "./browse/use-browse";
import { draftOf } from "./panels/places";
import type { AskState } from "./state/asks";
import type { HandState } from "./state/hand";
import { focusWhenDrawn, panelBack } from "./side-panel";
import type { LayerState } from "./state/layers";
import type { SheetState } from "./state/sheet";

/** The panel beside the map, or the phone's sheet: open or not, and what it shows. */
export interface PanelState {
  open: boolean;
  /** The wide panel's tab; on a phone, the page of the sheet (browse/sheet-page.ts), where "maps" is the Maps list. */
  tab: StoredTab;
}

export function useOpenThings({
  isDesktop,
  browse,
  leave,
  sheet,
  hand,
  layers,
  asks,
}: {
  isDesktop: boolean;
  browse: Pick<ReturnType<typeof useBrowse>, "setLayersAt" | "pick" | "unpick">;
  /** The one gate for ending the place in hand from outside it (place/use-place-task.ts). */
  leave: (then: () => void) => unknown;
  sheet: Pick<SheetState, "engine" | "detent" | "setDetent" | "setPanel">;
  /** What opening a thing puts down: a found point, the route shown, a place being moved or changed, a tool. */
  hand: Pick<HandState, "setPin" | "setTrackId" | "setMoving" | "setDraft" | "setReveal" | "setFinding" | "setTool">;
  /** Opening a route is asking to see it. */
  layers: Pick<LayerState, "setHiddenTracks">;
  /** And the map's menu is put down. */
  asks: Pick<AskState, "setContextMenu">;
}) {
  const { engine, detent, setDetent, setPanel } = sheet;
  const { setPin, setTrackId, setMoving, setDraft, setReveal, setFinding, setTool } = hand;
  const { setHiddenTracks } = layers;
  const { setContextMenu } = asks;
  const { setLayersAt, pick, unpick } = browse;

  /** A page of the sheet or the wide panel; Layers and Offline maps are behind the Layers button (a sheet, or a popover). */
  const showPanel = useCallback(
    (tab: StoredTab) => {
      const target = phoneTarget(tab);
      if (target && "layers" in target) return setLayersAt(target.layers);
      setPanel({ open: true, tab });
      setDetent((current) => (current === "peek" ? "half" : current));
    },
    [setPanel, setLayersAt, setDetent],
  );

  /** A saved place's form: on a wide screen what opening a place is; on a phone what Edit on its card opens. */
  const editMarker = useCallback(
    (marker: MarkerDto, fly = true) =>
      leave(() => {
        setPin(null);
        setTrackId(null);
        setMoving(null);
        unpick();
        setDraft(draftOf(marker));
        if (fly) engine?.flyTo({ lat: marker.lat, lon: marker.lon });
        // A wide screen's form is in the panel's Places. On a phone the place is a task with a sheet of its own, the
        // sheet under it left as it was (deleted, it is not left raised on Places); once the task's sheet is up, the
        // place is slid into the clear map above it if it is under it.
        if (isDesktop) showPanel("places");
        else setReveal({ lat: marker.lat, lon: marker.lon });
      }),
    [engine, isDesktop, showPanel, unpick, leave, setPin, setTrackId, setMoving, setDraft, setReveal],
  );

  /**
   * Opens a saved place: pressed on the map (`fly` false), chosen from a list, found by search or named in a link. On a
   * phone its card takes the sheet's place (one card for every thing); on a wide screen its form opens in the panel.
   */
  const openMarker = useCallback(
    (marker: MarkerDto, fly = true, focus = false) =>
      leave(() => {
        if (isDesktop) {
          editMarker(marker, fly);
          // Opened from what has gone (a search result, a row of a list): the form's way back has the keyboard.
          if (focus) focusWhenDrawn(panelBack);
          return;
        }
        setPin(null);
        setTrackId(null);
        setMoving(null);
        setDraft(null);
        pick({ kind: "place", id: marker.id, focus, back: detent === "peek" ? undefined : detent });
        setDetent("peek");
        if (fly) engine?.flyTo({ lat: marker.lat, lon: marker.lon });
      }),
    [engine, isDesktop, editMarker, pick, detent, leave, setPin, setTrackId, setMoving, setDraft, setDetent],
  );

  const openTrack = useCallback(
    (track: TrackDto, fit = true, focus = false) =>
      leave(() => {
        setDraft(null);
        setMoving(null);
        setPin(null);
        setTrackId(track.id);
        setFinding(false);
        // Opening a route is asking to see it.
        setHiddenTracks((current) => current.filter((id) => id !== track.id));
        if (isDesktop) {
          showPanel("routes");
          // As a place's form: the route's page has the keyboard, by its way back.
          if (focus) focusWhenDrawn(panelBack);
        } else {
          // On a phone its card takes the sheet's place; Details on it opens the route's page.
          pick({ kind: "track", id: track.id, focus, back: detent === "peek" ? undefined : detent });
          setDetent("peek");
        }
        if (fit && track.bounds) engine?.fitBounds(track.bounds);
      }),
    [engine, showPanel, setHiddenTracks, isDesktop, pick, detent, leave, setDraft, setMoving, setPin, setTrackId, setFinding, setDetent],
  );

  const startPlace = useCallback(
    (position: LatLon, name = "") =>
      leave(() => {
        setPin(null);
        setTrackId(null);
        setMoving(null);
        setContextMenu(null);
        setTool("browse");
        setDraft({ name, note: "", color: "teal", icon: "pin", isFavorite: false, lat: position.lat, lon: position.lon });
        // At half height: the new place is shown on the map above the form (the sheet stands on the keyboard when its name
        // is typed). The form has the sheet without the tabs.
        showPanel("places");
        setReveal(position);
      }),
    [showPanel, leave, setPin, setTrackId, setMoving, setContextMenu, setTool, setDraft, setReveal],
  );

  return { showPanel, editMarker, openMarker, openTrack, startPlace };
}
