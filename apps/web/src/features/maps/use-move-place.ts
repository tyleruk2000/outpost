/**
 * Moving a saved place on the map without opening it: taking it up (a press held on it, the map's menu, the list),
 * saving where it was put, with an Undo, and putting it down again. Which place is in hand, and where its pin is now,
 * is the screen's state (`moving`), as other tasks put it down too; the pin itself is drawn with the other overlays.
 */
import { haversineMeters, type MarkerDto } from "@outpost/shared";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { formatDistance } from "@/lib/map/geo";
import type { useSaveMarker } from "./data";
import type { MapEngine } from "./map/engine";
import { draftOf, type PlaceDraft } from "./panels/places";
import type { Detent } from "./side-panel";

/** A saved place being moved on the map without being opened: where its pin is now. Nothing is kept until it is saved. */
export interface PlaceMove {
  id: string;
  lat: number;
  lon: number;
}

export function useMovePlace({
  engine,
  isDesktop,
  leave,
  moving,
  setMoving,
  movingMarker,
  markers,
  saveMarker,
  setContextMenu,
  setPin,
  setDraft,
  setDetent,
}: {
  engine: MapEngine | null;
  isDesktop: boolean;
  /** The one gate for ending the place in hand from outside it (place/use-place-task.ts). */
  leave: (then: () => void) => unknown;
  moving: PlaceMove | null;
  setMoving: Dispatch<SetStateAction<PlaceMove | null>>;
  /** The saved place that is being moved, as it is kept. */
  movingMarker: MarkerDto | undefined;
  markers: MarkerDto[] | undefined;
  saveMarker: ReturnType<typeof useSaveMarker>;
  /** What taking a place up puts down: the map's menu, a found point, a place's form. */
  setContextMenu: (menu: null) => void;
  setPin: (pin: null) => void;
  setDraft: (draft: PlaceDraft | null) => void;
  setDetent: (detent: Detent) => void;
}) {
  /** What had the keyboard when a move began from the list, to give it back when the move ends. */
  const moveReturnFocus = useRef<HTMLElement | null>(null);

  /**
   * Turns a saved place into a pin that can be dragged or stepped with the arrow keys.
   * It starts from a press held on the place, from the map's menu, or from the list.
   */
  const startMove = useCallback(
    (marker: MarkerDto, from: "map" | "list") =>
      leave(() => {
        moveReturnFocus.current = from === "list" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setContextMenu(null);
        setPin(null);
        setDraft(null);
        setMoving({ id: marker.id, lat: marker.lat, lon: marker.lon });
        if (from === "list") {
          // The list may be covering the place, or the place may be somewhere else entirely.
          setDetent("peek");
          engine?.flyTo({ lat: marker.lat, lon: marker.lon });
        }
      }),
    [engine, leave, setContextMenu, setPin, setDraft, setMoving, setDetent],
  );

  const endMove = useCallback(() => {
    const pinHadKeyboard = document.activeElement?.classList.contains("outpost-pin") ?? false;
    const back = moveReturnFocus.current;
    moveReturnFocus.current = null;
    setMoving(null);
    // The pin is about to go; the keyboard goes back to where the move began, or to the map.
    if (back?.isConnected) back.focus();
    else if (pinHadKeyboard) engine?.focus();
  }, [engine, setMoving]);

  /**
   * Cancel the move (the close button, Escape). Nothing moved: put away at once. On a phone, moved with the cross: the
   * place's form opens with the move in it, not saved, where "Undo move" puts it back, so nothing done is lost unasked.
   */
  const cancelMove = () => {
    if (isDesktop || !moving || !movingMarker || haversineMeters(movingMarker.lat, movingMarker.lon, moving.lat, moving.lon) < 1)
      return endMove();
    setDraft({ ...draftOf(movingMarker), lat: moving.lat, lon: moving.lon });
    setMoving(null);
    toast(`The move of “${movingMarker.name}” is in its form, not saved. Undo move there puts it back.`);
  };
  const latestCancelMove = useRef(cancelMove);
  latestCancelMove.current = cancelMove;
  /** The cancel as it is now, for a listener that outlives the render it was made in (Escape). */
  const cancelMoveNow = useCallback(() => latestCancelMove.current(), []);

  const saveMove = () => {
    if (!moving || !movingMarker || saveMarker.isPending) return;
    const { id, name } = movingMarker;
    const from = { lat: movingMarker.lat, lon: movingMarker.lon };
    const meters = haversineMeters(from.lat, from.lon, moving.lat, moving.lon);
    if (meters < 1) return;
    // The same request that "Save changes" on an opened place makes, with only the position in it.
    saveMarker.mutate(
      { id, lat: moving.lat, lon: moving.lon },
      {
        onSuccess: () => {
          endMove();
          toast.success(`Moved “${name}” ${formatDistance(meters)}.`, {
            action: {
              label: "Undo",
              onClick: () => saveMarker.mutate({ id, ...from }, { onSuccess: () => toast.success(`“${name}” is back where it was.`) }),
            },
          });
        },
      },
    );
  };

  // The pin exists once the screen's effect that draws it has run; give it the keyboard so the arrow keys work at once.
  const movingId = moving?.id;
  const movingReady = Boolean(movingMarker);
  useEffect(() => {
    if (engine && movingId && movingReady) engine.focusPin();
  }, [engine, movingId, movingReady]);

  // A place deleted from somewhere else while it was being moved has nothing left to move; one being changed, or a route
  // being reshaped, is kept as a new one (task/removed-elsewhere.ts).
  useEffect(() => {
    if (moving && markers && !movingMarker) setMoving(null);
  }, [moving, markers, movingMarker, setMoving]);

  return { startMove, endMove, cancelMove, cancelMoveNow, saveMove };
}
