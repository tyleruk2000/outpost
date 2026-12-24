/**
 * Drawing a route, and changing the shape of a saved one: the points as they are placed, moved
 * and taken back, the name and colour, what is kept in the tab so that leaving Maps loses
 * nothing, the question before unsaved points are thrown away, and saving. The Maps screen
 * hands in what taking the tool up puts down (a menu, a found point, a place in hand) and where
 * a saved route is shown; on a phone the task's bar and sheet (draw-task.tsx) show the rest.
 */
import type { TrackDto } from "@outpost/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api";
import type { LatLon } from "@/lib/map/geo";
import { MARKER_HEX } from "@/lib/map/palette";
import { ROUTE_DRAFT_KEY } from "@/lib/map/view";
import type { StoredTab } from "../browse/sheet-page";
import type { useSaveRoute } from "../data";
import {
  addPoint,
  closeLoop,
  insertPoint,
  isStoredRouteDraft,
  movePoint,
  type StoredRouteDraft,
  startEdit,
  type undo,
} from "../lib/route-edit";
import type { MapEngine } from "../map/engine";
import type { Tool } from "../map-chrome";
import { hasUnsavedWork, type RouteDraft } from "../panels/route-editor";
import type { Detent } from "../side-panel";

/**
 * A route that was being drawn when the screen was last left or reloaded in this tab.
 * Unsaved points are the person's work: going to look something up in the library and
 * coming back must not lose them.
 */
function restoreRouteDraft(): RouteDraft | null {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(ROUTE_DRAFT_KEY) ?? "null");
    if (!isStoredRouteDraft(stored) || stored.points.length === 0) return null;
    // What it looked like before the changes is not kept, so every point counts as unsaved.
    const edit = { ...startEdit(stored.points), original: [] };
    return {
      trackId: stored.trackId,
      name: stored.name,
      color: stored.color,
      edit,
      selected: null,
      replacesRecording: stored.replacesRecording,
    };
  } catch {
    return null;
  }
}

/** Whether a route was being drawn when Maps was last left in this tab: the screen then opens with the tool in hand. */
export const drawingWasLeft = () => restoreRouteDraft() !== null;

function keepRouteDraft(draft: RouteDraft | null): void {
  try {
    if (!draft || !hasUnsavedWork(draft)) {
      sessionStorage.removeItem(ROUTE_DRAFT_KEY);
      return;
    }
    const stored: StoredRouteDraft = {
      trackId: draft.trackId,
      name: draft.name,
      color: draft.color,
      points: draft.edit.points,
      replacesRecording: draft.replacesRecording,
    };
    sessionStorage.setItem(ROUTE_DRAFT_KEY, JSON.stringify(stored));
  } catch {
    // Storage refused (a private window): the route then lasts only while this screen is open.
  }
}

type DrawEngine = Pick<MapEngine, "getCenter" | "focus" | "setRoute" | "on">;

export function useDraw({
  engine,
  saveRoute,
  setTool,
  setPanel,
  setDetent,
  clearHand,
  leave,
  openTrack,
}: {
  engine: DrawEngine | null;
  saveRoute: ReturnType<typeof useSaveRoute>;
  setTool: (tool: Tool) => void;
  setPanel: (panel: { open: boolean; tab: StoredTab }) => void;
  setDetent: (detent: Detent) => void;
  /** Puts down whatever else is in hand: the map's menu, a found point, a place being changed or moved. */
  clearHand: () => void;
  /** The gate of a place in hand (place/use-place-task.ts): asks first when taking the tool up would lose its changes. */
  leave: (then: () => void) => unknown;
  /** Shows a route just saved. */
  openTrack: (track: TrackDto, fit?: boolean) => void;
}) {
  const [restoredDraft] = useState(restoreRouteDraft);
  const [routeDraft, setRouteDraft] = useState<RouteDraft | null>(restoredDraft);
  /** Set while asking whether to throw away unsaved points; `then` is what was being done when the question came up. */
  const [discarding, setDiscarding] = useState<{ then?: () => void; reshaping?: string; points: number } | null>(null);
  // What the question was about, kept so its words do not change while the dialog closes.
  const lastDiscarding = useRef(discarding);
  if (discarding) lastDiscarding.current = discarding;
  const [nameRequested, setNameRequested] = useState(false);
  /** On a phone, the bar is the route's name being typed: to rename it, or to name it and then save it. */
  const [naming, setNaming] = useState<"rename" | "save" | null>(null);
  const nameShown = useCallback(() => setNameRequested(false), []);
  const input = useRef({ setTool, setPanel, setDetent, clearHand, leave, openTrack });
  input.current = { setTool, setPanel, setDetent, clearHand, leave, openTrack };

  const resetSaveRoute = saveRoute.reset;
  const stopDrawing = useCallback(() => {
    setRouteDraft(null);
    input.current.setTool("browse");
    setDiscarding(null);
    setNaming(null);
    resetSaveRoute();
  }, [resetSaveRoute]);

  const latestDraft = useRef(routeDraft);
  latestDraft.current = routeDraft;
  /** Puts the drawing tool down, asking first if that would lose points that have not been saved. */
  const closeDrawing = useCallback(
    (then?: () => void): "refused" | undefined => {
      const current = latestDraft.current;
      if (current && hasUnsavedWork(current)) {
        setDiscarding({ then, reshaping: current.trackId ? current.name : undefined, points: current.edit.points.length });
        // Asked first: still drawing until the question is answered.
        return "refused";
      }
      stopDrawing();
      then?.();
      return undefined;
    },
    [stopDrawing],
  );

  /**
   * Takes up the drawing tool: with nothing for a new route, with points to carry on
   * from (a measured path, a point from the context menu), or with a saved route's line
   * to change its shape or to start a copy from.
   */
  const startDrawing = useCallback(
    (points: LatLon[] = [], from?: { track: TrackDto; asCopy: boolean; replacesRecording: boolean }) => {
      const begin = () => {
        input.current.clearHand();
        resetSaveRoute();
        const reshaping = from && !from.asCopy ? from.track : undefined;
        setRouteDraft({
          trackId: reshaping?.id,
          name: from ? (from.asCopy ? `${from.track.name} (copy)` : from.track.name) : "",
          color: from?.track.color ?? "teal",
          edit: startEdit(points),
          selected: null,
          replacesRecording: reshaping ? from?.replacesRecording : undefined,
        });
        input.current.setTool("draw");
        input.current.setPanel({ open: true, tab: "routes" });
        // On a phone: out of the map's way while points are placed; in view when the next step is a name.
        const naming = points.length >= 2 && !from;
        input.current.setDetent(naming ? "half" : "peek");
        // The button that started this is about to go. Focus moves to where the next step is: the
        // name for a path that is already there, otherwise the map, where the arrow keys aim and Enter places a point.
        if (naming) setNameRequested(true);
        else engine?.focus();
      };
      // Nothing is lost unasked: a place with changes is asked about first, then a route with points not saved.
      input.current.leave(() => closeDrawing(begin));
    },
    [engine, resetSaveRoute, closeDrawing],
  );

  const addRoutePoint = useCallback(
    (position: LatLon) =>
      setRouteDraft((current) => (current ? { ...current, edit: addPoint(current.edit, position), selected: null } : current)),
    [],
  );
  const addAtCentre = useCallback(() => {
    const centre = engine?.getCenter();
    if (centre) addRoutePoint(centre);
  }, [engine, addRoutePoint]);
  const stepRoute = useCallback(
    (step: typeof undo) => setRouteDraft((current) => (current ? { ...current, edit: step(current.edit), selected: null } : current)),
    [],
  );
  const rename = useCallback((name: string) => setRouteDraft((current) => (current ? { ...current, name } : current)), []);

  useEffect(() => keepRouteDraft(routeDraft), [routeDraft]);
  useEffect(() => {
    if (restoredDraft) toast("The route you were drawing is back as you left it. It has not been saved yet.");
  }, [restoredDraft]);

  // The line on the map, and what is done to its points there.
  const routePoints = routeDraft?.edit.points;
  const routeColor = routeDraft?.color;
  const routeSelected = routeDraft?.selected ?? null;
  useEffect(() => {
    engine?.setRoute(routePoints && routeColor ? { points: routePoints, color: MARKER_HEX[routeColor], selected: routeSelected } : null);
  }, [engine, routePoints, routeColor, routeSelected]);

  useEffect(() => {
    if (!engine) return;
    const change = (apply: (draft: RouteDraft) => RouteDraft) => setRouteDraft((current) => (current ? apply(current) : current));
    const offs = [
      engine.on("routepoint", ({ index }) =>
        change((draft) => {
          // The first point pressed again closes a round walk; any other press selects the point.
          const closed = closeLoop(draft.edit, index);
          return closed ? { ...draft, edit: closed, selected: null } : { ...draft, selected: draft.selected === index ? null : index };
        }),
      ),
      engine.on("routemove", ({ index, position }) =>
        change((draft) => ({ ...draft, edit: movePoint(draft.edit, index, position), selected: index })),
      ),
      engine.on("routeinsert", ({ index, position }) =>
        change((draft) => ({ ...draft, edit: insertPoint(draft.edit, index, position), selected: index })),
      ),
    ];
    return () => {
      for (const off of offs) off();
    };
  }, [engine]);

  /** Saves the route, under `name` when one has just been given (it is not in the draft yet). */
  const saveDrawnRoute = (name?: string) => {
    const draft = routeDraft;
    if (!draft) return;
    saveRoute.mutate(
      { id: draft.trackId, name: (name ?? draft.name).trim(), color: draft.color, points: draft.edit.points },
      {
        onSuccess: ({ track, elevation }) => {
          stopDrawing();
          const heights =
            elevation === "terrain"
              ? " Its heights were read from the installed terrain."
              : elevation === "partial"
                ? " Heights were read where terrain is installed."
                : "";
          toast.success(
            draft.trackId ? `Saved the new shape of “${track.name}”.${heights}` : `“${track.name}” is saved to your routes.${heights}`,
          );
          input.current.openTrack(track, false);
        },
      },
    );
  };

  return {
    routeDraft,
    setRouteDraft,
    nameRequested,
    setNameRequested,
    nameShown,
    discarding,
    setDiscarding,
    lastDiscarding,
    startDrawing,
    stopDrawing,
    closeDrawing,
    addRoutePoint,
    addAtCentre,
    stepRoute,
    rename,
    saveDrawnRoute,
    latestDraft,
    saving: saveRoute.isPending,
    error: saveRoute.isError ? errorMessage(saveRoute.error) : undefined,
    naming,
    setNaming,
  };
}

export type Drawing = ReturnType<typeof useDraw>;
