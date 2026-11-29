/**
 * One card for every thing: a saved place, a saved route drawn or imported (a track), and a
 * saved road route each have a card in the sheet's place, in the same order as every other
 * card: its name, one line saying what it is, one primary action, the others, and Close.
 */
import type { MarkerDto, SavedRoadRouteDto, TrackDto } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { PinCard } from "../map-chrome";
import { roadsKeys } from "../road-route/data";
import { CHANNEL_TRIP } from "../road-route/test-route";
import { SavedPlaceCard, SavedRoadRouteCard, TrackCard } from "./cards";

const PLACE = {
  id: "p1",
  name: "Pen y Pass",
  note: "Car park, fills by 8 am\nPay by phone",
  color: "teal",
  icon: "parking",
  isFavorite: false,
  lat: 53.0805,
  lon: -4.0186,
  createdAt: 0,
  updatedAt: 0,
} as unknown as MarkerDto;

/** The buttons of a card in the order they are in the page, by name. */
const buttons = (card: HTMLElement) =>
  within(card)
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label") ?? button.textContent?.trim());

describe("a saved place's card", () => {
  const actions = { onDirections: vi.fn(), onEdit: vi.fn(), onMove: vi.fn(), onToggleFavourite: vi.fn(), onClose: vi.fn() };

  it("names the place, says what it is from its note and how far it is, the star and Close on its title's line, then Directions, Edit and Move", async () => {
    render(
      <SavedPlaceCard
        marker={PLACE}
        format="decimal"
        from={{ position: { lat: 53.068, lon: -4.076 }, name: "where you are" }}
        {...actions}
      />,
    );
    const card = screen.getByRole("region", { name: /Pen y Pass/ });
    expect(within(card).getByRole("heading", { level: 2 })).toHaveTextContent("Pen y Pass");
    expect(card).toHaveTextContent("Car park, fills by 8 am");
    expect(card).not.toHaveTextContent("Pay by phone");
    expect(card).toHaveTextContent(/4\.\d+ km from where you are/);
    expect(buttons(card)).toEqual(["Make Pen y Pass a favourite", "Close", "Directions", "Edit", "Move"]);
    await userEvent.click(within(card).getByRole("button", { name: "Directions" }));
    expect(actions.onDirections).toHaveBeenCalled();
    await userEvent.click(within(card).getByRole("button", { name: "Edit" }));
    expect(actions.onEdit).toHaveBeenCalled();
    await userEvent.click(within(card).getByRole("button", { name: "Move" }));
    expect(actions.onMove).toHaveBeenCalled();
    await userEvent.click(within(card).getByRole("button", { name: /favourite/ }));
    expect(actions.onToggleFavourite).toHaveBeenCalled();
    await userEvent.click(within(card).getByRole("button", { name: "Close" }));
    expect(actions.onClose).toHaveBeenCalled();
  });

  it("says the place is here, in words that read, when it is where the device or home is", () => {
    const { rerender } = render(
      <SavedPlaceCard
        marker={PLACE}
        format="decimal"
        from={{ position: { lat: PLACE.lat, lon: PLACE.lon }, name: "where you are" }}
        {...actions}
      />,
    );
    expect(screen.getByRole("region", { name: /Pen y Pass/ })).toHaveTextContent("You are here");
    rerender(
      <SavedPlaceCard
        marker={PLACE}
        format="decimal"
        from={{ position: { lat: PLACE.lat, lon: PLACE.lon }, name: "Leatherhead" }}
        {...actions}
      />,
    );
    expect(screen.getByRole("region", { name: /Pen y Pass/ })).toHaveTextContent("At Leatherhead");
  });

  it("gives the coordinates where there is no note, and no distance with nowhere to measure from", () => {
    render(<SavedPlaceCard marker={{ ...PLACE, note: "", isFavorite: true }} format="decimal" from={null} {...actions} />);
    const card = screen.getByRole("region", { name: /Pen y Pass/ });
    expect(card).toHaveTextContent("53.08050, -4.01860");
    expect(card).not.toHaveTextContent(/ from /);
    expect(within(card).getByRole("button", { name: "Remove Pen y Pass from favourites" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("a found place's card", () => {
  it("keeps its content, in the order of every card: name, what it is, then Save and Directions, then its position and sun", () => {
    render(
      <PinCard
        title="Llanberis"
        detail="Town · Wales, United Kingdom"
        position={{ lat: 53.117, lon: -4.129 }}
        format="decimal"
        onSave={() => {}}
        onRoadRoute={() => {}}
        onClose={() => {}}
        focusOnOpen
      />,
    );
    const card = screen.getByRole("region", { name: "Llanberis" });
    expect(buttons(card).slice(0, 4)).toEqual([
      "Remove this pin",
      "Save this place",
      "Directions to here",
      "Copy coordinates 53.11700, -4.12900",
    ]);
  });
});

const TRACK = {
  id: "t1",
  name: "Snowdon horseshoe",
  color: "red",
  distanceMeters: 12_400,
  ascentMeters: 1_050,
  pointCount: 300,
  bounds: [-4.1, 53.05, -4.0, 53.1],
} as unknown as TrackDto;

describe("a saved route's card", () => {
  it("names it, gives its length and climb, then Show all of it, Details and Close", async () => {
    const onShowAll = vi.fn();
    const onDetails = vi.fn();
    render(<TrackCard track={TRACK} onShowAll={onShowAll} onDetails={onDetails} onClose={() => {}} />);
    const card = screen.getByRole("region", { name: /Snowdon horseshoe/ });
    expect(card).toHaveTextContent("12.4 km, 1,050 m of ascent");
    expect(buttons(card)).toEqual(["Close", "Show all of it", "Details"]);
    await userEvent.click(within(card).getByRole("button", { name: "Show all of it" }));
    expect(onShowAll).toHaveBeenCalled();
    await userEvent.click(within(card).getByRole("button", { name: "Details" }));
    expect(onDetails).toHaveBeenCalled();
  });

  it("gives the length alone when the climb is not known", () => {
    render(<TrackCard track={{ ...TRACK, ascentMeters: null }} onShowAll={() => {}} onDetails={() => {}} onClose={() => {}} />);
    expect(screen.getByRole("region", { name: /Snowdon horseshoe/ })).toHaveTextContent(/12\.4 km$|12\.4 km\b/);
    expect(screen.getByRole("region", { name: /Snowdon horseshoe/ })).not.toHaveTextContent("ascent");
  });
});

const SAVED: SavedRoadRouteDto = {
  id: "r1",
  name: "To Reims",
  mode: "drive",
  plannedAt: 0,
  fromTo: "Leatherhead to Reims",
  distanceM: 412_000,
  durationS: 16_000,
  createdAt: 0,
  updatedAt: 0,
  route: CHANNEL_TRIP,
};

function withQueries(children: ReactNode, saved?: SavedRoadRouteDto) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  if (saved) client.setQueryData(roadsKeys.route(saved.id), saved);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("a saved road route's card", () => {
  it("names it, gives its ends and distance, then Plan it again, Details and Close; it is drawn on the map", async () => {
    const onPlanAgain = vi.fn();
    const onDetails = vi.fn();
    const onShow = vi.fn();
    render(
      withQueries(<SavedRoadRouteCard id="r1" onShow={onShow} onPlanAgain={onPlanAgain} onDetails={onDetails} onClose={() => {}} />, SAVED),
    );
    const card = await screen.findByRole("region", { name: /To Reims/ });
    expect(card).toHaveTextContent("Leatherhead to Reims");
    expect(card).toHaveTextContent(/412 km/);
    expect(buttons(card)).toEqual(["Close", "Plan it again", "Details"]);
    await waitFor(() => expect(onShow).toHaveBeenCalledWith(CHANNEL_TRIP));
    await userEvent.click(within(card).getByRole("button", { name: "Plan it again" }));
    expect(onPlanAgain).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ lat: expect.any(Number) })]), "drive");
    await userEvent.click(within(card).getByRole("button", { name: "Details" }));
    expect(onDetails).toHaveBeenCalled();
  });

  it("gives its distance in the units chosen now, whatever it was planned in", async () => {
    localStorage.setItem("outpost.maps.roadRoute.units", JSON.stringify("miles"));
    try {
      render(
        withQueries(<SavedRoadRouteCard id="r1" onShow={() => {}} onPlanAgain={() => {}} onDetails={() => {}} onClose={() => {}} />, SAVED),
      );
      const card = await screen.findByRole("region", { name: /To Reims/ });
      expect(card).toHaveTextContent(/256 miles/);
      expect(card).not.toHaveTextContent(/412 km/);
    } finally {
      localStorage.removeItem("outpost.maps.roadRoute.units");
    }
  });

  it("says when the route could not be read", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "Gone" } }), { status: 404 })),
    );
    render(
      withQueries(<SavedRoadRouteCard id="missing" onShow={() => {}} onPlanAgain={() => {}} onDetails={() => {}} onClose={() => {}} />),
    );
    expect(await screen.findByText(/could not be read|Gone/)).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});
