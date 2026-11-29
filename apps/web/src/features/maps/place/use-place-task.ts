/**
 * Saving a place and changing one, as a task on a phone: whether its position is being chosen
 * with the cross, whether its name is being typed in the bar, and whether the rest of its
 * details are open. The place itself (the draft, or a saved place being moved) is the Maps
 * screen's, shared with a wide screen's form; this holds what only the phone's task needs.
 *
 * Choosing with the cross: the place is where the cross is. The map is moved under it and, as it
 * comes to rest, the place is put at its centre. The map is first brought round so that the cross
 * is on the place as it stands.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { LatLon } from "../lib/geo";
import type { MapEngine } from "../map/engine";
import type { PlaceDraft } from "../panels/places";

type PlaceEngine = Pick<MapEngine, "getCenter" | "flyTo" | "on">;
type Moving = { id: string; lat: number; lon: number };

const rounded = (position: LatLon) => ({ lat: Number(position.lat.toFixed(6)), lon: Number(position.lon.toFixed(6)) });

export function usePlaceTask({
  engine,
  phone,
  draft,
  setDraft,
  moving,
  setMoving,
}: {
  engine: PlaceEngine | null;
  /** On a wide screen nothing here is used: the pin is dragged and the form is in the panel. */
  phone: boolean;
  draft: PlaceDraft | null;
  setDraft: (next: (current: PlaceDraft | null) => PlaceDraft | null) => void;
  /** A saved place being moved from its card or the map's menu: on a phone, always chosen with the cross. */
  moving: Moving | null;
  setMoving: (next: (current: Moving | null) => Moving | null) => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [more, setMore] = useState(false);
  /** Asking whether to throw away changes before the place is put away. */
  const [asking, setAsking] = useState(false);
  /** The place's form raised to the whole room (the sun times opened, or its handle pressed). */
  const [raised, setRaised] = useState(false);
  /** Where the place was when choosing began: "Keep it where it was" puts it back. */
  const before = useRef<LatLon | null>(null);

  // A place put away (saved, closed, deleted) leaves nothing half done for the next one.
  const open = draft !== null;
  useEffect(() => {
    if (open) return;
    setChoosing(false);
    setRenaming(false);
    setMore(false);
    setAsking(false);
    setRaised(false);
  }, [open]);

  // A phone widened to a wide screen and back does not find the question asked again by itself.
  useEffect(() => {
    if (!phone) setAsking(false);
  }, [phone]);

  /** Whether the place is where the cross is: while choosing its position, and while a saved place is moved. */
  const following = phone && ((open && choosing) || moving !== null);
  const input = useRef({ setDraft, setMoving, moving });
  input.current = { setDraft, setMoving, moving };
  useEffect(() => {
    if (!engine || !following) return;
    // Only a move the person made: a first fix flying the map to where they are, or a fit, does not move the place.
    return engine.on("personmoveend", () => {
      const at = rounded(engine.getCenter());
      if (input.current.moving) input.current.setMoving((current) => (current ? { ...current, ...at } : current));
      else input.current.setDraft((current) => (current ? { ...current, ...at } : current));
    });
  }, [engine, following]);

  // A saved place taken up to be moved: the map is brought round so that the cross is on it.
  const movingId = phone ? (moving?.id ?? null) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each place taken up
  useEffect(() => {
    if (movingId && moving && engine) engine.flyTo({ lat: moving.lat, lon: moving.lon });
  }, [movingId, engine]);

  const startChoosing = useCallback(() => {
    if (!draft) return;
    before.current = { lat: draft.lat, lon: draft.lon };
    setChoosing(true);
    engine?.flyTo({ lat: draft.lat, lon: draft.lon });
  }, [draft, engine]);

  return {
    asking,
    setAsking,
    raised,
    setRaised,
    /** the close button or Escape: put away at once with nothing changed, else asked first. */
    requestClose: useCallback((changed: boolean, close: () => void): "refused" | undefined => {
      if (!changed) {
        close();
        return undefined;
      }
      setAsking(true);
      return "refused";
    }, []),
    choosing,
    following,
    renaming,
    setRenaming,
    more,
    setMore,
    startChoosing,
    /** The place at the cross, now: what "Use this point" does without waiting for the map to come to rest. */
    take: useCallback(() => {
      if (engine) setDraft((current) => (current ? { ...current, ...rounded(engine.getCenter()) } : current));
      setChoosing(false);
    }, [engine, setDraft]),
    keep: useCallback(() => {
      const was = before.current;
      if (was) setDraft((current) => (current ? { ...current, ...was } : current));
      setChoosing(false);
    }, [setDraft]),
  };
}

export type PlaceTask = ReturnType<typeof usePlaceTask>;
