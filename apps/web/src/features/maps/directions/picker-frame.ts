/**
 * How the picker of a route's point behaves as a dialog. Over the whole screen (a phone, an iPad) it is modal: Tab
 * goes round inside it and Escape anywhere in it puts it away. Over the panel on a wide screen it is a non-modal
 * dialog beside the map: Escape in it puts it away, and so does a press outside it, as a popover's does.
 */
import { type RefObject, useEffect, useRef } from "react";

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

export function usePickerFrame(layer: RefObject<HTMLElement | null>, open: boolean, modal: boolean, onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      const element = layer.current;
      if (!element || event.defaultPrevented) return;
      const inside = element.contains(document.activeElement);
      if (event.key === "Escape" && (inside || modal)) {
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== "Tab" || !modal) return;
      const stops = [...element.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((each) => !each.closest("[hidden]"));
      const first = stops[0];
      const last = stops.at(-1);
      if (!first || !last) return;
      if (!inside || (event.shiftKey && document.activeElement === first)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const onPointer = (event: PointerEvent) => {
      const element = layer.current;
      if (!modal && element && event.target instanceof Node && !element.contains(event.target)) close.current();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [layer, open, modal]);
}
