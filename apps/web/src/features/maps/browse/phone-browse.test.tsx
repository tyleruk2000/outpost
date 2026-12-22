/**
 * Browsing on a phone, as the Maps screen wires it (use-phone-browse.tsx): what a picked thing
 * resolves to when its list changes under it, where distances are measured from, the count of
 * routes when part of it cannot be read, and the hook's own behaviour: a card for a thing that
 * has gone, the switch to a wide screen with a card open, focus moving with the pages.
 */
import type { MarkerDto, SavedRoadRouteSummaryDto, TrackDto } from "@outpost/shared";
import type { UseQueryResult } from "@tanstack/react-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactElement, type ReactNode, useState } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { draftOf, type PlaceDraft } from "../panels/places";
import { measuredFromOf, routeCountOf } from "./maps-list";
import { phonePage, type StoredTab } from "./sheet-page";
import { useBrowse } from "./use-browse";
import { type PhoneBrowseInput, pickedState, usePhoneBrowse } from "./use-phone-browse";

const toast = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: Object.assign(toast, { error: vi.fn(), success: vi.fn() }) }));

const PLACE = { id: "p1", name: "Hut", note: "", lat: 53, lon: -4, color: "teal", icon: "pin", isFavorite: false } as unknown as MarkerDto;
const TRACK = {
  id: "t1",
  name: "Ridge",
  distanceMeters: 1000,
  ascentMeters: null,
  color: "red",
  bounds: [-4, 53, -3.9, 53.1],
} as unknown as TrackDto;
const ROAD = {
  id: "r1",
  name: "Drive",
  mode: "drive",
  fromTo: "A to B",
  distanceM: 1000,
  durationS: 60,
} as unknown as SavedRoadRouteSummaryDto;

describe("a picked thing", () => {
  it("is shown while its list holds it, waits while the list is on its way, and is gone once the list lacks it", () => {
    const lists = { markers: [PLACE], tracks: [TRACK], roads: [ROAD] };
    expect(pickedState({ kind: "place", id: "p1" }, lists)).toBe("shown");
    expect(pickedState({ kind: "track", id: "t1" }, lists)).toBe("shown");
    expect(pickedState({ kind: "road", id: "r1" }, lists)).toBe("shown");
    expect(pickedState({ kind: "place", id: "p2" }, lists)).toBe("gone");
    expect(pickedState({ kind: "road", id: "r2" }, lists)).toBe("gone");
    expect(pickedState({ kind: "track", id: "t1" }, { ...lists, tracks: undefined })).toBe("waiting");
    expect(pickedState(null, lists)).toBe("none");
  });
});

describe("where distances are measured from", () => {
  const home = { name: "Leatherhead", lat: 51.3, lon: -0.33 };
  it("is where the device is while it is followed and its position is fresh, else home", () => {
    const now = 1_000_000;
    const fix = { lat: 53, lon: -4, accuracy: 10, at: now - 5_000 };
    expect(measuredFromOf(fix, "following", home, now)?.name).toBe("where you are");
    // Stale: no position for over five minutes.
    expect(measuredFromOf({ ...fix, at: now - 400_000 }, "following", home, now)?.name).toBe("Leatherhead");
    // Not followed, or the device failed: home.
    expect(measuredFromOf(fix, "off", home, now)?.name).toBe("Leatherhead");
    expect(measuredFromOf(null, "waiting", home, now)?.name).toBe("Leatherhead");
    expect(measuredFromOf(null, "off", null, now)).toBeNull();
  });
});

describe("the count of routes in the Maps list", () => {
  const ok = <T,>(data: T) => ({ data, isError: false }) as unknown as UseQueryResult<T>;
  it("counts tracks and saved road routes, says 0 as 0, and does not pretend when the road routes cannot be read", () => {
    expect(routeCountOf(ok([TRACK]), ok([ROAD]))).toBe("2");
    expect(routeCountOf(ok([]), ok([]))).toBe("0");
    expect(routeCountOf(ok([TRACK]), { data: undefined, isError: true } as unknown as UseQueryResult<SavedRoadRouteSummaryDto[]>)).toBe(
      "1+",
    );
    expect(routeCountOf({ data: undefined } as UseQueryResult<TrackDto[]>, ok([ROAD]))).toBeUndefined();
  });
});

/** The phone's sheet as the screen shows it, its page kept as the screen keeps it (the panel's tab). */
function PagesScreen({ make, tab = "maps" }: { make: (browse: ReturnType<typeof useBrowse>) => PhoneBrowseInput; tab?: StoredTab }) {
  const browse = useBrowse();
  const [panel, setPanel] = useState<{ open: boolean; tab: StoredTab }>({ open: true, tab });
  const base = make(browse);
  const { sheetBody } = usePhoneBrowse({ ...base, page: phonePage(panel.tab), ui: { ...base.ui, setPanel } });
  return <>{sheetBody}</>;
}

/** The hook with the screen's parts stood in for: what it is given, and the calls it makes. */
function harness(overrides: Partial<PhoneBrowseInput> = {}) {
  const calls = {
    editMarker: vi.fn(),
    openTrack: vi.fn(),
    openMarker: vi.fn(),
    setPanel: vi.fn(),
    setDetent: vi.fn(),
    setTrackId: vi.fn(),
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(["roads", "routes"], { routes: [] });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
  const markers = (list: MarkerDto[]) => ({ data: list, isPending: false, isError: false }) as unknown as UseQueryResult<MarkerDto[]>;
  const tracks = { data: [TRACK], isPending: false, isError: false } as unknown as UseQueryResult<TrackDto[]>;
  const input = (isDesktop: boolean, list: MarkerDto[], browse: ReturnType<typeof useBrowse>): PhoneBrowseInput =>
    ({
      isDesktop,
      browse,
      page: "maps",
      busy: false,
      map: { engine: null, format: "decimal", markers: markers(list), tracks, allTracks: [TRACK], detent: "peek" },
      ui: {
        setPanel: calls.setPanel,
        setDetent: calls.setDetent,
        raiseSheet: vi.fn(),
        lowerSheet: vi.fn(),
        showSun: vi.fn(),
      },
      open: {
        openMarker: calls.openMarker,
        editMarker: calls.editMarker,
        openTrack: calls.openTrack,
        startMove: vi.fn(),
        moveFromList: vi.fn(),
        startRoadRoute: vi.fn(),
        changeTool: vi.fn(),
        hereNow: () => null,
      },
      place: {
        draft: null,
        setDraft: vi.fn(),
        savedDraft: undefined,
        saveDraft: vi.fn(),
        saveMarker: { isPending: false, mutate: vi.fn() },
        deleteMarker: { isPending: false, mutate: vi.fn() },
      },
      route: {
        setTrackId: calls.setTrackId,
        setPhoneSaved: vi.fn(),
        showRoadRoute: vi.fn(),
        phoneSaved: null,
        selectedTrack: null,
        finding: false,
        routeDraft: null,
        hiddenTracks: [],
        directions: { active: false, start: vi.fn(), startWith: vi.fn() },
      },
      layers: {
        onMap: new Map<string, unknown>([
          ["reference", { panel: null }],
          ["heard", { layerSources: [] }],
          ["satellites", {}],
        ]),
      },
      offline: { overview: { data: undefined, isPending: true }, offlineIntent: null, clearIntent: vi.fn() },
      sun: { locate: { supported: false, state: "off", fix: null }, toggleLocate: vi.fn(), home: null },
      hand: {
        clearHand: vi.fn(),
        leave: (then: () => void) => then(),
        setPin: vi.fn(),
        reachable: { start: vi.fn(), stop: vi.fn() },
        pointRange: { start: vi.fn(), stop: vi.fn() },
      },
      ...overrides,
    }) as unknown as PhoneBrowseInput;
  return { calls, wrapper, input };
}

describe("browsing on a phone, wired", () => {
  it("drops the card of a place removed elsewhere, and says so, rather than leaving the foot of the screen empty", () => {
    toast.mockClear();
    const { wrapper, input } = harness();
    const { result, rerender } = renderHook(
      ({ list }) => {
        const browse = useBrowse();
        return { browse, phone: usePhoneBrowse(input(false, list, browse)) };
      },
      { wrapper, initialProps: { list: [PLACE] } },
    );
    act(() => result.current.browse.pick({ kind: "place", id: "p1" }));
    expect(result.current.phone.pickedCard).not.toBeNull();
    rerender({ list: [] });
    expect(result.current.phone.pickedCard).toBeNull();
    expect(result.current.browse.picked).toBeNull();
    expect(toast).toHaveBeenCalledWith("That place was removed.");
  });

  it("shows no picked card on a wide screen, and a place picked on a phone opens as a wide screen opens it when the screen widens", () => {
    const { wrapper, input, calls } = harness();
    const { result, rerender } = renderHook(
      ({ wide }) => {
        const browse = useBrowse();
        return { browse, phone: usePhoneBrowse(input(wide, [PLACE], browse)) };
      },
      { wrapper, initialProps: { wide: false } },
    );
    act(() => result.current.browse.pick({ kind: "place", id: "p1" }));
    expect(result.current.phone.pickedCard).not.toBeNull();
    rerender({ wide: true });
    expect(result.current.phone.pickedCard).toBeNull();
    expect(result.current.browse.picked).toBeNull();
    expect(calls.editMarker).toHaveBeenCalledWith(PLACE, false);
  });

  it("shows a place being saved or changed in the wide panel's Places when the screen widens, rather than out of sight", () => {
    const { wrapper, input, calls } = harness();
    const { rerender } = renderHook(
      ({ wide }) => {
        const browse = useBrowse();
        const base = input(wide, [PLACE], browse);
        return usePhoneBrowse({ ...base, place: { ...base.place, draft: { ...draftOf(PLACE), note: "Typed" } } });
      },
      { wrapper, initialProps: { wide: false } },
    );
    expect(calls.setPanel).not.toHaveBeenCalled();
    rerender({ wide: true });
    const update = calls.setPanel.mock.calls.at(-1)?.[0] as (current: { open: boolean; tab: string }) => unknown;
    expect(update({ open: false, tab: "maps" })).toEqual({ open: true, tab: "places" });
  });

  it("brings back the card a form was opened from only for that form: not for a new place after it was saved", () => {
    const { wrapper, input } = harness();
    const NEW: PlaceDraft = { name: "", note: "", color: "teal", icon: "pin", isFavorite: false, lat: 51, lon: -1 };
    const { result, rerender } = renderHook(
      ({ draft }) => {
        const browse = useBrowse();
        const base = input(false, [PLACE], browse);
        return { browse, phone: usePhoneBrowse({ ...base, place: { ...base.place, draft } }) };
      },
      { wrapper, initialProps: { draft: null as PlaceDraft | null } },
    );
    // Card A, Edit: its form.
    act(() => result.current.browse.pick({ kind: "place", id: "p1" }));
    const card = result.current.phone.pickedCard as ReactElement<{ actions: { edit: (marker: MarkerDto) => void } }>;
    act(() => card.props.actions.edit(PLACE));
    rerender({ draft: draftOf(PLACE) });
    // Saved (the form goes and A's card comes back, as the Maps screen does), then the card closed.
    rerender({ draft: null });
    act(() => result.current.browse.unpick());
    // Tools, Save a place, Use this point, then the form put away (✕, Discard): no card of A.
    rerender({ draft: NEW });
    act(() => result.current.phone.closePlaceForm());
    expect(result.current.browse.picked).toBeNull();
  });

  it("lists saved road routes under Routes on a wide screen too, a row opening the route's page there rather than a card", async () => {
    const setPhoneSaved = vi.fn();
    const { input } = harness();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
    client.setQueryData(["roads", "routes"], { routes: [ROAD] });
    let picked: unknown = "untouched";
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <PagesScreen
            tab="routes"
            make={(browse) => {
              picked = browse.picked;
              const base = input(true, [PLACE], browse);
              return { ...base, route: { ...base.route, setPhoneSaved } };
            }}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: /^Drive/ }));
    expect(setPhoneSaved).toHaveBeenCalledWith("r1");
    expect(picked).toBeNull();
  });

  it("moves focus to the head of a page opened from the Maps list, and back to its row on the way back", async () => {
    const { wrapper, input } = harness();
    render(<PagesScreen make={(browse) => input(false, [PLACE], browse)} />, { wrapper });
    await userEvent.click(screen.getByRole("button", { name: /^Sun/ }));
    expect(screen.getByRole("button", { name: "Maps" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Maps" }));
    expect(screen.getByRole("button", { name: /^Sun/ })).toHaveFocus();
  });
});
