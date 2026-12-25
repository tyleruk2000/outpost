/**
 * A reply's text, up to a limit. Outpost trusts the model server it was pointed at, but an
 * address can be wrong, and whatever is there should not be able to fill memory. Used for
 * answers, Chat and search by meaning alike. Stops reading, and closes the connection, once
 * `most` bytes have come; what came is returned, so a caller that needs the whole reply
 * compares its length with the limit.
 */
export async function readLimited(response: Response, most: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let read = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      read += value.byteLength;
      text += decoder.decode(value, { stream: true });
      if (read >= most) break;
    }
  } catch {
    // Whatever arrived before the connection failed is all there is.
  } finally {
    reader.cancel().catch(() => {});
  }
  return text;
}
