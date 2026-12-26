/**
 * Find in layers on a phone: the field is in the bar with its rows under it, nearest first; a
 * row chosen opens its record, the rows go and the card has the sheet; the search bar's last
 * row takes what was typed there to it.
 */
import type { LayerSearchHit } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { layerColours } from "@/features/layers/symbols";
import { SearchBox } from "../search-box";
import { FindLayersBar, FindLayersSheet } from "./find-layers-task";
import { type FindInLayers, useFindInLayers } from "./use-find-in-layers";

afterEach(() => vi.unstubAllGlobals());

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter>{node}</MemoryRouter>
  </QueryClientProvider>
);

const HITS: LayerSearchHit[] = [
  {
    id: 1,
    layer: "military",
    provenance: "public-infrastructure",
    name: "",
    kindLabel: "Pharmacy",
    country: "GB",
    lat: 54.51,
    lon: -3,
    distanceMeters: 1_200,
    place: "Keswick",
  },
  {
    id: 2,
    layer: "military",
    provenance: "public-infrastructure",
    name: "Boots",
    kindLabel: "Pharmacy",
    country: "GB",
    lat: 54.6,
    lon: -3,
    distanceMeters: 11_000,
    place: null,
  },
];

function Finding({
  onOpen,
  start = "",
  onFind,
  cardOpen = false,
}: {
  onOpen: (hit: LayerSearchHit) => void;
  start?: string;
  onFind?: (find: FindInLayers) => void;
  /** A found record's card has the sheet. */
  cardOpen?: boolean;
}) {
  const find = useFindInLayers();
  onFind?.(find);
  if (!find.active) {
    return (
      <button type="button" onClick={() => find.start(start, { lat: 54.5, lon: -3 })}>
        Take it up
      </button>
    );
  }
  return (
    <FindLayersBar
      find={find}
      installed={["military"]}
      colours={layerColours()}
      near={find.from}
      nearHome={false}
      onOpen={onOpen}
      onClose={find.stop}
      cardOpen={cardOpen}
    />
  );
}

describe("Find in layers on a phone", () => {
  it("has its field in the bar and its rows under it, nearest first; a row chosen opens its record and the rows go", async () => {
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        asked.push(String(input));
        return Response.json({ query: "pharmacy", hits: HITS });
      }),
    );
    const onOpen = vi.fn();
    render(wrap(<Finding onOpen={onOpen} />));
    await userEvent.click(screen.getByRole("button", { name: "Take it up" }));
    const field = screen.getByRole("searchbox", { name: "Find in layers" });
    expect(field).toHaveFocus();
    // The way out leads the bar.
    expect(screen.getAllByRole("button")[0]).toHaveAccessibleName("Stop finding in layers");
    await userEvent.type(field, "pharmacy");
    const list = await screen.findByRole("list", { name: "Found in the layers, nearest the middle of the map first" });
    const rows = within(list).getAllByRole("button");
    expect(rows[0]).toHaveTextContent(/Pharmacy.*near Keswick.*1\.20 km from the middle of the map/);
    expect(rows[1]).toHaveTextContent(/Boots.*Pharmacy.*11\.0 km/);
    expect(asked.find((url) => url.includes("/api/reference/search"))).toContain("near=54.500%2C-3.000");
    await userEvent.click(rows[1]!);
    expect(onOpen).toHaveBeenCalledWith(HITS[1]);
    expect(screen.queryByRole("list")).toBeNull();
    // Changed words bring the rows back.
    await userEvent.type(field, "s");
    expect(await screen.findByRole("list", { name: /^Found in the layers/ })).toBeInTheDocument();
  });

  it("gives the same rows back when the chosen record's card is closed, by Back or by its close button", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ query: "pharmacy", hits: HITS })),
    );
    const onOpen = vi.fn();
    const { rerender } = render(wrap(<Finding onOpen={onOpen} />));
    await userEvent.click(screen.getByRole("button", { name: "Take it up" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Find in layers" }), "pharmacy");
    const list = await screen.findByRole("list", { name: /^Found in the layers/ });
    await userEvent.click(within(list).getAllByRole("button")[1]!);
    // The card comes up and has the sheet; the rows go while it is there.
    rerender(wrap(<Finding onOpen={onOpen} cardOpen />));
    expect(screen.queryByRole("list")).toBeNull();
    // Closed: the words in the bar are the same, and so are their rows.
    rerender(wrap(<Finding onOpen={onOpen} />));
    expect(screen.getByRole("searchbox", { name: "Find in layers" })).toHaveValue("pharmacy");
    const again = await screen.findByRole("list", { name: /^Found in the layers/ });
    expect(within(again).getAllByRole("button")).toHaveLength(2);
  });

  it("gives the rows back where they were scrolled to, and new words from the top", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ query: "pharmacy", hits: HITS })),
    );
    const onOpen = vi.fn();
    const { rerender } = render(wrap(<Finding onOpen={onOpen} />));
    await userEvent.click(screen.getByRole("button", { name: "Take it up" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Find in layers" }), "pharmacy");
    const list = await screen.findByRole("list", { name: /^Found in the layers/ });
    const box = () => screen.getByRole("list", { name: /^Found in the layers/ }).parentElement!;
    // Scrolled down the rows, as a finger does, before one is chosen.
    box().scrollTop = 180;
    fireEvent.scroll(box());
    await userEvent.click(within(list).getAllByRole("button")[1]!);
    rerender(wrap(<Finding onOpen={onOpen} cardOpen />));
    expect(screen.queryByRole("list")).toBeNull();
    rerender(wrap(<Finding onOpen={onOpen} />));
    await screen.findByRole("list", { name: /^Found in the layers/ });
    expect(box().scrollTop).toBe(180);

    // Other words, typed while a card is open, are another list: from the top.
    await userEvent.click(within(screen.getByRole("list", { name: /^Found in the layers/ })).getAllByRole("button")[0]!);
    rerender(wrap(<Finding onOpen={onOpen} cardOpen />));
    await userEvent.type(screen.getByRole("searchbox", { name: "Find in layers" }), "s");
    rerender(wrap(<Finding onOpen={onOpen} />));
    await screen.findByRole("list", { name: /^Found in the layers/ });
    expect(box().scrollTop).toBe(0);
  });

  it("starts from what was typed in the search bar, by its last row", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ query: "", places: [], coordinate: null })),
    );
    const onFindInLayers = vi.fn();
    render(
      wrap(
        <SearchBox
          markers={[]}
          tracks={[]}
          placesInstalled={false}
          getCenter={() => null}
          onChoose={() => {}}
          onAddPlaceNames={() => {}}
          onFindInLayers={onFindInLayers}
        />,
      ),
    );
    await userEvent.type(screen.getByRole("combobox", { name: "Search the map" }), "shelter");
    await userEvent.click(await screen.findByRole("option", { name: "Find in layers: “shelter”" }));
    expect(onFindInLayers).toHaveBeenCalledWith("shelter");
  });

  it("says what to type while nothing is chosen, what is missing when nothing is held, and gives the card the sheet", () => {
    const { rerender } = render(wrap(<FindLayersSheet card={null} held ready nearHome />));
    expect(screen.getByRole("region", { name: "Find in layers" })).toHaveTextContent(
      /nearest home first\. Nothing is asked of the internet\./,
    );
    // While rows for what was typed are under the bar, the opening words are not still asking for something to be typed
    // (outpost-6dsx): the sheet says to choose one.
    rerender(wrap(<FindLayersSheet card={null} held ready nearHome searching />));
    expect(screen.getByRole("region", { name: "Find in layers" })).not.toHaveTextContent(/Type a name/);
    expect(screen.getByRole("region", { name: "Find in layers" })).toHaveTextContent("Choose a row above to see its record on the map.");
    rerender(wrap(<FindLayersSheet card={null} held={false} ready nearHome={false} />));
    expect(screen.getByText("No layer data on this device yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Offline maps" })).toHaveAttribute("href", "/maps/data?get=places");
    rerender(wrap(<FindLayersSheet card={<p>The record's card</p>} held ready nearHome />));
    expect(within(screen.getByRole("region", { name: "Found in layers" })).getByText("The record's card")).toBeInTheDocument();
  });

  it("keeps the rows of the words before inert and dimmed, and says it is looking, while the newer answer is on its way", async () => {
    let answer: (() => void) | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("q=pharm&")) return Response.json({ query: "pharm", hits: HITS });
        await new Promise<void>((done) => {
          answer = done;
        });
        return Response.json({ query: "pharmacy", hits: [HITS[1]] });
      }),
    );
    render(wrap(<Finding onOpen={() => {}} />));
    await userEvent.click(screen.getByRole("button", { name: "Take it up" }));
    const field = screen.getByRole("searchbox", { name: "Find in layers" });
    await userEvent.type(field, "pharm");
    const list = await screen.findByRole("list", { name: /^Found in the layers/ });
    expect(within(list).getAllByRole("button")).toHaveLength(2);
    await userEvent.type(field, "acy");
    expect(await screen.findByText("Looking in the layers…")).toBeInTheDocument();
    const old = screen.getByRole("list", { name: /^Found in the layers/, busy: true });
    expect(old).toHaveAttribute("inert");
    act(() => answer?.());
    await waitFor(() => expect(screen.queryByText("Looking in the layers…")).toBeNull());
    expect(within(screen.getByRole("list", { name: /^Found in the layers/ })).getAllByRole("button")).toHaveLength(1);
  });

  it("gives the keyboard to the chosen record's card heading", async () => {
    render(wrap(<FindLayersSheet card={<h2>Boots</h2>} held ready nearHome />));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Boots" })).toHaveFocus());
  });
});
