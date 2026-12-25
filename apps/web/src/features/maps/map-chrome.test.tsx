import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Tooltip } from "radix-ui";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LayerSwitches } from "./browse/layers-sheet";
import { CONTOUR_NOTES, ContextMenu, type MapToolsInput, MoveCard, mapTools, PinCard } from "./map-chrome";

/** The map's layers as the Layers sheet and popover list them, one switch each. */
function controls(overrides: Partial<MapToolsInput> = {}) {
  const onContoursChange = vi.fn();
  render(
    <Tooltip.Provider>
      <LayerSwitches
        tools={mapTools({
          tool: "browse",
          onToolChange: () => {},
          rotated: false,
          onResetNorth: () => {},
          locate: undefined,
          onLocate: () => {},
          hillshade: true,
          onHillshadeChange: () => {},
          contours: false,
          contourReach: "drawn",
          onContoursChange,
          locatorGrid: false,
          onLocatorGridChange: () => {},
          disabled: false,
          ...overrides,
        })}
      />
    </Tooltip.Provider>,
  );
  return onContoursChange;
}

describe("the contour lines control", () => {
  it("sits after hill shading and says whether it is on", async () => {
    const onChange = controls();
    const names = screen
      .getAllByRole("switch")
      .map((control) => control.id && document.querySelector(`label[for="${control.id}"]`)?.textContent);
    expect(names.indexOf("Contour lines")).toBe(names.indexOf("Hill shading") + 1);
    const button = screen.getByRole("switch", { name: "Contour lines" });
    expect(button).toHaveAttribute("aria-checked", "false");
    await userEvent.click(button);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("switches off again when it is on", async () => {
    const onChange = controls({ contours: true });
    const button = screen.getByRole("switch", { name: "Contour lines" });
    expect(button).toHaveAttribute("aria-checked", "true");
    await userEvent.click(button);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("is offered when no terrain is installed, where hill shading is not", () => {
    controls({ hillshade: undefined, contourReach: "no-terrain" });
    expect(screen.queryByRole("switch", { name: "Hill shading" })).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Contour lines" })).toBeEnabled();
  });

  it("names the reason when it is on and there is nothing to draw here", () => {
    controls({ contours: true, contourReach: "no-terrain-here" });
    // The switch keeps its name; why nothing is drawn is its description.
    const button = screen.getByRole("switch", { name: "Contour lines" });
    expect(button).toHaveAttribute("aria-checked", "true");
    expect(button).toHaveAccessibleDescription("No terrain is downloaded for this area");
  });

  it("says to zoom in when the map is too far out", () => {
    controls({ contours: true, contourReach: "too-far-out" });
    expect(screen.getByRole("switch", { name: "Contour lines" })).toHaveAccessibleDescription("Zoom in to see them");
  });

  it("has a plain sentence for every way of having nothing to draw", () => {
    for (const note of Object.values(CONTOUR_NOTES)) {
      expect(note.label.startsWith("Contour lines: ")).toBe(true);
      expect(note.message).toMatch(/^Contour lines .*\.$/);
    }
    expect(CONTOUR_NOTES["no-terrain"].message).toMatch(/none is downloaded yet/);
  });

  it("cannot be used while there is no map", () => {
    controls({ disabled: true });
    expect(screen.getByRole("switch", { name: "Contour lines" })).toBeDisabled();
  });
});

describe("the card for moving a place", () => {
  const show = (props: Partial<ComponentProps<typeof MoveCard>> = {}) => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(<MoveCard name="Esk Hause shelter" movedMeters={0} saving={false} onSave={onSave} onCancel={onCancel} {...props} />);
    return { onSave, onCancel };
  };

  it("says how to move the pin, by pointer and by keyboard, and has nothing to save yet", () => {
    show();
    expect(screen.getByRole("heading", { name: "Move “Esk Hause shelter”" })).toBeInTheDocument();
    expect(screen.getByText(/Drag the pin to where the place should be\./)).toBeInTheDocument();
    expect(screen.getByText(/From the keyboard, the arrow keys move it and Shift moves it further\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save new position" })).toBeDisabled();
  });

  it("says how far the pin has gone and that nothing is kept until it is saved", async () => {
    const { onSave, onCancel } = show({ movedMeters: 286.4 });
    expect(screen.getByText("Moved 286 m from where it is saved. Not kept until you save.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save new position" }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("is put down by Cancel or by its close button, saving nothing", async () => {
    const { onSave, onCancel } = show({ movedMeters: 40 });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel the move" }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("the menu at a point on the map", () => {
  const menu = (place?: { name: string; onMove: () => void }) =>
    render(
      <ContextMenu
        point={{ x: 100, y: 100 }}
        bounds={{ width: 800, height: 600 }}
        coordinates="54.46100, -3.18400"
        place={place}
        onSave={() => {}}
        onMeasure={() => {}}
        onDraw={() => {}}
        onSun={() => {}}
        onClose={() => {}}
      />,
    );

  it("offers to move the saved place that is under the point, first", () => {
    const onMove = vi.fn();
    menu({ name: "Esk Hause shelter", onMove });
    const items = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toEqual([
      "Move “Esk Hause shelter”",
      "Save a place here",
      "Measure from here",
      "Draw a route from here",
      "Sun times here",
      "Copy coordinates",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Move “Esk Hause shelter”" }));
    expect(onMove).toHaveBeenCalledTimes(1);
  });

  it("is as it was where there is no saved place", () => {
    menu();
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Save a place here",
      "Measure from here",
      "Draw a route from here",
      "Sun times here",
      "Copy coordinates",
    ]);
  });

  it("offers the tides at the point after its sun times, when the page gives the way there (outpost-470q)", () => {
    const onTides = vi.fn();
    render(
      <ContextMenu
        point={{ x: 100, y: 100 }}
        bounds={{ width: 800, height: 600 }}
        coordinates="54.46100, -3.18400"
        onSave={() => {}}
        onMeasure={() => {}}
        onDraw={() => {}}
        onSun={() => {}}
        onTides={onTides}
        onClose={() => {}}
      />,
    );
    const items = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(items.indexOf("Tides here")).toBe(items.indexOf("Sun times here") + 1);
    fireEvent.click(screen.getByRole("menuitem", { name: "Tides here" }), { detail: 0 });
    expect(onTides).toHaveBeenCalledTimes(1);
  });

  it("keeps the focus on the item moved to when the page draws itself again with a new onClose", async () => {
    const props = {
      point: { x: 100, y: 100 },
      bounds: { width: 800, height: 600 },
      coordinates: "54.46100, -3.18400",
      onSave: () => {},
      onMeasure: () => {},
      onDraw: () => {},
      onSun: () => {},
    };
    const first = vi.fn();
    const { rerender } = render(<ContextMenu {...props} onClose={first} />);
    expect(screen.getByRole("menuitem", { name: "Save a place here" })).toHaveFocus();
    screen.getByRole("menuitem", { name: "Sun times here" }).focus();
    const latest = vi.fn();
    rerender(<ContextMenu {...props} onClose={latest} />);
    expect(screen.getByRole("menuitem", { name: "Sun times here" })).toHaveFocus();
    // Escape still closes it, by the onClose it was last given.
    await userEvent.keyboard("{Escape}");
    expect(latest).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});

describe("the menu at a point from the keyboard (outpost-6og7)", () => {
  const props = {
    point: { x: 100, y: 100 },
    bounds: { width: 800, height: 600 },
    coordinates: "54.46100, -3.18400",
    onSave: () => {},
    onMeasure: () => {},
    onDraw: () => {},
    onSun: () => {},
  };

  it("moves between its items with the arrow keys, Home and End, round from the last to the first", async () => {
    render(<ContextMenu {...props} onClose={() => {}} />);
    const item = (name: string) => screen.getByRole("menuitem", { name });
    expect(item("Save a place here")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(item("Measure from here")).toHaveFocus();
    await userEvent.keyboard("{End}");
    expect(item("Copy coordinates")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(item("Save a place here")).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    expect(item("Copy coordinates")).toHaveFocus();
    await userEvent.keyboard("{Home}");
    expect(item("Save a place here")).toHaveFocus();
  });

  it("gives the keyboard back to where it was opened from once an item has been chosen and nothing else took it (outpost-6dsx)", async () => {
    // Estimated radio range from here and Reachable from here close the menu by opening their card, which does not take
    // the keyboard: it fell to the page's body, and the next Tab began at Skip to content.
    const returnTo = vi.fn();
    const map = document.createElement("button");
    document.body.append(map);
    const { unmount } = render(<ContextMenu {...props} onRange={() => {}} onClose={() => {}} onLeft={returnTo} />);
    screen.getByRole("menuitem", { name: "Estimated radio range from here" }).focus();
    unmount();
    await waitFor(() => expect(returnTo).toHaveBeenCalledTimes(1));
    // Where something has taken it (a card that takes the keyboard), it is left there.
    returnTo.mockClear();
    const again = render(<ContextMenu {...props} onClose={() => {}} onLeft={returnTo} />);
    map.focus();
    again.unmount();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(returnTo).not.toHaveBeenCalled();
    map.remove();
  });

  it("is one stop for Tab, which closes it", async () => {
    const onClose = vi.fn();
    render(<ContextMenu {...props} onClose={onClose} />);
    for (const item of screen.getAllByRole("menuitem")) expect(item).toHaveAttribute("tabindex", "-1");
    await userEvent.keyboard("{Tab}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("the menu at a point, opened by a finger held on the map (outpost-jjn1)", () => {
  const props = (over: Partial<Parameters<typeof ContextMenu>[0]> = {}) => ({
    point: { x: 100, y: 500 },
    bounds: { width: 390, height: 600 },
    coordinates: "53.08000, -4.06000",
    onSave: vi.fn(),
    onMeasure: vi.fn(),
    onDraw: vi.fn(),
    onSun: vi.fn(),
    onClose: () => {},
    ...over,
  });
  afterEach(() => vi.restoreAllMocks());

  it("takes no item from the lift of the finger that opened it", () => {
    const given = props();
    render(<ContextMenu {...given} />);
    const measure = screen.getByRole("menuitem", { name: "Measure from here" });
    // The finger held since before the menu opened is lifted over an item, and the browser makes a click of it.
    fireEvent.pointerUp(measure, { pointerType: "touch" });
    fireEvent.click(measure, { detail: 1 });
    expect(given.onMeasure).not.toHaveBeenCalled();
    expect(screen.getByRole("menu", { name: "At this point" })).toBeInTheDocument();
  });

  it("takes an item tapped once the opening touch has ended, and one chosen by the keyboard at once", () => {
    const given = props();
    render(<ContextMenu {...given} />);
    const measure = screen.getByRole("menuitem", { name: "Measure from here" });
    fireEvent.pointerUp(measure, { pointerType: "touch" });
    fireEvent.click(measure, { detail: 1 });
    expect(given.onMeasure).not.toHaveBeenCalled();
    // A tap of its own: a press begun in the menu.
    fireEvent.pointerDown(measure, { pointerType: "touch" });
    fireEvent.pointerUp(measure, { pointerType: "touch" });
    fireEvent.click(measure, { detail: 1 });
    expect(given.onMeasure).toHaveBeenCalledTimes(1);
    // Enter or Space on an item: a click with no press behind it.
    fireEvent.click(screen.getByRole("menuitem", { name: "Sun times here" }), { detail: 0 });
    expect(given.onSun).toHaveBeenCalledTimes(1);
  });

  it("fits the map's height and scrolls within it when its rows are taller than the room", () => {
    render(<ContextMenu {...props({ bounds: { width: 844, height: 330 }, point: { x: 400, y: 20 } })} />);
    const menu = screen.getByRole("menu", { name: "At this point" });
    expect(menu.style.maxHeight).toContain("314px");
    expect(menu.className).toContain("overflow-y-auto");
  });
});

describe("the card of a place found", () => {
  it("offers a road route to it beside saving it, and only when asked to", async () => {
    const onRoadRoute = vi.fn();
    const props = {
      title: "Keswick",
      position: { lat: 54.6, lon: -3.13 },
      format: "decimal" as const,
      onSave: () => {},
      onClose: () => {},
    };
    const { rerender } = render(<PinCard {...props} />);
    expect(screen.queryByRole("button", { name: "Directions to here" })).toBeNull();
    rerender(<PinCard {...props} onRoadRoute={onRoadRoute} />);
    expect(screen.getByRole("button", { name: "Save this place" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Directions to here" }));
    expect(onRoadRoute).toHaveBeenCalledTimes(1);
  });

  it("titled Position when found by its coordinates, which it then shows once, to copy (outpost-1f3k)", () => {
    render(
      <PinCard
        title="53.08000, -4.06000"
        detail="Coordinates · grid reference SH 6095 5435"
        position={{ lat: 53.08, lon: -4.06 }}
        format="decimal"
        onSave={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole("heading", { name: "Position" })).toBeInTheDocument();
    expect(screen.getAllByText(/53\.08/)).toHaveLength(1);
    expect(screen.getByRole("button", { name: /^Copy coordinates 53\.08/ })).toBeInTheDocument();
  });
});

describe("Escape and a card on a wide screen (outpost-6og7)", () => {
  /** A wide screen: the media queries of Maps' wide layout match. */
  const wide = () =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: true,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }));
  const pin = (over: Partial<ComponentProps<typeof PinCard>> = {}) => (
    <PinCard title="Keswick" position={{ lat: 54.6, lon: -3.13 }} format="decimal" onSave={() => {}} onClose={() => {}} {...over} />
  );

  it("closes the card, and gives the keyboard back to the field it was opened from", async () => {
    wide();
    const onClose = vi.fn();
    const { rerender } = render(
      <div>
        <input aria-label="Search the map" />
      </div>,
    );
    screen.getByRole("textbox", { name: "Search the map" }).focus();
    rerender(
      <div>
        <input aria-label="Search the map" />
        {pin({ onClose, focusOnOpen: true })}
      </div>,
    );
    expect(screen.getByRole("region", { name: "Keswick" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(
      <div>
        <input aria-label="Search the map" />
      </div>,
    );
    expect(screen.getByRole("textbox", { name: "Search the map" })).toHaveFocus();
  });

  it("closes only the card on top, one at a time", async () => {
    wide();
    const first = vi.fn();
    const second = vi.fn();
    render(
      <>
        {pin({ title: "First", onClose: first })}
        {pin({ title: "Second", onClose: second })}
      </>,
    );
    await userEvent.keyboard("{Escape}");
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it("leaves Escape to a menu or a dialog that is open over it", async () => {
    wide();
    const onClose = vi.fn();
    render(
      <>
        {pin({ onClose })}
        <div role="menu" />
      </>,
    );
    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
  });
});
