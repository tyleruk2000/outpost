/**
 * Directions at the head of the wide panel (part 4): the From and To rows always there, the picker over the panel,
 * the route planned as soon as both ends are known, and edited in place: its answer, steps and options under the
 * rows, stops added and taken out where they are.
 */
import type { MarkerDto, RoadCoverageResponse } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANNEL_TRIP } from "../road-route/test-route";
import { DirectionsPanel } from "./directions-panel";
import { DirectionsPicker } from "./picker";
import { useDirections } from "./use-directions";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const HOME = { name: "Home", lat: 51.3, lon: -0.34, at: null };
const marker = (id: string, name: string, lat: number, lon: number): MarkerDto =>
  ({ id, name, note: "", lat, lon, color: "red", icon: "pin", isFavorite: false }) as unknown as MarkerDto;
const MARKERS = [marker("m2", "Reims", 49.27, 4.06), marker("m3", "Chamonix", 45.92, 6.87)];
const READY: RoadCoverageResponse = {
  points: [{ country: "GB" }, { country: "FR" }],
  countries: [
    { code: "GB", name: "United Kingdom", state: "ready", regionId: null, parts: [], dataDate: null, progress: null },
    { code: "FR", name: "France", state: "ready", regionId: null, parts: [], dataDate: null, progress: null },
  ],
  seaCrossing: false,
};

let planned: Array<{ points: Array<{ name: string }> }> = [];
function serve() {
  planned = [];
  renamed = [];
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split("?")[0];
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      if (path === "/api/roads/networks") return json({ networks: [], building: [], credit: CHANNEL_TRIP.credit });
      if (path === "/api/streets/status") return json({ installed: false });
      if (path === "/api/roads/coverage") return json(READY);
      if (path === "/api/roads/routes" && init?.method === "POST") return json({ id: "r1", name: body.name, route: body.route });
      if (path === "/api/roads/routes/r1" && init?.method === "PATCH") {
        renamed.push(body);
        return json({ id: "r1", name: body.name, route: CHANNEL_TRIP });
      }
      if (path === "/api/roads/route") {
        planned.push(body);
        return json({ ...CHANNEL_TRIP, plannedAt: Date.now() + planned.length });
      }
      return new Response(JSON.stringify({ error: { code: "not_found", message: "Not found." } }), { status: 404 });
    }),
  );
}

let renamed: unknown[] = [];
const engine = { getCenter: () => ({ lat: 50, lon: 2 }), fitBounds: vi.fn(), getView: () => ({ lat: 45.93, lon: 6.86, zoom: 14 }) };
const onWhole = vi.fn();
let latest: ReturnType<typeof useDirections> | null = null;

function Harness() {
  const directions = useDirections({ engine, home: HOME, onShow: () => {} });
  latest = directions;
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  return (
    <>
      <aside ref={setPanel} aria-label="Panel">
        <DirectionsPanel
          directions={directions}
          help={{ onOpenNetworks: () => {}, onOpenStreets: () => {}, onFitLine: () => {} }}
          hereNow={() => null}
          onWhole={onWhole}
        />
      </aside>
      <DirectionsPicker
        directions={directions}
        markers={MARKERS}
        home={HOME}
        getCenter={() => ({ lat: 50, lon: 2 })}
        whereIAm={{ state: "ready" }}
        onWhereIAm={() => {}}
        over={panel}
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

const head = () => screen.getByRole("region", { name: "Directions" });

describe("Directions at the head of the wide panel", () => {
  it("has From and To before anything is asked, and no Plan route button", () => {
    serve();
    show();
    expect(within(head()).getByRole("button", { name: "From: not chosen. Change" })).toBeInTheDocument();
    expect(within(head()).getByRole("button", { name: "To: not chosen. Change" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Plan route/ })).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("asks where to in the picker over the panel, starts from home, and plans in place as soon as the end is chosen", async () => {
    serve();
    show();
    await userEvent.click(within(head()).getByRole("button", { name: /^To: / }));
    const picker = screen.getByRole("dialog", { name: "Where to?" });
    // Over the panel, not the whole screen.
    expect(picker).not.toHaveClass("inset-0");
    expect(within(picker).getByRole("combobox", { name: /^To: / })).toHaveFocus();
    await userEvent.click(within(picker).getByRole("option", { name: /^Reims/ }));
    expect(within(head()).getByRole("button", { name: "From: Home. Change" })).toBeInTheDocument();
    expect(within(head()).getByRole("button", { name: "To: Reims. Change" })).toBeInTheDocument();
    // The answer is under the rows, with its steps: not a page of its own behind a Steps button.
    expect(await within(head()).findByRole("heading", { name: /\d km/ })).toBeInTheDocument();
    expect(within(head()).getByRole("region", { name: "Steps" })).toBeInTheDocument();
    expect(within(head()).queryByRole("button", { name: "Steps" })).toBeNull();
    expect(within(head()).queryByRole("button", { name: "Options" })).toBeNull();
    expect(within(head()).getByRole("radiogroup", { name: "Distances in" })).toBeInTheDocument();
    expect(planned).toHaveLength(1);
  });

  it("words From's and To's fields the same, in the order of the map's own search (outpost-1f3k)", async () => {
    serve();
    show();
    await userEvent.click(within(head()).getByRole("button", { name: /^From: / }));
    const from = screen.getByRole("combobox", { name: /^From: / });
    expect(from).toHaveAttribute("placeholder", "Place, postcode or grid ref");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(head()).getByRole("button", { name: /^To: / }));
    expect(screen.getByRole("combobox", { name: /^To: / })).toHaveAttribute("placeholder", "Place, postcode or grid ref");
  });

  it("renames a route just saved from its Saved as line, in place of the retired name field", async () => {
    serve();
    show();
    await userEvent.click(within(head()).getByRole("button", { name: /^To: / }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    await within(head()).findByRole("heading", { name: /\d km/ });
    await userEvent.click(within(head()).getByRole("button", { name: "Save" }));
    await userEvent.click(await within(head()).findByRole("button", { name: /^Rename “/ }));
    const field = within(head()).getByRole("textbox", { name: "Name" });
    await userEvent.clear(field);
    await userEvent.type(field, "Champagne weekend{Enter}");
    expect(await within(head()).findByText("Saved as “Champagne weekend”, with its directions.")).toBeInTheDocument();
    expect(renamed).toEqual([{ name: "Champagne weekend" }]);
  });

  it("adds a stop and takes it out where the route is, planning again each time", async () => {
    serve();
    show();
    await userEvent.click(within(head()).getByRole("button", { name: /^To: / }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Chamonix/ }));
    await within(head()).findByRole("heading", { name: /\d km/ });
    await userEvent.click(within(head()).getByRole("button", { name: "Add a stop" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Stop 1: where?" })).getByRole("option", { name: /^Reims/ }));
    expect(within(head()).getByRole("button", { name: "Stop 1: Reims. Change" })).toBeInTheDocument();
    await waitFor(() => expect(planned.at(-1)?.points.map((point) => point.name)).toEqual(["Home", "Reims", "Chamonix"]));
    await userEvent.click(within(head()).getByRole("button", { name: "Remove stop 1" }));
    expect(within(head()).queryByRole("button", { name: /^Stop 1/ })).toBeNull();
  });

  it("gives the keyboard back to the row that opened the picker when it is put away, and ends with End directions", async () => {
    serve();
    show();
    await userEvent.click(within(head()).getByRole("button", { name: /^To: / }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    await within(head()).findByRole("heading", { name: /\d km/ });
    const from = within(head()).getByRole("button", { name: "From: Home. Change" });
    await userEvent.click(from);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(from).toHaveFocus();
    await userEvent.click(within(head()).getByRole("button", { name: "End directions" }));
    expect(within(head()).getByRole("button", { name: "To: not chosen. Change" })).toBeInTheDocument();
    expect(within(head()).queryByRole("heading", { name: /\d km/ })).toBeNull();
    // The keyboard on To, where a route begins again, not dropped on the page with the button it was on (outpost-6og7).
    await waitFor(() => expect(within(head()).getByRole("button", { name: "To: not chosen. Change" })).toHaveFocus());
  });

  it("after End directions, a row pressed brings back the route kept for the tab and asks for that row's point", async () => {
    sessionStorage.clear();
    serve();
    show();
    await userEvent.click(within(head()).getByRole("button", { name: /^To: / }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    await within(head()).findByRole("heading", { name: /\d km/ });
    await userEvent.click(within(head()).getByRole("button", { name: "End directions" }));
    // To pressed: the list opens for To, as the guide says, over the route as it was left (kept.ts), not the route alone.
    await userEvent.click(within(head()).getByRole("button", { name: "To: not chosen. Change" }));
    expect(screen.getByRole("dialog", { name: "Where to?" })).toBeInTheDocument();
    expect(within(head()).getByRole("button", { name: "From: Home. Change" })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Chamonix/ }));
    expect(within(head()).getByRole("button", { name: "To: Chamonix. Change" })).toBeInTheDocument();
    sessionStorage.clear();
  });

  it("with a stop kept, To pressed after End directions asks for the end, and the keyboard goes back to To", async () => {
    sessionStorage.clear();
    serve();
    show();
    await userEvent.click(within(head()).getByRole("button", { name: /^To: / }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Chamonix/ }));
    await within(head()).findByRole("heading", { name: /\d km/ });
    await userEvent.click(within(head()).getByRole("button", { name: "Add a stop" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Stop 1: where?" })).getByRole("option", { name: /^Reims/ }));
    await userEvent.click(within(head()).getByRole("button", { name: "End directions" }));
    await userEvent.click(within(head()).getByRole("button", { name: "To: not chosen. Change" }));
    expect(screen.getByRole("dialog", { name: "Where to?" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(within(head()).getByRole("button", { name: "To: Chamonix. Change" })).toHaveFocus());
    sessionStorage.clear();
  });

  it("names its two buttons in the head by what they do: Start again, and End directions (outpost-ocam)", async () => {
    serve();
    show();
    await userEvent.click(within(head()).getByRole("button", { name: /^To: / }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    await within(head()).findByRole("heading", { name: /\d km/ });
    const again = within(head()).getByRole("button", { name: "Start again" });
    expect(again).toHaveTextContent("Start again");
    expect(within(head()).getByRole("button", { name: "End directions" })).toBeInTheDocument();
    expect(within(head()).queryByRole("button", { name: /Clear/ })).toBeNull();
  });

  it("shows a step on the map from the list, and the whole route again with Whole route", async () => {
    serve();
    show();
    await userEvent.click(within(head()).getByRole("button", { name: /^To: / }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Where to?" })).getByRole("option", { name: /^Reims/ }));
    const steps = await within(head()).findByRole("region", { name: "Steps" });
    const lines = within(steps)
      .getAllByRole("button")
      .filter((button) => button.getAttribute("aria-pressed") !== null);
    await userEvent.click(lines[0]!);
    expect(latest?.step).not.toBeNull();
    await userEvent.click(within(head()).getByRole("button", { name: "Whole route" }));
    expect(onWhole).toHaveBeenCalled();
  });
});

describe("the picker as a dialog", () => {
  it("over the panel is not modal: Escape from any of its buttons puts it away, and so does a press outside it", async () => {
    serve();
    show();
    await userEvent.click(within(head()).getByRole("button", { name: /^To: / }));
    const picker = screen.getByRole("dialog", { name: "Where to?" });
    expect(picker).not.toHaveAttribute("aria-modal");
    within(picker).getByRole("button", { name: "Back" }).focus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(within(head()).getByRole("button", { name: /^To: / }));
    expect(screen.getByRole("dialog", { name: "Where to?" })).toBeVisible();
    await userEvent.click(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("over the whole screen is modal: Tab goes round inside it, and Escape anywhere puts it away", async () => {
    serve();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <Phone />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open directions" }));
    const picker = screen.getByRole("dialog", { name: "Where to?" });
    expect(picker).toHaveAttribute("aria-modal", "true");
    for (let step = 0; step < 4; step += 1) {
      await userEvent.tab();
      expect(picker).toContainElement(document.activeElement as HTMLElement);
    }
    document.body.focus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

function Phone() {
  const directions = useDirections({ engine, home: HOME, onShow: () => {} });
  return (
    <>
      <button type="button" onClick={() => directions.start({})}>
        Open directions
      </button>
      <DirectionsPicker
        directions={directions}
        markers={MARKERS}
        home={HOME}
        getCenter={() => ({ lat: 50, lon: 2 })}
        whereIAm={{ state: "ready" }}
        onWhereIAm={() => {}}
      />
    </>
  );
}
