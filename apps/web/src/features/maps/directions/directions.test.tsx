/**
 * Directions on a phone: the start it is given, the answer's first line, the route cut into
 * steps; and the bar, the picker and the sheet together, planning as soon as both ends are
 * known, with Cancel, a swap that plans again, and one press to save.
 */
import type { MarkerDto, RoadCoverageResponse } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANNEL_TRIP } from "../road-route/test-route";
import { HILLY_WALK, READY as STREETS_READY, WALK } from "../road-route/test-streets";
import { DirectionsPicker } from "./picker";
import { DirectionsBar } from "./route-bar";
import { DirectionsSheet, RouteClimb } from "./route-sheet";
import { useDirections } from "./use-directions";
import {
  defaultStart,
  endsTitle,
  keepShown,
  LAST_POINT_KEY,
  lastWhere,
  nearestFirst,
  planKey,
  pointLabel,
  rankFromStart,
  routeSteps,
  routeSummary,
  type WhereIAm,
  whereIAmState,
} from "./words";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const HOME = { name: "Home", lat: 51.3, lon: -0.34, at: null };
const REIMS = { name: "Reims", lat: 49.27, lon: 4.06, from: "place" as const };

describe("the words of Directions", () => {
  it("names the points From, Stop n and To", () => {
    expect([0, 1, 2, 3].map((index) => pointLabel(index, 4))).toEqual(["From", "Stop 1", "Stop 2", "To"]);
  });

  it("starts from a point handed in, else where the device is, else home; never from the end itself", () => {
    const handed = { name: "Box Hill", lat: 51.25, lon: -0.31, from: "map" as const };
    expect(defaultStart({ handed, here: { lat: 1, lon: 1 }, home: HOME })).toBe(handed);
    expect(defaultStart({ here: { lat: 51.1, lon: -0.2 }, home: HOME })?.name).toBe("Where you are");
    expect(defaultStart({ home: HOME })).toEqual({ name: "Home", lat: 51.3, lon: -0.34, from: "place" });
    expect(defaultStart({})).toBeNull();
    expect(defaultStart({ home: HOME, to: { name: "Home", lat: 51.3001, lon: -0.3401, from: "place" } })).toBeNull();
  });

  it("puts the answer first: the distance, the time, and how in one line", () => {
    expect(routeSummary(CHANNEL_TRIP)).toEqual({
      distance: expect.stringMatching(/^\d[\d,]* km$/),
      time: expect.stringMatching(/^about \d+ h/),
      how: "Driving, with the Eurotunnel, through United Kingdom and France.",
    });
    expect(routeSummary(WALK).how).toMatch(/^Walking/);
    expect(endsTitle([{ ...REIMS, name: "Home" }, REIMS])).toBe("Home → Reims");
  });

  it("shows a walk's climb under its totals, as the panel does, and nothing for a route without heights", () => {
    const { unmount } = render(<RouteClimb route={HILLY_WALK} />);
    expect(screen.getByText("↑ 310 m ↓ 280 m")).toBeInTheDocument();
    expect(screen.getByText("310 m of climb, 280 m of descent")).toHaveClass("sr-only");
    expect(screen.getByText(/Steepest: 14% uphill for 250 m, 1\.2 km from the start \(Continue onto Downs Lane\)\./)).toBeInTheDocument();
    unmount();
    for (const route of [WALK, CHANNEL_TRIP]) {
      const { container: none, unmount: done } = render(<RouteClimb route={route} />);
      expect(none).toBeEmptyDOMElement();
      done();
    }
  });

  it("cuts a drive into its roads and crossings, and a walk into its turns", () => {
    const steps = routeSteps(CHANNEL_TRIP);
    expect(steps.map((step) => step.title)).toEqual(CHANNEL_TRIP.legs.filter((leg) => leg.kind !== "via").map((leg) => leg.title));
    expect(steps.every((step) => step.leg !== null && step.bounds[0] <= step.bounds[2])).toBe(true);
    expect(routeSteps(WALK).map((step) => step.title)).toEqual(WALK.streets!.lines.map((line) => line.text));
  });

  it("keeps a plan by its request: the same ends, way, units and crossing are the same plan", () => {
    const points = [{ ...REIMS, name: "Home", lat: 51.3, lon: -0.34 }, REIMS];
    const one = planKey({ mode: "drive", units: "km", crossing: "any", points });
    expect(planKey({ mode: "drive", units: "km", crossing: "any", points: [...points] })).toBe(one);
    expect(planKey({ mode: "drive", units: "miles", crossing: "any", points })).not.toBe(one);
    expect(planKey({ mode: "drive", units: "km", crossing: "any", points: [...points].reverse() })).not.toBe(one);
  });

  it("knows where the person last was: a close view first, then the last point chosen on the map", () => {
    const lastPoint = { lat: 51.5, lon: -0.12, at: 1 };
    expect(lastWhere({ started: { lat: 51.2, lon: -0.3, zoom: 14 }, lastPoint })).toEqual({ lat: 51.2, lon: -0.3, zoom: 14 });
    expect(lastWhere({ started: { lat: 20, lon: 0, zoom: 1.5 }, lastPoint })).toEqual({ lat: 51.5, lon: -0.12, zoom: 15 });
    expect(lastWhere({ started: { lat: 20, lon: 0, zoom: 1.5 }, lastPoint: null })).toBeNull();
  });

  it("lists saved places nearest first, or favourites first with nothing to measure from", () => {
    const places = [
      { name: "B far", lat: 45, lon: 6, isFavorite: false },
      { name: "A near", lat: 51.3, lon: -0.3, isFavorite: false },
      { name: "C fav", lat: 49, lon: 4, isFavorite: true },
    ];
    expect(nearestFirst(places, { lat: 51.3, lon: -0.31 }).map((place) => place.name)).toEqual(["A near", "C fav", "B far"]);
    expect(nearestFirst(places, null).map((place) => place.name)).toEqual(["C fav", "A near", "B far"]);
  });

  it("ranks what is found for the end by distance from the start, a name typed exactly first, a typed position first of all", () => {
    const row = (key: string, kind: "coordinate" | "marker" | "place", title: string, distance: number | null) => ({
      key,
      kind,
      title,
      distance,
    });
    const ranked = rankFromStart(
      [
        row("coordinate", "coordinate", "51.30000, -0.33000", 900),
        row("marker-1", "marker", "Reims cathedral", 300_000),
        row("marker-2", "marker", "Reims far", 900_000),
        row("place-1", "place", "Reims", 310_000),
        row("place-2", "place", "Reims-la-Brûlée", 280_000),
        row("place-3", "place", "Somewhere", null),
      ],
      "reims",
    );
    expect(ranked.map((result) => result.key)).toEqual(["coordinate", "place-1", "place-2", "marker-1", "marker-2", "place-3"]);
    // Accents and case aside, "Zurich" is "Zürich" typed exactly.
    expect(rankFromStart([row("a", "place", "Zürichberg", 1), row("b", "place", "Zürich", 5)], "zurich")[0]?.key).toBe("b");
  });

  it("keeps rows already shown where they are, and puts rows that come later under them", () => {
    const row = (key: string) => ({ key });
    expect(keepShown(["b", "a"], [row("c"), row("a"), row("b"), row("d")]).map((each) => each.key)).toEqual(["b", "a", "c", "d"]);
    expect(keepShown(["gone", "a"], [row("a"), row("b")]).map((each) => each.key)).toEqual(["a", "b"]);
  });

  it("says in one line why Where I am cannot be used", () => {
    expect(whereIAmState({ supported: true, secure: false, finding: false })).toEqual({
      state: "unavailable",
      reason: "Needs Outpost over HTTPS — Settings › HTTPS",
    });
    expect(whereIAmState({ supported: true, secure: true, finding: true }).state).toBe("finding");
  });
});

// ── The bar, the picker and the sheet together ──

const marker = (id: string, name: string, lat: number, lon: number): MarkerDto =>
  ({ id, name, note: "", lat, lon, color: "red", icon: "pin", isFavorite: false }) as unknown as MarkerDto;
const CHARTRES = {
  id: 1,
  source: "geonames",
  name: "Chartres",
  country: "FR",
  admin1: null,
  featureCode: "PPLA2",
  kindLabel: "Town",
  lat: 48.45,
  lon: 1.48,
  population: 38000,
  elevation: null,
};
const MARKERS = [marker("m1", "Home", 51.3, -0.34), marker("m2", "Reims", 49.27, 4.06), marker("m3", "Chamonix", 45.92, 6.87)];
const READY: RoadCoverageResponse = {
  points: [{ country: "GB" }, { country: "FR" }],
  countries: [
    { code: "GB", name: "United Kingdom", state: "ready", regionId: null, parts: [], dataDate: null, progress: null },
    { code: "FR", name: "France", state: "ready", regionId: null, parts: [], dataDate: null, progress: null },
  ],
  seaCrossing: false,
};

let planned: unknown[] = [];
let saved: unknown[] = [];
let renamed: unknown[] = [];
/** The server, with the route held until `release` is called when `hold` is set. */
function serve({ hold = false, streets = false, found }: { hold?: boolean; streets?: boolean; found?: { after: number } } = {}) {
  planned = [];
  saved = [];
  renamed = [];
  let release: () => void = () => {};
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split("?")[0];
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      if (path === "/api/roads/networks") return json({ networks: [], building: [], credit: CHANNEL_TRIP.credit });
      if (path === "/api/streets/status") return json(streets ? STREETS_READY : { installed: false });
      if (path === "/api/streets/route") return json({ ...HILLY_WALK, plannedAt: Date.now() });
      if (path === "/api/roads/coverage") return json(READY);
      if (path === "/api/maps/places" && found) {
        // Places found by name come later than the saved places, which are on the device already.
        await new Promise((resolve) => setTimeout(resolve, found.after));
        const q = new URL(String(input), "http://x").searchParams.get("q") ?? "";
        return json({ query: q, coordinate: null, places: q.toLowerCase().startsWith("ch") ? [CHARTRES] : [] });
      }
      if (path === "/api/roads/routes" && init?.method === "POST") {
        saved.push(body);
        // The second save of the same route is answered with the one already kept, as the server does.
        return json({
          id: "r1",
          name: saved.length > 1 ? (saved[0] as { name: string }).name : body.name,
          fromTo: "Home to Reims",
          route: CHANNEL_TRIP,
          ...(saved.length > 1 ? { alreadySaved: true } : {}),
        });
      }
      if (path === "/api/roads/routes/r1" && init?.method === "PATCH") {
        renamed.push(body);
        return json({ id: "r1", name: body.name, fromTo: "Home to Reims", route: CHANNEL_TRIP });
      }
      if (path === "/api/roads/route") {
        planned.push(body);
        if (hold)
          await new Promise<void>((resolve, reject) => {
            release = resolve;
            init?.signal?.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")));
          });
        return json({ ...CHANNEL_TRIP, plannedAt: Date.now() + planned.length });
      }
      return new Response(JSON.stringify({ error: { code: "not_found", message: "Not found." } }), { status: 404 });
    }),
  );
  return { release: () => release() };
}

const engine = {
  getCenter: () => ({ lat: 50, lon: 2 }),
  fitBounds: vi.fn(),
  // Looking at Chamonix, close in, when Directions is opened.
  getView: () => ({ lat: 45.93, lon: 6.86, zoom: 14 }),
  jumpTo: vi.fn(),
};
const INSECURE: WhereIAm = { state: "unavailable", reason: "Needs Outpost over HTTPS — Settings › HTTPS" };
let whereIAm: WhereIAm = INSECURE;
const onWhereIAm = vi.fn();

function Harness() {
  const directions = useDirections({ engine, home: HOME, onShow: () => {} });
  return (
    <>
      <button type="button" onClick={() => directions.start({})}>
        Open directions
      </button>
      <button type="button" onClick={() => directions.start({ to: { name: "Chamonix", lat: 45.92, lon: 6.87, from: "place" } })}>
        Directions to Chamonix
      </button>
      {directions.active ? <DirectionsBar directions={directions} /> : null}
      {directions.active ? (
        <div style={{ position: "relative" }}>
          <DirectionsSheet
            directions={directions}
            onHeight={() => {}}
            onOpenNetworks={() => {}}
            onOpenStreets={() => {}}
            onFitLine={() => {}}
          />
        </div>
      ) : null}
      <DirectionsPicker
        directions={directions}
        markers={MARKERS}
        home={HOME}
        getCenter={() => ({ lat: 50, lon: 2 })}
        whereIAm={whereIAm}
        onWhereIAm={onWhereIAm}
      />
    </>
  );
}

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter>
        <Harness />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe("Directions on a phone", () => {
  it("asks where to with the field focused, starts from home, and plans as soon as the end is chosen", async () => {
    serve();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    const picker = screen.getByRole("dialog", { name: "Where to?" });
    expect(within(picker).getByRole("combobox", { name: /^To: / })).toHaveFocus();
    expect(within(picker).getAllByRole("option")[0]).toHaveTextContent("Choose on the map");
    await userEvent.click(within(picker).getByRole("option", { name: /^Reims/ }));
    expect(screen.queryByRole("dialog", { name: "Where to?" })).toBeNull();
    expect(screen.getByRole("button", { name: "From: Home. Change" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "To: Reims. Change" })).toBeInTheDocument();
    // No button to press: the answer comes, distance first.
    const sheet = screen.getByRole("region", { name: "Directions" });
    expect(await within(sheet).findByRole("heading", { name: /\d km/ })).toBeInTheDocument();
    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({ points: [{ name: "Home" }, { name: "Reims" }] });
  });

  it("plans again when the ends are swapped, and keeps each plan for the visit", async () => {
    serve();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    const sheet = screen.getByRole("region", { name: "Directions" });
    await within(sheet).findByRole("heading", { name: /\d km/ });
    await userEvent.click(screen.getByRole("button", { name: "Swap the start and the end" }));
    expect(screen.getByRole("button", { name: "From: Reims. Change" })).toBeInTheDocument();
    await waitFor(() => expect(planned).toHaveLength(2));
    await userEvent.click(screen.getByRole("button", { name: "Swap the start and the end" }));
    await within(sheet).findByRole("heading", { name: /\d km/ });
    expect(planned).toHaveLength(2);
  });

  it("says it is planning, and Cancel stops it until asked again", async () => {
    const server = serve({ hold: true });
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    const sheet = screen.getByRole("region", { name: "Directions" });
    expect(await within(sheet).findByText("Planning the route")).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    expect(within(sheet).getByText("Planning stopped.")).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: "Plan the route" }));
    await waitFor(() => expect(planned).toHaveLength(2));
    act(() => server.release());
    expect(await within(sheet).findByRole("heading", { name: /\d km/ })).toBeInTheDocument();
  });

  it("saves with one press under the route's own name, and says so where it was pressed", async () => {
    serve();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    const sheet = screen.getByRole("region", { name: "Directions" });
    await within(sheet).findByRole("heading", { name: /\d km/ });
    await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(await within(sheet).findByRole("button", { name: "Saved" })).toHaveAttribute("aria-pressed", "true");
    expect(saved).toHaveLength(1);
    expect(within(sheet).getByText(/^Saved as “/)).toBeInTheDocument();
  });

  it("renames a route just saved from the line that says it was saved, in one plain field, keeping the one press to save", async () => {
    serve();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    const sheet = screen.getByRole("region", { name: "Directions" });
    await within(sheet).findByRole("heading", { name: /\d km/ });
    await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    const rename = await within(sheet).findByRole("button", { name: /^Rename “/ });
    await userEvent.click(rename);
    const field = within(sheet).getByRole("textbox", { name: "Name" });
    expect(field).toHaveFocus();
    await userEvent.clear(field);
    await userEvent.type(field, "Weekend in Champagne{Enter}");
    expect(await within(sheet).findByText("Saved as “Weekend in Champagne”, with its directions.")).toBeInTheDocument();
    expect(renamed).toEqual([{ name: "Weekend in Champagne" }]);
    expect(saved).toHaveLength(1);
    // Back on the name's line, the keyboard is on Rename again.
    await waitFor(() => expect(within(sheet).getByRole("button", { name: "Rename “Weekend in Champagne”" })).toHaveFocus());
    // Cancel leaves it as it was.
    await userEvent.click(within(sheet).getByRole("button", { name: "Rename “Weekend in Champagne”" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    expect(within(sheet).getByText("Saved as “Weekend in Champagne”, with its directions.")).toBeInTheDocument();
    expect(renamed).toHaveLength(1);
  });

  it("saving a route that is saved already says so, under the name it has, and does not keep a second", async () => {
    serve();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    const sheet = screen.getByRole("region", { name: "Directions" });
    await within(sheet).findByRole("heading", { name: /\d km/ });
    saved.push({ name: "Our trip to Reims" });
    await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(await within(sheet).findByText("Already saved as “Our trip to Reims”: not saved twice.")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Saved" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows a walk's climb in the sheet, under the totals", async () => {
    serve({ streets: true });
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    await userEvent.click(await screen.findByRole("radio", { name: "Walk" }));
    const sheet = screen.getByRole("region", { name: "Directions" });
    expect(await within(sheet).findByText("↑ 310 m ↓ 280 m")).toBeInTheDocument();
    expect(within(sheet).getByText("310 m of climb, 280 m of descent")).toHaveClass("sr-only");
    expect(within(sheet).getByRole("heading", { name: /\d km/ })).toBeInTheDocument();
  });

  it("walks the steps one at a time from the list", async () => {
    serve();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    const sheet = screen.getByRole("region", { name: "Directions" });
    await within(sheet).findByRole("heading", { name: /\d km/ });
    await userEvent.click(within(sheet).getByRole("button", { name: "Steps" }));
    const list = within(sheet).getByRole("list", { name: "Directions" });
    await userEvent.click(within(list).getAllByRole("button")[0]!);
    expect(within(sheet).getByText(/^Step 1 of \d+$/)).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Previous step" })).toBeDisabled();
    await userEvent.click(within(sheet).getByRole("button", { name: /^Next/ }));
    expect(within(sheet).getByText(/^Step 2 of \d+$/)).toBeInTheDocument();
  });

  it("asks for the start when the end chosen is where it would have started", async () => {
    serve();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Home/ }));
    expect(screen.getByRole("dialog", { name: "Where from?" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /^From: / })).toHaveFocus();
  });

  it("home from where you are, at http: Choose on the map first and opening where you last looked; Where I am greyed with why", async () => {
    whereIAm = INSECURE;
    serve();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Home/ }));
    const picker = screen.getByRole("dialog", { name: "Where from?" });
    const options = within(picker).getAllByRole("option");
    expect(options[0]).toHaveTextContent("Choose on the map");
    expect(options[0]).toHaveTextContent("Opens where you last looked at the map");
    expect(options[1]).toHaveTextContent("Where I am");
    expect(options[1]).toHaveTextContent("Needs Outpost over HTTPS — Settings › HTTPS");
    expect(options[1]).toHaveAttribute("aria-disabled", "true");
    // The saved places nearest where the map was looking come first: Chamonix before Reims.
    expect(options[2]).toHaveTextContent("Chamonix");
    await userEvent.click(options[1]!);
    expect(onWhereIAm).not.toHaveBeenCalled();
    await userEvent.click(options[0]!);
    expect(engine.jumpTo).toHaveBeenCalledWith({ lat: 45.93, lon: 6.86, zoom: 14 });
    await userEvent.click(screen.getByRole("button", { name: "Use this point as the start" }));
    await waitFor(() => expect(planned).toHaveLength(1));
    expect(planned[0]).toMatchObject({ points: [{ lat: 50, lon: 2 }, { name: "Home" }] });
    // The point chosen on the map is kept: next time the map opens there.
    expect(JSON.parse(localStorage.getItem(LAST_POINT_KEY) ?? "null")).toMatchObject({ lat: 50, lon: 2 });
  });

  it("lists the ends chosen before under Where I am and Home, each one removable, and none twice", async () => {
    serve();
    const { unmount } = show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    await within(screen.getByRole("region", { name: "Directions" })).findByRole("heading", { name: /\d km/ });
    unmount();
    // Another tab: the route is kept for its tab only (kept.ts), the recent ends on the device.
    sessionStorage.clear();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    const picker = screen.getByRole("dialog", { name: "Where to?" });
    const recent = within(picker).getByRole("region", { name: "Recent" });
    expect(within(recent).getByRole("button", { name: /^Reims/ })).toBeInTheDocument();
    // Listed among the recent ends, not again with the saved places under them.
    expect(within(picker).queryByRole("option", { name: /^Reims/ })).toBeNull();
    expect(within(within(picker).getByRole("listbox", { name: "Saved places for to" })).getAllByRole("option")[0]).toHaveTextContent(
      "Chamonix",
    );
    // The field keeps the keyboard; the row goes, and is said to have gone.
    await userEvent.click(within(recent).getByRole("button", { name: "Remove “Reims” from recent" }));
    expect(within(picker).queryByRole("region", { name: "Recent" })).toBeNull();
    expect(within(picker).getByRole("status")).toHaveTextContent("“Reims” removed from recent.");
    expect(within(picker).getByRole("option", { name: /^Reims/ })).toBeInTheDocument();
    // Clear recent takes them all, with no question: they are cheap to make again.
    await userEvent.click(within(picker).getByRole("option", { name: /^Reims/ }));
    await userEvent.click(screen.getByRole("button", { name: "To: Reims. Change" }));
    const again = screen.getByRole("dialog", { name: "Where to?" });
    await userEvent.click(within(within(again).getByRole("region", { name: "Recent" })).getByRole("button", { name: "Clear recent" }));
    expect(within(again).queryByRole("region", { name: "Recent" })).toBeNull();
    expect(within(again).getByRole("status")).toHaveTextContent("Recent places cleared.");
  });

  it("does not move a row from under the finger: places found later go under it, and Return takes the row in hand", async () => {
    serve({ found: { after: 400 } });
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    const picker = screen.getByRole("dialog", { name: "Where to?" });
    await userEvent.type(within(picker).getByRole("combobox"), "Ch");
    const list = within(picker).getByRole("listbox", { name: "Places for to" });
    await waitFor(() => expect(within(list).getAllByRole("option")[0]).toHaveTextContent(/^Chamonix/));
    // Chartres is nearer the start, but it comes after Chamonix was shown first: it goes under it.
    await waitFor(() => expect(within(list).getByRole("option", { name: /^Chartres/ })).toBeInTheDocument(), { timeout: 3000 });
    const options = within(list).getAllByRole("option");
    expect(options[0]).toHaveTextContent(/^Chamonix/);
    expect(options[1]).toHaveTextContent(/^Chartres/);
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("button", { name: "To: Chamonix. Change" })).toBeInTheDocument();
  });

  it("lists the saved places for the words typed at once, not the list from before them while the search waits", async () => {
    serve({ found: { after: 400 } });
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    const picker = screen.getByRole("dialog", { name: "Where to?" });
    await userEvent.type(within(picker).getByRole("combobox"), "Reim");
    // Straight after the last key, before the places found are asked for: a row pressed now is the row it says.
    const options = within(picker).getAllByRole("option");
    expect(options[0]).toHaveTextContent(/^Reims/);
    expect(within(picker).queryByRole("option", { name: /^Chamonix/ })).toBeNull();
    await userEvent.click(options[0]!);
    expect(await screen.findByRole("button", { name: "To: Reims. Change" })).toBeInTheDocument();
  });

  it("takes where the device is when it can say", async () => {
    whereIAm = { state: "ready" };
    serve();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Home/ }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where from?" })).getByRole("option", { name: /^Where I am/ }));
    expect(onWhereIAm).toHaveBeenCalledWith({ index: 0, adding: false });
    whereIAm = INSECURE;
  });
});

describe("Directions kept for the tab", () => {
  const KEPT = "outpost.maps.directions.kept";

  it("comes back as it was left, however it was left, its ends and stops, way and options; kept in the tab only", async () => {
    serve();
    const { unmount } = show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    await within(screen.getByRole("region", { name: "Directions" })).findByRole("heading", { name: /\d km/ });
    await userEvent.click(screen.getByRole("button", { name: "End directions" }));
    expect(screen.queryByRole("button", { name: /^To: / })).toBeNull();
    // Opened again: as it was, planned again from what was kept, no picker asking.
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    expect(screen.getByRole("button", { name: "From: Home. Change" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "To: Reims. Change" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Where to?" })).toBeNull();
    // A reload (the screen made again in the same tab) keeps them too.
    unmount();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    expect(screen.getByRole("button", { name: "To: Reims. Change" })).toBeInTheDocument();
    // In the tab, not on the device: nothing of it in what lasts, and nothing of it sent but the plan itself.
    expect(JSON.parse(sessionStorage.getItem(KEPT) ?? "null")).toMatchObject({ points: [{ name: "Home" }, { name: "Reims" }] });
    expect(Object.keys(localStorage)).not.toContain(KEPT);
    expect(planned.every((body) => !("kept" in (body as object)))).toBe(true);
  });

  it("starts afresh with its own Start again, leaving the recent ends as they were", async () => {
    serve();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    const sheet = screen.getByRole("region", { name: "Directions" });
    await within(sheet).findByRole("heading", { name: /\d km/ });
    await userEvent.click(within(sheet).getByRole("button", { name: "Start again" }));
    // Asked where to again, from home, as a Directions opened for the first time.
    const picker = screen.getByRole("dialog", { name: "Where to?" });
    expect(sessionStorage.getItem(KEPT)).toBeNull();
    expect(within(within(picker).getByRole("region", { name: "Recent" })).getByRole("button", { name: /^Reims/ })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    expect(screen.getByRole("dialog", { name: "Where to?" })).toBeInTheDocument();
  });

  it("a point handed in starts a new route rather than the one kept", async () => {
    serve();
    show();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    await userEvent.click(screen.getByRole("button", { name: "End directions" }));
    await userEvent.click(screen.getByRole("button", { name: "Directions to Chamonix" }));
    expect(screen.getByRole("button", { name: "To: Chamonix. Change" })).toBeInTheDocument();
  });
});

/** Directions with "Where I am" wired as the Maps screen wires it: the device answers when the test says. */
function HereHarness() {
  const directions = useDirections({ engine, home: HOME, onShow: () => {} });
  return (
    <>
      <button type="button" onClick={() => directions.start({})}>
        Open directions
      </button>
      <button type="button" onClick={() => directions.takeHere({ lat: 51.3, lon: -0.3 })}>
        The device says where it is
      </button>
      {directions.active ? <DirectionsBar directions={directions} /> : null}
      <DirectionsPicker
        directions={directions}
        markers={MARKERS}
        home={HOME}
        getCenter={() => ({ lat: 50, lon: 2 })}
        whereIAm={{ state: directions.findingHere ? "finding" : "ready" }}
        onWhereIAm={directions.waitForHere}
      />
    </>
  );
}

describe("Where I am in Directions", () => {
  const showHere = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <HereHarness />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it("takes the device's answer for the point it was asked for", async () => {
    serve();
    showHere();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Home/ }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where from?" })).getByRole("option", { name: /^Where I am/ }));
    expect(
      within(screen.getByRole("dialog", { name: "Where from?" })).getByRole("option", { name: /^Finding where you are/ }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "The device says where it is" }));
    expect(screen.getByRole("button", { name: "From: Where you are. Change" })).toBeInTheDocument();
  });

  it("forgets it once another point is chosen instead: the answer arriving later changes nothing", async () => {
    serve();
    showHere();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    await userEvent.click(screen.getByRole("button", { name: "From: Home. Change" }));
    const picker = screen.getByRole("dialog", { name: "Where from?" });
    await userEvent.click(within(picker).getByRole("option", { name: /^Where I am/ }));
    // Home after all, before the device has answered.
    await userEvent.click(within(picker).getByRole("option", { name: /^Home/ }));
    await userEvent.click(screen.getByRole("button", { name: "The device says where it is" }));
    expect(screen.getByRole("button", { name: "From: Home. Change" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Where from?" })).toBeNull();
  });

  it("forgets it once the picker is put away: the answer arriving later opens nothing", async () => {
    serve();
    showHere();
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Home/ }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where from?" })).getByRole("option", { name: /^Where I am/ }));
    // The picker put away, and then Directions ended, before the device has answered.
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Where from?" })).toBeNull();
    expect(screen.getByRole("button", { name: "From: not chosen. Change" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "The device says where it is" }));
    expect(screen.getByRole("button", { name: "From: not chosen. Change" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /^Where (to|from)\?/ })).toBeNull();
    // Ended, then: an answer for a Directions put away opens nothing.
    await userEvent.click(screen.getByRole("button", { name: "End directions" }));
    await userEvent.click(screen.getByRole("button", { name: "The device says where it is" }));
    expect(screen.queryByRole("dialog", { name: /^Where (to|from)\?/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^To: / })).toBeNull();
  });
});
