/**
 * What the person does on the map itself: a press (which belongs to the cross, to the tool in hand, or opens the saved
 * place or route under it), the menu at a point, a press held on a saved place to move it, and the keyboard: Escape
 * puts down what is in hand, Enter is a press at the centre, and while a route is drawn its undo, redo and remove.
 * The engine's listeners are added once and read what is current from a ref.
 */
import type { MarkerDto, TrackDto } from "@outpost/shared";
import { useEffect, useRef } from "react";
import type { LatLon } from "@/lib/map/geo";
import { isTypingTarget } from "@/lib/utils";
import type { Drawing } from "./draw/use-draw";
import { redo, removePoint, undo } from "./lib/route-edit";
import type { MapHit } from "./map/engine";
import type { AskState } from "./state/asks";
import type { HandState } from "./state/hand";
import type { SheetState } from "./state/sheet";

/** The menu for a point on the map; `keyboard` when it was opened for the centre from the keyboard, which then has it back. */
export interface MapMenu {
  position: LatLon;
  point: { x: number; y: number };
  hit: MapHit | null;
  keyboard?: boolean;
}

export function useMapGestures({
  sheet,
  hand,
  asks,
  inTask,
  movesCross,
  markers,
  tracks,
  openMarker,
  openTrack,
  startPlace,
  startMove,
  saveMove,
  cancelMoveNow,
  leaveTool,
  measureAdd,
  sightPicking,
  sightAdd,
  addRoutePoint,
  closeDrawing,
  stepRoute,
  addAtCentre,
  latestDraft,
  setRouteDraft,
}: {
  sheet: Pick<SheetState, "engine">;
  /** The tool in hand, and a saved place being moved, which Escape puts down. */
  hand: Pick<HandState, "tool" | "moving">;
  /** The map's menu, which a right-click, a long press or Shift F10 opens. */
  asks: Pick<AskState, "setContextMenu">;
  /** A task is in hand on a phone: presses on the map belong to it. */
  inTask: boolean;
  /** A press brings the cross to the point pressed (task/task.ts `pressMovesCross`). */
  movesCross: boolean;
  markers: MarkerDto[] | undefined;
  tracks: TrackDto[] | undefined;
  openMarker: (marker: MarkerDto, fly?: boolean) => unknown;
  openTrack: (track: TrackDto, fit?: boolean) => unknown;
  startPlace: (position: LatLon) => unknown;
  startMove: (marker: MarkerDto, from: "map" | "list") => unknown;
  saveMove: () => void;
  /** Cancels the move as it is now (use-move-place.ts). */
  cancelMoveNow: () => void;
  leaveTool: () => void;
  /** The measuring tool's "add a point". */
  measureAdd: (position: LatLon) => void;
  /** The end of the line of sight being chosen, if one is (radio/use-sight.ts), and what puts it at a position. */
  sightPicking: "from" | "to" | null;
  sightAdd: (position: LatLon) => void;
  addRoutePoint: Drawing["addRoutePoint"];
  closeDrawing: Drawing["closeDrawing"];
  stepRoute: Drawing["stepRoute"];
  addAtCentre: Drawing["addAtCentre"];
  latestDraft: Drawing["latestDraft"];
  setRouteDraft: Drawing["setRouteDraft"];
}) {
  const { engine } = sheet;
  const { tool, moving } = hand;
  const { setContextMenu } = asks;
  const onMapNow = { tool, inTask, movesCross, markers, tracks, openMarker, openTrack };
  const latest = useRef({ ...onMapNow, startPlace, addRoutePoint, startMove, saveMove });
  latest.current = { ...onMapNow, startPlace, addRoutePoint, startMove, saveMove };

  useEffect(() => {
    if (!engine) return;
    const offClick = engine.on("click", ({ position, hit }) => {
      const now = latest.current;
      setContextMenu(null);
      // Choosing with the cross (Directions, a place placed or moved), a press brings the cross to the point pressed.
      if (now.movesCross) return engine.moveCrossTo(position);
      // While a task is in hand on a phone, presses on the map belong to it: they open no card and no form. Directions
      // (the one task with no tool) takes none; the tools take theirs below, or hear them for themselves.
      if (now.inTask && now.tool === "browse") return;
      if (now.tool === "add-place") {
        now.startPlace(position);
        return;
      }
      // Measuring, line of sight and resection hear presses on the map for themselves.
      if (now.tool === "measure" || now.tool === "sight" || now.tool === "resection") return;
      // While a page is being laid out the map is only moved about; a press opens nothing.
      if (now.tool === "print") return;
      // While drawing, a press on a saved place or another route is still a press on the map.
      if (now.tool === "draw") {
        now.addRoutePoint(position);
        return;
      }
      if (hit?.type === "marker") {
        const marker = now.markers?.find((item) => item.id === hit.id);
        if (marker) now.openMarker(marker, false);
      } else if (hit?.type === "track") {
        const track = now.tracks?.find((item) => item.id === hit.id);
        if (track) now.openTrack(track, false);
      }
    });
    const offContext = engine.on("context", (event) => {
      if (latest.current.tool === "browse" && !latest.current.inTask) setContextMenu(event);
    });
    const offPick = engine.on("placepick", ({ id }) => {
      if (latest.current.inTask) return;
      const marker = latest.current.markers?.find((item) => item.id === id);
      if (marker) latest.current.startMove(marker, "map");
    });
    const offConfirm = engine.on("pinconfirm", () => latest.current.saveMove());
    return () => {
      offClick();
      offContext();
      offPick();
      offConfirm();
    };
  }, [engine, setContextMenu]);

  // Escape puts down whatever tool is in hand. Dialogs and menus handle their own.
  // While drawing, the keyboard also undoes, redoes, removes the chosen point and adds
  // one at the middle of the map.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[role="dialog"]:not([hidden]),[role="alertdialog"],[role="menu"]')) return;
      if (event.key === "Escape") {
        if (moving) {
          event.preventDefault();
          cancelMoveNow();
          return;
        }
        if (tool === "browse") return;
        event.preventDefault();
        if (tool === "draw") closeDrawing();
        else leaveTool();
        return;
      }
      const onMap = event.target instanceof HTMLElement && event.target.classList.contains("maplibregl-canvas");
      // From the keyboard, the point is the centre of the map, which the cross marks: Shift F10 (or the menu key) opens
      // the menu a right-click or a long press opens, and Enter is a press there for the tool in hand (WCAG 2.1.1).
      if (onMap && engine && !moving) {
        const centre = engine.getCenter();
        if (tool === "browse" && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
          event.preventDefault();
          setContextMenu({ position: centre, point: engine.project(centre), hit: null, keyboard: true });
          return;
        }
        if (event.key === "Enter" && (tool === "measure" || tool === "add-place" || (tool === "sight" && sightPicking))) {
          event.preventDefault();
          if (tool === "measure") measureAdd(centre);
          else if (tool === "sight") sightAdd(centre);
          else startPlace(centre);
          return;
        }
      }
      // In a text field these keys belong to the text.
      if (tool !== "draw" || isTypingTarget(event.target, { textOnly: true })) return;
      const key = event.key.toLowerCase();
      const command = event.metaKey || event.ctrlKey;
      if (command && key === "z") stepRoute(event.shiftKey ? redo : undo);
      else if (command && key === "y") stepRoute(redo);
      else if (key === "enter" && onMap) addAtCentre();
      else if ((key === "delete" || key === "backspace") && latestDraft.current?.selected != null) {
        const index = latestDraft.current.selected;
        setRouteDraft((current) => (current ? { ...current, edit: removePoint(current.edit, index), selected: null } : current));
      } else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    tool,
    moving,
    cancelMoveNow,
    leaveTool,
    closeDrawing,
    stepRoute,
    addAtCentre,
    engine,
    startPlace,
    measureAdd,
    sightPicking,
    sightAdd,
    latestDraft,
    setRouteDraft,
    setContextMenu,
  ]);

  // The map's name says what Enter does at the centre with the tool in hand. Shift F10 opens the menu only while
  // browsing, so with any other tool in hand the name does not offer it (it did, and the key did nothing).
  useEffect(() => {
    engine?.setKeyHint(
      tool === "browse"
        ? null
        : tool === "measure"
          ? "Enter adds a point at the centre."
          : tool === "add-place"
            ? "Enter saves a place at the centre."
            : tool === "sight" && sightPicking
              ? `Enter puts point ${sightPicking === "from" ? "A" : "B"} at the centre.`
              : "",
    );
  }, [engine, tool, sightPicking]);
}
