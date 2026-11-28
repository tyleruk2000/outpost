/**
 * The frame of a task on a phone: its bar goes to the top of the screen, its sheet tells the
 * screen how tall it is, the bar's close button leads, and a name in the bar is renamed by pressing it.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskFrameProvider, TaskSheet } from "./frame";
import { NameToRename } from "./name-to-rename";
import { phoneTaskOf } from "./task";
import { RenameBar, TaskBar } from "./task-bar";

afterEach(() => vi.unstubAllGlobals());

function Frame({ children, onHeight = () => {} }: { children: React.ReactNode; onHeight?: (height: number) => void }) {
  const [bar, setBar] = useState<HTMLElement | null>(null);
  return (
    <TaskFrameProvider value={{ bar, onHeight }}>
      <div data-testid="top" ref={setBar} />
      <div data-testid="map">{children}</div>
    </TaskFrameProvider>
  );
}

function Renaming() {
  const [name, setName] = useState("Ridge walk");
  const [renaming, setRenaming] = useState(false);
  return renaming ? (
    <RenameBar
      name={name}
      onSave={(next) => {
        setName(next);
        setRenaming(false);
      }}
      onCancel={() => setRenaming(false)}
    />
  ) : (
    <TaskBar title={name} closeLabel="Stop drawing" onClose={() => {}} onRename={() => setRenaming(true)} />
  );
}

describe("the frame of a task", () => {
  it("puts the task's bar at the top of the screen, wherever the task is mounted", () => {
    render(
      <Frame>
        <TaskBar title="Measure" detail="1.2 km" closeLabel="Stop measuring" onClose={() => {}} />
      </Frame>,
    );
    const bar = screen.getByText("Measure").closest("header");
    expect(screen.getByTestId("top")).toContainElement(bar);
    expect(screen.getByTestId("map")).toBeEmptyDOMElement();
    // The close button leads: the way out is the bar's first control.
    expect(screen.getAllByRole("button")[0]).toHaveAccessibleName("Stop measuring");
    expect(screen.getByText("1.2 km")).toBeInTheDocument();
  });

  it("tells the screen how tall the task's sheet is, and that it has gone", () => {
    let observed: (() => void) | null = null;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observed = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const onHeight = vi.fn();
    const own = vi.fn();
    const { unmount } = render(
      <Frame onHeight={onHeight}>
        <TaskSheet label="Measure" onHeight={own}>
          <p>What was measured</p>
        </TaskSheet>
      </Frame>,
    );
    expect(observed).not.toBeNull();
    expect(screen.getByRole("region", { name: "Measure" })).toBeInTheDocument();
    expect(onHeight).toHaveBeenCalledWith(0, false);
    expect(own).toHaveBeenCalledWith(0);
    onHeight.mockClear();
    unmount();
    expect(onHeight).toHaveBeenCalledWith(0, false);
  });

  it("renames by pressing the name: one plain field with the name in it, and Save", async () => {
    const user = userEvent.setup();
    render(<Renaming />);
    await user.click(screen.getByRole("button", { name: "Rename “Ridge walk”" }));
    const field = screen.getByRole("textbox", { name: "Name" });
    expect(field).toHaveFocus();
    expect(field).toHaveValue("Ridge walk");
    await user.clear(field);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.type(field, "Ridge walk, the long way{Enter}");
    expect(screen.getByRole("button", { name: "Rename “Ridge walk, the long way”" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Rename/ }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), " and back");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Rename “Ridge walk, the long way”" })).toBeInTheDocument();
  });

  it("renames a thing on its Details page by pressing its name: one plain field and Save, Escape leaving it as it was", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn((_name: string, done: () => void) => done());
    render(<NameToRename name="Ridge walk" onSave={onSave} />);
    expect(screen.getByRole("heading", { name: "Ridge walk" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Rename “Ridge walk”" }));
    const field = screen.getByRole("textbox", { name: "Name" });
    expect(field).toHaveFocus();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(onSave).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Rename “Ridge walk”" }));
    await user.clear(screen.getByRole("textbox", { name: "Name" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Ridge walk, the long way{Enter}");
    expect(onSave).toHaveBeenCalledWith("Ridge walk, the long way", expect.any(Function));
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
  });

  it("says which task is in hand on a phone, and none on a wide screen", () => {
    expect(phoneTaskOf({ isDesktop: false, directions: true, tool: "browse" })).toBe("directions");
    expect(phoneTaskOf({ isDesktop: false, directions: false, tool: "browse" })).toBeNull();
    expect(phoneTaskOf({ isDesktop: false, directions: false, tool: "measure" })).toBe("measure");
    expect(phoneTaskOf({ isDesktop: true, directions: true, tool: "measure" })).toBeNull();
    for (const tool of ["draw", "sight", "print"] as const) expect(phoneTaskOf({ isDesktop: false, directions: false, tool })).toBe(tool);
    // A place being saved, changed or moved is a task, from "Save a place" until it is saved or put away.
    expect(phoneTaskOf({ isDesktop: false, directions: false, tool: "add-place" })).toBe("place");
    expect(phoneTaskOf({ isDesktop: false, directions: false, tool: "browse", place: true })).toBe("place");
    // Finding where you are from bearings keeps its card.
    expect(phoneTaskOf({ isDesktop: false, directions: false, tool: "resection" })).toBeNull();
  });
});
