import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/misc";
import { DesktopPanel, detentHeight, keyboardFit, MobileSheet, nearestDetent, PEEK_HEIGHT, typingHeight } from "./side-panel";

describe("the sheet with a phone's keyboard up", () => {
  // The map area of an iPhone at 390 by 664: under the 52 px bar, over the 64 px bar of screens.
  const area = { top: 52, bottom: 600 };

  it("measures how much of the map area the keyboard covers, and what is left to see", () => {
    expect(keyboardFit(area, null)).toEqual({ inset: 0, height: 548 });
    expect(keyboardFit(area, { offsetTop: 0, height: 664 })).toEqual({ inset: 0, height: 548 });
    // The keyboard 300 px tall: the foot of the area under it, 312 px of the area left.
    expect(keyboardFit(area, { offsetTop: 0, height: 364 })).toEqual({ inset: 236, height: 312 });
    // Safari panned the page up by 40 px to show the field: the top of the area is out of sight too.
    expect(keyboardFit(area, { offsetTop: 40, height: 364 })).toEqual({ inset: 196, height: 352 });
    // A pixel of rounding is not a keyboard.
    expect(keyboardFit(area, { offsetTop: 0, height: 599.4 })).toEqual({ inset: 0, height: 548 });
  });

  it("takes all the room left while a field in it is typed in, and keeps its height otherwise", () => {
    expect(typingHeight("half", null)).toBeNull();
    // Little room: all of it, the search box over the map too.
    expect(typingHeight("half", { inset: 236, height: 312 })).toBe(312);
    expect(typingHeight("full", { inset: 0, height: 248 })).toBe(248);
    // Room enough: full height above the keyboard, the search box still showing.
    expect(typingHeight("half", { inset: 300, height: 600 })).toBe(532);
    // No keyboard and room enough (a tablet's keyboard, say): as it was.
    expect(typingHeight("half", { inset: 0, height: 600 })).toBeNull();
    // Lowered stays lowered.
    expect(typingHeight("peek", { inset: 236, height: 312 })).toBeNull();
  });
});

describe("the heights the sheet rests at", () => {
  it("are the handle and the tab row, half the map, and all but the search box", () => {
    expect(detentHeight("peek", 600)).toBe(PEEK_HEIGHT);
    expect(detentHeight("half", 600)).toBe(300);
    expect(detentHeight("full", 600)).toBe(532);
  });

  it("never go below what the tab row needs, when larger text makes it taller than usual", () => {
    // Two lines of names at a large text size.
    expect(detentHeight("peek", 460, 215)).toBe(215);
    expect(detentHeight("half", 460, 215)).toBe(230);
    expect(detentHeight("half", 400, 215)).toBe(215);
    expect(nearestDetent(220, 460, 215)).toBe("peek");
    expect(nearestDetent(380, 460, 215)).toBe("full");
  });
});

/** Whether an element is inside one made inert (jsdom keeps `inert` as a property, not always as an attribute). */
const outOfReach = (element: HTMLElement | null): boolean => (element ? element.inert || outOfReach(element.parentElement) : false);

describe("the lowered sheet on a phone", () => {
  it("shows its first line, the handle with Nearest and Directions, and puts all below it out of reach", () => {
    const { rerender } = render(
      <div>
        <MobileSheet detent="peek" onDetentChange={() => {}} action={<button type="button">Directions</button>}>
          <button type="button">Places</button>
        </MobileSheet>
      </div>,
    );
    expect(screen.getByRole("button", { name: "Directions" }).closest("[data-sheet-peek]")).not.toBeNull();
    expect(outOfReach(screen.getByText("Places"))).toBe(true);
    rerender(
      <div>
        <MobileSheet detent="half" onDetentChange={() => {}} action={<button type="button">Directions</button>}>
          <button type="button">Places</button>
        </MobileSheet>
      </div>,
    );
    expect(outOfReach(screen.getByText("Places"))).toBe(false);
  });
});

describe("the sheet settled", () => {
  afterEach(() => {
    delete (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations;
  });

  /** Every element reports one running slide until `end` is called; `finished` settles then. */
  function slides() {
    let end!: () => void;
    let running = true;
    const finished = new Promise<void>((resolve) => {
      end = () => {
        running = false;
        resolve();
      };
    });
    const slide = { playState: "running", effect: { getComputedTiming: () => ({ endTime: 200 }) }, finished };
    Object.defineProperty(HTMLElement.prototype, "getAnimations", {
      configurable: true,
      value: () => (running ? [slide] : []),
    });
    return { end: () => end() };
  }

  const sheetAt = (detent: "peek" | "half") => (
    <div>
      <MobileSheet detent={detent} onDetentChange={() => {}}>
        <button type="button">Places</button>
      </MobileSheet>
    </div>
  );

  it("is settled at once when nothing slides (reduced motion)", () => {
    const { rerender } = render(sheetAt("peek"));
    rerender(sheetAt("half"));
    expect(screen.getByRole("region", { name: "Maps list" })).toHaveAttribute("data-settled", "true");
  });

  it("is not settled while it slides to a new height, and settled once the slide has ended", async () => {
    const { rerender } = render(sheetAt("peek"));
    const { end } = slides();
    rerender(sheetAt("half"));
    const sheet = screen.getByRole("region", { name: "Maps list" });
    expect(sheet).toHaveAttribute("data-settled", "false");
    end();
    await vi.waitFor(() => expect(sheet).toHaveAttribute("data-settled", "true"));
  });

  it("is not settled while its handle is dragged", () => {
    render(sheetAt("half"));
    const sheet = screen.getByRole("region", { name: "Maps list" });
    expect(sheet).toHaveAttribute("data-settled", "true");
    const handle = screen.getByRole("button", { name: /^Panel height/ });
    handle.setPointerCapture = () => {};
    fireEvent.pointerDown(handle, { clientY: 400, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 300, pointerId: 1 });
    expect(sheet).toHaveAttribute("data-settled", "false");
  });
});

describe("the panel beside the map", () => {
  it("is named, has the screen's title, a way to the offline maps and a way to hide it, and holds no tab row", async () => {
    const onCollapse = vi.fn();
    render(
      <MemoryRouter>
        <TooltipProvider>
          <DesktopPanel onCollapse={onCollapse}>
            <h2>Directions</h2>
          </DesktopPanel>
        </TooltipProvider>
      </MemoryRouter>,
    );
    const panel = screen.getByRole("complementary", { name: "Directions, places and routes" });
    expect(screen.getByRole("heading", { level: 1, name: "Maps" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Offline maps" })).toHaveAttribute("href", "/maps/data");
    expect(panel.querySelector('[role="tablist"]')).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Hide this panel" }));
    expect(onCollapse).toHaveBeenCalled();
  });
});
