/**
 * The Maps list: the phone's sheet while browsing, in place of the row of tabs. Places, Routes
 * and Sun lead to their pages; the favourite places follow, nearest first.
 */
import type { MarkerDto } from "@outpost/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { favouritesNearest, MapsList } from "./maps-list";

const marker = (id: string, name: string, lat: number, lon: number, isFavorite = true): MarkerDto =>
  ({ id, name, lat, lon, isFavorite, note: "", color: "teal", icon: "pin", createdAt: 0, updatedAt: 0 }) as MarkerDto;

const SNOWDON = marker("1", "Snowdon", 53.068, -4.076);
const IDWAL = marker("2", "Cwm Idwal", 53.121, -4.02);
const BETWS = marker("3", "Betws-y-Coed", 53.093, -3.8);
const CAR_PARK = marker("4", "Car park", 53.07, -4.07, false);

const ready = (data: MarkerDto[]) =>
  ({ data, isPending: false, isError: false, refetch: vi.fn() }) as unknown as UseQueryResult<MarkerDto[]>;

describe("the favourite places in the Maps list", () => {
  it("are the starred places only, nearest first", () => {
    const from = { lat: 53.12, lon: -4.03 };
    expect(favouritesNearest([SNOWDON, IDWAL, BETWS, CAR_PARK], from).map((each) => each.marker.name)).toEqual([
      "Cwm Idwal",
      "Snowdon",
      "Betws-y-Coed",
    ]);
  });

  it("are in name order with nowhere to measure from", () => {
    expect(favouritesNearest([SNOWDON, IDWAL, BETWS], null).map((each) => each.marker.name)).toEqual([
      "Betws-y-Coed",
      "Cwm Idwal",
      "Snowdon",
    ]);
    expect(favouritesNearest([SNOWDON], null)[0]?.meters).toBeNull();
  });
});

describe("the Maps list", () => {
  it("leads to Places and Routes with their counts, and to Sun", async () => {
    const onPage = vi.fn();
    render(<MapsList markers={ready([SNOWDON, CAR_PARK])} routeCount="3" from={null} onPage={onPage} onPlace={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: /^Places/ }));
    expect(onPage).toHaveBeenLastCalledWith("places");
    expect(screen.getByRole("button", { name: /^Places/ })).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: /^Routes/ })).toHaveTextContent("3");
    await userEvent.click(screen.getByRole("button", { name: /^Routes/ }));
    expect(onPage).toHaveBeenLastCalledWith("routes");
    await userEvent.click(screen.getByRole("button", { name: /^Sun/ }));
    expect(onPage).toHaveBeenLastCalledWith("sun");
  });

  it("lists the favourites under them, nearest first, each opening its place's card", async () => {
    const onPlace = vi.fn();
    render(
      <MapsList
        markers={ready([SNOWDON, IDWAL, CAR_PARK])}
        routeCount="0"
        from={{ position: { lat: 53.12, lon: -4.03 }, name: "where you are" }}
        onPage={() => {}}
        onPlace={onPlace}
      />,
    );
    const favourites = screen.getByRole("list", { name: "Favourite places" });
    const names = [...favourites.querySelectorAll("li")].map((row) => row.querySelector("[data-name]")?.textContent);
    expect(names).toEqual(["Cwm Idwal", "Snowdon"]);
    await userEvent.click(screen.getByRole("button", { name: /Snowdon/ }));
    expect(onPlace).toHaveBeenCalledWith(SNOWDON);
  });

  it("shows nothing of favourites when none is starred", () => {
    render(<MapsList markers={ready([CAR_PARK])} routeCount="0" from={null} onPage={() => {}} onPlace={() => {}} />);
    expect(screen.queryByRole("list", { name: "Favourite places" })).toBeNull();
    expect(screen.queryByText(/favourite/i)).toBeNull();
  });

  it("says when the saved places could not be read, with a way to try again", async () => {
    const refetch = vi.fn();
    const failed = { data: undefined, isPending: false, isError: true, error: new Error("No"), refetch } as unknown as UseQueryResult<
      MarkerDto[]
    >;
    render(<MapsList markers={failed} routeCount={undefined} from={null} onPage={() => {}} onPlace={() => {}} />);
    expect(screen.getByText(/could not be read/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("holds the room of the favourites while the places are on their way", () => {
    const pending = { data: undefined, isPending: true, isError: false } as unknown as UseQueryResult<MarkerDto[]>;
    const { container } = render(<MapsList markers={pending} routeCount={undefined} from={null} onPage={() => {}} onPlace={() => {}} />);
    expect(container.querySelector("[aria-busy]")).not.toBeNull();
  });
});
