/**
 * Back on Maps in a real (jsdom) history, through the router: an open card gets an entry, Back closes it without the
 * router moving to another location key, and the card's own Close takes the entry back.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createBrowserRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { ToolsSheet } from "../browse/tools-sheet";
import type { MapTool } from "../map-chrome";
import { useBackLayer, useBackStack } from "./use-back";

function Card({ onClose }: { onClose: () => void }) {
  useBackLayer("card", onClose);
  return (
    <section aria-label="A card">
      <button type="button" onClick={onClose}>
        Close
      </button>
    </section>
  );
}

let keys: string[] = [];
function Maps() {
  useBackStack(true);
  const location = useLocation();
  keys.push(location.key);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open a card
      </button>
      {open ? <Card onClose={() => setOpen(false)} /> : null}
    </>
  );
}

afterEach(() => {
  keys = [];
});

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

describe("Back on Maps in the browser's history", () => {
  it("closes the card with Back, staying on Maps, and its Close takes the entry back", async () => {
    // A new entry at the end of the history, not the one a test before this left (which may have entries after it,
    // after its Back): the card's own entry then adds one to the history's length, whatever ran before.
    window.history.pushState(null, "", "/maps");
    const router = createBrowserRouter([{ path: "*", element: <Maps /> }]);
    render(<RouterProvider router={router} />);
    await settle();
    const before = window.history.length;
    await userEvent.click(screen.getByRole("button", { name: "Open a card" }));
    await settle();
    expect(window.history.length).toBe(before + 1);
    expect(window.history.state).toMatchObject({ outpostMaps: { depth: 1 } });
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole("region", { name: "A card" })).toBeNull());
    expect(window.location.pathname).toBe("/maps");
    expect(window.history.state).toMatchObject({ outpostMaps: { depth: 0 } });
    // The router saw a move within the same screen: the same location key throughout.
    expect(new Set(keys).size).toBe(1);

    await userEvent.click(screen.getByRole("button", { name: "Open a card" }));
    await settle();
    expect(window.history.state).toMatchObject({ outpostMaps: { depth: 1 } });
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(window.history.state).toMatchObject({ outpostMaps: { depth: 0 } }));
    router.dispose();
  });

  it("has the card's entry in the same task that shows the card: a Back straight after closes it", async () => {
    window.history.pushState(null, "", "/maps");
    const router = createBrowserRouter([{ path: "*", element: <Maps /> }]);
    render(<RouterProvider router={router} />);
    await settle();
    const open = screen.getByRole("button", { name: "Open a card" });
    // The press and what it shows, and nothing after them: no timer has had its turn.
    await act(async () => {
      fireEvent.pointerDown(open);
      fireEvent.click(open);
    });
    expect(screen.getByRole("region", { name: "A card" })).toBeInTheDocument();
    expect(window.history.state).toMatchObject({ outpostMaps: { depth: 1 } });
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole("region", { name: "A card" })).toBeNull());
    router.dispose();
  });
});

/** Tools, and the task a row of it takes up: the task's bar registers as Measure's does. */
function Task({ onClose }: { onClose: () => void }) {
  useBackLayer("measure", onClose);
  return <h2>Measure</h2>;
}
function MapsWithTools() {
  useBackStack(true);
  const [tools, setTools] = useState(false);
  const [measuring, setMeasuring] = useState(false);
  const measure: MapTool = { id: "measure", label: "Measure", icon: null, group: "tools", onPress: () => setMeasuring(true) };
  return (
    <>
      <button type="button" onClick={() => setTools(true)}>
        Tools
      </button>
      <ToolsSheet open={tools} onOpenChange={setTools} tools={[measure]} here={{ onReach() {}, onSun() {}, onRange() {} }} />
      {measuring ? <Task onClose={() => setMeasuring(false)} /> : null}
    </>
  );
}

describe("a tool taken up from the Tools sheet", () => {
  it("has its entry at once, in the sheet's place: Back straight after puts the tool down and stays on Maps", async () => {
    window.history.replaceState(null, "", "/maps");
    const router = createBrowserRouter([{ path: "*", element: <MapsWithTools /> }]);
    render(<RouterProvider router={router} />);
    await settle();
    await userEvent.click(screen.getByRole("button", { name: "Tools" }));
    await settle();
    expect(window.history.state).toMatchObject({ outpostMaps: { depth: 1 } });
    await userEvent.click(screen.getByRole("button", { name: /^Measure a distance/ }));
    await settle();
    expect(screen.getByRole("heading", { name: "Measure" })).toBeInTheDocument();
    // No press since: the entry must be there already.
    expect(window.history.state).toMatchObject({ outpostMaps: { depth: 1 } });
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Measure" })).toBeNull());
    expect(window.location.pathname).toBe("/maps");
    router.dispose();
  });
});
