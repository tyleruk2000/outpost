/**
 * A message touched by a finger is let go when the finger is.
 *
 * The library that draws the messages (sonner) holds a message's six seconds while it is pointed at: from the mouse
 * coming over its list until the mouse leaves it, and from a pointer going down on it until that pointer comes up. A
 * finger gives it the first of each pair and may never give the second:
 *
 * - After a tap the browser sends the mouse's events for it (over, move, down, up, click) and no "out": on a touch
 *   screen nothing is pointing any more, but the page is not told so until the next tap somewhere else. A message
 *   tapped on its words was held for as long as nothing else was touched, and one lying over a button was held again
 *   by every press meant for the button (outpost-8q97).
 * - A touch the system takes over (a gesture from the edge of the screen, a second finger) ends in "cancel", not "up".
 *
 * So once a finger has left a message, the library is told what a mouse would have told it: the pointer is up, and it
 * has gone. A mouse resting on a message still holds it, as before.
 */

const TOASTER = "[data-sonner-toaster]";
/** How long after a touch the mouse's events are taken to be that touch's own, in ms: browsers send them at once, older ones after a wait for a second tap. */
const ECHO_MS = 1000;
/** How long after the last of those events the message is let go, in ms: they come as a run, and the last of them may hold it again. */
const SETTLE_MS = 50;

export function letGoOfToastsAfterTouch(root: Document = document): () => void {
  let touched = Number.NEGATIVE_INFINITY;
  let timer: number | undefined;
  /** A touch was cancelled and the library has not yet been told its pointer is up. */
  let owedUp = false;

  const inToaster = (event: Event) => event.target instanceof Element && event.target.closest(TOASTER) !== null;

  /** What a mouse leaving would say, to every list of messages: an "out" to nowhere, which is a leave for all it was over. */
  const letGo = () => {
    for (const list of root.querySelectorAll(TOASTER)) {
      if (owedUp) list.dispatchEvent(new Event("pointerup", { bubbles: true }));
      list.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: null }));
    }
    owedUp = false;
  };
  const settle = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(letGo, SETTLE_MS);
  };

  const onPointerEnd = (event: Event) => {
    // A mouse says when it leaves; only a finger or a pen that has been lifted is spoken for.
    if ((event as PointerEvent).pointerType === "mouse" || !inToaster(event)) return;
    touched = performance.now();
    // Cancelled, the library is never told the pointer came up: it is told so here, on the list and not on the message,
    // which would take it for the end of a swipe.
    if (event.type === "pointercancel") owedUp = true;
    settle();
  };
  const onMouse = (event: Event) => {
    if (performance.now() - touched > ECHO_MS || !inToaster(event)) return;
    settle();
  };

  root.addEventListener("pointerup", onPointerEnd, true);
  root.addEventListener("pointercancel", onPointerEnd, true);
  root.addEventListener("mouseover", onMouse, true);
  root.addEventListener("mousemove", onMouse, true);
  return () => {
    window.clearTimeout(timer);
    root.removeEventListener("pointerup", onPointerEnd, true);
    root.removeEventListener("pointercancel", onPointerEnd, true);
    root.removeEventListener("mouseover", onMouse, true);
    root.removeEventListener("mousemove", onMouse, true);
  };
}
