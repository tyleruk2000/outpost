/**
 * Dragging a piece across a board with a mouse, a finger or a pen.
 *
 * A press that moves less than eight pixels is a tap, and the button's click deals with
 * it. Past that the piece is picked up, as a tap on it would pick it, and follows the
 * pointer; let go over a place it can go to, it is put down there, as a tap there would
 * put it. The click a browser sends after a drag is swallowed: it is not a tap.
 *
 * Each place is a button that carries its number in an attribute (`data-square`), and
 * holds its piece in an element the drag moves (`[data-piece]`). The game says which
 * place is picked, where the picked piece can go, and what picking and putting do
 * (`onPlace`, the same call a tap makes).
 */
import { type PointerEvent, useRef } from "react";

/** How far a press must move before it is a drag and not a shaky tap, in pixels. */
const DRAG_STARTS_AT = 8;

interface Drag {
  pointer: number;
  place: number;
  x: number;
  y: number;
  moving: boolean;
  element: HTMLElement | null;
}

export interface BoardDragOptions {
  /** The attribute a place's button carries its number in, e.g. `data-square`. */
  attribute: string;
  /** Finds, inside a place's button, the element that is its piece, e.g. `[data-piece]`. */
  piece: string;
  /** The place whose piece is picked now. */
  picked: number | null;
  /** Places the picked piece can go to. */
  targets: ReadonlySet<number>;
  /** A tap on a place: picks its piece, or puts the picked piece there. */
  onPlace: (place: number) => void;
}

export interface BoardDrag {
  /** For the button of a place; `canDrag` says whether its piece may be dragged now. */
  cell: (
    place: number,
    canDrag: boolean,
  ) => {
    onClick: () => void;
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
    onPointerUp: (event: PointerEvent<HTMLButtonElement>) => void;
    onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => void;
  };
}

export function useBoardDrag({ attribute, piece, picked, targets, onPlace }: BoardDragOptions): BoardDrag {
  const drag = useRef<Drag | null>(null);
  const swallowClick = useRef(false);

  const end = (event: PointerEvent<HTMLButtonElement>, drop: boolean) => {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    drag.current = null;
    if (current.element) {
      current.element.style.transform = "";
      current.element.style.zIndex = "";
    }
    if (!current.moving) return;
    // The click that follows a drag is not a tap.
    swallowClick.current = true;
    setTimeout(() => (swallowClick.current = false), 0);
    if (!drop) return;
    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(`[${attribute}]`);
    const to = under ? Number(under.getAttribute(attribute)) : null;
    if (to !== null && targets.has(to)) onPlace(to);
  };

  return {
    cell: (place, canDrag) => ({
      onClick() {
        if (swallowClick.current) return;
        onPlace(place);
      },
      onPointerDown(event) {
        if (!canDrag || event.button !== 0) return;
        drag.current = {
          pointer: event.pointerId,
          place,
          x: event.clientX,
          y: event.clientY,
          moving: false,
          element: event.currentTarget.querySelector<HTMLElement>(piece),
        };
      },
      onPointerMove(event) {
        const current = drag.current;
        if (!current || current.pointer !== event.pointerId) return;
        const dx = event.clientX - current.x;
        const dy = event.clientY - current.y;
        if (!current.moving) {
          if (Math.hypot(dx, dy) < DRAG_STARTS_AT) return;
          current.moving = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          // Picking the piece up picks it, as a tap would.
          if (picked !== current.place) onPlace(current.place);
        }
        if (current.element) {
          current.element.style.transform = `translate(${dx}px, ${dy}px)`;
          current.element.style.zIndex = "30";
        }
      },
      onPointerUp: (event) => end(event, true),
      onPointerCancel: (event) => end(event, false),
    }),
  };
}
