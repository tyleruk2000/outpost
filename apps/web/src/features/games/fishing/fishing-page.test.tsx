/**
 * The Fishing screen, on the data shipped with it: a place from the address, one line of
 * instruction the first time, a spot chosen with the arrow keys, a cast made by holding Space and
 * letting go, the bite said aloud, a strike and a fish played in against the tension gauge, the
 * catch log kept on this device and its field guide, a strike too soon lost, a pause by key and
 * when the window loses the focus, a place with no fish said so, and the log reset after asking.
 * The clock is faked and the seed fixed.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadFishData } from "./data";
import species from "./data/species.json";
import FishingPage, { TICK_MS } from "./fishing-page";

beforeEach(() => {
  localStorage.clear();
  // A fixed clock: time moves only when the test moves it.
  vi.useFakeTimers({ now: new Date("2026-11-29T10:00:00Z") });
  vi.spyOn(Math, "random").mockReturnValue(0.42);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const LAKE = "/games/fishing?region=europe&water=fresh&kind=lake&place=42";

async function show(at = LAKE) {
  render(
    <MemoryRouter initialEntries={[at]}>
      <FishingPage />
    </MemoryRouter>,
  );
  // The fish data is a chunk of its own, loaded with the game: wait for it, with the clock still.
  await act(async () => {
    await loadFishData();
  });
  screen.getByTestId("fishing-status");
}

const status = () => screen.getByTestId("fishing-status");
const said = () => `${screen.getByTestId("fishing-said").textContent} ${screen.getByTestId("fishing-alert").textContent}`;
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const down = (key = " ") => fireEvent.keyDown(window, { key });
const up = (key = " ") => fireEvent.keyUp(window, { key });
const kept = () => JSON.parse(localStorage.getItem("outpost.games.fishing") ?? "{}");
const log = () => screen.getByRole("list", { name: "Catch log" });
/** Shows the whole catch log, a page at a time. */
function showAll() {
  for (
    let more = screen.queryByRole("button", { name: /^Show \d+ more/ });
    more;
    more = screen.queryByRole("button", { name: /^Show \d+ more/ })
  )
    fireEvent.click(more);
}

/** Casts with a short hold and waits for the float to go under. */
function castAndWaitForBite() {
  down();
  wait(400);
  up();
  expect(status()).toHaveTextContent(/the float is out/);
  for (let ms = 0; ms < 20_000 && !/It.s under/.test(status().textContent ?? ""); ms += TICK_MS) wait(TICK_MS);
  expect(status()).toHaveTextContent("It's under! Strike now.");
}

describe("Fishing", () => {
  it("opens on the place in the address, says what to do the first time, and lists every fish in the log", async () => {
    await show();
    expect(screen.getByRole("heading", { level: 1, name: "Fishing" })).toBeInTheDocument();
    expect(screen.getByText(/, a lake in Europe · place 42$/)).toBeInTheDocument();
    expect(screen.getByText(/Hold the button and let go to cast/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Cast/ })).toBeInTheDocument();
    expect(screen.getByText(/^Float fishing · Float rod · .* line.* · .*hooks.* · \w/)).toBeInTheDocument();
    showAll();
    expect(within(log()).getAllByRole("listitem")).toHaveLength(species.length);
    expect(screen.getByText(`0 of ${species.length} kinds caught.`)).toBeInTheDocument();
  });

  it("chooses the spot with the arrow keys, casts, and says the bite", async () => {
    await show();
    const spots = screen.getByRole("radiogroup", { name: "Where to fish" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(within(spots).getAllByRole("radio")[2]).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(within(spots).getAllByRole("radio")[0]).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(window, { key: "ArrowUp" });
    castAndWaitForBite();
    expect(said()).toMatch(/It.s under/);
    expect(screen.queryByText(/Hold the button and let go to cast/)).not.toBeInTheDocument();
  });

  // A whole fight, tick by tick: slow on a busy machine.
  it("strikes, plays the fish in against the tension gauge, and keeps it in the log", async () => {
    await show();
    castAndWaitForBite();
    down();
    let holding = true;
    for (let ms = 0; ms < 120_000 && screen.queryByRole("meter", { name: "Line tension" }); ms += TICK_MS) {
      const tension = Number(screen.getByRole("meter", { name: "Line tension" }).getAttribute("aria-valuenow"));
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
    expect(status()).toHaveTextContent(/^Landed: /);
    expect(status()).toHaveTextContent(`A new kind for your log: 1 of ${species.length}.`);
    wait(500);
    const entries = Object.values(kept().entries) as Array<{ caught: number; first: { place: string; method: string } }>;
    expect(entries).toEqual([expect.objectContaining({ caught: 1, first: expect.objectContaining({ method: "float" }) })]);
    expect(screen.getByText(new RegExp(`^1 of ${species.length} kinds caught, 1 fish in all\\.$`))).toBeInTheDocument();
    showAll();
    expect(within(log()).getByText(/^Caught 1/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Cast again/ })).toBeInTheDocument();
  }, 90_000);

  it("loses the fish to a strike before the bite", async () => {
    await show();
    down();
    up();
    wait(TICK_MS);
    down();
    expect(status()).toHaveTextContent("Too soon: nothing had taken the bait.");
    up();
  });

  it("pauses with P and when the window loses the focus, and waits to be carried on", async () => {
    await show();
    down();
    up();
    down("p");
    expect(status()).toHaveTextContent(/^Paused/);
    wait(30_000);
    expect(status()).toHaveTextContent(/^Paused/);
    fireEvent.click(screen.getAllByRole("button", { name: "Carry on" })[0]!);
    expect(status()).toHaveTextContent(/the float is out/);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(status()).toHaveTextContent(/^Paused/);
  });

  it("says so where no fish in the list live", async () => {
    await show("/games/fishing?region=arctic&water=fresh&kind=pond&place=7");
    expect(screen.getByText("No fish in the list live in a place like this. Try another place.")).toBeInTheDocument();
  });

  it("opens a fish's page of the field guide, with its conservation status", async () => {
    await show();
    showAll();
    fireEvent.click(within(log()).getByRole("button", { name: /European eel/ }));
    const page = screen.getByRole("dialog", { name: "European eel" });
    expect(page).toHaveTextContent("Anguilla anguilla");
    expect(page).toHaveTextContent("Critically endangered, on the IUCN Red List.");
    expect(page).toHaveTextContent("any caught in this game go straight back");
    expect(page).toHaveTextContent("Not yet caught.");
  });

  it("reads a damaged copy, keeps a kind no longer in the list, and resets the log only after asking", async () => {
    const first = { on: "2026-11-20", place: "Heron Mere", region: "europe", kind: "lake", seed: 42, method: "float", bait: "maggot" };
    localStorage.setItem(
      "outpost.games.fishing",
      JSON.stringify({
        version: 2,
        entries: {
          "rutilus-rutilus": { caught: 3, longestCm: 28, heaviestG: 280, first },
          "a-fish-now-gone": { caught: 1, longestCm: null, heaviestG: null, first },
          broken: { caught: "many" },
        },
      }),
    );
    await show();
    // Someone who has caught fish before is not told again what to do.
    expect(screen.queryByText(/Hold the button and let go to cast/)).not.toBeInTheDocument();
    showAll();
    const roach = within(log()).getByText("Roach").closest("li")!;
    expect(roach).toHaveTextContent("Caught 3 · longest 28 cm · heaviest 10 oz");
    expect(screen.getByText(/^1 kind in your log is not in this list of fish\. It is kept/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reset the log" }));
    const dialog = screen.getByRole("alertdialog", { name: "Reset the log?" });
    expect(dialog).toHaveTextContent("4 fish");
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset the log" }));
    expect(screen.getByText(`0 of ${species.length} kinds caught.`)).toBeInTheDocument();
    wait(500);
    expect(kept()).toMatchObject({ version: 2, entries: {} });
    expect(kept().epoch).toBeGreaterThan(0);
  });

  it("casts, strikes and reels by presses alone, as a screen reader does", async () => {
    await show();
    const button = () => screen.getByRole("button", { name: /^(Cast|Let go to cast|Strike|Strike now|Hold to reel|Reeling)/ });
    // A click with no pointer and no key is a screen reader's: one starts the power meter, the next lets the cast go.
    fireEvent.click(button(), { detail: 0 });
    expect(status()).toHaveTextContent(/^Power \d+%: let go, or press again, to cast\.$/);
    wait(900);
    expect(said()).toMatch(/Now: just right to cast\./);
    fireEvent.click(button(), { detail: 0 });
    expect(status()).toHaveTextContent(/the float is out/);
    for (let ms = 0; ms < 30_000 && !/It.s under/.test(status().textContent ?? ""); ms += TICK_MS) wait(TICK_MS);
    fireEvent.click(button(), { detail: 0 });
    // The fish is on; a press starts the reel, and another stops it.
    expect(screen.getByRole("meter", { name: "Line tension" })).toBeInTheDocument();
    fireEvent.click(button(), { detail: 0 });
    expect(screen.getByRole("button", { name: /^Reeling/ })).toBeInTheDocument();
    fireEvent.click(button(), { detail: 0 });
    expect(screen.getByRole("button", { name: /^Hold to reel/ })).toBeInTheDocument();
  });

  it("winds a lure steadily by a press, at a pace set with the buttons", async () => {
    await show("/games/fishing?region=north-america&water=fresh&kind=lake&place=42");
    fireEvent.click(screen.getByText("Choose the tackle"));
    // Spinning, chosen from the kinds of fishing here.
    const kind = screen.getByRole("combobox", { name: "Kind of fishing" });
    fireEvent.keyDown(kind, { key: "Enter" });
    fireEvent.click(screen.getByRole("option", { name: "Spinning" }));
    down();
    wait(900);
    up();
    expect(status()).toHaveTextContent(/wind the lure in/);
    fireEvent.click(screen.getByRole("button", { name: "Hold to wind" }), { detail: 0 });
    expect(said()).toMatch(/Winding steadily, steady \(55%\)\./);
    fireEvent.click(screen.getByRole("button", { name: "Wind faster" }));
    expect(screen.getByText("Steady wind: steady (70%)")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "-" });
    expect(screen.getByText("Steady wind: steady (55%)")).toBeInTheDocument();
  });

  it("takes up a catch another tab wrote, and keeps it with this tab's own", async () => {
    await show();
    const first = { on: "2026-11-29", place: "Heron Mere", region: "europe", kind: "lake", seed: 42, method: "float", bait: "worm" };
    const other = { version: 2, epoch: 0, entries: { "rutilus-rutilus": { caught: 2, longestCm: 25, heaviestG: null, first } } };
    localStorage.setItem("outpost.games.fishing", JSON.stringify(other));
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "outpost.games.fishing", newValue: JSON.stringify(other) }));
    });
    expect(screen.getByText(`1 of ${species.length} kinds caught, 2 fish in all.`)).toBeInTheDocument();
  });

  it("says where each figure on a fish's page comes from, as about, and credits its sources", async () => {
    await show();
    showAll();
    fireEvent.click(within(log()).getByRole("button", { name: /^Barramundi/ }));
    const page = screen.getByRole("dialog", { name: "Barramundi" });
    expect(page).toHaveTextContent("Up to about 200 cm (Fishes of Australia)");
    expect(page).toHaveTextContent("Up to about 60 kg (Fishes of Australia)");
    expect(page).toHaveTextContent("About 10 to 40 m (Fishes of Australia)");
    expect(page).toHaveTextContent(
      "Gomon, M.F. & Bray, D.J. 2025, Lates calcarifer in Fishes of Australia, Fishes of Australia, Museums Victoria, CC BY 3.0 AU",
    );
    // A link only to be followed when pressed.
    expect(within(page).getByRole("link", { name: "Fishes of Australia 4643" })).toHaveAttribute(
      "href",
      "https://fishesofaustralia.net.au/home/species/4643",
    );
  });
});
