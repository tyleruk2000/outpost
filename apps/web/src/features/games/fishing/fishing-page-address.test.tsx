/**
 * The Fishing screen when the address changes under a visit: the browser's Back asks before it packs up.
 * The clock is faked and the seed fixed (fishing-page.testing.tsx).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { loadFishData } from "./data";
import FishingPage from "./fishing-page";
import {
  begin,
  castAndWaitForBite,
  down,
  fixedClockAndSeed,
  keptSession,
  keptVisits,
  LAKE,
  said,
  status,
  up,
  wait,
} from "./fishing-page.testing";

fixedClockAndSeed();

describe("Fishing, when the address changes under a visit", () => {
  const OTHER = "/games/fishing?region=europe&water=fresh&kind=lake&place=43";
  /**
   * The screen as the app draws it, in a router that can ask before a move (main.tsx): at the lake, place 42, with
   * place 43 behind it in the browser's history, and the list of games as another screen.
   */
  async function showWithHistory() {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ results: [] }), { headers: { "content-type": "application/json" } }))),
    );
    const router = createMemoryRouter(
      [
        { path: "/games/fishing", element: <FishingPage /> },
        { path: "/games", element: <h1>Games</h1> },
      ],
      { initialEntries: [OTHER, LAKE], initialIndex: 1 },
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await act(async () => {
      await loadFishData();
    });
    screen.getByTestId("fishing-status");
    return router;
  }
  type Router = Awaited<ReturnType<typeof showWithHistory>>;
  /** The browser's Back button. */
  const back = (router: Router) =>
    act(async () => {
      await router.navigate(-1);
    });
  const seedInAddress = (router: Router) => new URLSearchParams(router.state.location.search).get("place");
  const ask = () => screen.getByRole("alertdialog", { name: "Pack up here and go there?" });
  function cast() {
    down();
    wait(400);
    up();
  }

  it("asks before the browser's Back packs up the visit, as Go back does, and stays or goes as answered", async () => {
    const router = await showWithHistory();
    begin("unhurried");
    cast();
    const visit = keptSession().id;
    await back(router);
    // Asked in the words Go back asks in; nothing has happened to the visit yet.
    expect(ask()).toHaveTextContent(
      /^Pack up here and go there\?Your rods are out at .*\. Going to .*, place 43, packs them up; the visit is kept under Past visits\./,
    );
    expect(seedInAddress(router)).toBe("42");
    expect(keptSession().id).toBe(visit);
    expect(keptVisits().visits[0].endedAt).toBeNull();

    fireEvent.click(within(ask()).getByRole("button", { name: "Keep fishing here" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(seedInAddress(router)).toBe("42");
    expect(screen.getByText(/ · place 42 · Unhurried$/)).toBeInTheDocument();
    expect(keptSession().id).toBe(visit);

    await back(router);
    await act(async () => {
      fireEvent.click(within(ask()).getByRole("button", { name: "Pack up and go" }));
    });
    expect(seedInAddress(router)).toBe("43");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(status()).toHaveTextContent("How long have you got?");
    expect(screen.getByText(/ · place 43$/)).toBeInTheDocument();
    // Packed up as Pack up does it: kept under Past visits, and no visit in progress.
    expect(keptSession()).toBeNull();
    expect(keptVisits().visits).toHaveLength(1);
    expect(keptVisits().visits[0]).toMatchObject({ id: visit, endedAt: expect.any(Number) });
  });

  it("packs nothing up by Back with a fish on the line, and says so", async () => {
    const router = await showWithHistory();
    begin("quick");
    castAndWaitForBite();
    down();
    expect(status()).toHaveTextContent(/^Fish on!/);
    await back(router);
    await act(async () => {
      fireEvent.click(within(ask()).getByRole("button", { name: "Pack up and go" }));
    });
    expect(seedInAddress(router)).toBe("42");
    expect(said()).toMatch(/Not gone: a fish is on the line here\. Go back once it is landed or lost\./);
    expect(keptSession().place.seed).toBe(42);
    up();
  });

  it("does not ask with no visit in progress, nor when Back leaves for another screen (the rods stay out)", async () => {
    const router = await showWithHistory();
    await back(router);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(seedInAddress(router)).toBe("43");
    begin("patient");
    cast();
    const visit = keptSession().id;
    await act(async () => {
      await router.navigate("/games");
    });
    expect(screen.getByRole("heading", { name: "Games" })).toBeInTheDocument();
    expect(keptSession().id).toBe(visit);
    expect(keptVisits().visits[0].endedAt).toBeNull();
  });

  it("does not ask when the page itself moves on: Another place packs up and goes", async () => {
    const router = await showWithHistory();
    begin("quick");
    cast();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Another place" }));
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(seedInAddress(router)).not.toBe("42");
    expect(keptSession()).toBeNull();
  });
});
