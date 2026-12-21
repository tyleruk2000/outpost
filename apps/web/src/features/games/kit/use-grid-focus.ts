/**
 * A board as one tab stop: only the place that has the focus can be tabbed to, the arrow
 * keys (and Home and End) move the focus to another place, and Escape calls a move off.
 * Each game says where a key leads from a place (`next`); the rest is the same for all.
 */
import { type KeyboardEvent, useRef, useState } from "react";

export interface GridFocus {
  /** For the element with `role="grid"`. */
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  /** For the button of a place. */
  cell: (place: number) => {
    ref: (element: HTMLButtonElement | null) => void;
    tabIndex: 0 | -1;
    onFocus: () => void;
  };
}

export function useGridFocus(
  first: number | (() => number),
  next: (from: number, key: string) => number | null,
  onCancel: () => void,
): GridFocus {
  const [focus, setFocus] = useState<number>(first);
  const buttons = useRef(new Map<number, HTMLButtonElement>());

  return {
    onKeyDown(event) {
      if (event.key === "Escape") {
        onCancel();
        return;
      }
      const to = next(focus, event.key);
      if (to === null) return;
      event.preventDefault();
      setFocus(to);
      buttons.current.get(to)?.focus();
    },
    cell: (place) => ({
      ref(element) {
        if (element) buttons.current.set(place, element);
        else buttons.current.delete(place);
      },
      tabIndex: place === focus ? 0 : -1,
      onFocus: () => setFocus(place),
    }),
  };
}
