import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { newPageLoad, TICK_MS } from "./fishing-page";
import {
  begin,
  broughtBack,
  castAndWaitForBite,
  down,
  fixedClockAndSeed,
  kept,
  keptSession,
  keptVisits,
  otherTabWrites,
  paces,
  pageGoes,
  reload,
  said,
  show,
  status,
  strikeAndPlay,
  up,
  wait,
} from "./fishing-page.testing";
import { LEASE_MS } from "./session";

fixedClockAndSeed();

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
    castAndWaitForBite(4);
    strikeAndPlay(4);
    expect(status()).toHaveTextContent(/^Landed: /);
    fireEvent.click(screen.getByRole("button", { name: "Bring rod 2 in" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a rod" }));
    castAndWaitForBite(4);
    strikeAndPlay(4);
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
    for (let ms = 0; ms < 60_000 && screen.queryByRole("meter", { name: "Line tension" }); ms += TICK_MS * 4) wait(TICK_MS * 4);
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
    castAndWaitForBite(4);
    strikeAndPlay(4);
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
    castAndWaitForBite(4);
    strikeAndPlay(4);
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
