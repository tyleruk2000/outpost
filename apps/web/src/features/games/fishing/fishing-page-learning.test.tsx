import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FOOD_NOTE_WORDS } from "./catch-log";
import food from "./data/food.json";
import { fixedClockAndSeed, libraryHolds, log, searches, show, showAll } from "./fishing-page.testing";

fixedClockAndSeed();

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
    libraryHolds.found = [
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
