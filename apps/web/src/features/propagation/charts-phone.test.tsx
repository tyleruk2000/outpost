import { describe, expect, it } from "vitest";
import { placeLevelLabel } from "./charts";

// A chart 390 px wide, as on a phone: hours across from 40 to 370 px, 0 to 60 dB up from 160 to 10 px.
const x = (hour: number) => 40 + ((hour - 1) / 23) * 330;
const y = (value: number) => 10 + (1 - value / 60) * 150;
const place = (series: Array<Array<number | null>>) =>
  placeLevelLabel({
    series,
    levelY: y(45),
    x,
    y,
    left: 40,
    right: 370,
    labelWidth: Math.ceil("SSB voice needs 45 dB".length * 6.3),
    ceiling: 10,
    floor: 160,
  });
const hours = (at: (hour: number) => number | null) => Array.from({ length: 24 }, (_, index) => at(index + 1));

describe("the name of a level line on an hour chart", () => {
  it("stays at the right end, above the line, where nothing runs through it", () => {
    expect(place([hours(() => 20)])).toEqual({ x: 370, y: y(45) - 5, anchor: "end" });
  });

  it("moves clear of a prediction that crosses the level at 15:00, where it used to sit on the line", () => {
    const crossing = hours((hour) => (hour >= 14 && hour <= 18 ? 40 + (hour - 14) * 2.5 : 20));
    const placed = place([crossing]);
    expect(placed).not.toBeNull();
    expect(placed).not.toEqual({ x: 370, y: y(45) - 5, anchor: "end" });
    expect(placed?.anchor).toBe("start");
  });

  it("is given no place in the drawing where lines run just above and just below the level the whole day", () => {
    expect(place([hours(() => 47), hours(() => 42)])).toBeNull();
  });
});
