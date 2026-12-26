import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collectionLine, ownAnswer, ownResult, serveSearch } from "@/lib/search-stand-in";
import { ThemeProvider } from "@/lib/theme";
import { CommandPalette } from "./command-palette";

afterEach(() => vi.unstubAllGlobals());

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MemoryRouter>
          <CommandPalette open onOpenChange={() => {}} onNewPage={() => {}} />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

const OWN = [ownResult("d1", "Bowline practice"), ownResult("n1", "Bowline notes", "note")];
/** The names of the things that can be chosen, top to bottom. */
const options = () => screen.getAllByRole("option").map((option) => option.textContent);
const selected = () => document.querySelector('[cmdk-item][data-selected="true"]');

describe("the palette, with reference collections answering later", () => {
  it("lists a person's own matches at once and says reference collections are still being searched", async () => {
    const user = userEvent.setup();
    const server = serveSearch(() => ownAnswer(OWN));
    show();
    await user.type(screen.getByPlaceholderText(/Search, or go to a screen/), "bowline");

    expect(await screen.findByRole("option", { name: /Bowline practice/ })).toBeInTheDocument();
    expect(server.asked.at(-1)!.get("reference")).toBe("later");
    await waitFor(() => expect(server.reference.at(-1)?.q).toBe("bowline"));
    expect(screen.getByText("Still searching reference collections…")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Searching" })).toBeInTheDocument();
  });

  it("adds reference articles at the end when they come, best first across collections, leaving the selection where it was", async () => {
    const user = userEvent.setup();
    const server = serveSearch(() => ownAnswer(OWN));
    show();
    await user.type(screen.getByPlaceholderText(/Search, or go to a screen/), "bowline");
    await screen.findByRole("option", { name: /Bowline practice/ });
    await waitFor(() => expect(server.reference.at(-1)?.q).toBe("bowline"));
    await user.keyboard("{ArrowDown}");
    const before = options();
    const chosen = selected();
    expect(chosen?.textContent).toContain("Bowline practice");

    await server.send(
      { type: "start", collections: 2, ranked: true },
      collectionLine("Knots", ["Portuguese bowline", 0.7], ["Running bowline", 0.6]),
    );
    expect(screen.getByText("In reference collections")).toBeInTheDocument();
    // After everything that was there, best first.
    expect(options()).toEqual([...before, expect.stringContaining("Portuguese bowline"), expect.stringContaining("Running bowline")]);
    expect(options().at(-1)).toContain("Knots");
    expect(selected()).toBe(chosen);
    expect(screen.getByText("Still searching reference collections… 1 of 2 searched.")).toBeInTheDocument();

    await server.send(collectionLine("Wikivoyage", ["Bowline", 0.9]));
    await server.end({ searched: 2 });
    expect(options()).toEqual([
      ...before,
      expect.stringContaining("Bowline"),
      expect.stringContaining("Portuguese bowline"),
      expect.stringContaining("Running bowline"),
    ]);
    expect(selected()).toBe(chosen);
    expect(screen.queryByText(/Still searching/)).not.toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Searching" })).not.toBeInTheDocument();
  });

  it("does not say nothing matches until reference collections have answered too", async () => {
    const user = userEvent.setup();
    const server = serveSearch(() => ownAnswer([]));
    show();
    await user.type(screen.getByPlaceholderText(/Search, or go to a screen/), "sheepshank");
    await waitFor(() => expect(server.reference.at(-1)?.q).toBe("sheepshank"));
    expect(screen.getByText("Still searching reference collections…")).toBeInTheDocument();
    expect(screen.queryByText(/Nothing in your library matches/)).not.toBeInTheDocument();

    await server.send({ type: "start", collections: 1 }, collectionLine("Knots"));
    await server.end({ searched: 1 });
    expect(screen.getByText(/Nothing in your library matches “sheepshank”/)).toBeInTheDocument();
  });

  it("offers a spelling only when nothing at all matched, and says it is the library that has nothing", async () => {
    const user = userEvent.setup();
    serveSearch(() => ownAnswer([], { referenceToCome: false, didYouMean: { query: "bowline", words: ["bowline"] } }));
    show();
    await user.type(screen.getByPlaceholderText(/Search, or go to a screen/), "bowlnie");
    expect(await screen.findByRole("group", { name: "Nothing in your library matches “bowlnie”" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Did you mean bowline?" })).toBeInTheDocument();
  });

  it("does not offer another word when screens matched the word as typed", async () => {
    const user = userEvent.setup();
    serveSearch(() => ownAnswer([], { referenceToCome: false, didYouMean: { query: "time", words: ["time"] } }));
    show();
    await user.type(screen.getByPlaceholderText(/Search, or go to a screen/), "tide");
    const goTo = await screen.findByRole("group", { name: "Go to" });
    expect(within(goTo).getAllByRole("option", { name: /Tide times/ }).length).toBeGreaterThan(0);
    expect(await screen.findByText(/Nothing in your library matches “tide”/)).toBeInTheDocument();
    expect(screen.queryByText(/^Nothing matches/)).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Did you mean/ })).not.toBeInTheDocument();
  });

  it("drops the search of reference collections when more is typed", async () => {
    const user = userEvent.setup();
    const server = serveSearch(() => ownAnswer(OWN));
    show();
    const input = screen.getByPlaceholderText(/Search, or go to a screen/);
    await user.type(input, "bow");
    await waitFor(() => expect(server.reference.at(-1)?.q).toBe("bow"));
    const first = server.reference.at(-1)!;
    await user.type(input, "line");
    await waitFor(() => expect(server.reference.at(-1)?.q).toBe("bowline"));
    expect(first.signal?.aborted).toBe(true);
    expect(server.reference.at(-1)!.signal?.aborted).toBe(false);
  });
});

describe("the answer card in the palette", () => {
  const card = { kind: "tool" as const, title: "Tools: Water", about: "Making water safe to drink.", url: "/tools/water" };

  it("offers the one place that is the answer, as the search screen does, and not again under Go to", async () => {
    const user = userEvent.setup();
    serveSearch(() => ownAnswer([ownResult("d1", "Water treatment handbook")], { referenceToCome: false, card }));
    show();
    await user.type(screen.getByPlaceholderText(/Search, or go to a screen/), "purify water");
    const answer = await screen.findByRole("group", { name: "The answer in Outpost" });
    const option = within(answer).getByRole("option", { name: /Tools: Water/ });
    expect(option).toHaveTextContent("Making water safe to drink.");
    // Before what the library holds, and once only.
    const names = options();
    expect(names.findIndex((name) => name?.includes("Tools: Water"))).toBeLessThan(
      names.findIndex((name) => name?.includes("See all results")),
    );
    expect(names.filter((name) => name?.includes("Tools: Water"))).toHaveLength(1);
  });

  it("shows no card when the server offers none", async () => {
    const user = userEvent.setup();
    serveSearch(() => ownAnswer([ownResult("d1", "Water treatment handbook")], { referenceToCome: false }));
    show();
    await user.type(screen.getByPlaceholderText(/Search, or go to a screen/), "purify water");
    await screen.findByRole("option", { name: /Water treatment handbook/ });
    expect(screen.queryByRole("group", { name: "The answer in Outpost" })).not.toBeInTheDocument();
  });
});

describe("a word the library does not mention", () => {
  it("says so over pages holding only the other words", async () => {
    const user = userEvent.setup();
    serveSearch(() =>
      ownAnswer([ownResult("d1", "Treating water")], {
        referenceToCome: false,
        relaxed: true,
        everyWord: 0,
        notInLibrary: ["tetanus"],
        apart: true,
      }),
    );
    show();
    await user.type(screen.getByPlaceholderText(/Search, or go to a screen/), "treating tetanus");
    const group = await screen.findByRole("group", { name: "Nothing mentions “tetanus”: pages with your other words" });
    expect(within(group).getByRole("option", { name: /Treating water/ })).toBeInTheDocument();
  });
});

describe("the palette on a touch screen", () => {
  it("has a Close button, for a phone with no Escape key and a screen reader that cannot reach the page behind", async () => {
    const user = userEvent.setup();
    serveSearch(() => ownAnswer(OWN));
    const onOpenChange = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <MemoryRouter>
            <CommandPalette open onOpenChange={onOpenChange} onNewPage={() => {}} />
          </MemoryRouter>
        </ThemeProvider>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Close quick search" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("the palette's search field", () => {
  it("lights the row around it with the full focus ring, so more than the caret shows the focus", () => {
    serveSearch(() => ownAnswer(OWN));
    show();
    const row = screen.getByPlaceholderText(/Search, or go to a screen/).parentElement!;
    expect(row.className).toContain("has-[input:focus-visible]:ring-2");
    expect(row.className).toContain("has-[input:focus-visible]:ring-focus");
  });
});

describe("the palette's box", () => {
  it("takes no more than the server will search, so a long paste is searched and not refused", () => {
    serveSearch(() => ownAnswer(OWN));
    show();
    expect(screen.getByPlaceholderText(/Search, or go to a screen/)).toHaveAttribute("maxlength", "500");
  });
});
