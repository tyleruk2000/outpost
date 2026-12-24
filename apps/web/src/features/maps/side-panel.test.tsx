import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/misc";
import {
  DesktopPanel,
  detentHeight,
  keyboardFit,
  MobileSheet,
  nearestDetent,
  PEEK_HEIGHT,
  releasedDetent,
  typingHeight,
} from "./side-panel";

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

describe("the handle of the lowered sheet (outpost-du3e)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("draws its bar on the handle itself, not on the middle of the sheet where Nearest is", () => {
    render(
      <div>
        <MobileSheet detent="peek" onDetentChange={() => {}} action={<button type="button">Nearest</button>}>
          <button type="button">Places</button>
        </MobileSheet>
      </div>,
    );
    const handle = screen.getByRole("button", { name: /^Panel height/ });
    const bar = handle.querySelector("span[aria-hidden]")!;
    // The bar is placed against the handle (its nearest positioned box), so it is centred on the handle's column.
    expect(handle.className).toMatch(/(^|\s)relative(\s|$)/);
    expect(bar.className).toContain("left-1/2");
  });

  it("goes one height on a quick flick, though the finger moved less than half the way", () => {
    // 110 px up in 120 ms from lowered, in a map area 760 px high: nearer lowered than half, but a flick.
    expect(releasedDetent("peek", PEEK_HEIGHT + 110, 760, PEEK_HEIGHT, 110 / 120)).toBe("half");
    expect(releasedDetent("half", 380 - 110, 760, PEEK_HEIGHT, -110 / 120)).toBe("peek");
    expect(releasedDetent("half", 380 + 60, 760, PEEK_HEIGHT, 1.2)).toBe("full");
    // At the top already: a flick up stays there.
    expect(releasedDetent("full", 692, 760, PEEK_HEIGHT, 1)).toBe("full");
    // A slow drag: the nearest height, as before.
    expect(releasedDetent("peek", PEEK_HEIGHT + 110, 760, PEEK_HEIGHT, 0.1)).toBe("peek");
    expect(releasedDetent("peek", 330, 760, PEEK_HEIGHT, 0.1)).toBe("half");
  });

  it("is raised by a quick flick of its handle", () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const onDetentChange = vi.fn();
    render(
      <div>
        <MobileSheet detent="peek" onDetentChange={onDetentChange}>
          <button type="button">Places</button>
        </MobileSheet>
      </div>,
    );
    const handle = screen.getByRole("button", { name: /^Panel height/ });
    handle.setPointerCapture = () => {};
    fireEvent.pointerDown(handle, { clientY: 500, pointerId: 1 });
    for (const [at, y] of [
      [40, 480],
      [80, 450],
      [120, 410],
    ] as const) {
      now = at;
      fireEvent.pointerMove(handle, { clientY: y, pointerId: 1 });
    }
    // 90 px up in 120 ms: in this 600 px area, nearer lowered (82 px) than half (300 px).
    fireEvent.pointerUp(handle, { clientY: 410, pointerId: 1 });
    expect(onDetentChange).toHaveBeenCalledWith("half");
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
