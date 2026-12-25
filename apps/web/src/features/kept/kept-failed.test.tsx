/**
 * The kept app's own files could not be fetched: the page is a newer build than the copy
 * kept on this device (Outpost was updated, and the new copy had not finished when the
 * server went out of reach). Plain words and a reload, which opens the kept copy.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/events", () => ({ useServerConnection: () => false, useServerEvent: () => {} }));
vi.mock("./out-of-reach-app", () => {
  throw new TypeError("Failed to fetch dynamically imported module: https://outpost.lan/assets/out-of-reach-app-NEW.js");
});

afterEach(() => vi.restoreAllMocks());

describe("the kept app's files missing from this device", () => {
  it("says what happened in plain words and offers a reload, instead of an error with no way out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { OutOfReach } = await import("./reach");
    render(
      <MemoryRouter initialEntries={["/maps"]}>
        <OutOfReach onReachable={() => {}} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { name: /What is kept on this \w+ could not be opened/ })).toBeInTheDocument();
    expect(screen.getByText(/Reloading opens the copy kept on this \w+/)).toBeInTheDocument();
    const reload = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, reload });
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(reload).toHaveBeenCalledOnce();
    // Trying again asks for the files once more; here they are still missing, and it says so again.
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: /could not be opened/ })).toBeInTheDocument();
  });
});
