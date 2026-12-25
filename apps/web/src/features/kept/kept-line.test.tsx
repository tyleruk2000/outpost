/**
 * The line that says the server is out of reach. On the kept map it is one short line, with what it means behind
 * it, so a small phone keeps its map (it took a third of one); elsewhere it says it all (outpost-sywc).
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/misc";
import { installFakeCaches } from "./fake-caches";
import { forgetOutboxSnapshot } from "./outbox";
import { forgetKeptSnapshot } from "./store";

vi.mock("./kept-map-screen", () => ({ default: () => <h1>Kept map</h1> }));
vi.mock("@/lib/events", () => ({ useServerConnection: () => false, useServerEvent: () => {} }));

let restore: () => void;
beforeEach(() => {
  ({ restore } = installFakeCaches());
  forgetKeptSnapshot();
  forgetOutboxSnapshot();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }),
  );
});
afterEach(() => {
  restore();
  vi.unstubAllGlobals();
});

async function showAt(at: string) {
  const { default: OutOfReachApp } = await import("./out-of-reach-app");
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[at]}>
        <OutOfReachApp onReachable={() => {}} />
      </MemoryRouter>
    </TooltipProvider>,
  );
}

describe("the out-of-reach line", () => {
  it("is one short line on the kept map, with what it means behind a button", async () => {
    await showAt("/maps");
    await screen.findByRole("heading", { name: "Kept map" });
    const line = screen.getByRole("status");
    expect(line).toHaveTextContent("The server is out of reach.");
    expect(line).not.toHaveTextContent("Showing what is kept");
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    const more = screen.getByRole("button", { name: "What this means" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(line).toHaveTextContent(/Showing what is kept on this \w+\. What is written or changed here is sent when it is back in reach\./);
    await userEvent.click(more);
    expect(line).not.toHaveTextContent("Showing what is kept");
  });

  it("says it all on the other kept screens", async () => {
    await showAt("/kept");
    const line = await screen.findByRole("status");
    expect(line).toHaveTextContent(/The server is out of reach\. Showing what is kept on this \w+\./);
    expect(screen.queryByRole("button", { name: "What this means" })).toBeNull();
  });
});
