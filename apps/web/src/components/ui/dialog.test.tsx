/**
 * Most dialogs here are opened from state, by a button's onClick or a menu item, not by a
 * `DialogTrigger`. Radix gives focus back only to a trigger of its own, so when one of
 * them closed, focus fell to the top of the page and a keyboard user lost their place.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogFooter } from "./dialog";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "./menu";

function FromButton({ autoFocusField = false }: { autoFocusField?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button">Before</button>
      <button type="button" onClick={() => setOpen(true)}>
        Add location
      </button>
      {/* Put on the page only while open, as several screens do, so it leaves with no closing animation. */}
      {open ? (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent title="Add a storage location">
            <DialogBody>
              <input aria-label="Folder" autoFocus={autoFocusField} />
            </DialogBody>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

function FromMenu() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Menu>
        <MenuTrigger>Actions</MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={() => setOpen(true)}>Remove</MenuItem>
        </MenuContent>
      </Menu>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Remove this location?"
        description="Its files stay where they are."
        confirmLabel="Remove location"
        onConfirm={() => setOpen(false)}
      />
    </>
  );
}

/**
 * Find in layers on a phone: its row closes the Layers sheet and opens a field in the bar, which takes the
 * keyboard as it comes. Focus was given back after it, at a moment of its own, and the field lost it.
 */
function OpensAField() {
  const [open, setOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Layers
      </button>
      {finding ? <FocusedOnArrival /> : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Layers">
          <DialogBody>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setFinding(true);
              }}
            >
              Find in layers
            </button>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
function FocusedOnArrival() {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  return <input ref={field} aria-label="Find in layers" />;
}

describe("dialogs give focus back", () => {
  it("to the button that opened one, when it closes with Escape", async () => {
    const user = userEvent.setup();
    render(<FromButton />);
    const opener = screen.getByRole("button", { name: "Add location" });
    opener.focus();
    await user.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Add a storage location" });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    // Described by nothing rather than by its own title a second time.
    expect(dialog).not.toHaveAttribute("aria-describedby");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("to the button, when a field in the dialog took focus as it opened", async () => {
    const user = userEvent.setup();
    render(<FromButton autoFocusField />);
    const opener = screen.getByRole("button", { name: "Add location" });
    opener.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("textbox", { name: "Folder" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("to the menu's button, when a confirmation opened from a menu item closes", async () => {
    const user = userEvent.setup();
    render(<FromMenu />);
    const trigger = screen.getByRole("button", { name: "Actions" });
    trigger.focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remove this location?" });
    expect(confirm).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("not over a field the closing press opened elsewhere: it keeps the focus it took", async () => {
    const user = userEvent.setup();
    render(<OpensAField />);
    const opener = screen.getByRole("button", { name: "Layers" });
    opener.focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("button", { name: "Find in layers" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // Radix gives focus back a moment after the dialog has gone.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByRole("textbox", { name: "Find in layers" })).toHaveFocus();
  });
});

function KeptMounted() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Add
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Add to supplies">
          <DialogBody>Fields</DialogBody>
          <DialogFooter>Buttons</DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

describe("a dialog on a short screen", () => {
  it("is measured each time it opens, also when it stays on the page while closed", async () => {
    // A screen 420 px high with a header and footer of 150 px each: the body would be left 60 px.
    const style = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
      const real = style(element, pseudo);
      if (element instanceof HTMLElement && element.getAttribute("role") === "dialog") {
        return new Proxy(real, { get: (target, key) => (key === "maxHeight" ? "360px" : Reflect.get(target, key)) });
      }
      return real;
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const height = ["HEADER", "FOOTER"].includes(this.tagName) ? 150 : 0;
      return { height, width: 0, top: 0, left: 0, bottom: height, right: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const user = userEvent.setup();
    render(<KeptMounted />);
    await user.click(screen.getByRole("button", { name: "Add" }));
    // The whole dialog scrolls, so that its fields are not left a sliver between header and footer.
    expect(await screen.findByRole("dialog")).toHaveAttribute("data-cramped", "true");
    vi.restoreAllMocks();
  });
});

/** A message as sonner puts it on the page: outside every dialog, at the end of the body. */
function Message({ onHide }: { onHide: () => void }) {
  return (
    <section aria-label="Notifications">
      <ol data-sonner-toaster>
        <li data-sonner-toast>
          Nothing is downloaded yet.
          <button type="button" data-close-button aria-label="Hide this message" onClick={onHide}>
            ✕
          </button>
        </li>
      </ol>
    </section>
  );
}

describe("a message standing over a dialog", () => {
  it("takes its own presses: hiding it does not close the dialog under it, and a press on the page behind still does", async () => {
    const onHide = vi.fn();
    render(
      <>
        <FromButton />
        <Message onHide={onHide} />
      </>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Add location" }));
    await screen.findByRole("dialog", { name: "Add a storage location" });
    // The dialog listens for presses outside it a moment after it opens.
    await new Promise((resolve) => setTimeout(resolve, 10));

    // The dialog hides the rest of the page from assistive technology, the message with it: found by its mark.
    const hide = document.querySelector<HTMLElement>("[data-sonner-toast] [data-close-button]")!;
    fireEvent.pointerDown(hide);
    fireEvent.pointerUp(hide);
    fireEvent.click(hide);
    expect(onHide).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "Add a storage location" })).toBeInTheDocument();

    // A press anywhere else outside it closes it, as before.
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
