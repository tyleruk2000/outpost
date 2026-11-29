/**
 * Back on Maps in a real (jsdom) history, through the router: an open card gets an entry, Back closes it without the
 * router moving to another location key, and the card's own Close takes the entry back.
 */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createBrowserRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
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
    window.history.replaceState(null, "", "/maps");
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
});
