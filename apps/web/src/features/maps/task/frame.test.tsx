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
import { useTaskFocus } from "./use-task-focus";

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

/** A sheet whose Rename opens a field in it, as Directions' does once a route is saved. */
function Renamed() {
  const [open, setOpen] = useState(false);
  return (
    <TaskSheet label="Directions">
      <button type="button" onClick={() => setOpen(true)}>
        Rename
      </button>
      {open ? <input aria-label="Name" /> : null}
    </TaskSheet>
  );
}

describe("a task's sheet that can be raised", () => {
  it("has a handle that is a 44 px target, not the 24 px of the bar drawn on it", () => {
    render(
      <Frame>
        <TaskSheet label="Hut" raised={false} onRaise={() => {}}>
          <p>Name</p>
        </TaskSheet>
      </Frame>,
    );
    // Laid out by its classes (jsdom draws nothing): at least 2.75rem tall, as the sheet's other targets are.
    const handle = screen.getByRole("button", { name: /^Panel height: half/ });
    expect(handle.className).toMatch(/(^|\s)min-h-11(\s|$)/);
    // Over nothing the sheet holds: laid over the top of the form, it took the presses meant for what scrolled under it.
    expect(handle.className).not.toMatch(/(^|\s)-m[ty]?b?-/);
    // And no taller for it: what follows the handle loses its own top padding (sheetPad's 12 px), as the handle's
    // lower half is that room already.
    expect(screen.getByRole("region", { name: "Hut" }).className).toMatch(/(^|\s)\[&>button\+\*\]:pt-0(\s|$)/);
  });

  it("keeps the top padding of what it holds when it has no handle", () => {
    render(
      <Frame>
        <TaskSheet label="Hut">
          <p>Name</p>
        </TaskSheet>
      </Frame>,
    );
    expect(screen.getByRole("region", { name: "Hut" }).className).not.toMatch(/pt-0/);
  });
});

describe("a task's sheet with a phone's keyboard up", () => {
  it("stands on the keyboard and takes what is left above it while a field in it is typed in (the place's Name and Note)", async () => {
    // A stand-in for Safari's keyboard: the visual viewport is 364 px of a 664 px screen; the map area runs 116 to 664.
    const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 664 });
    vi.stubGlobal("visualViewport", viewport);
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return (this.dataset.testid === "area" ? { top: 116, bottom: 664, height: 548 } : { top: 0, bottom: 0, height: 0 }) as DOMRect;
    });
    render(
      <div data-testid="area">
        <TaskSheet label="Hut">
          <label>
            Name <input />
          </label>
          <label>
            Note <textarea />
          </label>
        </TaskSheet>
      </div>,
    );
    const sheet = screen.getByRole("region", { name: "Hut" });
    const frame = () => new Promise((done) => requestAnimationFrame(() => done(null)));
    for (const name of ["Name", "Note"]) {
      viewport.height = 664;
      screen.getByRole("textbox", { name }).focus();
      viewport.height = 364;
      viewport.dispatchEvent(new Event("resize"));
      await frame();
      await frame();
      expect(sheet.style.bottom, name).toBe("300px");
      expect(sheet.style.maxHeight, name).toBe("248px");
      // The keyboard put away: the sheet stands on the foot again.
      (document.activeElement as HTMLElement).blur();
      await frame();
      await frame();
      expect(sheet.style.bottom, name).toBe("");
    }
    rect.mockRestore();
  });
});

function Focusing({ task }: { task: string | null }) {
  useTaskFocus(task);
  return (
    <>
      <button type="button" data-map-tools="">
        Tools
      </button>
      {task ? <TaskBar title="Measure" closeLabel="Stop measuring" onClose={() => {}} /> : null}
    </>
  );
}

describe("the keyboard as a task comes and goes", () => {
  it("goes to the task's heading when it is taken up, and back to Tools when it is put away, never the page", async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => done(null)));
    const { rerender } = render(<Focusing task={null} />);
    rerender(<Focusing task="measure" />);
    await frame();
    expect(screen.getByRole("heading", { name: "Measure" })).toHaveFocus();
    rerender(<Focusing task={null} />);
    await frame();
    expect(screen.getByRole("button", { name: "Tools" })).toHaveFocus();
  });
});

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

  it("moves what floats over the map as soon as what the sheet holds grows, not a frame later", async () => {
    // No resize is ever told, and no frame comes: only what the sheet holds changes.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    let tall = 120;
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const height = this.dataset.taskSheet === undefined ? 0 : tall;
      return { top: 0, bottom: height, left: 0, right: 0, width: 0, height, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    try {
      render(
        <Frame>
          <Renamed />
        </Frame>,
      );
      const map = screen.getByTestId("map");
      expect(map.style.getPropertyValue("--sheet-height")).toBe("120px");
      tall = 200;
      await userEvent.click(screen.getByRole("button", { name: "Rename" }));
      expect(screen.getByRole("textbox", { name: "Name" })).toBeInTheDocument();
      expect(map.style.getPropertyValue("--sheet-height")).toBe("200px");
      expect(document.documentElement.style.getPropertyValue("--sheet-toast-lift")).toBe("200px");
    } finally {
      rect.mockRestore();
    }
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
