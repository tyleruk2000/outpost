import { describe, expect, it } from "vitest";
import { isFromFrame } from "./frame-message";

const frameWindow = {} as Window;
const frame = { contentWindow: frameWindow } as HTMLIFrameElement;
const event = (source: unknown, origin: string) => ({ source, origin }) as MessageEvent;

describe("messages from the reader's frame", () => {
  it("takes a message only from the frame the reader made, which has no origin of its own", () => {
    expect(isFromFrame(event(frameWindow, "null"), frame)).toBe(true);
  });

  it("ignores a message from any other window", () => {
    expect(isFromFrame(event({} as Window, "null"), frame)).toBe(false);
    expect(isFromFrame(event(null, "null"), frame)).toBe(false);
    expect(isFromFrame(event(frameWindow, "null"), null)).toBe(false);
  });

  it("ignores a message from a page with an origin, which the sandboxed archive page never has", () => {
    expect(isFromFrame(event(frameWindow, "http://example.org"), frame)).toBe(false);
    expect(isFromFrame(event(frameWindow, window.location.origin), frame)).toBe(false);
  });
});
