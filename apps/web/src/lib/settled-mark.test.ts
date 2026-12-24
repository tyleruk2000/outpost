/** `data-settled` on what moves by CSS (TM-9): false while its own transition runs, true once it ends or none runs. */
import { describe, expect, it } from "vitest";
import { markSettled } from "./settled-mark";

/** A running transition that ends, or is cancelled, when told. */
function transition() {
  let end!: () => void;
  let cancel!: () => void;
  const finished = new Promise<void>((resolve, reject) => {
    end = resolve;
    cancel = () => reject(new DOMException("cancelled", "AbortError"));
  });
  const one = { playState: "running", effect: { getComputedTiming: () => ({ endTime: 200 }) }, finished };
  return { one: one as unknown as Animation, end, cancel };
}

function elementWith(animations: () => Animation[]): HTMLElement {
  const element = document.createElement("section");
  element.getAnimations = animations;
  return element;
}

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("marking what moves by CSS as settled", () => {
  it("is settled at once when nothing runs on it: reduced motion, or a change that moved nothing", () => {
    const element = elementWith(() => []);
    markSettled(element);
    expect(element.dataset.settled).toBe("true");
  });

  it("is settled at once where the browser has no animations to ask about", () => {
    const element = document.createElement("section");
    Object.defineProperty(element, "getAnimations", { value: undefined });
    markSettled(element);
    expect(element.dataset.settled).toBe("true");
  });

  it("is not settled while its slide runs, and settled once it has ended", async () => {
    const slide = transition();
    let running = [slide.one];
    const element = elementWith(() => running);
    markSettled(element);
    expect(element.dataset.settled).toBe("false");
    running = [];
    slide.end();
    await turn();
    expect(element.dataset.settled).toBe("true");
  });

  it("counts a cancelled slide as over, but waits for one that took its place", async () => {
    const first = transition();
    const second = transition();
    let running = [first.one];
    const element = elementWith(() => running);
    markSettled(element);
    running = [second.one];
    first.cancel();
    await turn();
    expect(element.dataset.settled).toBe("false");
    running = [];
    second.end();
    await turn();
    expect(element.dataset.settled).toBe("true");
  });

  it("leaves out what never ends (a spinner) and what is not running", () => {
    const spinner = { playState: "running", effect: { getComputedTiming: () => ({ endTime: Number.POSITIVE_INFINITY }) } };
    const paused = { playState: "paused", effect: { getComputedTiming: () => ({ endTime: 200 }) } };
    const element = elementWith(() => [spinner, paused] as unknown as Animation[]);
    markSettled(element);
    expect(element.dataset.settled).toBe("true");
  });

  it("writes nothing once stopped: a newer marking has the say", async () => {
    const slide = transition();
    let running = [slide.one];
    const element = elementWith(() => running);
    const stop = markSettled(element);
    stop();
    running = [];
    slide.end();
    await turn();
    expect(element.dataset.settled).toBe("false");
  });
});
