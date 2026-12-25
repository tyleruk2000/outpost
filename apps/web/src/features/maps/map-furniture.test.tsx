import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MapCard, type MapToolsInput, mapTools } from "./map-chrome";
import { clearMin, MapFurniture, readoutRoom } from "./map-furniture";

function input(overrides: Partial<MapToolsInput> = {}): MapToolsInput {
  return {
    tool: "browse",
    onToolChange: () => {},
    rotated: false,
    onResetNorth: () => {},
    locate: "off",
    onLocate: () => {},
    hillshade: true,
    onHillshadeChange: () => {},
    contours: false,
    contourReach: "drawn",
    onContoursChange: () => {},
    locatorGrid: false,
    onLocatorGridChange: () => {},
    switches: [{ id: "repeaters", label: "Repeaters", icon: null, on: false, set: () => {} }],
    disabled: false,
    ...overrides,
  };
}

describe("the list the map's controls are drawn from", () => {
  it("holds every tool once, in the order they give way from the end", () => {
    expect(mapTools(input()).map((tool) => tool.id)).toEqual([
      "locate",
      "measure",
      "draw",
      "add-place",
      "hillshade",
      "contours",
      "resection",
      "print",
      "locator-grid",
      "repeaters",
      "sight",
    ]);
  });

  it("leaves out what there is nothing for: no compass until the map is turned, no shading without terrain, no locating without a position", () => {
    const ids = mapTools(input({ locate: undefined, hillshade: undefined, switches: undefined })).map((tool) => tool.id);
    expect(ids).toEqual(["measure", "draw", "add-place", "contours", "resection", "print", "locator-grid", "sight"]);
    expect(mapTools(input({ rotated: true })).map((tool) => tool.id)[0]).toBe("north");
  });

  it("puts a tool down when the one in hand is pressed again", () => {
    const onToolChange = vi.fn();
    const tools = mapTools(input({ tool: "measure", onToolChange }));
    const measure = tools.find((tool) => tool.id === "measure")!;
    expect(measure.pressed).toBe(true);
    measure.onPress();
    expect(onToolChange).toHaveBeenCalledWith("browse");
    tools.find((tool) => tool.id === "print")!.onPress();
    expect(onToolChange).toHaveBeenLastCalledWith("print");
  });
});

describe("map styles, road numbers and magnetic north lines in the tools", () => {
  const styled = (overrides: Partial<MapToolsInput> = {}) =>
    input({
      mapStyle: "standard",
      onMapStyleChange: () => {},
      roadNumbers: false,
      onRoadNumbersChange: () => {},
      magneticLines: false,
      onMagneticLinesChange: () => {},
      ...overrides,
    });

  it("puts the style picker before printing, and the two new layers last, to give way first on a phone", () => {
    const ids = mapTools(styled()).map((tool) => tool.id);
    expect(ids.indexOf("map-style")).toBe(ids.indexOf("print") - 1);
    expect(ids.slice(-2)).toEqual(["road-numbers", "magnetic-lines"]);
    expect(mapTools(styled()).find((tool) => tool.id === "map-style")!.label).toBe("Map style: Standard");
  });
});

describe("a card over the map", () => {
  it("has a title and a close button that stay put while the rest scrolls", () => {
    render(
      <MapCard title="Measure" onClose={() => {}} closeLabel="Stop measuring">
        <p>Body</p>
      </MapCard>,
    );
    const title = screen.getByRole("heading", { name: "Measure" });
    // Above its place by the card's own padding, at every width: a card that scrolls measures the header from inside its padding.
    expect(title.parentElement).toHaveClass("sticky", "-top-3.5");
    // At every width: on a wide screen two cards at once ran up off the top of the map.
    expect(title.closest("section")).toHaveClass("outpost-map-card", "overflow-y-auto", "shrink");
    expect(screen.getByRole("button", { name: "Stop measuring" })).toBeInTheDocument();
  });

  it("can leave its title to whatever already says it: said to a screen reader, not written twice", () => {
    render(
      <MapCard title="Line of sight" titleHidden>
        <p>Click the map</p>
      </MapCard>,
    );
    expect(screen.getByRole("heading", { name: "Line of sight" })).toHaveClass("sr-only");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("where things sit over the map", () => {
  const parts = {
    search: <input aria-label="Search the map" />,
    tools: <button type="button">Tools</button>,
    cards: <section aria-label="A card" />,
    footer: <p>Credits</p>,
  };

  it("on a phone is one column in a fixed order, so that nothing can lie over anything else", () => {
    const { container } = render(<MapFurniture phone covered={false} {...parts} notice={<p>Part of the map could not be loaded.</p>} />);
    const column = container.querySelector(".outpost-furniture")!;
    expect(column).toHaveClass("flex", "flex-col");
    const order = [...column.querySelectorAll("input, button, section, p")].map(
      (element) => element.getAttribute("aria-label") ?? element.textContent,
    );
    expect(order).toEqual(["Search the map", "Part of the map could not be loaded.", "Tools", "A card", "Credits"]);
    // The cards are held to their share of the clear map by the place they are put in, not by each card.
    expect(screen.getByRole("region", { name: "A card" }).parentElement).toHaveClass("outpost-furniture-cards");
  });

  it("on a phone veils the map behind the search box and a little under it, so saved places' labels do not show through (outpost-1f3k)", () => {
    const { container, rerender } = render(<MapFurniture phone covered={false} {...parts} />);
    const veil = container.querySelector("[data-map-veil]");
    expect(veil).not.toBeNull();
    // Behind the search box, from the top edge of the map, fading out under the box; never in the way of a finger.
    expect(veil).toHaveAttribute("aria-hidden", "true");
    expect(veil).toHaveClass("pointer-events-none", "bg-linear-to-b");
    expect(veil!.parentElement).toContainElement(screen.getByRole("textbox", { name: "Search the map" }));
    // With the sheet at its full height there is no map to veil; a wide screen's box sits in a column of its own.
    rerender(<MapFurniture phone covered {...parts} />);
    expect(container.querySelector("[data-map-veil]")).toBeNull();
    rerender(<MapFurniture phone={false} covered={false} {...parts} />);
    expect(container.querySelector("[data-map-veil]")).toBeNull();
  });

  it("on a phone with something in hand puts its card at the foot, edge to edge, under the credits and no higher than it may go", () => {
    const { container } = render(<MapFurniture phone covered={false} docked dockRoom={300} {...parts} />);
    const column = container.querySelector(".outpost-furniture")!;
    expect(column).toHaveAttribute("data-docked");
    const dock = screen.getByRole("region", { name: "A card" }).parentElement!;
    expect(dock).toHaveClass("outpost-furniture-dock");
    expect(dock.parentElement).toHaveStyle({ maxHeight: "300px" });
    expect(dock.parentElement).toHaveClass("-mx-[12px]");
    // The credits are over the card, in the same block; the readout in the footer is hidden by maps.css.
    expect(dock.previousElementSibling).toHaveTextContent("Credits");
  });

  it("on a phone lifts messages above the card in the sheet's place, credits and all, and lets them down when it goes", () => {
    // The block at the foot, as the browser would measure it: the credits and the card under them, 276 px.
    const measured = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const height = this.querySelector(":scope > .outpost-furniture-dock") ? 276 : 0;
      return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height, width: 0, height, toJSON: () => ({}) };
    });
    const lift = () => document.documentElement.style.getPropertyValue("--map-foot-lift");
    try {
      const { rerender, unmount } = render(<MapFurniture phone covered={false} docked dockRoom={300} {...parts} />);
      // Messages stand on the whole of it (main.tsx): the Maps list is out of sight and lifts nothing while a card has its place.
      expect(lift()).toBe("276px");
      // The card closed: what is at the foot is the readout and credits again (nothing to measure here).
      rerender(<MapFurniture phone covered={false} {...parts} />);
      expect(lift()).toBe("0px");
      rerender(<MapFurniture phone covered={false} docked dockRoom={300} {...parts} />);
      expect(lift()).toBe("276px");
      unmount();
      expect(lift()).toBe("");
    } finally {
      measured.mockRestore();
    }
  });

  it("on a wide screen lifts messages above a card at the foot only where the card reaches under them", () => {
    // A 1,200 px window: messages are 356 px wide, 24 px and 5.5rem in from the right, so their left is at 732 px.
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200 });
    let reach = 900;
    const measured = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const height = this.hasAttribute("data-map-footer") ? 40 : this.querySelector(":scope > section") ? 200 : 0;
      const right = this.matches("section") ? reach : 0;
      return { x: 0, y: 0, top: 0, left: 0, right, bottom: height, width: 0, height, toJSON: () => ({}) };
    });
    const lift = () => document.documentElement.style.getPropertyValue("--map-foot-lift");
    const wide = { ...parts, footer: <div data-map-footer="">Credits</div> };
    try {
      const { unmount } = render(<MapFurniture phone={false} covered={false} {...wide} />);
      // The card's right-hand side is under where messages come up: they stand on the foot and the card, 8 px above it.
      expect(lift()).toBe("248px");
      unmount();
      // A card clear of them (a wide map) leaves them on the foot, as before.
      reach = 600;
      render(<MapFurniture phone={false} covered={false} {...wide} />);
      expect(lift()).toBe("40px");
    } finally {
      measured.mockRestore();
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it("on a wide screen has a fit keep clear of the keys under the search box as well as the box itself (outpost-tsev)", () => {
    // The search box 44 px tall, the grey line's key under it 120 px, the readout and credits 40 px.
    const measured = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const height = this.hasAttribute("data-map-footer")
        ? 40
        : this.querySelector(":scope > input")
          ? 44
          : this.querySelector(':scope > section[aria-label="Grey line"]')
            ? 120
            : 0;
      return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height, width: 0, height, toJSON: () => ({}) };
    });
    const wide = { ...parts, footer: <div data-map-footer="">Credits</div> };
    const onClear = vi.fn();
    try {
      const { rerender } = render(
        <MapFurniture
          phone={false}
          covered={false}
          {...wide}
          onClear={onClear}
          notice={<section aria-label="Grey line">The key</section>}
        />,
      );
      // 12 px inset, the box, 8 px, the key, 8 px: a print box fitted under the box alone had its corner under the key.
      expect(onClear).toHaveBeenLastCalledWith({ top: 12 + 44 + 8 + 120 + 8, bottom: 10 + 40 + 8 });
      rerender(<MapFurniture phone={false} covered={false} {...wide} onClear={onClear} />);
      expect(onClear).toHaveBeenLastCalledWith({ top: 12 + 44 + 8, bottom: 10 + 40 + 8 });
    } finally {
      measured.mockRestore();
    }
  });

  it("fades the foot of the keys under the search box while more of them is a scroll away, on a phone and a wide screen (outpost-tsev)", () => {
    // The keys 600 px tall in a place 300 px tall, as the browser would measure them.
    const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(600);
    const shown = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
    const notice = <section aria-label="Estimated ranges shown">The key</section>;
    try {
      for (const phone of [true, false]) {
        const { unmount } = render(<MapFurniture phone={phone} covered={false} {...parts} notice={notice} />);
        const keys = screen.getByRole("region", { name: "Estimated ranges shown" }).parentElement!;
        expect(keys, phone ? "on a phone" : "on a wide screen").toHaveAttribute("data-more-below");
        expect(keys).toHaveClass("outpost-more-below");
        unmount();
      }
      // All of them in sight: no fade.
      tall.mockReturnValue(300);
      render(<MapFurniture phone covered={false} {...parts} notice={notice} />);
      expect(screen.getByRole("region", { name: "Estimated ranges shown" }).parentElement).not.toHaveAttribute("data-more-below");
    } finally {
      tall.mockRestore();
      shown.mockRestore();
    }
  });

  it("keeps enough clear map for the cross, which grows with the text, before anything of the readout is shown", () => {
    // The centre is kept 48 px under the top of what is clear, the cross is 1.25rem across, and 8 px lie between the
    // clear map and the readout: the foot of the cross must not reach past them.
    for (const rem of [14, 16, 20, 24, 32]) expect(48 + 0.625 * rem).toBeLessThanOrEqual(clearMin(rem) + 8);
    // As it was at every size of text the app offers but the largest, where it is a pixel more.
    expect([14, 16, 20, 24].map(clearMin)).toEqual([56, 56, 56, 57]);
    expect(clearMin(32)).toBe(62);
  });

  it("gives way in order as the room shrinks: the magnetic line's own line, the coordinates, then the sun's times", () => {
    // A 320 px phone with the largest text: coordinates 73 px, the sun's times 76, the magnetic line under them 44 more.
    const sizes = { coordinates: 73, sun: 76, extra: 44, rem: 24 };
    // Room for all of it with the buttons' names still in theirs (3.5rem of clear map, 57 px of it already kept).
    expect(readoutRoom({ ...sizes, free: 73 + 76 + 44 + 27 })).toEqual({ room: "all", magnetic: true });
    // A pixel less: the magnetic line steps aside first, whole, and the rest stays.
    expect(readoutRoom({ ...sizes, free: 73 + 76 + 44 + 26 })).toEqual({ room: "all", magnetic: false });
    expect(readoutRoom({ ...sizes, free: 73 + 76 })).toEqual({ room: "all", magnetic: false });
    // Then the coordinates; where that leaves room for the magnetic line again, it is back under the times.
    expect(readoutRoom({ ...sizes, free: 148 })).toEqual({ room: "sun", magnetic: true });
    expect(readoutRoom({ ...sizes, free: 100 })).toEqual({ room: "sun", magnetic: false });
    // Then everything, and the magnetic line with it.
    expect(readoutRoom({ ...sizes, free: 75 })).toEqual({ room: "none", magnetic: false });
    // Beside the times it adds nothing and is never put aside for room.
    expect(readoutRoom({ ...sizes, extra: 0, free: 73 + 76 })).toEqual({ room: "all", magnetic: true });
    expect(readoutRoom({ ...sizes, extra: 0, free: 76 })).toEqual({ room: "sun", magnetic: true });
    // No line of sun times at all (a map set into another screen): the coordinates or nothing.
    expect(readoutRoom({ coordinates: 44, sun: 0, extra: 0, rem: 16, free: 44 })).toEqual({ room: "all", magnetic: true });
    expect(readoutRoom({ coordinates: 44, sun: 0, extra: 0, rem: 16, free: 43 })).toEqual({ room: "none", magnetic: true });
  });

  it("on a phone keeps the search box's list of results above the tools under it", () => {
    render(<MapFurniture phone covered={false} {...parts} />);
    // The head of the column is stacked over the rest: a finger on the end of a result chooses it, not "Show where I am".
    const head = screen.getByLabelText("Search the map").closest(".outpost-furniture > div")!;
    expect(head).toHaveClass("relative", "z-[2]");
  });

  it("leaves only the search box when the sheet covers the map", () => {
    render(<MapFurniture phone covered {...parts} />);
    expect(screen.getByLabelText("Search the map")).toBeInTheDocument();
    expect(screen.queryByText("Tools")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "A card" })).not.toBeInTheDocument();
    expect(screen.queryByText("Credits")).not.toBeInTheDocument();
  });

  it("on a wide screen gives the controls a lane of their own, the search box, notices and cards the other, the readout the foot", () => {
    const { container } = render(
      <MapFurniture phone={false} covered={false} {...parts} notice={<section aria-label="Grey line">The key</section>} />,
    );
    expect(container.querySelector(".outpost-furniture")).toBeNull();
    const tools = screen.getByText("Tools");
    // The column of controls is beside the lane of everything else, never under it: a key or a card laid over the map at
    // a place of its own covered Layers on a narrow map, and the grey line could not be switched off (outpost-oqir).
    const lane = screen.getByLabelText("Search the map").parentElement?.parentElement;
    expect(lane).toHaveClass("flex-1", "min-w-0");
    expect(tools.parentElement).toBe(lane?.parentElement);
    expect(lane).toContainElement(screen.getByRole("region", { name: "Grey line" }));
    expect(lane).toContainElement(screen.getByRole("region", { name: "A card" }));
    expect(lane).not.toContainElement(tools);
    // The cards share out the height under the search box and what is said under it, each scrolling inside itself.
    const cards = screen.getByRole("region", { name: "A card" }).parentElement;
    expect(cards).toHaveClass("min-h-0", "shrink");
    // The readout and the credits are under both lanes.
    expect(screen.getByText("Credits").parentElement).toBe(lane?.parentElement?.parentElement);
  });
});
