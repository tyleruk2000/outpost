/**
 * The kept app on an iPhone held on its side: like the main app's shell, it keeps clear of the notch and the rounded
 * corners at the sides (`env(safe-area-inset-left/right)`), or its sidebar's names and the map's buttons lie under
 * them (outpost-sywc). jsdom works out no insets, so what is checked is that each edge asks for them.
 */
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/misc";
import { ThemeProvider } from "@/lib/theme";
import { installFakeCaches } from "./fake-caches";
import { forgetOutboxSnapshot } from "./outbox";
import { forgetKeptSnapshot } from "./store";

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
    <ThemeProvider>
      <TooltipProvider>
        <MemoryRouter initialEntries={[at]}>
          <OutOfReachApp onReachable={() => {}} />
        </MemoryRouter>
      </TooltipProvider>
    </ThemeProvider>,
  );
}

const classOf = (element: Element | null | undefined) => element?.getAttribute("class") ?? "";

describe("the kept app's edges", () => {
  it("keep the sidebar, the header, the bar and the status line clear of the sides", async () => {
    await showAt("/kept");
    await screen.findByRole("status");
    const [sidebar] = screen.getAllByRole("complementary", { name: "Main" });
    expect(classOf(sidebar)).toContain("env(safe-area-inset-left)");
    const header = document.querySelector("header");
    expect(classOf(header)).toContain("env(safe-area-inset-left)");
    expect(classOf(header)).toContain("env(safe-area-inset-right)");
    const bar = screen.getAllByRole("navigation", { name: "Main" }).find((nav) => nav.tagName === "NAV" && nav.closest("aside") === null);
    expect(classOf(bar)).toContain("env(safe-area-inset-left)");
    expect(classOf(bar)).toContain("env(safe-area-inset-right)");
    expect(classOf(screen.getByRole("status"))).toContain("env(safe-area-inset-right)");
  });

  it("keep the map's buttons and the cards at its foot clear of the sides", async () => {
    await showAt("/maps");
    const zoom = await screen.findByRole("button", { name: "Zoom in" }, { timeout: 5_000 });
    const corner = zoom.closest("div.absolute");
    expect(classOf(corner)).toContain("env(safe-area-inset-right)");
    const foot = document.querySelector("[data-kept-map-foot]");
    expect(classOf(foot)).toContain("env(safe-area-inset-left)");
    expect(classOf(foot)).toContain("env(safe-area-inset-right)");
  });
});
