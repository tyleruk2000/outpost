/**
 * The Fishing screen: one line of instruction the first time, a spot chosen with the arrow
 * keys, a cast made by holding Space and letting go, the bite said aloud, a strike and a fish
 * played in by holding and easing off against the tension gauge, the catch log and the best
 * kept on this device, a strike too soon lost, a pause by key and when the window loses the
 * focus, and the log started afresh after asking. The clock is faked and the seed fixed.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SPECIES } from "./engine";
import FishingPage, { TICK_MS } from "./fishing-page";

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(Math, "random").mockReturnValue(0.42);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function show() {
  return render(
    <MemoryRouter initialEntries={["/games/fishing"]}>
      <FishingPage />
    </MemoryRouter>,
  );
}

const status = () => screen.getByTestId("fishing-status");
const said = () => `${screen.getByTestId("fishing-said").textContent} ${screen.getByTestId("fishing-alert").textContent}`;
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const down = (key = " ") => fireEvent.keyDown(window, { key });
const up = (key = " ") => fireEvent.keyUp(window, { key });
const kept = () => JSON.parse(localStorage.getItem("outpost.games.fishing") ?? "{}");

/** Casts with a short hold and waits for the float to go under. */
function castAndWaitForBite() {
  down();
  wait(400);
  up();
  expect(status()).toHaveTextContent(/The float is in open water/);
  for (let ms = 0; ms < 20_000 && !/It.s under/.test(status().textContent ?? ""); ms += TICK_MS) wait(TICK_MS);
  expect(status()).toHaveTextContent("It's under! Strike now.");
}

describe("Fishing", () => {
  it("says what to do in one line the first time, lists every fish in the log, and casts to the spot chosen", () => {
    show();
    expect(screen.getByRole("heading", { level: 1, name: "Fishing" })).toBeInTheDocument();
    expect(screen.getByText(/Hold the button and let go to cast/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Cast/ })).toBeInTheDocument();
    const log = screen.getByRole("list", { name: "Catch log" });
    expect(within(log).getAllByRole("listitem")).toHaveLength(SPECIES.length);
    expect(within(log).getAllByText("Not caught yet")).toHaveLength(SPECIES.length);

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "Deep water" })).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByRole("radio", { name: "By the reeds" })).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(window, { key: "ArrowUp" });

    castAndWaitForBite();
    expect(said()).toMatch(/It.s under/);
    // The instruction was for the first cast only.
    expect(screen.queryByText(/Hold the button and let go to cast/)).not.toBeInTheDocument();
  });

  it("strikes, plays the fish in against the tension gauge, and keeps it in the log", () => {
    show();
    castAndWaitForBite();
    down();
    const meter = screen.getByRole("meter", { name: "Line tension" });
    let holding = true;
    for (let ms = 0; ms < 120_000 && screen.queryByRole("meter", { name: "Line tension" }); ms += TICK_MS) {
      const tension = Number(meter.getAttribute("aria-valuenow"));
      if (holding && tension >= 80) {
        up();
        holding = false;
      } else if (!holding && tension < 55) {
        down();
        holding = true;
      }
      wait(TICK_MS);
    }
    if (holding) up();
    expect(status()).toHaveTextContent(/^Landed an? /);
    wait(500);
    const log = kept().log as Record<string, { caught: number; best: number }>;
    expect(Object.values(log)).toEqual([{ caught: 1, best: expect.any(Number) }]);
    expect(screen.getByText(/^Your best:/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Cast again/ })).toBeInTheDocument();
  });

  it("loses the fish to a strike before the bite", () => {
    show();
    down();
    up();
    wait(TICK_MS);
    down();
    expect(status()).toHaveTextContent("Too soon: nothing had taken the bait.");
    up();
  });

  it("pauses with P and when the window loses the focus, and waits to be carried on", () => {
    show();
    down();
    up();
    down("p");
    expect(status()).toHaveTextContent(/^Paused/);
    wait(30_000);
    expect(status()).toHaveTextContent(/^Paused/);
    fireEvent.click(screen.getAllByRole("button", { name: "Carry on" })[0]!);
    expect(status()).toHaveTextContent(/The float is in open water/);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(status()).toHaveTextContent(/^Paused/);
  });

  it("reads a damaged copy, and starts afresh only after asking", () => {
    localStorage.setItem(
      "outpost.games.fishing",
      JSON.stringify({ version: 1, casts: 3, introSeen: true, log: { roach: { caught: 3, best: 280 }, kraken: 1 }, best: "big" }),
    );
    show();
    expect(screen.queryByText(/Hold the button and let go to cast/)).not.toBeInTheDocument();
    const roach = within(screen.getByRole("list", { name: "Catch log" }))
      .getByText("Roach")
      .closest("li")!;
    expect(roach).toHaveTextContent("Caught 3 · best 10 oz");
    expect(screen.getByText("Your best: a roach, 10 oz (280 g).")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Start afresh" }));
    const dialog = screen.getByRole("alertdialog", { name: "Start afresh?" });
    expect(dialog).toHaveTextContent("3 fish");
    fireEvent.click(within(dialog).getByRole("button", { name: "Start afresh" }));
    expect(within(screen.getByRole("list", { name: "Catch log" })).getAllByText("Not caught yet")).toHaveLength(SPECIES.length);
    expect(screen.queryByText(/^Your best:/)).not.toBeInTheDocument();
  });
});
