/**
 * Browsing on a phone: the Layers and Tools sheets the two buttons over the map open, the
 * buttons themselves, and what a `?tab=` link opens now that the tab row has gone.
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Tooltip } from "radix-ui";
import { type ReactNode, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { type MapToolsInput, mapTools } from "../map-chrome";
import { LayersSheet, layerRows } from "./layers-sheet";
import { buttonsFit, LayersButton, NamedMapButton, PhoneMapButtons, WideMapButtons, WideToolsButton } from "./map-buttons";
import { phonePage, phoneTarget } from "./sheet-page";
import { ToolsSheet, toolRows } from "./tools-sheet";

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
    greyLine: false,
    onGreyLineChange: () => {},
    satellite: false,
    onSatelliteChange: () => {},
    mapStyle: "standard",
    onMapStyleChange: () => {},
    roadNumbers: false,
    onRoadNumbersChange: () => {},
    magneticLines: false,
    onMagneticLinesChange: () => {},
    utmGrid: false,
    onUtmGridChange: () => {},
    disabled: false,
    ...overrides,
  };
}

const withTooltips = (children: ReactNode) => <Tooltip.Provider>{children}</Tooltip.Provider>;

describe("what a tab named in a link opens on a phone", () => {
  it("opens Places, Routes and Sun as pages of the sheet, and Layers and Offline in the Layers sheet", () => {
    expect(phoneTarget("places")).toEqual({ page: "places" });
    expect(phoneTarget("routes")).toEqual({ page: "routes" });
    expect(phoneTarget("sun")).toEqual({ page: "sun" });
    expect(phoneTarget("layers")).toEqual({ layers: "top" });
    expect(phoneTarget("offline")).toEqual({ layers: "offline" });
    expect(phoneTarget("nonsense")).toBeNull();
    expect(phoneTarget(null)).toBeNull();
  });

  it("reads the kept tab the same way, but never opens a dialog by itself", () => {
    expect(phonePage("routes")).toBe("routes");
    expect(phonePage("maps")).toBe("maps");
    expect(phonePage("layers")).toBe("maps");
    expect(phonePage("offline")).toBe("maps");
  });
});

describe("the buttons over the map on a phone", () => {
  it("names the Layers button in words, and keeps the name for a screen reader where the word is dropped", async () => {
    const onPress = vi.fn();
    render(<LayersButton onPress={onPress} />);
    const button = screen.getByRole("button", { name: "Layers" });
    expect(button).toHaveTextContent("Layers");
    await userEvent.click(button);
    expect(onPress).toHaveBeenCalled();
  });

  it("holds Where I am, North up only when the map is turned, and Tools with its name under its icon", async () => {
    const onTools = vi.fn();
    const { rerender } = render(withTooltips(<PhoneMapButtons tools={mapTools(input())} onTools={onTools} />));
    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual([
      "Show where I am",
      "Tools",
    ]);
    rerender(withTooltips(<PhoneMapButtons tools={mapTools(input({ rotated: true }))} onTools={onTools} />));
    expect(screen.getByRole("button", { name: "North up" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Tools" }));
    expect(onTools).toHaveBeenCalled();
  });

  it("stand in a column, then a row, then with Tools as its icon alone, and last with Tools alone, as the room shrinks", () => {
    // Where I am, North up and Tools: 44 + 44 + 8 + 52; Tools named is 52 tall.
    expect(buttonsFit(200, 149, 52)).toBe("column");
    expect(buttonsFit(100, 149, 52)).toBe("row");
    expect(buttonsFit(48, 149, 52)).toBe("compact");
    expect(buttonsFit(30, 149, 52)).toBe("tools");
    // With Tools put away for a task, Where I am and North up keep a row while 44 px is left, and stay whatever the room:
    // a task leaves nothing else on the map.
    expect(buttonsFit(50, 89, 0)).toBe("row");
    expect(buttonsFit(20, 89, 0, true)).toBe("row");
  });

  it("keep clear of the cross at the centre of the map: Tools gives up its name, or the two icons stand one over the other", () => {
    // A 320 px phone with the text at 200%: the room is 296 px across, the cross 40 px in its middle with 8 px round it,
    // 20 px under the top of the room. Tools named is 79 px wide and 100 tall.
    const cross = { right: 120, top: 20, bottom: 76 };
    // Where I am beside Tools named reached 131 px in, 11 px over the cross: Tools is its icon alone, and they reach 96.
    expect(buttonsFit(114, 152, 100, false, { named: 79, count: 1, cross })).toBe("compact");
    // The same room with the cross lower than the buttons, or none drawn: the row as it was.
    expect(buttonsFit(114, 152, 100, false, { named: 79, count: 1, cross: { right: 120, top: 104, bottom: 160 } })).toBe("row");
    expect(buttonsFit(114, 152, 100, false, { named: 79, count: 1 })).toBe("row");
    // The largest text of the app's own (150%) with the map turned: Where I am and North up in a row beside Tools reached
    // 156 px in, the cross 125 px from the edge. One over the other beside Tools, 112 px, and Tools keeps its name.
    expect(buttonsFit(117, 168, 72, false, { named: 60, count: 2, cross: { right: 125, top: 25, bottom: 71 } })).toBe("row-stacked");
    // At 200% Tools named is too wide even so: its icon alone beside the two, one over the other.
    expect(buttonsFit(114, 196, 100, false, { named: 79, count: 2, cross })).toBe("compact-stacked");
    // No height for two icons one over the other: the narrowest row stands, over the cross's edge as before. The cross
    // chooses between fits; it puts nothing away. Tools alone is for no room at all.
    expect(buttonsFit(60, 196, 100, false, { named: 79, count: 2, cross })).toBe("compact");
    expect(buttonsFit(30, 196, 100, false, { named: 79, count: 2, cross })).toBe("tools");
    // Room for the column: it stands at the edge, well clear of the middle.
    expect(buttonsFit(200, 152, 100, false, { named: 79, count: 1, cross })).toBe("column");
    // During a task the two are all that is left, 88 px at the edge: a row whatever the room.
    expect(buttonsFit(20, 89, 0, true, { named: 0, count: 2, cross })).toBe("row");
  });

  it("hides Tools while a task is in hand, and keeps Where I am and North up", () => {
    render(withTooltips(<PhoneMapButtons tools={mapTools(input({ rotated: true }))} onTools={() => {}} task />));
    expect(screen.queryByRole("button", { name: "Tools" })).toBeNull();
    expect(screen.getByRole("button", { name: "North up" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show where I am" })).toBeInTheDocument();
  });
});

/** The Layers sheet, its page kept as the Maps screen keeps it. */
function LayersSheetOpen() {
  const [at, setAt] = useState<"top" | "offline" | null>("top");
  return <LayersSheet at={at} onAt={setAt} tools={mapTools(input())} things={null} offline={<p>What covers this view</p>} />;
}

describe("the Layers sheet", () => {
  it("lists every layer of the map's list as a switch with its name, and says why one cannot be drawn", () => {
    const rows = layerRows(
      mapTools(input({ contours: true, contourReach: "no-terrain", satellite: false, satelliteLabel: "Satellite: none downloaded yet" })),
    );
    expect(rows.map((row) => row.name)).toEqual([
      "Hill shading",
      "Contour lines",
      "Maidenhead locator grid",
      "Grey line (day and night)",
      "Repeaters",
      "Satellite imagery",
      "Road numbers",
      "UTM grid",
      "Magnetic north lines",
    ]);
    expect(rows.find((row) => row.name === "Contour lines")?.why).toBe("No terrain is downloaded yet");
    expect(rows.find((row) => row.name === "Satellite imagery")?.why).toBe("None downloaded yet");
    expect(rows.find((row) => row.name === "Hill shading")?.why).toBeUndefined();
  });

  it("holds the map style, what is shown on the map, the things on it and Offline maps, in that order", async () => {
    const onMapStyleChange = vi.fn();
    const onContoursChange = vi.fn();
    const onAt = vi.fn();
    render(
      <LayersSheet
        at="top"
        onAt={onAt}
        tools={mapTools(input({ onMapStyleChange, onContoursChange }))}
        things={<p>Heard on the radio</p>}
        offline={<p>What covers this view</p>}
      />,
    );
    const sheet = screen.getByRole("dialog", { name: "Layers" });
    const headings = within(sheet)
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual(["Map style", "Shown on the map", "Things on the map"]);
    expect(within(sheet).getByText("Heard on the radio")).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("radio", { name: /Walking/ }));
    expect(onMapStyleChange).toHaveBeenCalledWith("walking");
    await userEvent.click(within(sheet).getByRole("switch", { name: "Contour lines" }));
    expect(onContoursChange).toHaveBeenCalledWith(true);
    // Switching a layer leaves the sheet open, to switch the next.
    expect(onAt).not.toHaveBeenCalled();
    await userEvent.click(within(sheet).getByRole("button", { name: /Offline maps/ }));
    expect(onAt).toHaveBeenCalledWith("offline");
  });

  it("names a switch by its layer alone, and gives why it is not drawn as its description", () => {
    render(
      <LayersSheet
        at="top"
        onAt={() => {}}
        tools={mapTools(input({ contours: true, contourReach: "no-terrain" }))}
        things={null}
        offline={null}
      />,
    );
    const contours = screen.getByRole("switch", { name: "Contour lines" });
    expect(contours).toHaveAccessibleDescription("No terrain is downloaded yet");
  });

  it("shows Offline maps as a page inside the sheet, with the way back to Layers", async () => {
    const onAt = vi.fn();
    render(<LayersSheet at="offline" onAt={onAt} tools={mapTools(input())} things={null} offline={<p>What covers this view</p>} />);
    const sheet = screen.getByRole("dialog", { name: "Offline maps" });
    expect(within(sheet).getByText("What covers this view")).toBeInTheDocument();
    expect(within(sheet).queryByRole("heading", { name: "Map style" })).toBeNull();
    await userEvent.click(within(sheet).getByRole("button", { name: "Layers" }));
    expect(onAt).toHaveBeenCalledWith("top");
  });

  it("gives the keyboard to the way back of Offline maps, and back to its row on the way back", async () => {
    render(<LayersSheetOpen />);
    await userEvent.click(screen.getByRole("button", { name: /^Offline maps/ }));
    expect(screen.getByRole("button", { name: "Layers" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Layers" }));
    expect(screen.getByRole("button", { name: /^Offline maps/ })).toHaveFocus();
  });

  it("closes with Done and with Escape", async () => {
    const onAt = vi.fn();
    render(<LayersSheet at="top" onAt={onAt} tools={mapTools(input())} things={null} offline={null} />);
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onAt).toHaveBeenLastCalledWith(null);
    onAt.mockClear();
    await userEvent.keyboard("{Escape}");
    expect(onAt).toHaveBeenLastCalledWith(null);
  });

  it("is not on the page while closed", () => {
    render(<LayersSheet at={null} onAt={() => {}} tools={mapTools(input())} things={null} offline={null} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the Tools sheet", () => {
  const here = { onReach: vi.fn(), onSun: vi.fn(), onRange: vi.fn() };

  it("lists every tool that is not a layer, Where I am or North up, then the three that act on the centre of the map", () => {
    const rows = toolRows(
      mapTools(input({ rotated: true, record: { id: "record", label: "Record a track", icon: null, group: "record", onPress: () => {} } })),
      here,
    );
    expect(rows.map((row) => row.name)).toEqual([
      "Measure a distance",
      "Draw a route",
      "Save a place",
      "Record a track",
      "Line of sight",
      "Find where you are from bearings",
      "Print or save as PDF",
      "Reachable from here",
      "Sun times here",
      "Estimated radio range",
    ]);
    expect(rows.every((row) => row.line.length > 0)).toBe(true);
  });

  it("is marked settled once it has risen into place, and not while it rises (TM-9)", async () => {
    let end!: () => void;
    let rising = true;
    const finished = new Promise<void>((resolve) => {
      end = () => {
        rising = false;
        resolve();
      };
    });
    const rise = { playState: "running", effect: { getComputedTiming: () => ({ endTime: 200 }) }, finished };
    Object.defineProperty(HTMLElement.prototype, "getAnimations", { configurable: true, value: () => (rising ? [rise] : []) });
    try {
      render(<ToolsSheet open onOpenChange={() => {}} tools={mapTools(input())} here={here} />);
      const sheet = screen.getByRole("dialog", { name: "Tools" });
      expect(sheet).toHaveAttribute("data-settled", "false");
      end();
      await waitFor(() => expect(sheet).toHaveAttribute("data-settled", "true"));
    } finally {
      delete (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations;
    }
  });

  it("closes, then takes the tool up as the column did", async () => {
    const onToolChange = vi.fn();
    const onOpenChange = vi.fn();
    render(<ToolsSheet open onOpenChange={onOpenChange} tools={mapTools(input({ onToolChange }))} here={here} />);
    const sheet = screen.getByRole("dialog", { name: "Tools" });
    await userEvent.click(within(sheet).getByRole("button", { name: /Measure a distance/ }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await waitFor(() => expect(onToolChange).toHaveBeenCalledWith("measure"));
    await userEvent.click(within(sheet).getByRole("button", { name: /Sun times here/ }));
    await waitFor(() => expect(here.onSun).toHaveBeenCalled());
  });

  it("says which tool is in hand", () => {
    render(<ToolsSheet open onOpenChange={() => {}} tools={mapTools(input({ tool: "measure" }))} here={here} />);
    expect(screen.getByRole("button", { name: /Measure a distance/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Draw a route/ })).toHaveAttribute("aria-pressed", "false");
    // Only what is put down by a second press is a toggle; North-up-like actions and the centre's three are not.
    expect(screen.getByRole("button", { name: /Sun times here/ })).not.toHaveAttribute("aria-pressed");
    const once = toolRows([{ id: "x", label: "Once", icon: null, group: "tools", onPress: () => {} }], here)[0];
    expect(once?.pressed).toBeUndefined();
  });
});

const wideHere = { onReach: vi.fn(), onSun: vi.fn(), onRange: vi.fn() };

/** The wide screen's column, with the same Layers and Tools lists as the phone's sheets, as popovers. */
function Wide({ overrides = {} }: { overrides?: Partial<MapToolsInput> }) {
  const [at, setAt] = useState<"top" | "offline" | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const tools = mapTools(input(overrides));
  return (
    <WideMapButtons
      view={tools}
      layers={
        <LayersSheet
          at={at}
          onAt={setAt}
          tools={tools}
          things={<p>Heard on the radio</p>}
          offline={<p>What covers this view</p>}
          trigger={<NamedMapButton icon={null} word="Layers" />}
        />
      }
      tools={
        <ToolsSheet
          open={toolsOpen}
          onOpenChange={setToolsOpen}
          tools={tools}
          here={wideHere}
          trigger={<NamedMapButton icon={null} word="Tools" />}
        />
      }
      onZoomIn={() => {}}
      onZoomOut={() => {}}
      disabled={false}
    />
  );
}

describe("the named buttons over a wide map", () => {
  it("names every button in words under its icon: Layers, Tools, Where I am, North up while turned, and the zooms", () => {
    render(<Wide overrides={{ rotated: true }} />);
    const named: Array<[string, string]> = [
      ["Layers", "Layers"],
      ["Tools", "Tools"],
      ["Show where I am", "Where I am"],
      ["North up", "North up"],
      ["Zoom in", "Zoom in"],
      ["Zoom out", "Zoom out"],
    ];
    for (const [name, word] of named) expect(screen.getByRole("button", { name })).toHaveTextContent(word);
    expect(screen.getByRole("button", { name: "Show where I am" })).toHaveAttribute("aria-pressed", "false");
    // No column of icons, no More.
    expect(screen.queryByRole("button", { name: "More map tools" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Measure a distance" })).toBeNull();
  });

  it("shows on Tools which tool is in hand, by its icon and in its name", () => {
    const { rerender } = render(<WideToolsButton tools={mapTools(input())} />);
    expect(screen.getByRole("button", { name: "Tools" })).not.toHaveAttribute("data-in-hand");
    rerender(<WideToolsButton tools={mapTools(input({ tool: "measure" }))} />);
    const button = screen.getByRole("button", { name: "Tools: Measure a distance, in hand" });
    expect(button).toHaveAttribute("data-in-hand");
    expect(button).toHaveTextContent("Tools");
    // A layer switched on is not a tool in hand.
    rerender(<WideToolsButton tools={mapTools(input({ contours: true }))} />);
    expect(screen.getByRole("button", { name: "Tools" })).not.toHaveAttribute("data-in-hand");
  });

  it("leaves North up out while the map points north", () => {
    render(<Wide />);
    expect(screen.queryByRole("button", { name: "North up" })).toBeNull();
  });

  it("opens the same Layers list as the phone's sheet in a popover, with Offline maps a page inside it", async () => {
    render(<Wide />);
    await userEvent.click(screen.getByRole("button", { name: "Layers" }));
    const popover = await screen.findByRole("dialog", { name: "Layers" });
    for (const heading of ["Map style", "Shown on the map", "Things on the map"])
      expect(within(popover).getByRole("heading", { name: heading })).toBeInTheDocument();
    expect(within(popover).getByRole("switch", { name: "Hill shading" })).toBeInTheDocument();
    await userEvent.click(within(popover).getByRole("button", { name: /^Offline maps/ }));
    const offline = await screen.findByRole("dialog", { name: "Offline maps" });
    expect(within(offline).getByText("What covers this view")).toBeInTheDocument();
    await userEvent.click(within(offline).getByRole("button", { name: "Layers" }));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Layers" })).toHaveFocus();
  });

  it("opens the same Tools list in a popover, and takes a tool up from it", async () => {
    const onToolChange = vi.fn();
    render(<Wide overrides={{ onToolChange }} />);
    await userEvent.click(screen.getByRole("button", { name: "Tools" }));
    const popover = await screen.findByRole("dialog", { name: "Tools" });
    expect(within(popover).getByRole("button", { name: /^Reachable from here/ })).toBeInTheDocument();
    await userEvent.click(within(popover).getByRole("button", { name: /^Measure a distance/ }));
    await waitFor(() => expect(onToolChange).toHaveBeenCalledWith("measure"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
