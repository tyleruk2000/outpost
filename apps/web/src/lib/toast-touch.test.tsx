import { act, fireEvent, render, screen } from "@testing-library/react";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { letGoOfToastsAfterTouch } from "./toast-touch";

/** A message as the app shows it: six seconds, in a list of the library's own. */
function show(words: string): HTMLElement {
  act(() => void toast(words));
  // The library adds it on its next turn, and measures it on the one after.
  act(() => void vi.advanceTimersByTime(100));
  return screen.getByText(words).closest<HTMLElement>("[data-sonner-toast]")!;
}

/** What a browser sends for a tap on a touch screen: the pointer down and up, then the mouse's events for it, and no "out". */
function tap(target: HTMLElement) {
  fireEvent.pointerDown(target, { pointerType: "touch", pointerId: 7 });
  fireEvent.pointerUp(target, { pointerType: "touch", pointerId: 7 });
  fireEvent.mouseOver(target);
  fireEvent.mouseMove(target);
  fireEvent.mouseDown(target);
  fireEvent.mouseUp(target);
  fireEvent.click(target);
}

/**
 * Time passing. In steps of 100 ms, each one its own turn of the page: React takes in what happened in a step when the
 * step ends, so in one long step the message's clock would start only at the end of it.
 */
const pass = (ms: number) => {
  for (let passed = 0; passed < ms; passed += 100) act(() => void vi.advanceTimersByTime(100));
};

describe("a message touched by a finger", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // jsdom has no pointer capture, which the library takes on a press.
    Element.prototype.setPointerCapture ??= () => {};
  });
  afterEach(() => {
    act(() => void toast.dismiss());
    act(() => void vi.advanceTimersByTime(1000));
    vi.useRealTimers();
  });

  it("is held for ever by the library alone: a tap is a mouse that came and never left", () => {
    render(<Toaster duration={6000} />);
    tap(show("Saved to your routes."));
    pass(60_000);
    // If this fails the library lets go by itself now, and lib/toast-touch.ts can go.
    expect(screen.getByText("Saved to your routes.")).toBeInTheDocument();
  });

  it("is held for ever by the library alone after a touch that was cancelled: a pointer that went down and never came up", () => {
    render(<Toaster duration={6000} />);
    const message = show("Saved to your routes.");
    fireEvent.pointerDown(message, { pointerType: "touch", pointerId: 7 });
    fireEvent.pointerCancel(message, { pointerType: "touch", pointerId: 7 });
    pass(60_000);
    expect(screen.getByText("Saved to your routes.")).toBeInTheDocument();
  });

  it("goes six seconds after the finger has, and no sooner", () => {
    const stop = letGoOfToastsAfterTouch();
    try {
      render(<Toaster duration={6000} />);
      tap(show("Saved to your routes."));
      pass(5000);
      expect(screen.getByText("Saved to your routes.")).toBeInTheDocument();
      pass(2000);
      expect(screen.queryByText("Saved to your routes.")).toBeNull();
    } finally {
      stop();
    }
  });

  it("goes after a touch that was cancelled, which the library never hears the end of", () => {
    const stop = letGoOfToastsAfterTouch();
    try {
      render(<Toaster duration={6000} />);
      const message = show("Saved to your routes.");
      fireEvent.pointerDown(message, { pointerType: "touch", pointerId: 7 });
      fireEvent.pointerCancel(message, { pointerType: "touch", pointerId: 7 });
      pass(7000);
      expect(screen.queryByText("Saved to your routes.")).toBeNull();
    } finally {
      stop();
    }
  });

  it("is still held while a mouse rests on it, and let go when the mouse leaves", () => {
    const stop = letGoOfToastsAfterTouch();
    try {
      render(<Toaster duration={6000} />);
      const message = show("Saved to your routes.");
      fireEvent.mouseOver(message);
      fireEvent.mouseMove(message);
      pass(20_000);
      expect(screen.getByText("Saved to your routes.")).toBeInTheDocument();
      fireEvent.mouseOut(message);
      pass(7000);
      expect(screen.queryByText("Saved to your routes.")).toBeNull();
    } finally {
      stop();
    }
  });

  it("is still held while the finger is down on it", () => {
    const stop = letGoOfToastsAfterTouch();
    try {
      render(<Toaster duration={6000} />);
      const message = show("Saved to your routes.");
      fireEvent.pointerDown(message, { pointerType: "touch", pointerId: 7 });
      pass(20_000);
      expect(screen.getByText("Saved to your routes.")).toBeInTheDocument();
      fireEvent.pointerUp(message, { pointerType: "touch", pointerId: 7 });
      pass(7000);
      expect(screen.queryByText("Saved to your routes.")).toBeNull();
    } finally {
      stop();
    }
  });
});
