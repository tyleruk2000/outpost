import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collectionLine, ownAnswer, ownResult, serveSearch } from "@/lib/search-stand-in";
import SearchPage from "./search-page";

afterEach(() => vi.unstubAllGlobals());

function show(address: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[address]}>
        <SearchPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const OWN = [ownResult("d1", "Water purification"), ownResult("n1", "Water kit", "note")];
/** The headings in order, the offer of answers after the results apart (it has a test of its own). */
const titles = () =>
  screen
    .getAllByRole("heading")
    .map((heading) => heading.textContent)
    .filter((title) => title !== "Want a written answer?");
const tab = (name: RegExp) => screen.getByRole("tab", { name });

describe("what can be opened now, and what would have to be downloaded", () => {
  const CATALOG = [
    ownResult("c1", "Water Treatment Library", "catalog"),
    ownResult("c2", "Water Disinfection in the Mountains", "catalog"),
  ];

  it("lists a person's own results first and what is to download last, after the reference collections have answered", async () => {
    // As an older server might send them, best match first whatever it is.
    const server = serveSearch(() => ownAnswer([...CATALOG, ownResult("n1", "Kit for a power cut", "note")]));
    show("/search?q=safe%20drinking%20water");
    expect(await screen.findByRole("link", { name: "Kit for a power cut" })).toBeInTheDocument();
    // Not yet: it would be pushed down when the articles of reference collections come.
    expect(screen.queryByRole("heading", { name: "Available to download" })).not.toBeInTheDocument();
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await server.send({ type: "start", collections: 1 }, collectionLine("Wikipedia", "Drinking water"));
    await server.end({ searched: 1 });
    expect(titles()).toEqual([
      "Search",
      "Go to",
      "Kit for a power cut",
      "Drinking water",
      "Available to download",
      "Water Treatment Library",
      "Water Disinfection in the Mountains",
    ]);
  });

  it("offers the screen that answers the words, as the quick search does", async () => {
    serveSearch(() => ownAnswer([], { referenceToCome: false }));
    show("/search?q=safe%20drinking%20water");
    const goTo = await screen.findByRole("region", { name: "Go to" });
    const water = within(goTo).getByRole("link", { name: /Tools: Water/ });
    expect(water).toHaveAttribute("href", "/tools/water");
    // With what it is for, so that it is plain why it is offered.
    expect(water).toHaveTextContent(/making water safe to drink/);
  });

  it("offers no screen where none fits, and none on another tab", async () => {
    serveSearch(() => ownAnswer([], { referenceToCome: false }));
    show("/search?q=torch");
    expect(await screen.findByRole("heading", { name: "Nothing matches “torch”" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Go to" })).not.toBeInTheDocument();
  });

  it("keeps what is to download in the list on its own tab", async () => {
    serveSearch(() => ownAnswer(CATALOG, { referenceToCome: false }));
    show("/search?q=water&kind=catalog");
    expect(await screen.findByRole("link", { name: "Water Treatment Library" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Available to download" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Go to" })).not.toBeInTheDocument();
  });

  it("is one stop for Tab, whose arrow keys move along the kinds, each named with its count", async () => {
    const user = userEvent.setup();
    serveSearch(() => ownAnswer(CATALOG, { referenceToCome: false }));
    show("/search?q=water");
    const everything = await screen.findByRole("tab", { name: "Everything" });
    const toDownload = await screen.findByRole("tab", { name: /^Available to download/ });
    // The count is not run into the name ("Available to download2"); jsdom drops the space a browser keeps.
    expect(toDownload).toHaveAccessibleName(/^Available to download, ?2$/);
    expect(everything).toHaveAttribute("tabindex", "0");
    // Nothing is explained only in a hover title.
    expect(document.querySelector("[title]")).toBeNull();
    expect(toDownload).toHaveAttribute("tabindex", "-1");
    everything.focus();
    await user.keyboard("{ArrowRight}");
    expect(toDownload).toHaveFocus();
    expect(toDownload).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: "Everything" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("the search page, with reference collections answering later", () => {
  it("shows a person's own results at once and says reference collections are still being searched", async () => {
    const server = serveSearch(() => ownAnswer(OWN));
    show("/search?q=water");

    expect(await screen.findByRole("link", { name: "Water purification" })).toBeInTheDocument();
    // Asked for apart, so that these never wait.
    expect(server.asked[0]!.get("reference")).toBe("later");
    await waitFor(() => expect(server.reference).toHaveLength(1));
    expect(server.reference[0]!.q).toBe("water");
    // Nothing has come from any collection, and the page says so rather than looking finished.
    expect(screen.getAllByText("Still searching reference collections…").length).toBeGreaterThan(0);
    expect(tab(/^Reference$/)).toBeInTheDocument();

    await server.send({ type: "start", collections: 3 });
    expect(screen.getAllByText("Still searching reference collections… 0 of 3 searched.").length).toBeGreaterThan(0);
  });

  it("puts reference articles among a person's own as they come, as one list in score order", async () => {
    const scored = (result: ReturnType<typeof ownResult>, score: number) => ({ ...result, score });
    const server = serveSearch(() => ownAnswer([scored(OWN[0]!, 0.9), scored(OWN[1]!, 0.6)]));
    show("/search?q=water");
    const first = await screen.findByRole("link", { name: "Water purification" });
    const second = screen.getByRole("link", { name: "Water kit" });
    const status = screen.getAllByRole("status")[0]!;
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await server.send({ type: "start", collections: 3, more: 4, ranked: true });

    // On the one scale, an article counting 0.95 of its score: 0.8 goes above a page of 0.6, 0.5 below it.
    await server.send(collectionLine("Appropedia", ["Water filter", 0.8], ["Rainwater", 0.5]));
    expect(titles()).toEqual(["Search", "Go to", "Water purification", "Water filter", "Water kit", "Rainwater"]);
    expect(screen.getAllByText("Still searching reference collections… 1 of 3 searched.").length).toBeGreaterThan(0);

    // A first look at a collection (its titles) does not count as its answer; its full answer takes its place.
    await server.send({ ...collectionLine("Knots", ["Water knot", 0.6]), done: false });
    expect(screen.getAllByText("Still searching reference collections… 1 of 3 searched.").length).toBeGreaterThan(0);
    await server.send(collectionLine("Wikivoyage"), collectionLine("Knots", ["Water knot", 0.92]));
    // Across collections, best first: the newcomer goes where its score puts it, and a page kept wins a near tie.
    expect(titles()).toEqual(["Search", "Go to", "Water purification", "Water knot", "Water filter", "Water kit", "Rainwater"]);
    // A person's own results are the very same elements.
    expect(screen.getByRole("link", { name: "Water purification" })).toBe(first);
    expect(screen.getByRole("link", { name: "Water kit" })).toBe(second);
    expect(screen.getAllByRole("status")[0]).toBe(status);
    // Nothing to press to see them: they are in the list.
    expect(screen.queryByRole("heading", { name: "In reference collections" })).not.toBeInTheDocument();

    await server.end({ searched: 3, more: 4 });
    expect(screen.queryByText(/Still searching/)).not.toBeInTheDocument();
    expect(screen.getByText("3 articles from reference collections are in this list.")).toBeInTheDocument();
    expect(within(tab(/^Reference/)).getByText("3")).toBeInTheDocument();
    // The counts of a person's own kinds are the server's, untouched by what came later.
    expect(within(tab(/^Documents/)).getByText("1")).toBeInTheDocument();
    expect(within(tab(/^Pages/)).getByText("1")).toBeInTheDocument();
    // Only the collections likeliest to hold it were searched: the rest are a button away.
    expect(screen.getByText("3 collections likeliest to hold this were searched; 4 others were not.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Search all reference collections" }));
    await waitFor(() => expect(server.reference).toHaveLength(2));
    expect(server.reference[1]).toMatchObject({ q: "water", scope: "all" });
  });

  it("keeps the one list still under the pointer, and puts newcomers in place after", async () => {
    const user = userEvent.setup();
    const server = serveSearch(() => ownAnswer([{ ...OWN[0]!, score: 0.5 }]));
    show("/search?q=water");
    const own = await screen.findByRole("link", { name: "Water purification" });
    const list = own.closest("ol")!;
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await user.hover(list);
    await server.send({ type: "start", collections: 1, ranked: true }, collectionLine("Knots", ["Water knot", 0.9]));
    const shown = () =>
      within(list)
        .getAllByRole("link")
        .map((link) => link.textContent);
    expect(shown()).toEqual(["Water purification"]);
    expect(screen.getByText("1 more result found, put in place once you move away from the list.")).toBeInTheDocument();
    await user.unhover(list);
    expect(shown()).toEqual(["Water knot", "Water purification"]);
  });

  it("puts on a page only the articles that rank on it, when more pages of a person's own follow", async () => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      ...ownResult(`d${index}`, `Water page ${index + 1}`),
      score: 0.9 - index * 0.01,
    }));
    const server = serveSearch(() => ownAnswer(many, { total: 45 }));
    show("/search?q=water");
    await screen.findByRole("link", { name: "Water page 1" });
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await server.send({ type: "start", collections: 1 }, collectionLine("Knots", ["Water knot", 0.88], ["Rope", 0.3]));
    await server.end({ searched: 1 });
    const headings = titles();
    // 0.88 × 0.95 is 0.836: after the page of 0.84, before the one of 0.83.
    expect(headings.indexOf("Water knot")).toBe(headings.indexOf("Water page 8") - 1);
    expect(headings).not.toContain("Rope");
    expect(screen.getByText("The best 1 of 2 articles from reference collections are in this list.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "See all 2 reference results" })).toBeInTheDocument();
  });

  it("keeps the reference list still while the pointer is over it, and puts newcomers in place after", async () => {
    const user = userEvent.setup();
    const server = serveSearch(() => ownAnswer(OWN));
    show("/search?q=water&kind=reference");
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await server.send({ type: "start", collections: 2, ranked: true }, collectionLine("Appropedia", ["Water filter", 0.5]));
    const list = (await screen.findByRole("link", { name: "Water filter" })).closest("ol")!;
    await user.hover(list);
    await server.send(collectionLine("Knots", ["Water knot", 0.9]));
    const shown = () =>
      within(list)
        .getAllByRole("link")
        .map((link) => link.textContent);
    expect(shown()).toEqual(["Water filter"]);
    expect(screen.getByText("1 more article found, put in place once you move away from the list.")).toBeInTheDocument();
    await user.unhover(list);
    expect(shown()).toEqual(["Water knot", "Water filter"]);
  });

  it("names the collections that are missing from the results", async () => {
    const server = serveSearch(() => ownAnswer(OWN));
    show("/search?q=water");
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await server.send({ type: "start", collections: 4 }, collectionLine("Knots", "Water knot"));
    await server.end({
      searched: 1,
      missing: [
        { collectionId: "a", title: "Appropedia", reason: "slow" },
        { collectionId: "b", title: "Wikivoyage", reason: "slow" },
        { collectionId: "c", title: "Old archive", reason: "failed" },
      ],
    });
    expect(
      screen.getByText(
        "Appropedia and Wikivoyage were not searched in time, so their articles are missing from these results. Search again to give them longer.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Old archive could not be searched, so its articles are missing from these results.")).toBeInTheDocument();
    expect(screen.getByText(/3 collections are missing; see below\./)).toBeInTheDocument();
  });

  it("says why when reference collections could not be searched at all", async () => {
    const server = serveSearch(() => ownAnswer(OWN));
    show("/search?q=water");
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await server.send({ type: "start", collections: 0 });
    await server.end({ message: "kiwix-serve is starting." });
    expect(screen.getByText("kiwix-serve is starting.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Water purification" })).toBeInTheDocument();
  });

  it("does not call the page empty while reference collections may still have something", async () => {
    const server = serveSearch(() => ownAnswer([]));
    show("/search?q=bowline");
    expect(await screen.findByText("Nothing of your own matches “bowline”.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Nothing matches/ })).not.toBeInTheDocument();
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await server.send({ type: "start", collections: 2 }, collectionLine("Knots"), collectionLine("Wikivoyage"));
    await server.end({ searched: 2 });
    expect(screen.getByRole("heading", { name: "Nothing matches “bowline”" })).toBeInTheDocument();
  });

  it("drops the search of reference collections when the person types something else", async () => {
    const user = userEvent.setup();
    const server = serveSearch(() => ownAnswer(OWN));
    show("/search?q=wat");
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await server.send({ type: "start", collections: 3 }, collectionLine("Knots", "Water knot"));
    expect(screen.getByRole("link", { name: "Water knot" })).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox"), "er");
    await waitFor(() => expect(server.reference).toHaveLength(2));
    expect(server.reference[0]!.signal?.aborted).toBe(true);
    expect(server.reference[1]).toMatchObject({ q: "water" });
    expect(server.reference[1]!.signal?.aborted).toBe(false);
    // What the old search found is not passed off as an answer to the new one.
    expect(screen.queryByRole("link", { name: "Water knot" })).not.toBeInTheDocument();
    expect(screen.getAllByText("Still searching reference collections…").length).toBeGreaterThan(0);
  });

  it("lists every reference article under its own tab, a page at a time", async () => {
    const user = userEvent.setup();
    const server = serveSearch(() => ownAnswer(OWN));
    show("/search?q=water");
    await waitFor(() => expect(server.reference).toHaveLength(1));
    const articles = Array.from({ length: 23 }, (_, index) => `Article ${String(index + 1).padStart(2, "0")}`);
    await server.send({ type: "start", collections: 1 }, collectionLine("Appropedia", ...articles));
    await server.end({ searched: 1 });

    await user.click(tab(/^Reference/));
    // The same search: nothing is asked of the collections again.
    expect(server.reference).toHaveLength(1);
    expect(screen.getByText("23 articles in reference collections.")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(articles.slice(0, 20));
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(articles.slice(20));
    expect(screen.queryByRole("link", { name: "Water purification" })).not.toBeInTheDocument();
  });

  it("asks nothing of reference collections when there are none to search", async () => {
    const server = serveSearch(() => ownAnswer(OWN, { referenceToCome: false }));
    show("/search?q=water");
    expect(await screen.findByRole("link", { name: "Water purification" })).toBeInTheDocument();
    expect(server.reference).toHaveLength(0);
    expect(screen.queryByText(/reference collections/)).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Reference/ })).not.toBeInTheDocument();
  });
});

describe("why each result is there", () => {
  const place = { ...ownResult("p1", "Waterfields", "map-feature"), subtitle: "Farm, United Kingdom", url: "/maps?feature=1" };

  it("says so in words, says when results lack a word, names the words left out, and keeps places apart", async () => {
    const results = [
      { ...ownResult("d1", "Soda bread"), why: "All 2 words, side by side" },
      { ...ownResult("n1", "Buttermilk", "note"), why: "1 of 2 words" },
    ];
    serveSearch(() => ownAnswer(results, { referenceToCome: false, relaxed: true, everyWord: 1, ignored: ["how", "to"], places: [place] }));
    show("/search?q=how%20to%20bread%20buttermilk");
    expect(await screen.findByText("All 2 words, side by side")).toBeInTheDocument();
    expect(screen.getByText("1 of 2 words")).toBeInTheDocument();
    expect(screen.queryByText(/% match/)).not.toBeInTheDocument();
    expect(screen.getByText("Only 1 result has every word; results with some of them follow.")).toBeInTheDocument();
    expect(screen.getByText(/Left out of the search, as words that only shape a question: “how”, “to”/)).toBeInTheDocument();
    const strip = screen.getByRole("region", { name: "Places and repeaters" });
    expect(within(strip).getByRole("link", { name: /Waterfields/ })).toHaveAttribute("href", "/maps?feature=1");
    // After the results, since the words are not a place's name.
    expect(titles().indexOf("Places and repeaters")).toBeGreaterThan(titles().indexOf("Buttermilk"));
  });

  it("puts places first when the words are one of their names, and says when no result has every word", async () => {
    serveSearch(() =>
      ownAnswer([ownResult("n1", "Water kit", "note")], {
        referenceToCome: false,
        relaxed: true,
        everyWord: 0,
        places: [place],
        placesFirst: true,
      }),
    );
    show("/search?q=waterfields");
    expect(await screen.findByText("No result has every word; showing results with some.")).toBeInTheDocument();
    expect(titles().indexOf("Places and repeaters")).toBeLessThan(titles().indexOf("Water kit"));
  });
});

describe("what else was searched, and what might have been meant", () => {
  it("names the other spellings searched, and searches only what was typed when asked", async () => {
    const server = serveSearch((params) =>
      params.get("exact") === "1"
        ? ownAnswer([ownResult("n1", "Car tyre pressures", "note")], { referenceToCome: false })
        : ownAnswer([ownResult("n1", "Car tyre pressures", "note"), ownResult("n2", "Tire care", "note")], {
            referenceToCome: false,
            alsoSearched: ["tire"],
          }),
    );
    const user = userEvent.setup();
    show("/search?q=tyre%20pressure");
    expect(await screen.findByText(/Also searched: tire\./)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Search only for what you typed" }));
    expect(await screen.findByText("Searched only for what you typed.")).toBeInTheDocument();
    expect(server.asked.at(-1)?.get("exact")).toBe("1");
    expect(screen.queryByRole("link", { name: "Tire care" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Search other spellings and words too" }));
    expect(await screen.findByRole("link", { name: "Tire care" })).toBeInTheDocument();
  });

  it("offers a near word when nothing matches, as a link, without searching for it", async () => {
    const server = serveSearch((params) =>
      params.get("q") === "purify water"
        ? ownAnswer([ownResult("d1", "Water treatment handbook")], { referenceToCome: false })
        : ownAnswer([], { referenceToCome: false, didYouMean: { query: "purify water", words: ["purify"] } }),
    );
    const user = userEvent.setup();
    show("/search?q=purifiy%20water");
    expect(await screen.findByRole("heading", { name: "Nothing matches “purifiy water”" })).toBeInTheDocument();
    const offer = screen.getByRole("link", { name: "purify water" });
    expect(offer).toHaveAttribute("href", "/search?q=purify+water");
    expect(within(offer).getByText("purify").tagName).toBe("STRONG");
    expect(server.asked.map((asked) => asked.get("q"))).not.toContain("purify water");
    await user.click(offer);
    expect(await screen.findByRole("link", { name: "Water treatment handbook" })).toBeInTheDocument();
  });
});

describe("the answer, repeated titles and whose plans", () => {
  it("says plainly what the library does not mention, and puts pages with only the other words apart", async () => {
    const pages = [ownResult("d1", "Treating water"), ownResult("d2", "Treating a burn")];
    serveSearch(() => ownAnswer(pages, { referenceToCome: false, relaxed: true, everyWord: 0, notInLibrary: ["tetanus"], apart: true }));
    show("/search?q=treating%20tetanus");
    // No reference collection was searched: it is a person's own that does not mention it, as with no results at all.
    expect(await screen.findByText(/Nothing of your own mentions “tetanus”/)).toBeInTheDocument();
    const apart = screen.getByRole("region", { name: /Not about “tetanus”/ });
    expect(within(apart).getByRole("link", { name: "Treating water" })).toBeInTheDocument();
    expect(screen.queryByText(/showing results with some/)).not.toBeInTheDocument();
  });

  it("says only that nothing of your own mentions a word when reference collections were not searched", async () => {
    serveSearch(() => ownAnswer([], { referenceToCome: false, notInLibrary: ["sharpen", "axe"] }));
    show("/search?q=how%20to%20sharpen%20an%20axe");
    expect(await screen.findByRole("heading", { name: "Nothing matches “how to sharpen an axe”" })).toBeInTheDocument();
    expect(screen.getByText("Nothing of your own mentions “sharpen” or “axe”.")).toBeInTheDocument();
    expect(screen.queryByText(/Nothing in your library mentions/)).not.toBeInTheDocument();
  });

  it("says the library does not mention a word only once every reference collection was searched", async () => {
    const server = serveSearch(() => ownAnswer([], { notInLibrary: ["axe"] }));
    show("/search?q=axe");
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await server.send({ type: "start", collections: 2 }, collectionLine("Knots"), collectionLine("Wikivoyage"));
    await server.end({ searched: 2 });
    expect(await screen.findByText("Nothing in your library mentions “axe”.")).toBeInTheDocument();
  });

  it("says nothing of your own mentions it, with the way to search the rest, when some collections were left", async () => {
    const server = serveSearch(() => ownAnswer([], { notInLibrary: ["axe"] }));
    show("/search?q=axe");
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await server.send({ type: "start", collections: 1, more: 4, ranked: true }, collectionLine("Knots"));
    await server.end({ searched: 1, more: 4 });
    expect(await screen.findByText("Nothing of your own mentions “axe”.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Search all reference collections" })).toBeInTheDocument();
  });

  it("says one thing, not two, when no word of it is in the library and pages near in meaning are held back", async () => {
    serveSearch(() => ownAnswer([], { referenceToCome: false, looseHeld: 3, notInLibrary: ["zzqq"], query: "zzqq" }));
    show("/search?q=zzqq");
    expect(await screen.findByText(/No word of it is in your library/)).toBeInTheDocument();
    expect(screen.queryByText(/mentions “zzqq”/)).not.toBeInTheDocument();
  });

  it("says which word was searched without when the rest still says what it is about", async () => {
    serveSearch(() =>
      ownAnswer([ownResult("d1", "Dehydration")], {
        referenceToCome: false,
        relaxed: true,
        everyWord: 0,
        notInLibrary: ["toddler"],
        apart: false,
      }),
    );
    show("/search?q=toddler%20dehydrated");
    expect(
      await screen.findByText(/Nothing of your own mentions “toddler”; showing results with the rest of your words/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /Not about/ })).not.toBeInTheDocument();
  });

  it("says the library does not mention a word beside results with the rest only once every collection was searched", async () => {
    const server = serveSearch(() =>
      ownAnswer([ownResult("d1", "Dehydration")], { relaxed: true, everyWord: 0, notInLibrary: ["toddler"], apart: false }),
    );
    show("/search?q=toddler%20dehydrated");
    expect(await screen.findByText(/Nothing of your own mentions “toddler”; showing results/)).toBeInTheDocument();
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await server.send({ type: "start", collections: 2 }, collectionLine("Knots"), collectionLine("Wikivoyage"));
    await server.end({ searched: 2 });
    expect(await screen.findByText(/Nothing in your library mentions “toddler”; showing results/)).toBeInTheDocument();
  });

  it("shows one answer card above the results, and does not offer its screen again under Go to", async () => {
    const card = { kind: "tool" as const, title: "Tools: Water", about: "Making water safe to drink.", url: "/tools/water" };
    serveSearch(() => ownAnswer([ownResult("d1", "Water treatment handbook")], { referenceToCome: false, card }));
    show("/search?q=purify%20water");
    const answer = await screen.findByRole("region", { name: "The answer in Outpost" });
    expect(within(answer).getByRole("link", { name: /Tools: Water/ })).toHaveAttribute("href", "/tools/water");
    expect(screen.queryByRole("region", { name: "Go to" })).not.toBeInTheDocument();
  });

  it("names the other places a title is in, each a link", async () => {
    const result = {
      ...ownResult("c1", "WikiMed Medical Encyclopedia", "collection"),
      alsoIn: [
        { kind: "catalog", entityId: "k1", title: "WikiMed Medical Encyclopedia", collection: null, subtitle: null, url: "/explore/k1" },
      ],
    };
    serveSearch(() => ownAnswer([result], { referenceToCome: false }));
    show("/search?q=wikimed");
    expect(await screen.findByText(/Also in:/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Available to download" })).toHaveAttribute("href", "/explore/k1");
  });

  it("says whose plans and supplies they are, and when reference collections were asked for a near word", async () => {
    const plan = { ...ownResult("p1", "Flood plan", "plan"), url: "/prepare/plans/p1" };
    const server = serveSearch(() => ownAnswer([plan], { householdShown: "Cabin" }));
    show("/search?q=purifiy%20sandbags");
    expect(await screen.findByText("Emergency plans and supplies are those of Cabin, the current household.")).toBeInTheDocument();
    await waitFor(() => expect(server.reference).toHaveLength(1));
    await server.send(
      { type: "start", collections: 1, instead: { query: "purify sandbags", words: ["purify"] } },
      collectionLine("Water Treatment Library", "Purifying water"),
    );
    await server.end({ searched: 1 });
    expect(screen.getByText(/Also showing results for/)).toHaveTextContent("Also showing results for purify sandbags.");
  });
});

describe("arriving, and pressing a result", () => {
  it("has the field ready to type into when the screen opens, without moving the page to it", async () => {
    serveSearch(() => ownAnswer(OWN, { referenceToCome: false }));
    const focus = vi.spyOn(HTMLInputElement.prototype, "focus");
    show("/search?q=water");
    const field = screen.getByRole("searchbox", { name: "Search your library" });
    await waitFor(() => expect(field).toHaveFocus());
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
  });

  it("names places on the map in words, and makes each result's passage part of what opens it", async () => {
    const place = { ...ownResult("f1", "Water", "map-feature"), url: "/maps?feature=1", subtitle: "Drinking water, GB" };
    const long = {
      ...ownResult("d1", "Keys"),
      passages: [{ chunkId: 1, page: 2, heading: null, segments: [{ text: "x".repeat(400), hit: false }] }],
    };
    serveSearch(() => ownAnswer([long, place], { referenceToCome: false }));
    show("/search?q=water&kind=map-feature");
    expect(await screen.findByRole("tab", { name: /^Places on the map/ })).toBeInTheDocument();
    expect(screen.queryByText("map-feature")).not.toBeInTheDocument();
    // The row holds the passage, and breaks an unbroken string rather than pushing the page sideways.
    const row = screen.getByRole("link", { name: "Keys" }).closest("li")!;
    expect(row).toHaveTextContent("x".repeat(400));
    expect(row.className).toMatch(/overflow-wrap:anywhere/);
  });

  it("says nothing has the words when every result was found only by meaning", async () => {
    const guess = { ...ownResult("n9", "Phone numbers", "note"), sources: ["semantic" as const] };
    serveSearch(() => ownAnswer([guess], { referenceToCome: false, mode: "hybrid" }));
    show("/search?q=zzqqxxyy");
    expect(await screen.findByText(/Nothing has these words/)).toBeInTheDocument();
  });
});

describe("persona tests: nonsense, and a written answer", () => {
  it("says nothing matches when no word typed is in the library, and shows what is nearest in meaning only when asked", async () => {
    const server = serveSearch((query) =>
      query.get("loose") === "1"
        ? ownAnswer([{ ...ownResult("n9", "Phone numbers", "note"), sources: ["semantic" as const] }], {
            referenceToCome: false,
            query: "asdfghjkl",
          })
        : ownAnswer([], { referenceToCome: false, looseHeld: 6, query: "asdfghjkl" }),
    );
    show("/search?q=asdfghjkl");
    expect(await screen.findByRole("heading", { name: "Nothing matches “asdfghjkl”" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Phone numbers" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show 6 loosely related pages" }));
    expect(await screen.findByRole("link", { name: "Phone numbers" })).toBeInTheDocument();
    expect(server.asked.at(-1)?.get("loose")).toBe("1");
    expect(screen.getByText(/Nothing has these words/)).toBeInTheDocument();
  });

  it("offers answers from the library after the results while no writing model is set up, with one button", async () => {
    serveSearch(() => ownAnswer(OWN, { referenceToCome: false, query: "water" }));
    show("/search?q=water");
    const offer = await screen.findByRole("region", { name: "Want a written answer?" });
    expect(offer).toHaveTextContent(/Outpost does not include one/);
    expect(offer).toHaveTextContent(/all-MiniLM-L6-v2, only finds pages by meaning and cannot write/);
    await userEvent.click(within(offer).getByRole("button", { name: "Set up answers" }));
    expect(await screen.findByRole("dialog", { name: "Set up answers and chat" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Look for Ollama on this computer" })).toBeEnabled();
  });
});

describe("addresses and searches out of the ordinary", () => {
  it("opens the map at a position typed as the search, as the empty screen promises", async () => {
    serveSearch(() => ownAnswer([], { referenceToCome: false }));
    show("/search?q=54.4542%2C%20-3.2116");
    const goTo = await screen.findByRole("region", { name: "Go to" });
    expect(within(goTo).getByRole("link", { name: /Maps: 54\.4542, -3\.2116/ })).toHaveAttribute(
      "href",
      "/maps?lat=54.45420&lon=-3.21160&z=15",
    );
  });

  it("opens the map at a grid reference, saying where that is in degrees", async () => {
    serveSearch(() => ownAnswer([], { referenceToCome: false }));
    show("/search?q=NY%20215%20072");
    const link = within(await screen.findByRole("region", { name: "Go to" })).getByRole("link", { name: /Maps: NY 215 072/ });
    expect(link.getAttribute("href")).toMatch(/^\/maps\?lat=54\.4\d+&lon=-3\.2\d+&z=15$/);
    expect(link).toHaveTextContent(/Open the map here: 54\.4\d+, -3\.2\d+\./);
  });

  it("keeps the filter chosen as a tab, at 0, when the words typed find nothing of its kind", async () => {
    serveSearch(() => ownAnswer([], { referenceToCome: false, facets: { catalog: 3 } }));
    show("/search?q=wikipedia&kind=note");
    const pages = await screen.findByRole("tab", { name: /^Pages/ });
    expect(pages).toHaveAttribute("aria-selected", "true");
    // The one stop for Tab in the row of tabs.
    expect(pages).toHaveAttribute("tabindex", "0");
    expect(pages).toHaveAccessibleName(/^Pages, ?0$/);
  });

  it("treats a filter or way of searching it does not know as Everything, and asks the server nothing it would refuse", async () => {
    const server = serveSearch(() => ownAnswer(OWN, { referenceToCome: false }));
    show("/search?q=water&kind=bogus&mode=nonsense");
    expect(await screen.findByRole("link", { name: "Water kit" })).toBeInTheDocument();
    expect(tab(/^Everything/)).toHaveAttribute("aria-selected", "true");
    expect(server.asked.at(-1)?.get("kinds")).toBeNull();
    expect(server.asked.at(-1)?.get("mode")).toBeNull();
  });

  it("asks for no more than the server takes, and the box takes no more", async () => {
    const server = serveSearch(() => ownAnswer(OWN, { referenceToCome: false }));
    show(`/search?q=${"water ".repeat(100)}`);
    expect(await screen.findByRole("link", { name: "Water kit" })).toBeInTheDocument();
    expect(server.asked.at(-1)?.get("q")).toHaveLength(500);
    expect(screen.getByRole("searchbox", { name: "Search your library" })).toHaveAttribute("maxlength", "500");
  });

  it("goes to the last page there is from an address past it", async () => {
    const many = Array.from({ length: 25 }, (_, index) => ownResult(`n${index}`, `Water log ${index + 1}`, "note"));
    const server = serveSearch((query) => {
      const offset = Number(query.get("offset"));
      return ownAnswer(many.slice(offset, offset + 20), { referenceToCome: false, total: 25, facets: { note: 25 } });
    });
    show("/search?q=water&page=9");
    expect(await screen.findByRole("link", { name: "Water log 21" })).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(server.asked.at(-1)?.get("offset")).toBe("20");
  });
});

describe("a later page of results", () => {
  it("holding only what is to download does not say nothing of a person's own matches", async () => {
    serveSearch(() =>
      ownAnswer([ownResult("c1", "Water Treatment Library", "catalog")], {
        referenceToCome: false,
        total: 21,
        facets: { note: 20, catalog: 1 },
      }),
    );
    show("/search?q=water&page=2");
    expect(await screen.findByRole("link", { name: "Water Treatment Library" })).toBeInTheDocument();
    expect(screen.queryByText(/Nothing of your own matches/)).not.toBeInTheDocument();
    expect(screen.getByText(/21 results, found by their words/)).toBeInTheDocument();
  });
});

describe("what the server says about the search", () => {
  const READING = {
    source: "semantic-reading",
    message:
      "Search by meaning is still reading your library: 240 of 1,501 passages so far. Until it has finished, some things are not found by meaning.",
  };

  it("is said when nothing was found, where it may be why", async () => {
    serveSearch(() => ownAnswer([], { referenceToCome: false, mode: "semantic", warnings: [READING] }));
    show("/search?q=snowshoe&mode=semantic");
    expect(await screen.findByRole("heading", { name: "Nothing matches “snowshoe”" })).toBeInTheDocument();
    expect(screen.getByText(READING.message)).toBeInTheDocument();
    // Search by meaning is set up: nothing offers to set it up.
    expect(screen.queryByRole("link", { name: "Set up search by meaning" })).not.toBeInTheDocument();
  });

  it("is said above the results too", async () => {
    serveSearch(() => ownAnswer(OWN, { referenceToCome: false, mode: "hybrid", warnings: [READING] }));
    show("/search?q=water");
    expect(await screen.findByRole("link", { name: "Water kit" })).toBeInTheDocument();
    expect(screen.getByText(READING.message)).toBeInTheDocument();
  });
});

describe("what is not taken for a position", () => {
  it.each(["IP68", "M25", "TL 2024", "12 34"])("%s offers no map", async (words) => {
    serveSearch(() => ownAnswer([ownResult("n1", "Something", "note")], { referenceToCome: false }));
    show(`/search?q=${encodeURIComponent(words)}`);
    expect(await screen.findByRole("link", { name: "Something" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Maps:/ })).not.toBeInTheDocument();
  });

  it("takes whole degrees with their hemispheres", async () => {
    serveSearch(() => ownAnswer([], { referenceToCome: false }));
    show(`/search?q=${encodeURIComponent("N54 W3")}`);
    expect(await screen.findByRole("link", { name: /^Maps: N54 W3/ })).toHaveAttribute("href", "/maps?lat=54.00000&lon=-3.00000&z=15");
  });
});
