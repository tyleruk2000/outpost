/**
 * Taking up and putting down the map's tools: one tool at a time, a route being drawn asked about before it is put down
 * for another, a place moved with the cross asked about first. Directions with one end set starts here too, because it
 * puts the drawing tool down the same way. Which tool is in hand is the screen's state, handed in; nothing here has
 * an effect of its own.
 */
import { useCallback } from "react";
import { toast } from "sonner";
import type { LatLon } from "@/lib/map/geo";
import type { useBrowse } from "./browse/use-browse";
import type { Directions } from "./directions/use-directions";
import type { useDraw } from "./draw/use-draw";
import { pressWord } from "./lib/press";
import type { Tool } from "./map-chrome";
import type { RoutePointChoice } from "./road-route/words";
import type { AskState } from "./state/asks";
import type { HandState } from "./state/hand";
import type { SheetState } from "./state/sheet";

/** The toast that asks for a press on the map while saving a place. */
export const ADD_PLACE_HINT = "add-place-hint";

type Drawing = ReturnType<typeof useDraw>;

export function useToolSwitch({
  isDesktop,
  leave,
  browse,
  directions,
  startDrawing,
  closeDrawing,
  hereNow,
  sheet,
  hand,
  asks,
}: {
  isDesktop: boolean;
  /** The one gate for ending the place in hand from outside it (place/use-place-task.ts). */
  leave: (then: () => void) => unknown;
  browse: Pick<ReturnType<typeof useBrowse>, "setDrawingArea">;
  directions: Pick<Directions, "start">;
  startDrawing: Drawing["startDrawing"];
  closeDrawing: Drawing["closeDrawing"];
  /** Where the device is, while it is being followed. */
  hereNow: () => LatLon | null;
  sheet: Pick<SheetState, "setPanel" | "setDetent">;
  /**
   * The tool, and what taking one up puts down: a saved place being moved (asking first, if it was moved with the
   * cross), a found point, line of sight's start.
   */
  hand: Pick<HandState, "tool" | "setTool" | "moving" | "setMoving" | "setSightStart" | "setPin">;
  /** And the map's menu. */
  asks: Pick<AskState, "setContextMenu">;
}) {
  const { setPanel, setDetent } = sheet;
  const { tool, setTool, moving, setMoving, setSightStart, setPin } = hand;
  const { setContextMenu } = asks;
  const leaveTool = useCallback(() => {
    setTool("browse");
    setSightStart(null);
  }, [setTool, setSightStart]);

  const takeUpTool = (next: Tool) => {
    if (next === "browse") return leaveTool();
    if (next === "draw") return startDrawing();
    const go = () => {
      setMoving(null);
      setTool(next);
      // One box on the map at a time (the page's, a region's); on a phone the sheet is put down, off the map to be pressed.
      if (next === "print") browse.setDrawingArea(false);
      setDetent("peek");
      // On a phone the hint is a card in the sheet's place (below); a message there lay over the sheet's tabs.
      if (next === "add-place" && isDesktop) toast(`${pressWord()} the map where the place is.`, { id: ADD_PLACE_HINT });
    };
    // A place moved with the cross and not saved is asked about first (a link to print, say, while it is moved).
    return moving ? leave(go) : go();
  };
  /** Directions with one end set: from the menu at a point, a found place's card, Nearest. A wide panel is opened for it. */
  const startRoadRoute = (role: "from" | "to", point: RoutePointChoice) => {
    setContextMenu(null);
    setPin(null);
    const begin = () => {
      if (isDesktop) setPanel((current) => ({ ...current, open: true }));
      directions.start({ ...(role === "from" ? { from: point } : { to: point }), here: hereNow() });
    };
    // A route being drawn with points not saved is asked about first; Directions starts only once it is put down.
    if (tool === "draw") closeDrawing(begin);
    else begin();
  };

  const changeTool = (next: Tool) => {
    setContextMenu(null);
    // Putting the drawing tool down for another one must not lose points without asking.
    if (tool === "draw") closeDrawing(next === "browse" || next === "draw" ? undefined : () => takeUpTool(next));
    else takeUpTool(next);
  };

  return { leaveTool, takeUpTool, startRoadRoute, changeTool };
}
