/**
 * The Fishing screen, on the data shipped with it: a place from the address, one line of
 * instruction the first time, a spot chosen with the arrow keys, a cast made by holding Space and
 * letting go, the bite said aloud, a strike and a fish played in against the tension gauge, the
 * catch log kept on this device and its field guide, a strike too soon lost, a pause by key and
 * when the window loses the focus, a place with no fish said so, and the log reset after asking.
 * The clock is faked and the seed fixed.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOOD_NOTE_WORDS } from "./catch-log";
import { loadFishData } from "./data";
import food from "./data/food.json";
import species from "./data/species.json";
import FishingPage, { newPageLoad, TICK_MS } from "./fishing-page";
import { LEASE_MS } from "./session";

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
  searched = [];
  searches.length = 0;
});

const LAKE = "/games/fishing?region=europe&water=fresh&kind=lake&place=42";

/** What this Outpost's search answers: nothing, unless a test says otherwise. */
let searched: Array<{ kind: string; entityId: string; title: string; subtitle: string | null; url: string }> = [];
const searches: string[] = [];

async function show(at = LAKE) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      searches.push(String(url));
      return Promise.resolve(new Response(JSON.stringify({ results: searched }), { headers: { "content-type": "application/json" } }));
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
function begin(pace?: "quick" | "unhurried" | "patient") {
  const button = pace
    ? screen.getByTestId(`fishing-pace-${pace}`)
    : within(screen.getByRole("group", { name: "How long have you got?" })).getAllByRole("button")[0]!;
  fireEvent.click(button);
}
const paces = () =>
  within(screen.getByRole("group", { name: "How long have you got?" }))
    .getAllByRole("button")
    .map((button) => button.getAttribute("data-testid"));
const keptSession = () => JSON.parse(localStorage.getItem("outpost.games.fishing-session") ?? "null");
const keptVisits = () => JSON.parse(localStorage.getItem("outpost.games.fishing-visits") ?? "null");
/** The page closed and opened again, at the same address. */
/**
 * The page goes as a real browser makes it go on a reload or a navigation: pagehide first, and only then the page
 * hidden (visibilitychange) and the window blurred, with the page still mounted and its handlers still running.
 */
function pageGoes() {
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
async function reload(at = LAKE) {
  // The page goes, as a reload makes it go, and the next load has a name of its own.
  pageGoes();
  cleanup();
  newPageLoad();
  await show(at);
}
/** The page brought back from the browser's back-forward cache, as it was when it went. */
function broughtBack() {
  const event = new Event("pageshow");
  Object.defineProperty(event, "persisted", { value: true });
  act(() => {
    window.dispatchEvent(event);
  });
}
/** Another tab writes the visit in progress, and this tab is told, as a storage event tells it. */
function otherTabWrites(value: unknown) {
  const text = value === null ? null : JSON.stringify(value);
  if (text === null) localStorage.removeItem("outpost.games.fishing-session");
  else localStorage.setItem("outpost.games.fishing-session", text);
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: "outpost.games.fishing-session", newValue: text }));
  });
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

/** Strikes the fish on and plays it in against the tension gauge, until it is landed or lost. */
function strikeAndPlay() {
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
}

describe("Fishing", () => {
  it("opens on the place in the address, says what to do the first time, and lists every fish in the log", async () => {
    await show();
    expect(screen.getByRole("heading", { level: 1, name: "Fishing" })).toBeInTheDocument();
    expect(screen.getByText(/, a lake in Europe · place 42$/)).toBeInTheDocument();
    expect(status()).toHaveTextContent("How long have you got?");
    begin();
    expect(screen.getByText(/, a lake in Europe · place 42 · Quick$/)).toBeInTheDocument();
    expect(screen.getByText(/Hold the button and let go to cast/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Cast/ })).toBeInTheDocument();
    expect(screen.getByText(/^Float fishing · Float rod · .* line.* · .*hooks.* · \w/)).toBeInTheDocument();
    showAll();
    expect(within(log()).getAllByRole("listitem")).toHaveLength(species.length);
    expect(screen.getByText(`0 of ${species.length} kinds caught.`)).toBeInTheDocument();
  });

  it("chooses the spot with the arrow keys, casts, and says the bite", async () => {
    await show();
    begin();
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
  it("strikes, plays the fish in against the tension gauge, and keeps it in the log and the visit", async () => {
    await show();
    begin();
    castAndWaitForBite();
    strikeAndPlay();
    expect(status()).toHaveTextContent(/^Landed: /);
    expect(status()).toHaveTextContent(`A new kind for your log: 1 of ${species.length}.`);
    wait(500);
    const entries = Object.values(kept().entries) as Array<{ caught: number; first: { place: string; method: string } }>;
    expect(entries).toEqual([expect.objectContaining({ caught: 1, first: expect.objectContaining({ method: "float" }) })]);
    expect(screen.getByText(new RegExp(`^1 of ${species.length} kinds caught, 1 fish in all\\.$`))).toBeInTheDocument();
    showAll();
    expect(within(log()).getByText(/^Caught 1/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Cast again/ })).toBeInTheDocument();
    // The visit has the fish, and is kept as now.
    const visits = within(screen.getByRole("list", { name: "Past visits" })).getAllByRole("listitem");
    expect(visits).toHaveLength(1);
    expect(visits[0]).toHaveTextContent(/Quick · .* · now/);
    expect(visits[0]).toHaveTextContent(/^.*1 fish: /);
    expect(keptVisits().visits[0].catches).toHaveLength(1);
  }, 90_000);

  it("loses the fish to a strike before the bite", async () => {
    await show();
    begin();
    down();
    up();
    wait(TICK_MS);
    down();
    expect(status()).toHaveTextContent("Too soon: nothing had taken the bait.");
    up();
  });

  it("pauses with P and when the window loses the focus, and waits to be carried on", async () => {
    await show();
    begin();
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
    expect(page).toHaveTextContent(
      "It is threatened: many places limit or ban taking it, so check the local rules. In this game it goes straight back.",
    );
    expect(page).toHaveTextContent("Not yet caught.");
  });

  it("reads a damaged copy, keeps a kind no longer in the list, and resets the log or the visits only after asking", async () => {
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
    begin();
    // A visit is kept from its first cast.
    down();
    up();
    // Someone who has caught fish before is not told again what to do.
    expect(screen.queryByText(/Hold the button and let go to cast/)).not.toBeInTheDocument();
    showAll();
    const roach = within(log()).getByText("Roach").closest("li")!;
    expect(roach).toHaveTextContent("Caught 3 · longest 28 cm · heaviest 10 oz");
    expect(screen.getByText(/^1 kind in your log is not in this list of fish\. It is kept/)).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Reset…" })[0]!);
    const dialog = screen.getByRole("alertdialog", { name: "Reset what is kept?" });
    expect(dialog).toHaveTextContent("The catch log: 4 fish of 2 kinds");
    expect(dialog).toHaveTextContent("Past visits: 1 visit");
    // Only the log: the visit in progress stays.
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Past visits/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    expect(screen.getByText(`0 of ${species.length} kinds caught.`)).toBeInTheDocument();
    wait(500);
    expect(kept()).toMatchObject({ version: 2, entries: {} });
    expect(kept().epoch).toBeGreaterThan(0);
    expect(keptVisits().visits).toHaveLength(1);
    // Then the visits too: the one in progress is kept again from now.
    fireEvent.click(screen.getAllByRole("button", { name: "Reset…" }).at(-1)!);
    const again = screen.getByRole("alertdialog", { name: "Reset what is kept?" });
    fireEvent.click(within(again).getByRole("checkbox", { name: /The catch log/ }));
    fireEvent.click(within(again).getByRole("button", { name: "Reset" }));
    expect(keptVisits().generation).toBeGreaterThan(0);
  });

  it("casts, strikes and reels by presses alone, as a screen reader does", async () => {
    await show();
    // A press from a screen reader answers the question too.
    fireEvent.click(screen.getByTestId("fishing-pace-quick"), { detail: 0 });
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
    begin();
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

describe("Fishing sessions", () => {
  /** Casts with a short hold, as at the start of a visit. */
  function cast() {
    down();
    wait(400);
    up();
  }

  it("asks how long you have got, offers the last choice first, and shows the pace beside the place", async () => {
    await show();
    expect(paces()).toEqual(["fishing-pace-quick", "fishing-pace-unhurried", "fishing-pace-patient"]);
    begin("patient");
    expect(screen.getByText(/, a lake in Europe · place 42 · Patient$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pack up" }));
    expect(said()).toMatch(/Packed up/);
    // The last choice first: one press, or Space, starts fishing again at the same pace.
    expect(paces()[0]).toBe("fishing-pace-patient");
    down();
    up();
    expect(screen.getByText(/ · Patient$/)).toBeInTheDocument();
  });

  it("keeps a patient wait through a reload, and on return a fish is on and waiting", async () => {
    await show();
    begin("patient");
    cast();
    expect(status()).toHaveTextContent(
      /the float is out\. Wait for it to go under\. This can take a while: you can leave it and come back\./,
    );
    const biteAt = keptSession().rods[0].round.biteAt as number;
    expect(biteAt).toBeGreaterThan(5 * 60_000);
    // Closed, and opened again a minute after the bite: no time passes but the clock's.
    await reload();
    expect(screen.queryByText("While you were away")).not.toBeInTheDocument();
    cleanup();
    vi.setSystemTime(Date.now() + biteAt + 60_000);
    await show();
    expect(screen.getByText("While you were away")).toBeInTheDocument();
    expect(screen.getByText(/A fish took the bait\. It is still on: strike when you are ready\./)).toBeInTheDocument();
    expect(status()).toHaveTextContent("The float has gone under: a fish is on. Strike when you are ready.");
    down();
    expect(screen.getByRole("meter", { name: "Line tension" })).toBeInTheDocument();
    up();
  });

  it("says kindly when the bite was missed while away and the bait is gone", async () => {
    await show();
    begin("unhurried");
    cast();
    const biteAt = keptSession().rods[0].round.biteAt as number;
    cleanup();
    vi.setSystemTime(Date.now() + biteAt + 10 * 60_000);
    await show();
    expect(
      screen.getByText(/A fish took the bait, waited a while, and went off with it\. No matter: cast again when you are ready\./),
    ).toBeInTheDocument();
    // Only that it went: not, in the same breath, that it is still on.
    expect(screen.queryByText(/still on/)).not.toBeInTheDocument();
    expect(said()).not.toMatch(/still on/);
    expect(status()).toHaveTextContent(/went off with it/);
    expect(screen.getByRole("button", { name: /^Cast again/ })).toBeInTheDocument();
  });

  it("runs a long wait on while the page is hidden, and does not pause it", async () => {
    await show();
    begin("unhurried");
    cast();
    const biteAt = keptSession().rods[0].round.biteAt as number;
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(status()).not.toHaveTextContent(/^Paused/);
    wait(biteAt + 2000);
    expect(status()).toHaveTextContent("a fish is on. Strike when you are ready.");
  });

  it("keeps past visits, offers to go back to one, and removes one", async () => {
    await show();
    // An arrival with nothing cast is not kept.
    begin("unhurried");
    fireEvent.click(screen.getByRole("button", { name: "Pack up" }));
    expect(screen.getByText(/No visits yet/)).toBeInTheDocument();
    begin("unhurried");
    cast();
    fireEvent.click(screen.getByRole("button", { name: "Pack up" }));
    const list = screen.getByRole("list", { name: "Past visits" });
    const row = within(list).getAllByRole("listitem")[0]!;
    expect(row).toHaveTextContent(/, a lake in Europe · place 42/);
    expect(row).toHaveTextContent(/Unhurried · 29 November 2026, \d\d:\d\d to \d\d:\d\d/);
    expect(row).toHaveTextContent("Nothing caught");
    expect(within(row).getByRole("link", { name: /^Go back to .*, place 42$/ })).toHaveAttribute(
      "href",
      "/games/fishing?region=europe&water=fresh&kind=lake&place=42",
    );
    fireEvent.click(within(row).getByRole("button", { name: /^Remove the visit/ }));
    expect(screen.getByText(/No visits yet/)).toBeInTheDocument();
    expect(keptVisits().visits).toEqual([]);
    expect(keptSession()).toBeNull();
  });

  it("offers the visit still going at another place, and packs it up only when fishing starts here", async () => {
    await show();
    begin("patient");
    cast();
    await reload("/games/fishing?region=europe&water=fresh&kind=lake&place=43");
    expect(screen.getByText(/Your rods are still out at .* \(Patient\)\. Starting here packs up there\./)).toBeInTheDocument();
    begin("quick");
    // The visit there is packed up; the one here is kept from its first cast.
    expect(keptVisits().visits).toHaveLength(1);
    expect(keptVisits().visits[0].endedAt).toEqual(expect.any(Number));
    cast();
    expect(keptVisits().visits).toHaveLength(2);
    expect(keptSession().place.seed).toBe(43);
  });

  it("puts up to three rods out, chosen with a row of buttons or the arrow keys, each said by name", async () => {
    await show();
    begin("unhurried");
    cast();
    fireEvent.click(screen.getByRole("button", { name: "Add a rod" }));
    const rods = () => within(screen.getByRole("group", { name: "Rods" })).getAllByRole("button");
    expect(rods()).toHaveLength(2);
    expect(rods()[1]).toHaveAttribute("aria-pressed", "true");
    expect(rods()[0]).toHaveAccessibleName(/^Rod 1, float fishing: waiting$/);
    cast();
    fireEvent.click(screen.getByRole("button", { name: "Add a rod" }));
    expect(rods()).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Add a rod" })).not.toBeInTheDocument();
    // Left and right choose the rod; up and down still choose the spot.
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(rods()[1]).toHaveAttribute("aria-pressed", "true");
    expect(said()).toMatch(/Rod 2 in hand: waiting\./);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(within(screen.getByRole("radiogroup", { name: "Where to fish" })).getAllByRole("radio")[2]).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(rods()[2]).toHaveAttribute("aria-pressed", "true");
    cast();
    // Each rod's wait is its own: when the first bites, the hand goes to it, and the button says which rod.
    const waits = keptSession().rods.map((rod: { round: { biteAt: number; clock: number } }) => rod.round.biteAt - rod.round.clock);
    wait(Math.min(...waits) + 1500);
    const biting = waits.indexOf(Math.min(...waits));
    expect(rods()[biting]).toHaveAttribute("aria-pressed", "true");
    expect(rods()[biting]).toHaveAccessibleName(/fish on, in hand$/);
    expect(screen.getByRole("button", { name: new RegExp(`^Strike now \\(rod ${biting + 1}\\)`) })).toBeInTheDocument();
    // A rod with a fish on is not brought in, and the reason is said.
    expect(screen.getByRole("button", { name: `Bring rod ${biting + 1} in` })).toBeDisabled();
    expect(
      screen.getByText(`A fish is on rod ${biting + 1}: strike it, or wait for it to let go, before bringing the rod in.`),
    ).toBeInTheDocument();
    // Kept, every rod with its own tackle, through a reload.
    await reload();
    expect(rods()).toHaveLength(3);
  });

  // Two whole fights, tick by tick: slow on a busy machine.
  it("keeps the first fish of a rod brought in and put out again as a fish of its own", async () => {
    await show();
    begin("quick");
    fireEvent.click(screen.getByRole("button", { name: "Add a rod" }));
    castAndWaitForBite();
    strikeAndPlay();
    expect(status()).toHaveTextContent(/^Landed: /);
    fireEvent.click(screen.getByRole("button", { name: "Bring rod 2 in" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a rod" }));
    castAndWaitForBite();
    strikeAndPlay();
    expect(status()).toHaveTextContent(/^Landed: /);
    expect(said()).not.toMatch(/already landed in another tab/);
    wait(500);
    const caught = (Object.values(kept().entries) as Array<{ caught: number }>).reduce((sum, entry) => sum + entry.caught, 0);
    expect(caught).toBe(2);
    expect(keptVisits().visits[0].catches).toHaveLength(2);
  }, 90_000);

  it("has calm fights as a setting kept on this device, which suggests Unhurried first", async () => {
    await show();
    fireEvent.click(screen.getByRole("switch", { name: "Calm fights" }));
    expect(JSON.parse(localStorage.getItem("outpost.games.fishing-prefs")!)).toMatchObject({ calm: true });
    expect(paces()[0]).toBe("fishing-pace-unhurried");
    expect(screen.getByText(/On from the next cast: longer to strike/)).toBeInTheDocument();
    begin();
    cast();
    expect(keptSession().rods[0].round.calm).toBe(true);
  });

  it("fishes a visit in one tab at a time: another tab that takes it over, or packs it up, has it", async () => {
    await show();
    begin("patient");
    cast();
    // Another tab takes the visit over: this one lets go, and writes nothing more.
    const taken = { ...keptSession(), owner: "tab-elsewhere", beat: Date.now() };
    localStorage.setItem("outpost.games.fishing-session", JSON.stringify(taken));
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "outpost.games.fishing-session", newValue: JSON.stringify(taken) }));
    });
    expect(status()).toHaveTextContent("This visit is open in another tab.");
    expect(screen.queryByRole("group", { name: "How long have you got?" })).not.toBeInTheDocument();
    wait(10_000);
    expect(keptSession().owner).toBe("tab-elsewhere");
    // Taken back here.
    fireEvent.click(screen.getByRole("button", { name: "Fish here instead" }));
    expect(screen.getByText(/ · place 42 · Patient$/)).toBeInTheDocument();
    expect(keptSession().owner).not.toBe("tab-elsewhere");
    // Packed up in another tab: this one lets go, and does not write it back.
    localStorage.removeItem("outpost.games.fishing-session");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "outpost.games.fishing-session", newValue: null }));
    });
    expect(said()).toMatch(/packed up in another tab/);
    wait(10_000);
    expect(keptSession()).toBeNull();
  });

  it("does not take a duplicated tab for the tab it was copied from, and lets go of the visit when the page goes", async () => {
    await show();
    begin("unhurried");
    cast();
    // The page goes (a reload, the tab closed): the hold is let go at once, so the next page load takes the visit up.
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(keptSession().owner).toBe("");
    // "Duplicate tab" copies the tab's session storage: a copy of the old way of naming a tab is no claim to the visit.
    const held = { ...keptSession(), owner: "tab-copied", beat: Date.now() };
    cleanup();
    sessionStorage.setItem("outpost.games.fishing-tab", "tab-copied");
    localStorage.setItem("outpost.games.fishing-session", JSON.stringify(held));
    await show();
    expect(screen.getByText(/is open in another tab\. One tab fishes it at a time\./)).toBeInTheDocument();
    expect(keptSession().owner).toBe("tab-copied");
    sessionStorage.clear();
  });

  it("takes the visit up again after a real reload: a new name for the page, and no false hold elsewhere", async () => {
    await show();
    begin("unhurried");
    cast();
    const id = keptSession().id;
    // As it goes, it lets go, and nothing it does after pagehide (paused as it is hidden and blurred) takes the hold back.
    pageGoes();
    expect(keptSession()).toMatchObject({ id, owner: "", beat: 0 });
    await reload();
    expect(screen.queryByText(/is open in another tab/)).not.toBeInTheDocument();
    expect(screen.getByText(/ · place 42 · Unhurried$/)).toBeInTheDocument();
    wait(10_000);
    expect(keptSession()).toMatchObject({ id, owner: expect.stringMatching(/^tab-/) });
  });

  it("brought back from the back-forward cache, never writes its older visit over what another tab fished since", async () => {
    await show();
    begin("unhurried");
    cast();
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    // While this page sat in the cache, another tab took the visit up, cast again, and was closed.
    const since = { ...keptSession(), casts: 7, savedAt: Date.now() + 5_000, owner: "", beat: 0, rev: (keptSession().rev ?? 0) + 3 };
    localStorage.setItem("outpost.games.fishing-session", JSON.stringify(since));
    broughtBack();
    wait(10_000);
    expect(keptSession().casts).toBe(7);
    // Said as the notice says it: left in another tab, not open in one.
    expect(said()).toMatch(/This visit was left in another tab\./);
    expect(said()).not.toMatch(/now open in another tab/);
    // It is offered, to be carried on here from where the other tab left it.
    fireEvent.click(screen.getByRole("button", { name: "Fish here instead" }));
    expect(keptSession()).toMatchObject({ casts: 7, owner: expect.stringMatching(/^tab-/) });
  });

  it("never takes over a visit another tab is fishing by a key press", async () => {
    await show();
    begin("unhurried");
    cast();
    const held = { ...keptSession(), owner: "tab-elsewhere", beat: Date.now() };
    cleanup();
    localStorage.setItem("outpost.games.fishing-session", JSON.stringify(held));
    newPageLoad();
    await show();
    expect(screen.getByText(/\), is open in another tab\./)).toBeInTheDocument();
    down();
    up();
    down("Enter");
    up("Enter");
    expect(keptSession()).toMatchObject({ id: held.id, owner: "tab-elsewhere" });
    expect(screen.getByText(/\), is open in another tab\./)).toBeInTheDocument();
  });

  it("offers a visit left by a tab that closed, or whose hold ran out, rather than starting afresh over it", async () => {
    await show();
    begin("unhurried");
    cast();
    const held = { ...keptSession(), owner: "tab-elsewhere", beat: Date.now() };
    cleanup();
    localStorage.setItem("outpost.games.fishing-session", JSON.stringify(held));
    newPageLoad();
    await show();
    expect(screen.getByText(/\), is open in another tab\./)).toBeInTheDocument();
    // The other tab closes: the visit is offered here, not lost under a new one.
    otherTabWrites({ ...held, owner: "", beat: 0 });
    expect(screen.queryByRole("group", { name: "How long have you got?" })).not.toBeInTheDocument();
    expect(screen.getByText(/\), was left in another tab\./)).toBeInTheDocument();
    down();
    up();
    expect(keptSession()).toMatchObject({ id: held.id, owner: "" });
    fireEvent.click(screen.getByRole("button", { name: "Fish here instead" }));
    expect(keptSession()).toMatchObject({ id: held.id, owner: expect.stringMatching(/^tab-/) });
    expect(screen.getByText(/ · place 42 · Unhurried$/)).toBeInTheDocument();

    // A hold that runs out (the other tab crashed) is offered the same way once it has run out, without a reload.
    const crashed = { ...keptSession(), owner: "tab-crashed", beat: Date.now() };
    cleanup();
    localStorage.setItem("outpost.games.fishing-session", JSON.stringify(crashed));
    newPageLoad();
    await show();
    expect(screen.getByText(/\), is open in another tab\./)).toBeInTheDocument();
    wait(LEASE_MS + 1_000);
    expect(screen.getByText(/\), was left in another tab\./)).toBeInTheDocument();
    // Or packed up from here, and kept under Past visits.
    fireEvent.click(screen.getByRole("button", { name: "Pack it up" }));
    expect(keptSession()).toBeNull();
    expect(keptVisits().visits[0]).toMatchObject({ id: held.id, endedAt: expect.any(Number) });
    expect(screen.getByRole("group", { name: "How long have you got?" })).toBeInTheDocument();
  });

  it("carries on fishing a visit taken back up at its place, though the tab that crashed never let go of it", async () => {
    await show();
    begin("unhurried");
    cast();
    wait(1000);
    const crashed = { ...keptSession(), owner: "tab-crashed", beat: Date.now() - 60_000 };
    cleanup();
    newPageLoad();
    localStorage.setItem("outpost.games.fishing-session", JSON.stringify(crashed));
    await show("/games/fishing?region=europe&water=fresh&kind=lake&place=43");
    fireEvent.click(screen.getByRole("button", { name: "Go back there" }));
    wait(6000);
    expect(screen.getByText(/ · place 42 · Unhurried$/)).toBeInTheDocument();
    expect(status()).not.toHaveTextContent(/another tab/);
    expect(keptSession().owner).not.toBe("tab-crashed");
    expect(keptSession().rev).toBeGreaterThan(crashed.rev);
  });

  it("goes on fishing when a late event brings another tab's older write, its own being the one stored", async () => {
    await show();
    begin("unhurried");
    cast();
    wait(1000);
    const mine = keptSession();
    // Both tabs claimed at nearly the same moment: the other wrote first, this tab after it, and the event for the
    // other's earlier write arrives only now.
    const theirs = { ...mine, owner: "tab-x", beat: Date.now(), rev: mine.rev };
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "outpost.games.fishing-session", newValue: JSON.stringify(theirs) }));
    });
    expect(status()).not.toHaveTextContent(/another tab/);
    expect(screen.getByText(/ · place 42 · Unhurried$/)).toBeInTheDocument();
    wait(6000);
    expect(keptSession().owner).toBe(mine.owner);
    expect(keptSession().rev).toBeGreaterThan(mine.rev);
  });

  it("never writes its visit over a newer one another tab started while this one slept", async () => {
    await show();
    begin("unhurried");
    cast();
    const mine = keptSession().id;
    // While this tab was frozen, another started a visit of its own and has since let go of it (closed, or its hold ran out).
    const newer = { ...keptSession(), id: "newer-visit", owner: "", beat: 0, startedAt: Date.now() };
    localStorage.setItem("outpost.games.fishing-session", JSON.stringify(newer));
    wait(10_000);
    expect(keptSession().id).toBe("newer-visit");
    expect(keptSession().owner).toBe("");
    expect(said()).toMatch(/Another tab has started a visit since/);
    // An old hold of another tab on the same visit, run out, is no leave to write either.
    cleanup();
    localStorage.setItem("outpost.games.fishing-session", JSON.stringify({ ...newer, id: mine, owner: "" }));
    await show();
    expect(screen.getByText(/ · place 42 · Unhurried$/)).toBeInTheDocument();
    const stale = { ...keptSession(), owner: "tab-other", beat: Date.now() - 60_000 };
    localStorage.setItem("outpost.games.fishing-session", JSON.stringify(stale));
    wait(10_000);
    expect(keptSession().owner).toBe("tab-other");
  });

  it("asks before Go back packs up the visit in progress, and offers no Go back mid-fight", async () => {
    await show();
    begin("unhurried");
    cast();
    fireEvent.click(screen.getByRole("button", { name: "Pack up" }));
    await reload("/games/fishing?region=europe&water=fresh&kind=lake&place=43");
    begin("quick");
    const goBack = () => screen.getByRole("link", { name: /^Go back to .*, place 42$/ });
    fireEvent.click(goBack());
    const ask = screen.getByRole("alertdialog", { name: "Pack up here and go there?" });
    // Nothing cast here yet: no visit is kept, and the question does not say one is.
    expect(ask).toHaveTextContent(/nothing has been cast here, so no visit is kept/);
    expect(ask).not.toHaveTextContent(/kept under Past visits/);
    fireEvent.click(within(ask).getByRole("button", { name: "Keep fishing here" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByText(/ · place 43 · Quick$/)).toBeInTheDocument();
    // A fish struck while the question is open: nothing is packed up mid-fight, and that is said.
    castAndWaitForBite();
    fireEvent.click(goBack());
    expect(screen.getByRole("alertdialog", { name: "Pack up here and go there?" })).toHaveTextContent(/kept under Past visits/);
    down();
    // (The page behind the open question is hidden from the accessibility tree: the status says the fish is on.)
    expect(status()).toHaveTextContent(/^Fish on!/);
    fireEvent.click(
      within(screen.getByRole("alertdialog", { name: "Pack up here and go there?" })).getByRole("button", { name: "Pack up and go" }),
    );
    expect(screen.getByText(/ · place 43 · Quick$/)).toBeInTheDocument();
    expect(said()).toMatch(/Not gone: a fish is on the line here\. Go back once it is landed or lost\./);
    // Mid-fight, Go back cannot be pressed at all.
    expect(screen.queryByRole("link", { name: /^Go back to .*, place 42$/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Go back to .*, place 42$/ })).toBeDisabled();
    up();
    for (let ms = 0; ms < 60_000 && screen.queryByRole("meter", { name: "Line tension" }); ms += TICK_MS) wait(TICK_MS);
    // Asked, and said yes: packed up here, and there.
    fireEvent.click(goBack());
    fireEvent.click(
      within(screen.getByRole("alertdialog", { name: "Pack up here and go there?" })).getByRole("button", { name: "Pack up and go" }),
    );
    expect(screen.queryByText(/ · place 43 · Quick$/)).not.toBeInTheDocument();
    expect(status()).toHaveTextContent("How long have you got?");
    begin("quick");
    expect(screen.getByText(/, a lake in Europe · place 42 · Quick$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pack up" }));
    expect(keptSession()).toBeNull();
    expect(keptVisits().visits.every((visit: { endedAt: number | null }) => visit.endedAt !== null)).toBe(true);
  });

  it("says plainly when nothing can be saved on this device, and stops saying so once it can", async () => {
    await show();
    begin("unhurried");
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    cast();
    expect(screen.getByText(/cannot be saved on this device just now/)).toBeInTheDocument();
    // Not taken for the visit packed up in another tab: still fishing here.
    wait(10_000);
    expect(screen.getByText(/ · place 42 · Unhurried$/)).toBeInTheDocument();
    expect(said()).not.toMatch(/packed up in another tab/);
    setItem.mockRestore();
    wait(10_000);
    expect(screen.queryByText(/cannot be saved on this device just now/)).not.toBeInTheDocument();
    expect(keptSession().owner).not.toBe("");
  });

  // Two whole fights: slow on a busy machine.
  it("tries an unsaved catch again on its own, with no visit held, and as the page goes", async () => {
    const real = Storage.prototype.setItem;
    let full = true;
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (full && key === "outpost.games.fishing") throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      real.call(this, key, value);
    });
    await show();
    begin();
    castAndWaitForBite();
    strikeAndPlay();
    expect(status()).toHaveTextContent(/^Landed: /);
    expect(kept().entries ?? {}).toEqual({});
    // No visit is held now, so no hold is renewed: the log tries again by itself.
    fireEvent.click(screen.getByRole("button", { name: "Pack up" }));
    full = false;
    wait(10_000);
    expect(Object.values(kept().entries)).toEqual([expect.objectContaining({ caught: 1 })]);
    // Unsaved again, and the page goes before any timer: written as it goes.
    full = true;
    begin();
    castAndWaitForBite();
    strikeAndPlay();
    expect(status()).toHaveTextContent(/^Landed: /);
    expect(screen.getByText(/cannot be saved on this device just now/)).toBeInTheDocument();
    full = false;
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    const caught = (Object.values(kept().entries) as Array<{ caught: number }>).reduce((sum, each) => sum + each.caught, 0);
    expect(caught).toBe(2);
    setItem.mockRestore();
  }, 90_000);

  it("gives the dates of a visit that ran over days", async () => {
    const startedAt = new Date("2026-11-27T18:30:00Z").getTime();
    const place = { name: "Heron Mere", region: "europe", water: "fresh", kind: "lake", seed: 42 };
    localStorage.setItem(
      "outpost.games.fishing-visits",
      JSON.stringify({
        version: 1,
        epoch: 0,
        generation: 0,
        removed: [],
        visits: [{ id: "v1", place, pace: "patient", startedAt, endedAt: startedAt + 26 * 3_600_000, catches: [] }],
      }),
    );
    await show();
    const row = within(screen.getByRole("list", { name: "Past visits" })).getAllByRole("listitem")[0]!;
    expect(row).toHaveTextContent(/Patient · 27 November 2026, \d\d:\d\d to 28 November 2026, \d\d:\d\d/);
  });

  it("opens on a visit held in another tab with an offer to fish it here, not a second copy", async () => {
    await show();
    begin("unhurried");
    cast();
    const held = { ...keptSession(), owner: "tab-elsewhere", beat: Date.now() };
    cleanup();
    localStorage.setItem("outpost.games.fishing-session", JSON.stringify(held));
    await show();
    expect(screen.getByText(/is open in another tab\. One tab fishes it at a time\./)).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "How long have you got?" })).not.toBeInTheDocument();
    // The visit the other tab fishes cannot be removed from here.
    const row = within(screen.getByRole("list", { name: "Past visits" })).getAllByRole("listitem")[0]!;
    expect(row).toHaveTextContent(/ · now, in another tab/);
    expect(within(row).queryByRole("button", { name: /^Remove the visit/ })).not.toBeInTheDocument();
    // The other tab stops beating: after a while, the visit is free to take up here.
    cleanup();
    vi.setSystemTime(Date.now() + 60_000);
    await show();
    expect(screen.getByText(/ · place 42 · Unhurried$/)).toBeInTheDocument();
  });
});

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

describe("Fishing, for learning", () => {
  it("says when each kind of fishing and piece of tackle is used, and why fish hold at the spot", async () => {
    await show();
    fireEvent.click(screen.getByText("Choose the tackle"));
    const panels = screen.getAllByText("What is it?");
    fireEvent.click(panels[0]!);
    expect(screen.getByText(/^When to use it: Chosen for fish feeding off the bottom or in mid-water/)).toBeInTheDocument();
    // The middle spot of a lake has some weed: the reason says so, and the likeliest fish with this tackle are named.
    expect(screen.getByTestId("fishing-spot-reason")).toHaveTextContent(
      /^Patches of weed hold insects.* With this tackle, the likeliest here: /,
    );
  });

  it("says on a fish's page when it bites in this game, by what the rules do", async () => {
    await show();
    showAll();
    fireEvent.click(within(log()).getByRole("button", { name: /^Atlantic cod/ }));
    const page = screen.getByRole("dialog", { name: "Atlantic cod" });
    expect(within(page).getByRole("heading", { name: "When it bites, in this game" })).toBeInTheDocument();
    expect(page).toHaveTextContent(/bites come a little sooner at dawn and dusk/);
    expect(page).toHaveTextContent(/It bites most at spots between 9 and 152 m deep/);
  });

  it("says on a fish's page whether it is eaten, with kcal from USDA FoodData Central where it lists the fish", async () => {
    await show();
    showAll();
    fireEvent.click(within(log()).getByText("Pike", { exact: true }).closest("button")!);
    const pike = within(screen.getByRole("dialog", { name: "Pike" })).getByTestId("fishing-food");
    expect(pike).toHaveTextContent(/^As foodEaten\.Eaten raw or undercooked it can pass on parasites/);
    expect(pike).toHaveTextContent(
      /About 88 kcal per 100 g of raw flesh \(USDA FoodData Central: “Fish, pike, northern, raw”, FDC \d+\)\./,
    );
    expect(within(pike).getByRole("link", { name: /^FDC \d+$/ })).toHaveAttribute(
      "href",
      expect.stringMatching(/^https:\/\/fdc\.nal\.usda\.gov\/food-details\/\d+\/nutrients$/),
    );
    expect(screen.getByRole("dialog", { name: "Pike" })).toHaveTextContent(
      /USDA FoodData Central \(USDA FoodData Central, SR Legacy.*\)\. Public domain/,
    );
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Pike" }), { key: "Escape" });
    // A name USDA lists a fish under is said for what it is: an older name, or a misspelling, never one for the other.
    fireEvent.click(within(log()).getByRole("button", { name: /^Rainbow trout/ }));
    expect(within(screen.getByRole("dialog", { name: "Rainbow trout" })).getByTestId("fishing-food")).toHaveTextContent(
      /, listed under the older name Salmo gairdneri/,
    );
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Rainbow trout" }), { key: "Escape" });
    fireEvent.click(within(log()).getByRole("button", { name: /^King mackerel/ }));
    const king = within(screen.getByRole("dialog", { name: "King mackerel" })).getByTestId("fishing-food");
    expect(king).toHaveTextContent(/, listed under a misspelling of its name, Scombermorus cavalla/);
    expect(king).not.toHaveTextContent(/older name/);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "King mackerel" }), { key: "Escape" });
    // A critically endangered fish is still said to be eaten: its conservation is said on its own.
    fireEvent.click(within(log()).getByRole("button", { name: /^European eel/ }));
    const eel = within(screen.getByRole("dialog", { name: "European eel" })).getByTestId("fishing-food");
    expect(eel).toHaveTextContent(/^As foodEaten\.Eaten raw or undercooked it can pass on parasites/);
    expect(eel).not.toHaveTextContent(/Do not eat/);
    expect(screen.getByRole("dialog", { name: "European eel" })).toHaveTextContent(/many places limit or ban taking it/);
    // Opening fish pages asks nothing of anyone: the library is searched only when asked.
    expect(searches).toEqual([]);
  });

  it("says wherever it shows a fish as food that its safety notes are not a complete list, even with no note", async () => {
    await show();
    showAll();
    const standing = "These safety notes are not a complete list, so check local advice before eating a fish you have caught.";
    const none = "No note here does not mean a fish is safe to eat, so check local advice before eating a fish you have caught.";
    // Atlantic cod has no note: a line says so plainly, and the line for a fish with notes is not there.
    expect(food.species["gadus-morhua"].notes).toEqual([]);
    expect(food.species["esox-lucius"].notes.length).toBeGreaterThan(0);
    for (const [name, line, not] of [
      ["Pike", standing, none],
      ["Atlantic cod", none, standing],
    ] as const) {
      fireEvent.click(within(log()).getByText(name, { exact: true }).closest("button")!);
      const shown = within(screen.getByRole("dialog", { name })).getByTestId("fishing-food");
      expect(within(shown).getByText(line)).toBeInTheDocument();
      expect(within(shown).queryByText(not)).not.toBeInTheDocument();
      fireEvent.keyDown(screen.getByRole("dialog", { name }), { key: "Escape" });
    }
    // Ciguatera is said no more strongly than the sources: some reef and coastal predators, not all large ones.
    expect(FOOD_NOTE_WORDS.ciguatera).toMatch(/^Some reef and coastal predators can carry ciguatera/);
    expect(FOOD_NOTE_WORDS.ciguatera).not.toMatch(/Large reef predators/);
    // A caution that rests on the game's own judgement says so, and does not claim the fish itself is named.
    expect(FOOD_NOTE_WORDS["ciguatera-related"]).toMatch(/^Fish closely related to this one are known to carry ciguatera/);
    expect(FOOD_NOTE_WORDS["ciguatera-related"]).toMatch(/the game's own judgement/);
  });

  it("links a fish's page to what this Outpost's library holds on it", async () => {
    searched = [
      {
        kind: "document",
        entityId: "7",
        title: "Salting and drying fish",
        subtitle: "Food preserving handbook",
        url: "/library/documents/7",
      },
      { kind: "marker", entityId: "9", title: "Pike pool", subtitle: null, url: "/map?marker=9" },
    ];
    await show();
    showAll();
    fireEvent.click(within(log()).getByText("Pike", { exact: true }).closest("button")!);
    expect(searches).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "What your library has on Pike" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const library = within(screen.getByRole("dialog", { name: "Pike" })).getByTestId("fishing-library");
    expect(within(library).getByRole("link", { name: "Salting and drying fish" })).toHaveAttribute("href", "/library/documents/7");
    // A place on the map is not reading matter.
    expect(within(library).queryByText("Pike pool")).not.toBeInTheDocument();
    expect(within(library).getByRole("link", { name: "Search the library for “Pike”" })).toHaveAttribute("href", "/search?q=Pike");
    expect(searches.some((url) => /[?&]q=Pike(&|$)/.test(url))).toBe(true);
    expect(searches.every((url) => url.startsWith("/api/search?"))).toBe(true);
    // Only reading matter is asked for, so places on the map never crowd it out of the few results asked for.
    const asked = new URLSearchParams(searches[0]!.split("?")[1]);
    expect(asked.get("kinds")?.split(",").sort()).toEqual(["catalog", "collection", "document", "note", "reference"]);
  });

  it("says when the library could not be searched, and searches again when asked", async () => {
    await show();
    let fail = true;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        searches.push(String(url));
        if (fail) return Promise.resolve(new Response("{}", { status: 500, headers: { "content-type": "application/json" } }));
        return Promise.resolve(
          new Response(
            JSON.stringify({ results: [{ kind: "note", entityId: "3", title: "Pike cakes", subtitle: null, url: "/notes/3" }] }),
            {
              headers: { "content-type": "application/json" },
            },
          ),
        );
      }),
    );
    showAll();
    fireEvent.click(within(log()).getByText("Pike", { exact: true }).closest("button")!);
    fireEvent.click(screen.getByRole("button", { name: "What your library has on Pike" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const library = () => within(screen.getByRole("dialog", { name: "Pike" })).getByTestId("fishing-library");
    expect(library()).toHaveTextContent("The library could not be searched just now.");
    fail = false;
    fireEvent.click(within(library()).getByRole("button", { name: "Try again" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(within(library()).getByRole("link", { name: "Pike cakes" })).toHaveAttribute("href", "/notes/3");
  });

  it("says plainly when the library has nothing on a fish, once asked", async () => {
    await show();
    showAll();
    fireEvent.click(within(log()).getByText("Pike", { exact: true }).closest("button")!);
    fireEvent.click(screen.getByRole("button", { name: "What your library has on Pike" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(screen.getByText(/^Nothing in this Outpost.s library mentions “Pike”\.$/)).toBeInTheDocument();
  });
});
