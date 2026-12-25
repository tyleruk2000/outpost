/**
 * Lettering the kept map does not hold (a place named in a script the kept area's names do not use).
 * The worker asked the server for it with no time limit: with the server's address never answering,
 * the map waited on it for ever and drew no saved places and no area names at all (outpost-pyb1).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { isLetteringPath, letteringFor } from "./lettering";

afterEach(() => vi.useRealTimers());

const request = new Request("https://outpost.home/map-assets/fonts/Noto%20Sans%20Regular/768-1023.pbf");

describe("lettering not kept on this device", () => {
  it("is a range of the map's fonts, and nothing else", () => {
    expect(isLetteringPath("/map-assets/fonts/Noto%20Sans%20Regular/768-1023.pbf")).toBe(true);
    expect(isLetteringPath("/map-assets/sprites/outpost.json")).toBe(false);
    expect(isLetteringPath("/api/maps/tiles/1/2/3.pbf")).toBe(false);
  });

  it("is not asked of a server believed out of reach: a range with no letters is given at once", async () => {
    const ask = vi.fn();
    const answer = await letteringFor(request, ask, true);
    expect(ask).not.toHaveBeenCalled();
    expect(answer.status).toBe(200);
    expect((await answer.arrayBuffer()).byteLength).toBe(0);
  });

  it("waits a stated time for a server that never answers, then gives a range with no letters, so the rest of the map is drawn", async () => {
    vi.useFakeTimers();
    const ask = vi.fn(() => new Promise<Response>(() => {}));
    let answer: Response | undefined;
    void letteringFor(request, ask, false).then((response) => {
      answer = response;
    });
    await vi.advanceTimersByTimeAsync(3_999);
    expect(answer).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer?.status).toBe(200);
    expect((await answer!.arrayBuffer()).byteLength).toBe(0);
  });

  it("passes on the server's answer when it has the range, and gives none for a refusal or a failure", async () => {
    const pbf = new Uint8Array([10, 2, 8, 1]);
    expect(new Uint8Array(await (await letteringFor(request, async () => new Response(pbf), false)).arrayBuffer())).toEqual(pbf);
    expect((await (await letteringFor(request, async () => new Response("no", { status: 404 }), false)).arrayBuffer()).byteLength).toBe(0);
    const failed = await letteringFor(
      request,
      async () => {
        throw new TypeError("Failed to fetch");
      },
      false,
    );
    expect(failed.status).toBe(200);
  });
});
