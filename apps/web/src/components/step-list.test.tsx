import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StepList } from "./step-list";

describe("a wizard's step list", () => {
  it("marks the step a person is at, ticks those behind it and numbers the rest", () => {
    render(<StepList steps={["Choose files", "Check the plan", "Import"]} current={1} />);
    const steps = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual(["Choose files(done)", "2Check the plan", "3Import"]);
    expect(steps.map((step) => step.getAttribute("aria-current"))).toEqual([null, "step", null]);
    // The tick is a picture of what "(done)" says: hidden from a screen reader.
    expect(steps[0]!.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("has nothing ticked at the first step", () => {
    render(<StepList steps={["Where", "What to take"]} current={0} />);
    expect(screen.queryByText("(done)")).toBeNull();
    expect(screen.getByText("Where").closest("li")).toHaveAttribute("aria-current", "step");
  });
});
