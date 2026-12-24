/**
 * Drawing a route on a phone: the bar is the route's name and length, the name renamed by a
 * press; the sheet adds the centre, undoes and redoes, raises the details, and Done saves,
 * asking for a name first when there is none.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LatLon } from "@/lib/map/geo";
import { DrawBar, DrawSheet, drawDetail } from "./draw-task";
import { type Drawing, useDraw } from "./use-draw";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

afterEach(() => sessionStorage.clear());

interface HarnessProps {
  engine: { getCenter: () => LatLon; focus: () => void; setRoute: () => void; on: () => () => void };
  saveRoute: { mutate: (...args: unknown[]) => void; reset: () => void; isPending: boolean; isError: boolean; error: null };
  start: LatLon[];
  onDrawing: (drawing: Drawing) => void;
}

function Harness({ engine, saveRoute, start, onDrawing }: HarnessProps) {
  const drawing = useDraw({
    // biome-ignore lint/suspicious/noExplicitAny: the fake engine and mutation have what the hook uses
    engine: engine as any,
    // biome-ignore lint/suspicious/noExplicitAny: as above
    saveRoute: saveRoute as any,
    setTool: () => {},
    setPanel: () => {},
    setDetent: () => {},
    clearHand: () => {},
    leave: (then: () => void) => then(),
    openTrack: () => {},
  });
  onDrawing(drawing);
  // biome-ignore lint/correctness/useExhaustiveDependencies: taken up once, as the Tools sheet does
  useEffect(() => drawing.startDrawing(start), []);
  return (
    <>
      <DrawBar drawing={drawing} />
      <DrawSheet drawing={drawing} engine={engine} terrain={null} />
    </>
  );
}

function setUp(start: LatLon[] = []) {
  let centre: LatLon = { lat: 51, lon: -1 };
  const engine = { getCenter: () => centre, focus: vi.fn(), setRoute: vi.fn(), on: vi.fn(() => () => {}) };
  const saveRoute = { mutate: vi.fn(), reset: vi.fn(), isPending: false, isError: false, error: null };
  let latest: Drawing | null = null;
  render(<Harness engine={engine} saveRoute={saveRoute} start={start} onDrawing={(drawing) => (latest = drawing)} />);
  return {
    saveRoute,
    drawing: () => latest!,
    moveTo: (next: LatLon) => {
      centre = next;
    },
  };
}

describe("drawing a route on a phone", () => {
  it("says what to do until there is a leg, then the length and the points", () => {
    expect(drawDetail(0, 0)).toMatch(/the map to place the first point$/);
    expect(drawDetail(1, 0)).toBe("First point placed. Place the next one");
    expect(drawDetail(3, 2500)).toBe("2.50 km (1.55 mi) · 3 points");
  });

  it("adds the centre, undoes and redoes, and Done asks for a name in the bar before it saves", async () => {
    const user = userEvent.setup();
    const { saveRoute, moveTo } = setUp();
    expect(screen.getByRole("heading", { name: "Draw a route" })).toBeInTheDocument();
    // The words on the name's button are in its name.
    expect(screen.getByRole("button", { name: "Draw a route, name this route" })).toBeInTheDocument();
    expect(screen.getAllByRole("button")[0]).toHaveAccessibleName("Stop drawing");
    expect(screen.getByRole("button", { name: /Done/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Add centre" }));
    moveTo({ lat: 51.01, lon: -1 });
    await user.click(screen.getByRole("button", { name: "Add centre" }));
    expect(screen.getByText("1.11 km (0.69 mi) · 2 points")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByText("First point placed. Place the next one")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Redo" }));
    expect(screen.getByText("1.11 km (0.69 mi) · 2 points")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Done/ }));
    const field = screen.getByRole("textbox", { name: "Name" });
    expect(field).toHaveFocus();
    await user.type(field, "Ridge from the car park{Enter}");
    expect(saveRoute.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Ridge from the car park", points: [expect.anything(), expect.anything()] }),
      expect.anything(),
    );
  });

  it("saves a measured path handed over with Save as a route once it is named in the bar, not only names it", async () => {
    const user = userEvent.setup();
    const { saveRoute } = setUp([
      { lat: 51, lon: -1 },
      { lat: 51.01, lon: -1 },
    ]);
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Ridge walk{Enter}");
    expect(saveRoute.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Ridge walk", points: [expect.anything(), expect.anything()] }),
      expect.anything(),
    );
  });

  it("renames by pressing the name in the bar, and has the details behind a raise", async () => {
    const user = userEvent.setup();
    const { drawing } = setUp([
      { lat: 51, lon: -1 },
      { lat: 51.01, lon: -1 },
    ]);
    // A measured path handed over to be saved is named first: the field is in the bar at once, with the keyboard.
    const field = screen.getByRole("textbox", { name: "Name" });
    expect(field).toHaveFocus();
    await user.type(field, "Ridge walk{Enter}");
    expect(drawing().routeDraft?.name).toBe("Ridge walk");
    // The request is spent: it does not ask again, and the keyboard is back on the name.
    expect(drawing().nameRequested).toBe(false);
    expect(screen.getByRole("button", { name: "Rename “Ridge walk”" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Rename “Ridge walk”" }));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Ridge walk");
    await user.click(screen.getByRole("button", { name: "Keep the name as it was" }));

    await user.click(screen.getByRole("button", { name: "Details" }));
    const details = screen.getByRole("region", { name: "Route details" });
    expect(details).toHaveAttribute("data-full");
    expect(screen.getByRole("list", { name: "Points of the route, in order" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Routes" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to the map" }));
    expect(screen.getByRole("region", { name: "Draw a route" })).toBeInTheDocument();
  });
});
