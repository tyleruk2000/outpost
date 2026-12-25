/**
 * Lettering for the kept map that the phone does not hold. A kept area keeps the ranges of
 * the map's fonts its own tiles name; a saved place, a route or an area named in another
 * script (Greek, Cyrillic, arrows, a warning sign) needs a range that was not kept. The map
 * waits for every range a label needs before it draws the layer, so a range asked of a server
 * that never answers held back every saved place and every area name, and the map never
 * settled.
 *
 * So such a range is asked of the server for a stated time at most, and not at all while the
 * server is believed out of reach. Without an answer the map is given a range with no letters
 * in it (an empty message, which the map reads as such): the label is drawn with the letters
 * that are held, and the pin under it is drawn whatever its name.
 */
import { NETWORK_TIMEOUT_MS } from "./rules";

export const isLetteringPath = (pathname: string) => pathname.startsWith("/map-assets/fonts/") && pathname.endsWith(".pbf");

/** A range of lettering with no letters in it. */
const noLetters = () => new Response(new Uint8Array(0), { status: 200, headers: { "Content-Type": "application/x-protobuf" } });

/**
 * The server's copy of a range of lettering the phone does not hold, or a range with no letters when the
 * server is believed out of reach, does not answer within `NETWORK_TIMEOUT_MS`, refuses, or fails.
 * `ask` is the worker's own question to the server (it notes a failure, and gives up when the page does).
 */
export async function letteringFor(
  request: Request,
  ask: (request: Request) => Promise<Response>,
  believedDown: boolean,
): Promise<Response> {
  if (believedDown) return noLetters();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS);
  });
  try {
    const answer = await Promise.race([ask(request), waited]);
    return answer?.ok ? answer : noLetters();
  } catch {
    return noLetters();
  } finally {
    clearTimeout(timer);
  }
}
