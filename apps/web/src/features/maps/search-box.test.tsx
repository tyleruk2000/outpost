/** The search box over the map: a question for the nearest of a kind, and what it says when the words were read loosely. */
import { parseCoordinateReadings } from "@outpost/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeServer, renderScreen } from "../downloads/test-support";
import { SearchBox } from "./search-box";

const place = (over: Record<string, unknown>) => ({
  id: 1,
  source: "geonames",
  name: "Waterloo",
  country: "GB",
  admin1: "ENG",
  featureCode: "RSTN",
  kindLabel: "Railway station",
  lat: 51.5032,
  lon: -0.1123,
  population: 0,
  elevation: null,
  ...over,
});

function box(onNearest = vi.fn(), onChoose = vi.fn()) {
  renderScreen(
    <SearchBox
      markers={[]}
      tracks={[]}
      placesInstalled
      getCenter={() => ({ lat: 51.5, lon: -0.12 })}
      onChoose={onChoose}
      onAddPlaceNames={vi.fn()}
      onNearest={onNearest}
    />,
  );
  return { onNearest, onChoose };
}

afterEach(() => vi.unstubAllGlobals());

describe("the map's search box", () => {
  it("offers the nearest of a kind first when the words ask for it, by press or by Enter", async () => {
    const user = userEvent.setup();
    fakeServer({
      "GET /api/maps/places": {
        query: "pharmacy",
        coordinate: null,
        places: [place({ name: "Pharmacy Road", kindLabel: "Street or road", featureCode: "os:Named Road", source: "os" })],
        nearest: "pharmacy",
      },
    });
    const { onNearest } = box();
    const field = screen.getByRole("combobox", { name: "Search the map" });
    await user.type(field, "pharmacy");
    const list = await screen.findByRole("listbox", { name: "Search results" });
    const options = await within(list).findAllByRole("option");
    expect(options[0]).toHaveTextContent("Nearest pharmacies");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(options[1]).toHaveTextContent("Pharmacy Road");
    await user.keyboard("{Enter}");
    expect(onNearest).toHaveBeenCalledWith("pharmacy");
  });

  it("says how the words were read, above the places it found", async () => {
    const user = userEvent.setup();
    fakeServer({
      "GET /api/maps/places": {
        query: "Waterloo station",
        coordinate: null,
        places: [place({}), place({ id: 2, featureCode: "PPLX", kindLabel: "Neighbourhood" })],
        notice: "Nothing is called “Waterloo station”; showing places called Waterloo, stations first.",
      },
    });
    const { onChoose } = box();
    await user.type(screen.getByRole("combobox", { name: "Search the map" }), "Waterloo station");
    expect(await screen.findByText(/showing places called Waterloo, stations first/)).toHaveAttribute("role", "status");
    const options = await screen.findAllByRole("option");
    expect(options[0]).toHaveTextContent("Railway station");
    await user.click(options[0]!);
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ kind: "place", title: "Waterloo" }));
  });
});

/** The server's answer for typed text, worked out as the server does for a position (outpost-d3o1). */
function answerFor(url: URL) {
  const q = (url.searchParams.get("q") ?? "").trim();
  const [reading, ...otherReadings] = parseCoordinateReadings(q);
  if (reading) return { query: q, coordinate: reading, ...(otherReadings.length > 0 ? { otherReadings } : {}), places: [] };
  return { query: q, coordinate: null, places: "waterloo".startsWith(q.toLowerCase()) ? [place({})] : [] };
}

describe("Enter in the map's search box acts on the text as it stands (outpost-d3o1)", () => {
  it("goes to the position typed, not the row of the text before the last key", async () => {
    const user = userEvent.setup();
    fakeServer({ "GET /api/maps/places": ({ url }: { url: URL }) => answerFor(url) });
    const { onChoose } = box();
    const field = screen.getByRole("combobox", { name: "Search the map" });
    await user.type(field, "53.08, -4.0");
    expect(await screen.findByRole("option", { name: /53\.08000, -4\.00000/ })).toBeInTheDocument();
    await user.type(field, "6{Enter}");
    await waitFor(() => expect(onChoose).toHaveBeenCalledTimes(1));
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ kind: "coordinate", position: { lat: 53.08, lon: -4.06 } }));
  });

  it("goes to a position pasted and entered at once, without waiting for the server", async () => {
    const user = userEvent.setup();
    const server = fakeServer({ "GET /api/maps/places": ({ url }: { url: URL }) => answerFor(url) });
    const { onChoose } = box();
    const field = screen.getByRole("combobox", { name: "Search the map" });
    field.focus();
    await user.paste("53.08, -4.06");
    await user.keyboard("{Enter}");
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ kind: "coordinate", position: { lat: 53.08, lon: -4.06 } }));
    expect(server.calls.filter((call) => call.includes("/api/maps/places"))).toEqual([]);
  });

  it("holds an Enter pressed before a name's rows arrive, then opens the first of them", async () => {
    const user = userEvent.setup();
    fakeServer({ "GET /api/maps/places": ({ url }: { url: URL }) => answerFor(url) });
    const { onChoose } = box();
    await user.type(screen.getByRole("combobox", { name: "Search the map" }), "Waterloo{Enter}");
    await waitFor(() => expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ kind: "place", title: "Waterloo" })));
    expect(onChoose).toHaveBeenCalledTimes(1);
  });

  it("drops a held Enter when more is typed before the rows arrive", async () => {
    const user = userEvent.setup();
    fakeServer({ "GET /api/maps/places": ({ url }: { url: URL }) => answerFor(url) });
    const { onChoose } = box();
    const field = screen.getByRole("combobox", { name: "Search the map" });
    await user.type(field, "Water{Enter}x");
    expect(await screen.findByText(/Nothing matches/)).toBeInTheDocument();
    expect(onChoose).not.toHaveBeenCalled();
  });
});

describe("what the map's search box says of text it cannot take as it is (outpost-1f3k)", () => {
  it("says plainly that a search is up to 200 characters, and asks the server nothing for longer", async () => {
    const user = userEvent.setup();
    const server = fakeServer({ "GET /api/maps/places": ({ url }: { url: URL }) => answerFor(url) });
    box();
    const field = screen.getByRole("combobox", { name: "Search the map" });
    field.focus();
    await user.paste("a".repeat(400));
    expect(await screen.findByText(/A search can be up to 200 characters; this is 400\./)).toBeInTheDocument();
    expect(screen.queryByText(/Too big/)).toBeNull();
    expect(server.calls.filter((call) => call.includes("/api/maps/places"))).toEqual([]);
  });

  it("says latitude goes from -90 to 90, and offers the numbers the other way round", async () => {
    const user = userEvent.setup();
    fakeServer({ "GET /api/maps/places": ({ url }: { url: URL }) => answerFor(url) });
    const { onChoose } = box();
    await user.type(screen.getByRole("combobox", { name: "Search the map" }), "91, 0");
    expect(await screen.findByText(/Latitude goes from −90 to 90, so 91 cannot be one\./)).toBeInTheDocument();
    const swapped = await screen.findByRole("option", { name: /0\.00000, 91\.00000/ });
    expect(swapped).toHaveTextContent(/longitude first/);
    await user.click(swapped);
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ kind: "coordinate", position: { lat: 0, lon: 91 } }));
  });

  it("offers the numbers the other way round when as typed they are far from the map and the other way near it", async () => {
    const user = userEvent.setup();
    fakeServer({ "GET /api/maps/places": ({ url }: { url: URL }) => answerFor(url) });
    box();
    await user.type(screen.getByRole("combobox", { name: "Search the map" }), "-4.06, 53.08");
    const options = await screen.findAllByRole("option");
    await waitFor(() => expect(screen.getAllByRole("option")[1]).toHaveTextContent(/53\.08000, -4\.06000/));
    expect(options[0]).toHaveTextContent(/-4\.06000, 53\.08000/);
    expect(screen.getAllByRole("option")[1]).toHaveTextContent(/longitude first/);
  });

  it("does not offer the other way round for a position near the map as typed", async () => {
    const user = userEvent.setup();
    fakeServer({ "GET /api/maps/places": ({ url }: { url: URL }) => answerFor(url) });
    box();
    await user.type(screen.getByRole("combobox", { name: "Search the map" }), "51.6, -0.2");
    expect(await screen.findByRole("option", { name: /51\.60000, -0\.20000/ })).toBeInTheDocument();
    expect(screen.queryByText(/longitude first/)).toBeNull();
  });
});
