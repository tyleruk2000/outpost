/**
 * How the map answers what is in hand on the Maps screen: whether saved places can be picked up, the cursor, the room
 * the camera keeps clear of what lies over the map (use-map-padding.ts), a route of Directions fitted again and a place
 * being saved slid into view when a task's sheet changes height, and the hint of Add a place put away. Called where
 * these effects stood, in their order; what is in hand is the screen's state, handed in.
 */
import { useEffect } from "react";
import { toast } from "sonner";
import type { Directions } from "./directions/use-directions";
import { directionsBounds } from "./directions/words";
import type { HandState } from "./state/hand";
import type { SheetState } from "./state/sheet";
import { type PaddingInput, useMapPadding } from "./use-map-padding";
import { ADD_PLACE_HINT } from "./use-tool-switch";

export function useMapInHand({
  placesMovable,
  area,
  isDesktop,
  side,
  clear,
  inTask,
  phoneDirections,
  directions,
  sheet,
  hand,
}: Pick<PaddingInput, "area" | "isDesktop" | "side" | "clear" | "inTask"> & {
  /** Places can be picked up only while nothing else is in hand. */
  placesMovable: boolean;
  /** Directions is the task in hand on a phone. */
  phoneDirections: boolean;
  directions: Pick<Directions, "view" | "step" | "result">;
  /** The engine, and what the room kept clear is measured from. */
  sheet: Pick<SheetState, "engine" | "compact" | "detent" | "peekHeight" | "taskHeight">;
  /** The tool, and a position to bring into the clear part of the map once the sheet has moved: a place being saved. */
  hand: Pick<HandState, "tool" | "reveal" | "setReveal">;
}) {
  const { engine, compact, detent, peekHeight, taskHeight } = sheet;
  const { tool, reveal, setReveal } = hand;
  useEffect(() => {
    engine?.setPlacesMovable(placesMovable);
  }, [engine, placesMovable]);

  useEffect(() => {
    engine?.setCursor(tool === "browse" || tool === "print" ? "" : "crosshair");
  }, [engine, tool]);

  // "Fit" and "fly" should land in the part of the map that is not under the chrome (use-map-padding.ts).
  const printing = tool === "print";
  const dockRoom = useMapPadding({ engine, area, isDesktop, compact, side, detent, peekHeight, clear, printing, inTask, taskHeight });

  // The route of Directions is fitted again into what is left when the sheet under it changes height (the answer
  // comes, the steps are put away), so that it is never under the sheet.
  const directionsRoute = phoneDirections && directions.view === "route" && directions.step === null ? directions.result : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the sheet's height changes, not on every new route (use-directions fits those)
  useEffect(() => {
    if (engine && directionsRoute) engine.fitBounds(directionsBounds(directionsRoute));
  }, [engine, taskHeight]);

  // A place being saved is slid into the clear map if it is where the sheet, the readout or a card would hide it.
  // During a task its sheet changes as the place is placed (the low sheet of choosing gives way to the form): the map is
  // asked once that sheet has its height, so that it is measured against the sheet that will be there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again whenever the task's sheet changes height
  useEffect(() => {
    if (!engine || !reveal) return;
    const timer = window.setTimeout(
      () => {
        setReveal(null);
        if (!engine.isInView(reveal)) engine.panTo(reveal);
      },
      inTask ? 250 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [engine, reveal, taskHeight]);

  // The hint to tap the map goes as soon as the map has been tapped (or the tool put down): it lay over the form.
  useEffect(() => {
    if (tool !== "add-place") toast.dismiss(ADD_PLACE_HINT);
  }, [tool]);

  return dockRoom;
}
