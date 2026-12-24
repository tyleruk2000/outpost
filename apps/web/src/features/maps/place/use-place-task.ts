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
import { haversineMeters, type MarkerDto } from "@outpost/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LatLon } from "@/lib/map/geo";
import type { CloseResult } from "../back/back-stack";
import type { MapEngine } from "../map/engine";
import { isDraftChanged, type PlaceDraft } from "../panels/places";

type PlaceEngine = Pick<MapEngine, "getCenter" | "flyTo" | "on"> & Partial<Pick<MapEngine, "settledCenter">>;
type Moving = { id: string; lat: number; lon: number };

/**
 * A saved place moved with the cross on a phone (1 m or more from where it is saved) and not saved: a change, asked about
 * before anything drops it. A wide screen's pin is not: it is moved by dragging, not with the cross.
 */
export function isMoveUnsaved(phone: boolean, moving: Moving | null | undefined, saved: MarkerDto | undefined): boolean {
  return Boolean(phone && moving && saved && haversineMeters(saved.lat, saved.lon, moving.lat, moving.lon) >= 1);
}

const rounded = (position: LatLon) => ({ lat: Number(position.lat.toFixed(6)), lon: Number(position.lon.toFixed(6)) });

export function usePlaceTask({
  engine,
  phone,
  draft,
  setDraft,
  moving,
  setMoving,
  saved,
}: {
  engine: PlaceEngine | null;
  /** On a wide screen nothing here is used: the pin is dragged and the form is in the panel. */
  phone: boolean;
  draft: PlaceDraft | null;
  setDraft: (next: (current: PlaceDraft | null) => PlaceDraft | null) => void;
  /** A saved place being moved from its card or the map's menu: on a phone, always chosen with the cross. */
  moving: Moving | null;
  setMoving: (next: (current: Moving | null) => Moving | null) => void;
  /** The place as it is saved, when a saved one is being changed or moved: what "changed" is measured against. */
  saved?: MarkerDto;
}) {
  const [choosing, setChoosing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [more, setMore] = useState(false);
  /**
   * Asking whether to throw away changes before the place is put away: `next` is what was being done when the question
   * came (the place's own close button, or something from outside the task: a link, a recording saved, a card opened).
   */
  const [asking, setAsking] = useState<{ next: () => void } | null>(null);
  /** Inside Discard's press: what it goes on to do passes every gate, the place being thrown away already. */
  const discarding = useRef(false);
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
    setAsking(null);
    setRaised(false);
  }, [open]);

  // A phone widened to a wide screen and back does not find the question asked again by itself.
  const wasPhone = useRef(phone);
  useEffect(() => {
    if (wasPhone.current !== phone) setAsking(null);
    wasPhone.current = phone;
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

  /** the close button or Escape: put away at once with nothing changed, else asked first. */
  const requestClose = useCallback((changed: boolean, close: () => void): CloseResult => {
    if (!changed || discarding.current) {
      close();
      return undefined;
    }
    setAsking({ next: close });
    return "refused";
  }, []);
  const latest = useRef({ draft, saved, moving, phone });
  latest.current = { draft, saved, moving, phone };

  return {
    asking: asking !== null,
    raised,
    setRaised,
    requestClose,
    /**
     * The one gate for whatever would end the place from outside its task (a link, quick search, a recording saved, a
     * card opened from a list, another thing taken up): with changes not saved it asks first (Keep editing / Discard),
     * and Discard throws the place away and goes on; with none it goes on at once. A saved place moved with the cross on
     * a phone and not saved is a change too: its own way out keeps the move in its form, so nothing else may drop it.
     */
    leave: useCallback(
      (then: () => void): CloseResult => {
        const { draft: now, saved: was, moving: move, phone: onPhone } = latest.current;
        return requestClose((now !== null && isDraftChanged(now, was)) || isMoveUnsaved(onPhone, move, was), then);
      },
      [requestClose],
    ),
    /** Keep editing: the question goes, and nothing else. */
    keepEditing: useCallback(() => setAsking(null), []),
    /** Discard: the place is thrown away, then what asked goes on. */
    discard: useCallback(() => {
      const then = asking?.next;
      setAsking(null);
      setDraft(() => null);
      setMoving(() => null);
      discarding.current = true;
      try {
        then?.();
      } finally {
        discarding.current = false;
      }
    }, [asking, setDraft, setMoving]),
    choosing,
    following,
    renaming,
    setRenaming,
    more,
    setMore,
    startChoosing,
    /** The place at the cross, now: what "Use this point" does without waiting for the map to come to rest. */
    take: useCallback(() => {
      const at = engine ? (engine.settledCenter?.() ?? engine.getCenter()) : null;
      if (at) setDraft((current) => (current ? { ...current, ...rounded(at) } : current));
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
