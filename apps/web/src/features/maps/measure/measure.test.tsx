/**
 * Measure on a phone: presses on the map set the points, the bar keeps the running total, the
 * sheet adds the centre, undoes and clears, and hands a path of two points or more on.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import type { LatLon } from "@/lib/map/geo";
import { MeasureBar, MeasureSheet, measureDetail } from "./measure-task";
import { useMeasure } from "./use-measure";

function fakeEngine(centre: LatLon) {
  const clicks = new Set<(event: { position: LatLon }) => void>();
  return {
    getCenter: () => centre,
    setOverlay: vi.fn(),
    on: vi.fn((_name: string, handler: (event: { position: LatLon }) => void) => {
      clicks.add(handler);
      return () => clicks.delete(handler);
    }),
    press: (position: LatLon) =>
      act(() => {
        for (const handler of clicks) handler({ position });
      }),
  };
}

function Measuring({
  engine,
  active = true,
  onSaveAsRoute = () => {},
  onSight = () => {},
}: {
  engine: ReturnType<typeof fakeEngine>;
  active?: boolean;
  onSaveAsRoute?: () => void;
  onSight?: () => void;
}) {
  // biome-ignore lint/suspicious/noExplicitAny: the fake engine has the three methods the hook uses
  const measure = useMeasure({ engine: engine as any, active });
  return (
    <>
      <MeasureBar measure={measure} onClose={() => {}} />
      <MeasureSheet measure={measure} onSaveAsRoute={onSaveAsRoute} onSight={onSight} />
    </>
  );
}

describe("Measure on a phone", () => {
  it("says what to do until there is a leg, then the running total", () => {
    expect(measureDetail(0, 0)).toMatch(/the map to set the first point$/);
    expect(measureDetail(1, 0)).toMatch(/^First point set/);
    expect(measureDetail(3, 1234)).toBe("1.23 km (0.77 mi)");
  });

  it("adds a point for each press on the map and for the centre, undoes, clears and hands the path on", async () => {
    const user = userEvent.setup();
    const engine = fakeEngine({ lat: 51.01, lon: -1 });
    const onSaveAsRoute = vi.fn();
    const onSight = vi.fn();
    render(<Measuring engine={engine} onSaveAsRoute={onSaveAsRoute} onSight={onSight} />);
    expect(screen.getByRole("button", { name: "Stop measuring" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save as a route" })).toBeNull();

    engine.press({ lat: 51, lon: -1 });
    expect(screen.getAllByText(/^First point set/)).not.toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Add centre" }));
    // About 1.11 km north: in the bar, and said in the sheet.
    expect(screen.getByText("1.11 km (0.69 mi)")).toBeInTheDocument();
    expect(screen.getByText(/^1\.11 km \(0\.69 mi\)\.$/)).toHaveClass("sr-only");
    expect(screen.getByText(/^One leg, last leg heading/)).toBeInTheDocument();
    // A true bearing, said so, as Outdoors and the solar clock say it (outpost-chj7).
    expect(screen.getByText(/^One leg, last leg heading/)).toHaveTextContent(/heading 0° N \(true\)$/);
    expect(engine.setOverlay).toHaveBeenLastCalledWith("o-measure", expect.objectContaining({ type: "FeatureCollection" }));

    await user.click(screen.getByRole("button", { name: "Save as a route" }));
    expect(onSaveAsRoute).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Check line of sight" }));
    expect(onSight).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getAllByText(/^First point set/)).not.toHaveLength(0);
    // Called what the other tasks call it, Directions and Line of sight: it was "Clear" here alone (outpost-6dsx).
    await user.click(screen.getByRole("button", { name: "Start again" }));
    expect(screen.getByText(/the map to set the first point, or move the map/)).toBeInTheDocument();
  });

  it("hears no presses and forgets its points while it is put down", () => {
    const engine = fakeEngine({ lat: 0, lon: 0 });
    const { rerender } = render(<Measuring engine={engine} />);
    engine.press({ lat: 51, lon: -1 });
    engine.press({ lat: 51.01, lon: -1 });
    expect(screen.getByText("1.11 km (0.69 mi)")).toBeInTheDocument();
    rerender(<Measuring engine={engine} active={false} />);
    engine.press({ lat: 52, lon: -1 });
    rerender(<Measuring engine={engine} />);
    expect(screen.getByText(/the map to set the first point, or move the map/)).toBeInTheDocument();
  });
});
