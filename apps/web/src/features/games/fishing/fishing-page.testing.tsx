/**
 * What the tests of the Fishing screen share: the screen shown at a place on the data shipped with it, with the
 * clock faked and the seed fixed, and the hands that play it (a cast, a strike, a fish played in). The tests
 * are in four files so that they run side by side: fishing-page.test.tsx (the screen and one whole fight),
 * fishing-page-sessions.test.tsx, fishing-page-address.test.tsx and fishing-page-learning.test.tsx.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { loadFishData } from "./data";
import FishingPage, { newPageLoad, TICK_MS } from "./fishing-page";

/** A fixed clock and seed for every test of the file that calls this, and nothing left for the next. */
export function fixedClockAndSeed() {
  beforeEach(() => {
    localStorage.clear();
    // A fixed clock: time moves only when the test moves it.
    vi.useFakeTimers({ now: new Date("2026-11-29T10:00:00Z") });
    vi.spyOn(Math, "random").mockReturnValue(0.42);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    libraryHolds.found = [];
    searches.length = 0;
  });
}

export const LAKE = "/games/fishing?region=europe&water=fresh&kind=lake&place=42";

/** What this Outpost's search answers: nothing, unless a test says otherwise. */
export const libraryHolds: { found: Array<{ kind: string; entityId: string; title: string; subtitle: string | null; url: string }> } = {
  found: [],
};
/** Every address asked of the server. */
export const searches: string[] = [];

export async function show(at = LAKE) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      searches.push(String(url));
      return Promise.resolve(
        new Response(JSON.stringify({ results: libraryHolds.found }), { headers: { "content-type": "application/json" } }),
      );
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <FishingPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  // The fish data is a chunk of its own, loaded with the game: wait for it, with the clock still.
  await act(async () => {
    await loadFishData();
  });
  screen.getByTestId("fishing-status");
}

/** Answers "How long have you got?": the first choice offered, or the one named. */
export function begin(pace?: "quick" | "unhurried" | "patient") {
  const button = pace
    ? screen.getByTestId(`fishing-pace-${pace}`)
    : within(screen.getByRole("group", { name: "How long have you got?" })).getAllByRole("button")[0]!;
  fireEvent.click(button);
}
export const paces = () =>
  within(screen.getByRole("group", { name: "How long have you got?" }))
    .getAllByRole("button")
    .map((button) => button.getAttribute("data-testid"));
export const keptSession = () => JSON.parse(localStorage.getItem("outpost.games.fishing-session") ?? "null");
export const keptVisits = () => JSON.parse(localStorage.getItem("outpost.games.fishing-visits") ?? "null");
/** The page closed and opened again, at the same address. */
/**
 * The page goes as a real browser makes it go on a reload or a navigation: pagehide first, and only then the page
 * hidden (visibilitychange) and the window blurred, with the page still mounted and its handlers still running.
 */
export function pageGoes() {
  act(() => {
    window.dispatchEvent(new Event("pagehide"));
  });
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("blur"));
  });
  wait(200);
  visibility.mockRestore();
}
export async function reload(at = LAKE) {
  // The page goes, as a reload makes it go, and the next load has a name of its own.
  pageGoes();
  cleanup();
  newPageLoad();
  await show(at);
}
/** The page brought back from the browser's back-forward cache, as it was when it went. */
export function broughtBack() {
  const event = new Event("pageshow");
  Object.defineProperty(event, "persisted", { value: true });
  act(() => {
    window.dispatchEvent(event);
  });
}
/** Another tab writes the visit in progress, and this tab is told, as a storage event tells it. */
export function otherTabWrites(value: unknown) {
  const text = value === null ? null : JSON.stringify(value);
  if (text === null) localStorage.removeItem("outpost.games.fishing-session");
  else localStorage.setItem("outpost.games.fishing-session", text);
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: "outpost.games.fishing-session", newValue: text }));
  });
}

export const status = () => screen.getByTestId("fishing-status");
export const said = () => `${screen.getByTestId("fishing-said").textContent} ${screen.getByTestId("fishing-alert").textContent}`;
export const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
export const down = (key = " ") => fireEvent.keyDown(window, { key });
export const up = (key = " ") => fireEvent.keyUp(window, { key });
export const kept = () => JSON.parse(localStorage.getItem("outpost.games.fishing") ?? "{}");
export const log = () => screen.getByRole("list", { name: "Catch log" });
/** Shows the whole catch log, a page at a time. */
export function showAll() {
  for (
    let more = screen.queryByRole("button", { name: /^Show \d+ more/ });
    more;
    more = screen.queryByRole("button", { name: /^Show \d+ more/ })
  )
    fireEvent.click(more);
}

/** Casts with a short hold and waits for the float to go under, looking every tick unless told otherwise. */
export function castAndWaitForBite(ticksALook = 1) {
  const step = TICK_MS * ticksALook;
  down();
  wait(400);
  up();
  expect(status()).toHaveTextContent(/the float is out/);
  for (let ms = 0; ms < 20_000 && !/It.s under/.test(status().textContent ?? ""); ms += step) wait(step);
  expect(status()).toHaveTextContent("It's under! Strike now.");
}

/**
 * Strikes the fish on and plays it in against the tension gauge, until it is landed or lost: let go at 80, take
 * up again under 55. Tick by tick unless told otherwise. Every tick is a drawing of the whole screen, which is
 * what a fight costs the tests, so all but one of them (fishing-page.test.tsx) look at the gauge and move the
 * hand every few ticks: the game's own clock still runs every tick, and the screen is drawn once for each look.
 */
export function strikeAndPlay(ticksALook = 1) {
  const step = TICK_MS * ticksALook;
  down();
  let holding = true;
  for (let ms = 0; ms < 120_000 && screen.queryByRole("meter", { name: "Line tension" }); ms += step) {
    const tension = Number(screen.getByRole("meter", { name: "Line tension" }).getAttribute("aria-valuenow"));
    if (holding && tension >= 80) {
      up();
      holding = false;
    } else if (!holding && tension < 55) {
      down();
      holding = true;
    }
    wait(step);
  }
  if (holding) up();
}
