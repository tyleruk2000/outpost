/**
 * Whether a message came from the archive page in the reader's own frame. The frame is
 * sandboxed without allow-same-origin, so the page in it has no origin of its own and every
 * message it sends says "null"; anything with an origin, or from another window, is not it.
 */
export function isFromFrame(event: Pick<MessageEvent, "source" | "origin">, frame: HTMLIFrameElement | null | undefined): boolean {
  const own = frame?.contentWindow;
  return Boolean(own) && event.source === own && event.origin === "null";
}
