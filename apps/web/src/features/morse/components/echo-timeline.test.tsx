import { analyzeKeying, type KeyedMark, standardTiming, timelineTracks } from "@outpost/shared";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EchoTimeline } from "./echo-timeline";

describe("played against keyed, element by element", () => {
  it("on a phone is a list, a row for each element, instead of a table that scrolls sideways", () => {
    const timing = standardTiming(20);
    // "A" keyed a little slow: a dit then a dah.
    const marks: KeyedMark[] = [
      { downAt: 0, upAt: 70, element: "dit" },
      { downAt: 140, upAt: 330, element: "dah" },
    ];
    const tracks = timelineTracks("A", timing, marks);
    render(<EchoTimeline tracks={tracks} analysis={analyzeKeying(marks, timing, { target: "A" })} />);
    const list = screen.getByRole("list", { name: "Each element played and keyed" });
    expect(list).toHaveClass("md:hidden");
    expect(screen.getByRole("region", { name: "Each element played and keyed" })).toHaveClass("max-md:hidden");
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(tracks.rows.length);
    expect(within(rows[1]!).getByText("You keyed").nextElementSibling).toHaveTextContent(/^dah 190 ms/);
  });
});
