/**
 * Offline maps: one row per place with a word for each of Map, Routes, Nearby places; one line for
 * what is downloading and one for what is over a year old; every kind of row built from the same
 * row, state and menu; Keep a map (a town found offline, several countries from a link, a
 * country in parts, walking and cycling, satellite pictures); removing and updating by place; and
 * map data elsewhere (Storage's row, Downloads and tasks' titles) in the same parts and words.
 */
import type { JobDto, MapDataResponse, MapDataWhereResponse, MapDataWhereResult } from "@outpost/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mapTaskTitle } from "@/features/downloads/download-text";
import DownloadsPage from "@/features/downloads/downloads-page";
import { download, fakeServer, installBrowserStubs, location, plan, renderScreen } from "@/features/downloads/test-support";
import { OfflineMapsRows } from "@/features/storage/map-data-section";
import MapDataPage from "./map-data-page";
import { country, item, mapData } from "./test-data";
import { BUNDLE_NAMES } from "./words";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});

const FRANCE: MapDataWhereResult = {
  type: "country",
  name: "France",
  country: "FR",
  countryName: "France",
  regionId: null,
  part: null,
  bbox: [-5, 41, 10, 51],
  lat: null,
  lon: null,
};
const SWITZERLAND: MapDataWhereResult = {
  ...FRANCE,
  name: "Switzerland",
  country: "CH",
  countryName: "Switzerland",
  bbox: [5.9, 45.8, 10.5, 47.8],
};
const GERMANY: MapDataWhereResult = {
  ...FRANCE,
  name: "Germany",
  country: "DE",
  countryName: "Germany",
  regionId: "germany",
  bbox: [5.8, 47.2, 15, 55],
};

function where(url: URL): MapDataWhereResponse {
  const q = url.searchParams.get("q") ?? "";
  const countries = url.searchParams.get("countries") ?? "";
  if (countries === "FR,CH") return { results: [FRANCE, SWITZERLAND], regionsListed: false };
  if (countries === "DE") return { results: [GERMANY], regionsListed: true };
  if (countries === "FR") return { results: [{ ...FRANCE, regionId: "france" }], regionsListed: true };
  if (/^cham/i.test(q))
    return {
      results: [
        {
          type: "town",
          name: "Chamonix-Mont-Blanc",
          country: "FR",
          countryName: "France",
          regionId: "france",
          part: { regionId: "rhone-alpes", name: "Rhône-Alpes" },
          bbox: [-5, 41, 10, 51],
          lat: 45.92,
          lon: 6.87,
        },
      ],
      regionsListed: true,
    };
  return { results: [], regionsListed: false };
}

function serve(data: MapDataResponse, extra: Record<string, unknown> = {}) {
  installBrowserStubs();
  return fakeServer({
    "GET /api/maps/data": data,
    "GET /api/maps/data/where": ({ url }: { url: URL }) => where(url),
    "GET /api/maps/overview": { regions: [], places: [], counts: { markers: 0, tracks: 0, places: 0 } },
    "GET /api/maps/regions": { groups: [] },
    "GET /api/storage/locations": {
      roots: ["/srv"],
      locations: [location(), location({ id: "nas", name: "NAS", kind: "network", isDefault: false, freeBytes: 1_030_000_000_000 })],
    },
    "GET /api/reference/catalogue": { providers: [], linked: [], countries: [] },
    "GET /api/reference/regions": { held: false, readAt: null, source: "x", regions: [], suggested: [] },
    "POST /api/reference/regions": {
      held: true,
      readAt: 1,
      source: "https://download.geofabrik.de/index-v1-nogeom.json",
      regions: [
        { id: "france", name: "France", country: "FR", parent: null, depth: 0 },
        { id: "switzerland", name: "Switzerland", country: "CH", parent: null, depth: 0 },
      ],
      suggested: [],
    },
    "GET /api/downloads": {
      downloads: [download({ id: "d1", state: "running", receivedBytes: 1_000_000_000, totalBytes: 2_300_000_000, etaSeconds: 19 * 60 })],
    },
    "GET /api/jobs": { jobs: [] },
    "POST /api/reference/estimate": ({ url: _url }: { url: URL }) => ({
      estimateId: "e",
      provider: "osm-extract",
      items: [
        {
          key: "a",
          title: "a",
          layers: [],
          bytes: 4_900_000_000,
          exact: true,
          basis: "",
          records: null,
          host: "download.geofabrik.de",
          replaces: null,
        },
        {
          key: "b",
          title: "b",
          layers: [],
          bytes: 500_000_000,
          exact: true,
          basis: "",
          records: null,
          host: "download.geofabrik.de",
          replaces: null,
        },
      ],
      totalBytes: 5_400_000_000,
      databaseBytes: 0,
      notes: [],
    }),
    "POST /api/maps/data/add": { countryFile: null, downloadIds: ["d2"], taskIds: [] },
    ...extra,
  });
}

/** How many times something was posted, with a body or none. */
const postedTimes = (path: string) =>
  (fetch as unknown as { mock: { calls: Array<[string, RequestInit | undefined]> } }).mock.calls.filter(
    ([url, init]) => String(url).includes(path) && init?.method === "POST",
  ).length;

const posted = (path: string) =>
  (fetch as unknown as { mock: { calls: Array<[string, RequestInit | undefined]> } }).mock.calls
    .filter(([url, init]) => String(url).includes(path) && init?.method === "POST")
    .map(([, init]) => JSON.parse(String(init?.body)));

const progress = { current: 1_000_000_000, total: 2_300_000_000, unit: "bytes", message: null, step: null };

function ukAndMore(): MapDataResponse {
  return mapData({
    summary: {
      totalBytes: 3_100_000_000,
      locations: [{ locationId: "loc1", name: "Internal storage", bytes: 3_100_000_000, available: true }],
      active: 1,
    },
    countries: [
      country("GB", "United Kingdom", {
        map: [item()],
        names: [item({ key: "n", kind: "names", collectionId: "n", sizeBytes: 100_000_000 })],
        // One download, read for routes and kept as the source file: said once.
        roads: [item({ key: "download:d1:roads", kind: "roads", state: "downloading", downloadId: "d1", collectionId: null, progress })],
        extract: [
          item({ key: "download:d1:extract", kind: "extract", state: "downloading", downloadId: "d1", collectionId: null, progress }),
        ],
      }),
      country("FR", "France", {
        map: [
          item({
            key: "fr",
            collectionId: "fr",
            title: "France",
            dataDate: "2025-06-01",
            update: { how: "download", hosts: ["build.protomaps.com"], note: null },
          }),
        ],
      }),
    ],
    world: [
      item({
        key: "ne",
        kind: "places",
        title: "Country boundaries (Natural Earth)",
        collectionId: null,
        packId: "ne",
        dataDate: "2022-05-13",
        ageless: true,
      }),
    ],
    other: [item({ key: "lake", kind: "imagery", title: "Lake shore", collectionId: "lake", sizeBytes: 200_000_000 })],
    streetsInstalled: false,
  });
}

describe("Offline maps", () => {
  it("lists one row per place, says what is downloading once, and what is over a year old", async () => {
    serve(ukAndMore());
    renderScreen(<MapDataPage />, "/maps/data");
    expect(screen.getByRole("heading", { name: "Offline maps", level: 1 })).toBeInTheDocument();
    const rows = await screen.findByRole("list", { name: "Places" });
    const names = within(rows)
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(names).toEqual([
      expect.stringMatching(/^United Kingdom/),
      "France",
      "Lake shore · Drawn on the map",
      expect.stringMatching(/^World basics/),
    ]);
    // The download feeding the routes and the source file is one line, not two.
    expect(screen.getAllByText(/United Kingdom routes: 1\.0 of 2\.3 GB, 19 min left/)).toHaveLength(1);
    // France's map is old; Natural Earth's 2022 borders are made once and never count.
    expect(screen.getByText("1 place is over a year old.")).toBeInTheDocument();
    expect(screen.getByText(/Walking and cycling: not set up/)).toBeInTheDocument();
    const uk = rows.querySelector('[data-place="country:GB"]') as HTMLElement;
    expect(within(uk).getByText("43%")).toBeInTheDocument();
    expect(within(uk).getByRole("button", { name: "Add nearby places for United Kingdom" })).toBeInTheDocument();
  });

  it("builds every kind's row from the one row, state and menu, with the actions in one order", async () => {
    const user = userEvent.setup();
    serve(ukAndMore());
    renderScreen(<MapDataPage />, "/maps/data");
    const rows = await screen.findByRole("list", { name: "Places" });
    const each = [...rows.querySelectorAll<HTMLElement>('[data-pattern="row"]')];
    expect(each.map((row) => row.dataset.place)).toEqual(["country:GB", "country:FR", expect.stringMatching(/^area:/), "world"]);
    const order = ["Update", "Move…", "Remove…", "Details", "Hide details"];
    for (const row of each) {
      expect(row.querySelectorAll('[data-pattern="state"]').length).toBeGreaterThan(0);
      const menu = row.querySelector<HTMLElement>('[data-pattern="menu"]')!;
      expect(menu).not.toBeNull();
      await user.click(menu);
      const items = (await screen.findAllByRole("menuitem")).map((entry) => entry.textContent?.trim() ?? "");
      const positions = items.map((name) => order.indexOf(name));
      expect(positions.every((at) => at >= 0)).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      await user.keyboard("{Escape}");
    }
  });

  it("sizes a row's … by the text, so it grows with the button at the largest text", async () => {
    serve(ukAndMore());
    renderScreen(<MapDataPage />, "/maps/data");
    const rows = await screen.findByRole("list", { name: "Places" });
    const menu = rows.querySelector<HTMLElement>('[data-pattern="menu"]')!;
    // In px it stayed 15 px in a 88 px button with the root text at 200% (outpost-3llg).
    expect(menu.className).not.toMatch(/\[&_svg\]:size-\[\d+px\]/);
    expect(menu.className).toMatch(/\[&_svg\]:size-\[[\d.]+rem\]/);
  });

  it("opens a row to its dates, where it is kept and its source file", async () => {
    const user = userEvent.setup();
    serve(ukAndMore());
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^France/ }));
    const details = screen.getByRole("region", { name: "France in detail" });
    expect(details).toHaveTextContent(/Over a year old, from 1 Jun 2025/);
    expect(details).toHaveTextContent(/3\.00 GB on Internal storage/);
    expect(details).toHaveTextContent(/Source file/);
  });

  const calledWith = (method: string, path: string) =>
    (fetch as unknown as { mock: { calls: Array<[string, RequestInit | undefined]> } }).mock.calls.some(
      ([url, init]) => String(url).includes(path) && (init?.method ?? "GET") === method,
    );

  /** France holding one set read from its source file (three kinds, one with none found) and a population grid. */
  function franceHolding() {
    return mapData({
      countries: [
        country("FR", "France", {
          map: [item({ key: "fr", collectionId: "fr", title: "France" })],
          places: [
            item({
              key: "pack:fr",
              kind: "places",
              title: "France: nearby places",
              collectionId: "frp",
              packId: "frp",
              provider: "osm-extract",
              count: 2_010,
              sizeBytes: 1_300_000,
              layers: ["food", "hospitals"],
              byLayer: [
                { layer: "food", records: 2_000, sizeBytes: 1_200_000 },
                { layer: "hospitals", records: 10, sizeBytes: 100_000 },
                { layer: "shelters", records: 0, sizeBytes: 0 },
              ],
            }),
            item({
              key: "pack:pop",
              kind: "places",
              title: "Population of France",
              collectionId: "pop",
              packId: "pop",
              provider: "worldpop",
              sizeBytes: 9_000_000,
              layers: [],
              byLayer: [],
            }),
          ],
        }),
      ],
    });
  }

  it("lists every kind of nearby place a country can have, held or not, each with its figures and Add or Remove", async () => {
    const user = userEvent.setup();
    serve(franceHolding());
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^France/ }));
    const details = screen.getByRole("region", { name: "France in detail" });
    // The set's own line stays, with its facts; the list under it names each kind.
    expect(details).toHaveTextContent(/France: nearby places/);
    expect(details).toHaveTextContent("4 kinds held of 9.");
    const fromFile = within(details).getByRole("list", { name: "Kinds of nearby places from OpenStreetMap, read from the source file" });
    const food = within(fromFile).getByText("Food and supplies").closest("li")!;
    expect(food).toHaveTextContent("Food and supplies · Held");
    expect(food).toHaveTextContent("Shops, markets, fuel, drinking water, food banks and pharmacies");
    expect(food).toHaveTextContent(/2,000 places.*1\.20 MB.*from 17 Nov 2026.*Internal storage/);
    const shelters = within(fromFile).getByText("Shelters and assembly points").closest("li")!;
    expect(shelters).toHaveTextContent("Held");
    expect(shelters).toHaveTextContent("No places of this kind in its source");
    expect(within(fromFile).getByText("Military sites").closest("li")).toHaveTextContent("Military sites · Not held");
    const population = within(details).getByRole("list", { name: "Kinds of nearby places from WorldPop, CC BY 4.0" });
    expect(population).toHaveTextContent(/Population density · Held/);
    // Each button says what it is for and where, for a screen reader, and is the height of a thumb.
    expect(within(fromFile).getByRole("button", { name: "Remove food and supplies from France…" })).toHaveClass("max-md:min-h-11");
    expect(within(fromFile).getByRole("button", { name: "Add military sites for France" })).toBeInTheDocument();
    // Nothing of this is in the folded row.
    await user.click(screen.getByRole("button", { name: /^France/ }));
    expect(screen.queryByRole("list", { name: /Kinds of nearby places/ })).not.toBeInTheDocument();
  });

  it("opens Keep a map for the place with Nearby places and that kind ticked, from Add", async () => {
    const user = userEvent.setup();
    serve(franceHolding());
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^France/ }));
    await user.click(screen.getByRole("button", { name: "Add waymarked routes for France" }));
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for France?" });
    expect(within(dialog).getByRole("checkbox", { name: /^Nearby places/ })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "Waymarked routes" })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "Hospitals" })).not.toBeChecked();
  });

  it("asks before taking one kind out of a set of several, saying what goes, what is freed and how it comes back", async () => {
    const user = userEvent.setup();
    serve(franceHolding(), {
      "DELETE /api/reference/packs/frp/layers/food": { removed: "kind", records: 2_000, freedBytes: 1_200_000, pack: null },
    });
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^France/ }));
    await user.click(screen.getByRole("button", { name: "Remove food and supplies from France…" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remove food and supplies from France?" });
    expect(confirm).toHaveTextContent(
      "Its 2,000 places leave the map and the lists of what is nearest: the food and supplies layer shows nothing for France.",
    );
    expect(confirm).toHaveTextContent("Frees about 1.20 MB in Outpost's own data.");
    // No source file kept: it would be downloaded again.
    expect(confirm).toHaveTextContent(/the source file is downloaded again and read/);
    expect(calledWith("DELETE", "/layers/food")).toBe(false);
    await user.click(within(confirm).getByRole("button", { name: "Remove food and supplies" }));
    await waitFor(() => expect(calledWith("DELETE", "/api/reference/packs/frp/layers/food")).toBe(true));
    // The set itself is not removed.
    expect(calledWith("DELETE", "/api/reference/packs/frp?")).toBe(false);
  });

  it("lists World basics kind by kind, and removes a set of one kind whole after asking", async () => {
    const user = userEvent.setup();
    const pack = (key: string, provider: string, layer: string, title: string) =>
      item({
        key,
        kind: "places",
        title,
        collectionId: key,
        packId: key,
        provider,
        count: 100,
        sizeBytes: 2_000_000,
        layers: [layer],
        byLayer: [{ layer, records: 100, sizeBytes: 2_000_000 }],
      });
    serve(
      mapData({
        world: [
          item({ key: "world", collectionId: "world", title: "World" }),
          pack("ne", "natural-earth", "boundaries", "Country boundaries"),
          pack("air", "ourairports", "airports", "Airports"),
        ],
      }),
      { "DELETE /api/reference/packs/air": { ok: true } },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^World basics/ }));
    const details = screen.getByRole("region", { name: "World basics in detail" });
    expect(details).toHaveTextContent("2 kinds held of 5.");
    expect(within(details).getByText("Country boundaries", { selector: "span" }).closest("li")).toHaveTextContent("Held");
    expect(within(details).getByRole("button", { name: "Add regions for World basics" })).toBeInTheDocument();
    expect(
      within(details).getByRole("button", { name: "Add nuclear power stations and research reactors for World basics" }),
    ).toBeInTheDocument();
    await user.click(within(details).getByRole("button", { name: "Remove airports and airfields from World basics…" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remove airports and airfields from World basics?" });
    expect(confirm).toHaveTextContent(/downloaded again from OurAirports/);
    await user.click(within(confirm).getByRole("button", { name: "Remove airports and airfields" }));
    await waitFor(() => expect(calledWith("DELETE", "/api/reference/packs/air?deleteFiles=1")).toBe(true));
  });

  it("lists a drawn area's kinds, and Add opens Keep a map for the same box with that kind ticked", async () => {
    const user = userEvent.setup();
    serve(
      mapData({
        other: [item({ key: "lake", kind: "imagery", title: "Lake shore", collectionId: "lake", bbox: [-3.1, 54.4, -3.0, 54.5] })],
      }),
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^Lake shore/ }));
    const details = screen.getByRole("region", { name: "Lake shore in detail" });
    expect(details).toHaveTextContent("No kinds held yet.");
    expect(within(details).getByText("Flood zones (England)").closest("li")).toHaveTextContent("For an area up to about 20 km across");
    await user.click(within(details).getByRole("button", { name: "Add flood zones (England) for Lake shore" }));
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for Lake shore?" });
    expect(within(dialog).getByRole("checkbox", { name: /^Nearby places/ })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "Flood zones (England)" })).toBeChecked();
  });

  it("says the detail of the map held in Keep a map's words, and changes it with a new download after asking its size", async () => {
    const user = userEvent.setup();
    serve(franceHolding(), {
      "GET /api/maps/overview": {
        regions: [
          {
            id: "fr",
            regionId: "country-fr",
            name: "France",
            tileType: "vector",
            bounds: [-5, 41, 10, 51],
            minZoom: 0,
            maxZoom: 15,
            sizeBytes: 3_000_000_000,
            sourceBuild: null,
            installedAt: 1,
            locationId: "loc1",
            locationName: "Internal storage",
            available: true,
            status: "installed",
          },
        ],
        places: [],
        counts: { markers: 0, tracks: 0, places: 0 },
      },
      "POST /api/maps/estimate": {
        sizeBytes: 400_000_000,
        tileCount: 1,
        requests: 1,
        sourceBuild: null,
        sourceUrl: "https://build.protomaps.com/x.pmtiles",
        minZoom: 0,
        maxZoom: 10,
        attribution: "",
      },
      "POST /api/maps/regions/fr/detail": { download: download({ id: "d9" }) },
    });
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^France/ }));
    const details = screen.getByRole("region", { name: "France in detail" });
    expect(
      await within(details).findByText(/Everything\. Also to be had: Roads and towns, Villages and tracks and Footpaths and buildings\./),
    ).toBeInTheDocument();
    expect(details).toHaveTextContent("Hills and heights: Not held.");
    await user.click(within(details).getByRole("button", { name: "Change detail…" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Change the detail of France's map?" });
    expect(within(confirm).getByRole("radio", { name: /Everything/ })).toBeDisabled();
    await user.click(within(confirm).getByRole("radio", { name: /Roads and towns/ }));
    await user.click(within(confirm).getByRole("button", { name: "Check size" }));
    expect(
      await within(confirm).findByText(
        /Downloads the map of France at Roads and towns \(400 MB\) from build\.protomaps\.com, to Internal storage\. The map held now \(Everything, 3\.00 GB\) stays in use until the new one is in and read; then it is removed, freeing about 2\.60 GB\. If the download fails or is cancelled, the map held stays as it is\./,
      ),
    ).toBeInTheDocument();
    expect(postedTimes("/detail")).toBe(0);
    await user.click(within(confirm).getByRole("button", { name: "Download · 400 MB" }));
    await waitFor(() => expect(posted("/api/maps/regions/fr/detail")).toEqual([{ maxZoom: 10 }]));
  });

  it("lets each of two maps of one place be removed on its own", async () => {
    const user = userEvent.setup();
    serve(
      mapData({
        countries: [
          country("GB", "United Kingdom", {
            map: [
              item({ key: "a", collectionId: "a", title: "United Kingdom" }),
              item({ key: "b", collectionId: "b", title: "United Kingdom (roads and towns)", sizeBytes: 347_000_000 }),
            ],
          }),
        ],
      }),
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^United Kingdom/ }));
    const details = screen.getByRole("region", { name: "United Kingdom in detail" });
    await user.click(within(details).getByRole("button", { name: "Remove United Kingdom (roads and towns) · map…" }));
    expect(await screen.findByRole("alertdialog", { name: "Remove “United Kingdom (roads and towns)”?" })).toBeInTheDocument();
  });

  it("offers a drawn area its nearby places, opening Keep a map for the same box with Nearby places ticked", async () => {
    const user = userEvent.setup();
    serve(
      mapData({
        other: [
          item({
            key: "lake",
            kind: "imagery",
            title: "Lake shore",
            collectionId: "lake",
            sizeBytes: 200_000_000,
            bbox: [6.8, 45.9, 7, 46],
          }),
        ],
      }),
    );
    renderScreen(<MapDataPage />, "/maps/data");
    const row = (await screen.findAllByRole("listitem")).find((each) => each.getAttribute("data-place")?.startsWith("area:"))!;
    expect(within(row).getByText("Drawn on the map")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: /Add nearby places for Lake shore/i }));
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for Lake shore?" });
    expect(within(dialog).getByRole("checkbox", { name: /^Nearby places/ })).toBeChecked();
    expect(
      within(dialog).getByRole("list", { name: "Kinds from OpenStreetMap, asked of an Overpass server for the area" }),
    ).toBeInTheDocument();
  });

  it("with nothing yet, offers one button: Keep a map", async () => {
    serve(mapData({ summary: { totalBytes: 0, locations: [], active: 0 } }));
    renderScreen(<MapDataPage />, "/maps/data");
    expect(await screen.findByRole("heading", { name: "No offline maps yet" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Keep a map/ }).length).toBeGreaterThan(0);
  });
});

/**
 * Food and supplies (and every other kind) held for less than the whole place: a part of a country read from its own
 * source file, a drawn area asked of an Overpass server, the Food Standards Agency's shops for a drawn area, a file the
 * person imported. Only a set for the whole place makes a kind "Held"; the rest are listed under it, each removable.
 */
describe("areas kept inside a country, and what is on its way", () => {
  const region = (id: string, name: string, maxZoom: number) => ({
    id,
    regionId: null,
    name,
    tileType: "vector",
    bounds: [-4.2, 52.8, -3.8, 53.1],
    minZoom: 0,
    maxZoom,
    sizeBytes: 56_900,
    sourceBuild: null,
    installedAt: 1,
    locationId: "loc1",
    locationName: "Internal storage",
    available: true,
    status: "installed",
  });

  it("says a country holding only areas' maps is held in part, and names the area its detail and hills are for", async () => {
    const user = userEvent.setup();
    serve(
      mapData({
        countries: [
          country("GB", "United Kingdom", {
            map: [
              item({ key: "lake", collectionId: "lake", title: "Lake area", sizeBytes: 40_000 }),
              item({ key: "llyn", collectionId: "llyn", title: "Llyn valley", sizeBytes: 56_900 }),
            ],
            terrain: [
              item({ key: "llyn-t", kind: "terrain", collectionId: "llyn-t", title: "Llyn valley (terrain)", sizeBytes: 1_690_000 }),
            ],
          }),
        ],
      }),
      {
        "GET /api/maps/overview": {
          regions: [region("lake", "Lake area", 12), region("llyn", "Llyn valley", 15)],
          places: [],
          counts: { markers: 0, tracks: 0, places: 0 },
        },
      },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    const rows = await screen.findByRole("list", { name: "Places" });
    const uk = rows.querySelector('[data-place="country:GB"]') as HTMLElement;
    const mark = uk.querySelector('[data-pattern="state"]') as HTMLElement;
    expect(mark.dataset.state).toBe("partly");
    expect(mark).toHaveTextContent("In part");
    await user.click(within(uk).getByRole("button", { name: /^United Kingdom/ }));
    const details = screen.getByRole("region", { name: "United Kingdom in detail" });
    expect(details).toHaveTextContent(/Held in part only/);
    expect(await within(details).findByText(/Detail held for Llyn valley:/)).toBeInTheDocument();
    expect(details).toHaveTextContent("Hills and heights for Llyn valley: Held, 1.69 MB, on Internal storage.");
    expect(within(details).getByRole("button", { name: "Change detail of Llyn valley…" })).toBeInTheDocument();
    expect(within(details).getByRole("button", { name: "Remove hills and heights for Llyn valley…" })).toBeInTheDocument();
    await user.click(within(details).getByRole("button", { name: "Change detail of Llyn valley…" }));
    expect(await screen.findByRole("alertdialog", { name: "Change the detail of Llyn valley's map?" })).toBeInTheDocument();
  });

  it("keeps the country's own map Ready while an area's hills come, names them in the line above, and counts their bytes as they come", async () => {
    serve(
      mapData({
        summary: { totalBytes: 3_000_000_000, locations: [], active: 2 },
        countries: [
          country("GB", "United Kingdom", {
            map: [item({ regionId: "country-gb" })],
            // The answer was read as they started: nothing yet, by its own figures.
            terrain: [
              item({
                key: "download:t1",
                kind: "terrain",
                title: "Llyn valley (terrain)",
                state: "downloading",
                downloadId: "t1",
                collectionId: null,
                progress: { current: 0, total: 1_700_000, unit: "bytes", message: null, step: null },
              }),
            ],
            roads: [
              item({
                key: "download:r1:roads",
                kind: "roads",
                title: "United Kingdom",
                state: "downloading",
                downloadId: "r1",
                collectionId: null,
                progress: { current: 0, total: 370, unit: "bytes", message: null, step: null },
              }),
            ],
          }),
        ],
      }),
      {
        "GET /api/downloads": {
          downloads: [
            download({
              id: "t1",
              kind: "terrain",
              title: "Terrain: Llyn valley",
              receivedBytes: 900_000,
              totalBytes: 1_700_000,
              etaSeconds: 30,
            }),
            download({ id: "r1", kind: "extract", title: "United Kingdom: routes", receivedBytes: 120, totalBytes: 370, etaSeconds: 32 }),
          ],
        },
      },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    const rows = await screen.findByRole("list", { name: "Places" });
    expect(await screen.findByText(/Llyn valley hills and heights: 0\.9 of 1\.7 MB, under a minute left/)).toBeInTheDocument();
    expect(screen.queryByText(/United Kingdom map:/)).toBeNull();
    const uk = rows.querySelector('[data-place="country:GB"]') as HTMLElement;
    const marks = [...uk.querySelectorAll<HTMLElement>('[data-pattern="state"]')];
    expect(marks[0]!.dataset.state).toBe("ready");
    // The routes' mark from the download as it is, not the 0% the answer had when it began.
    await waitFor(() => expect(marks[1]).toHaveTextContent("32%"));
  });

  it("shows one download read for routes and nearby places once, and asks before Cancel stops both", async () => {
    const user = userEvent.setup();
    const progress = { current: 0, total: 370, unit: "bytes", message: null, step: null };
    const shared = { state: "downloading" as const, downloadId: "r1", collectionId: null, progress, title: "Monaco" };
    serve(
      mapData({
        summary: { totalBytes: 0, locations: [], active: 1 },
        countries: [
          country("MC", "Monaco", {
            roads: [item({ key: "download:r1:roads", kind: "roads", ...shared })],
            places: [item({ key: "download:r1:places", kind: "places", layers: ["hospitals"], ...shared })],
          }),
        ],
      }),
      {
        "GET /api/downloads": {
          downloads: [
            download({ id: "r1", kind: "extract", title: "Monaco: routes and nearby places", receivedBytes: 120, totalBytes: 370 }),
          ],
        },
        "POST /api/downloads/r1/cancel": { download: download({ id: "r1", state: "cancelled" }) },
      },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    expect(await screen.findByText(/Monaco routes and nearby places: 120 of 370 bytes/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Monaco/ }));
    const details = screen.getByRole("region", { name: "Monaco in detail" });
    expect(within(details).getAllByRole("button", { name: /^Pause / })).toHaveLength(1);
    expect(within(details).getAllByRole("button", { name: /^Cancel / })).toHaveLength(1);
    expect(details).toHaveTextContent(/in the same download as Routes, above\./);
    await user.click(within(details).getByRole("button", { name: /^Cancel / }));
    const ask = await screen.findByRole("alertdialog", { name: "Cancel the download of Monaco's routes and nearby places?" });
    expect(ask).toHaveTextContent(
      /120 bytes of it is downloaded\. It is one download: cancelling it stops routes and nearby places at once\./,
    );
    expect(postedTimes("/api/downloads/r1/cancel")).toBe(0);
    await user.click(within(ask).getByRole("button", { name: "Cancel the download" }));
    await waitFor(() => expect(postedTimes("/api/downloads/r1/cancel")).toBe(1));
  });

  it("says once what a waiting download waits for: retrying after the source's error, not also 'Waiting to start'", async () => {
    const user = userEvent.setup();
    serve(
      mapData({
        summary: { totalBytes: 0, locations: [], active: 1 },
        countries: [
          country("LU", "Luxembourg", {
            map: [
              item({ key: "download:l1", title: "Luxembourg", state: "waiting", downloadId: "l1", collectionId: null, sizeBytes: 1418 }),
            ],
          }),
        ],
      }),
      {
        "GET /api/downloads": {
          downloads: [
            download({ id: "l1", kind: "map", title: "Map: Luxembourg", state: "queued", error: "The map source answered with HTTP 500." }),
          ],
        },
      },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^Luxembourg/ }));
    const details = screen.getByRole("region", { name: "Luxembourg in detail" });
    expect(details).toHaveTextContent("Waiting to retry");
    expect(details).toHaveTextContent("The map source answered with HTTP 500.");
    expect(details).not.toHaveTextContent("Waiting to start");
  });
});

describe("nearby places held for less than the whole place", () => {
  const calledWith = (method: string, path: string) =>
    (fetch as unknown as { mock: { calls: Array<[string, RequestInit | undefined]> } }).mock.calls.some(
      ([url, init]) => String(url).includes(path) && (init?.method ?? "GET") === method,
    );
  const KESWICK: [number, number, number, number] = [-3.15, 54.5985, -3.128, 54.6055];

  /** A set of nearby places as the server lists it, with what it covers. */
  const set = (key: string, over: Partial<ReturnType<typeof item>>) =>
    item({ key, kind: "places", collectionId: key, packId: key, provider: "osm-extract", sizeBytes: 1_000_000, ...over });
  const part = (key: string, name: string, regionId: string, layers: Array<[string, number]>) =>
    set(key, {
      title: `${name}, United States of America: nearby places`,
      regionId,
      covers: { type: "part", name, regionId },
      layers: layers.map(([layer]) => layer),
      count: layers.reduce((sum, [, records]) => sum + records, 0),
      byLayer: layers.map(([layer, records]) => ({ layer, records, sizeBytes: records * 500 })),
    });
  const usWith = (places: ReturnType<typeof item>[]) =>
    mapData({ countries: [{ ...country("US", "United States", { places }), regionId: "us" }] });

  async function openRow(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(await screen.findByRole("button", { name: new RegExp(`^${name}`) }));
    return screen.getByRole("region", { name: `${name} in detail` });
  }
  const line = (details: HTMLElement, id: string) => details.querySelector<HTMLElement>(`li[data-kind="${id}"]`)!;

  it("a part's set: the country's line names the parts, keeps Add, and lists each part with its own facts and Remove", async () => {
    const user = userEvent.setup();
    serve(
      usWith([
        part("ohio", "Ohio", "us/ohio", [
          ["food", 2_000],
          ["hospitals", 12],
        ]),
        part("kentucky", "Kentucky", "us/kentucky", [["food", 900]]),
      ]),
      { "DELETE /api/reference/packs/ohio/layers/food": { removed: "kind", records: 2_000, freedBytes: 1_000_000, pack: null } },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    // Folded: nearby places are held, but in part only.
    const rows = await screen.findByRole("list", { name: "Places" });
    const us = rows.querySelector<HTMLElement>('[data-place="country:US"]')!;
    expect(within(us).getByText("In part")).toBeInTheDocument();
    const details = await openRow(user, "United States");
    expect(details).toHaveTextContent("Held in part only, from 17 Nov 2026");
    // Not one kind is held for all of the United States.
    expect(details).toHaveTextContent("No kinds held for all of United States; 2 kinds held for less, below.");
    const food = line(details, "food");
    expect(food).toHaveTextContent("Food and supplies · Held for Ohio and Kentucky");
    expect(within(food).getByRole("button", { name: "Add food and supplies for United States" })).toBeInTheDocument();
    expect(within(food).queryByRole("button", { name: "Remove food and supplies from United States…" })).not.toBeInTheDocument();
    const parts = within(food).getByRole("list", { name: "Food and supplies held for less than all of United States" });
    expect(within(parts).getByText("Ohio").closest("li")).toHaveTextContent(
      /Ohio2,000 places.*1\.00 MB.*from 17 Nov 2026.*Internal storage/,
    );
    expect(within(parts).getByText("Kentucky").closest("li")).toHaveTextContent(/900 places/);
    expect(line(details, "hospitals")).toHaveTextContent("Hospitals · Held for Ohio");
    expect(line(details, "military")).toHaveTextContent("Military sites · Not held");

    const remove = within(parts).getByRole("button", { name: "Remove food and supplies for Ohio from United States…" });
    expect(remove).toHaveClass("max-md:min-h-11");
    await user.click(remove);
    const confirm = await screen.findByRole("alertdialog", { name: "Remove food and supplies for Ohio from United States?" });
    expect(confirm).toHaveTextContent(
      /Its 2,000 places leave the map.*“Ohio, United States of America: nearby places” no longer holds food and supplies/,
    );
    expect(confirm).toHaveTextContent("Other kinds, and other sets of food and supplies, stay as they are.");
    expect(confirm).toHaveTextContent("To have them again, choose Ohio in Keep a map: Ohio's source file is downloaded again and read.");
    await user.click(within(confirm).getByRole("button", { name: "Remove food and supplies for Ohio" }));
    // Food is taken out of Ohio's set alone: hospitals stay, Kentucky's set is not touched.
    await waitFor(() => expect(calledWith("DELETE", "/api/reference/packs/ohio/layers/food")).toBe(true));
    expect(calledWith("DELETE", "/api/reference/packs/kentucky")).toBe(false);
    expect(calledWith("DELETE", "/api/reference/packs/ohio?")).toBe(false);
  });

  it("counts many parts rather than naming them, and says a part's kept source file brings it back with no download", async () => {
    const user = userEvent.setup();
    const states = ["Ohio", "Kentucky", "Indiana", "Texas"];
    serve(
      usWith([
        ...states.map((name) => part(name.toLowerCase(), name, `us/${name.toLowerCase()}`, [["food", 10]])),
        item({ key: "ohio-file", kind: "extract", title: "Ohio: source file", collectionId: "of", regionId: "us/ohio" }),
      ]),
    );
    renderScreen(<MapDataPage />, "/maps/data");
    const details = await openRow(user, "United States");
    expect(line(details, "food")).toHaveTextContent("Food and supplies · Held for 4 parts");
    await user.click(within(details).getByRole("button", { name: "Remove food and supplies for Ohio from United States…" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remove food and supplies for Ohio from United States?" });
    expect(confirm).toHaveTextContent("they are read again from Ohio's kept source file, with no download.");
  });

  it("the whole country's set makes the line Held, its Remove takes the country's alone, and a part's set stays listed", async () => {
    const user = userEvent.setup();
    serve(
      usWith([
        set("whole", {
          title: "United States of America: nearby places",
          regionId: "us",
          covers: { type: "country", name: "United States" },
          layers: ["food"],
          count: 50_000,
          byLayer: [{ layer: "food", records: 50_000, sizeBytes: 9_000_000 }],
        }),
        part("ohio", "Ohio", "us/ohio", [["food", 2_000]]),
      ]),
      { "DELETE /api/reference/packs/whole": { ok: true } },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    const details = await openRow(user, "United States");
    expect(details).toHaveTextContent("1 kind held of 9.");
    const food = line(details, "food");
    expect(food).toHaveTextContent(/Food and supplies · Held.*50,000 places/);
    expect(within(food).getByText("Ohio")).toBeInTheDocument();
    await user.click(within(food).getByRole("button", { name: "Remove food and supplies from United States…" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remove food and supplies from United States?" });
    expect(confirm).toHaveTextContent("What is held for a part or an area stays.");
    await user.click(within(confirm).getByRole("button", { name: "Remove food and supplies" }));
    await waitFor(() => expect(calledWith("DELETE", "/api/reference/packs/whole?deleteFiles=1")).toBe(true));
    expect(calledWith("DELETE", "/api/reference/packs/ohio")).toBe(false);
  });

  it("a drawn area asked of an Overpass server is never the country's: listed under the kind, the country's line Not held with Add", async () => {
    const user = userEvent.setup();
    const area = (key: string, layer: string, title: string) =>
      set(key, {
        title,
        provider: "osm",
        covers: { type: "area", name: null, bbox: KESWICK },
        layers: [layer],
        count: 12,
        byLayer: [{ layer, records: 12, sizeBytes: 6_000 }],
      });
    serve(
      mapData({
        countries: [
          country("GB", "United Kingdom", {
            places: [
              area("osm-food", "food", "Food and supplies: the box drawn (OpenStreetMap)"),
              area("osm-hospitals", "hospitals", "Hospitals: the box drawn (OpenStreetMap)"),
            ],
          }),
        ],
      }),
      { "DELETE /api/reference/packs/osm-food": { ok: true } },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    const details = await openRow(user, "United Kingdom");
    expect(details).toHaveTextContent("No kinds held for all of United Kingdom; 2 kinds held for less, below.");
    const food = line(details, "food");
    expect(food).toHaveTextContent("Food and supplies · Not held");
    expect(within(food).getByRole("button", { name: "Add food and supplies for United Kingdom" })).toBeInTheDocument();
    expect(food).toHaveTextContent(/A drawn area: Food and supplies: the box drawn \(OpenStreetMap\)12 places/);
    // The same rule for every kind: hospitals asked for the area are the area's.
    const hospitals = line(details, "hospitals");
    expect(hospitals).toHaveTextContent("Hospitals · Not held");
    expect(hospitals).toHaveTextContent("A drawn area: Hospitals: the box drawn (OpenStreetMap)");
    // Nothing of it is listed again as a kind from elsewhere.
    expect(within(details).getAllByText("Food and supplies")).toHaveLength(1);

    await user.click(
      within(food).getByRole("button", {
        name: "Remove food and supplies for a drawn area: Food and supplies: the box drawn (OpenStreetMap) from United Kingdom…",
      }),
    );
    const confirm = await screen.findByRole("alertdialog", { name: "Remove food and supplies for a drawn area from United Kingdom?" });
    expect(confirm).toHaveTextContent(
      "To have them again, draw the area again in Keep a map: they are asked again of an Overpass server, which needs the internet and your agreement to send it Outpost's name.",
    );
    await user.click(within(confirm).getByRole("button", { name: "Remove food and supplies for a drawn area" }));
    // A set of food alone: removed whole.
    await waitFor(() => expect(calledWith("DELETE", "/api/reference/packs/osm-food?deleteFiles=1")).toBe(true));
    expect(calledWith("DELETE", "/api/reference/packs/osm-hospitals")).toBe(false);
  });

  /** The Agency's shops for Keswick, two sets of one area, as the server lists them. */
  const agency = (key: string, title: string, records: number) =>
    set(key, {
      title,
      provider: "fsa",
      covers: { type: "area", name: "Keswick", bbox: KESWICK },
      layers: ["food"],
      count: records,
      byLayer: [{ layer: "food", records, sizeBytes: records * 800 }],
    });
  const keswickShops = () => [
    agency("fsa-super", "Supermarkets (Food Standards Agency): the area drawn", 4),
    agency("fsa-other", "Other shops selling food (Food Standards Agency): the area drawn", 6),
  ];
  /** The United Kingdom's own food and supplies, read from its source file: 79,872 places, as on the owner's Pi. */
  const ukFood = () =>
    set("gb-osm", {
      title: "United Kingdom: nearby places",
      regionId: "united-kingdom",
      covers: { type: "country", name: "United Kingdom" },
      layers: ["food", "hospitals"],
      count: 80_000,
      sizeBytes: 50_000_000,
      byLayer: [
        { layer: "food", records: 79_872, sizeBytes: 48_700_000 },
        { layer: "hospitals", records: 128, sizeBytes: 1_300_000 },
      ],
    });
  const ADDITION =
    "Also for an area you draw: every shop registered with its council as selling food, from the Food Standards Agency (Open Government Licence).";

  it("Food and supplies held for the whole country: one line, plainly Held, with the Agency's shops said under it as more for an area", async () => {
    const user = userEvent.setup();
    serve(mapData({ countries: [country("GB", "United Kingdom", { places: [ukFood()] })] }));
    renderScreen(<MapDataPage />, "/maps/data");
    const details = await openRow(user, "United Kingdom");
    const food = line(details, "food");
    // The kind's own line first, plainly held, with its facts and its Remove….
    expect(food.querySelector("p")).toHaveTextContent(/^Food and supplies · Held$/);
    expect(food).toHaveTextContent(/79,872 places.*48\.7 MB.*from 17 Nov 2026.*Internal storage/);
    expect(within(food).getByRole("button", { name: "Remove food and supplies from United Kingdom…" })).toBeInTheDocument();
    // Under it, quietly, more for an area drawn, with the way to draw one: never a kind of its own that is "Not held".
    expect(food).toHaveTextContent(ADDITION);
    expect(within(food).getByRole("link", { name: "Draw an area for registered food shops (UK)" })).toHaveAttribute(
      "href",
      "/maps?offline=draw",
    );
    expect(details.querySelector('li[data-kind="food-register"]')).toBeNull();
    expect(details).not.toHaveTextContent("Registered food shops (UK) · Not held");
    expect(within(details).queryByRole("list", { name: /from Food Standards Agency/ })).not.toBeInTheDocument();
    expect(within(details).getAllByText("Food and supplies")).toHaveLength(1);
    // Kinds a person would know: nine from the country, and flood zones; the Agency's shops are not a kind of their own.
    expect(details).toHaveTextContent("2 kinds held of 10.");
    // Flood zones (England) are a kind of their own, with a layer of their own, had for an area drawn.
    const flood = line(details, "flood-zones");
    expect(flood).toHaveTextContent("Flood zones (England) · Not held");
    expect(flood).toHaveTextContent("Added for an area you draw: in Keep a map, choose Draw an area on the map.");
    expect(within(flood).getByRole("link", { name: "Draw an area for flood zones (England)" })).toBeInTheDocument();
  });

  it("Food and supplies held for the whole country and the Agency's shops for an area: the area listed under it with its own Remove…", async () => {
    const user = userEvent.setup();
    serve(mapData({ countries: [country("GB", "United Kingdom", { places: [ukFood(), ...keswickShops()] })] }), {
      "DELETE /api/reference/packs/fsa-super": { ok: true },
    });
    renderScreen(<MapDataPage />, "/maps/data");
    const details = await openRow(user, "United Kingdom");
    const food = line(details, "food");
    expect(food.querySelector("p")).toHaveTextContent(/^Food and supplies · Held$/);
    expect(food).toHaveTextContent(ADDITION);
    const areas = within(food).getByRole("list", { name: "Food and supplies held for less than all of United Kingdom" });
    expect(areas.querySelectorAll('li[data-covers="area"]')).toHaveLength(2);
    expect(areas).toHaveTextContent(/A drawn area \(Keswick\): Supermarkets \(Food Standards Agency\): the area drawn4 places/);
    // Still one kind held for the whole country, the area's set no kind of its own.
    expect(details).toHaveTextContent("2 kinds held of 10.");
    expect(within(details).getAllByText("Food and supplies")).toHaveLength(1);

    await user.click(
      within(areas).getByRole("button", {
        name: "Remove food and supplies for a drawn area (Keswick): Supermarkets (Food Standards Agency): the area drawn from United Kingdom…",
      }),
    );
    const confirm = await screen.findByRole("alertdialog", { name: "Remove food and supplies for a drawn area from United Kingdom?" });
    expect(confirm).toHaveTextContent("“Supermarkets (Food Standards Agency): the area drawn” no longer holds food and supplies.");
    expect(confirm).toHaveTextContent("downloaded again from the Food Standards Agency, which needs the internet.");
    await user.click(within(confirm).getByRole("button", { name: "Remove food and supplies for a drawn area" }));
    // The Agency's one set alone goes: the country's own food, and the Agency's other set, stay.
    await waitFor(() => expect(calledWith("DELETE", "/api/reference/packs/fsa-super?deleteFiles=1")).toBe(true));
    expect(calledWith("DELETE", "/api/reference/packs/fsa-other")).toBe(false);
    expect(calledWith("DELETE", "/api/reference/packs/gb-osm")).toBe(false);
  });

  it("the Agency's shops for an area only: listed under Food and supplies, whose Add says it gets the whole country's", async () => {
    const user = userEvent.setup();
    serve(mapData({ countries: [country("GB", "United Kingdom", { places: keswickShops() })] }));
    renderScreen(<MapDataPage />, "/maps/data");
    const details = await openRow(user, "United Kingdom");
    const food = line(details, "food");
    expect(food).toHaveTextContent("Food and supplies · Not held");
    expect(food).toHaveTextContent("Add gets all of United Kingdom's, read from its source file.");
    expect(food).toHaveTextContent(ADDITION);
    expect(within(food).getByRole("button", { name: "Add food and supplies for United Kingdom" })).toBeInTheDocument();
    // Two lists of one area, each with its own Remove….
    const areas = within(food).getByRole("list", { name: "Food and supplies held for less than all of United Kingdom" });
    expect(areas.querySelectorAll('li[data-covers="area"]')).toHaveLength(2);
    expect(within(details).getAllByText("Food and supplies")).toHaveLength(1);
    // The sets' own lines name them as the Agency's shops, not by the layer they share.
    expect(details).toHaveTextContent(/Supermarkets \(Food Standards Agency\): the area drawn · nearby places/);
    expect(details).toHaveTextContent("No kinds held for all of United Kingdom; 1 kind held for less, below.");
  });

  it("Food and supplies not held at all: Add gets the whole country's, and an area drawn is said as a further choice", async () => {
    const user = userEvent.setup();
    serve(
      mapData({ countries: [country("GB", "United Kingdom", { map: [item()] }), country("FR", "France", { map: [item({ key: "fr" })] })] }),
    );
    renderScreen(<MapDataPage />, "/maps/data");
    const uk = await openRow(user, "United Kingdom");
    const food = line(uk, "food");
    expect(food).toHaveTextContent("Food and supplies · Not held");
    expect(within(food).getByRole("button", { name: "Add food and supplies for United Kingdom" })).toBeInTheDocument();
    // What Add gets comes first, then the further choice.
    expect(food.textContent!.indexOf("Add gets all of United Kingdom's")).toBeLessThan(
      food.textContent!.indexOf("Also for an area you draw"),
    );
    expect(within(food).getByRole("link", { name: "Draw an area for registered food shops (UK)" })).toBeInTheDocument();
    expect(uk.querySelector('li[data-kind="food-register"]')).toBeNull();
    expect(uk).toHaveTextContent("No kinds held yet.");
    // Another country is offered no such thing.
    const france = await openRow(user, "France");
    expect(line(france, "food")).not.toHaveTextContent("Food Standards Agency");
    expect(within(france).queryByRole("link", { name: /^Draw an area/ })).not.toBeInTheDocument();
  });

  it("a file the person imported is listed under its kind as the file's, and removing it leaves the file", async () => {
    const user = userEvent.setup();
    serve(
      mapData({
        countries: [
          country("FR", "France", {
            places: [
              set("imp", {
                title: "Shops",
                provider: "import",
                imported: true,
                covers: { type: "file", name: null },
                layers: ["food"],
                count: 30,
                byLayer: [{ layer: "food", records: 30, sizeBytes: 9_000 }],
              }),
            ],
          }),
        ],
      }),
      { "DELETE /api/reference/packs/imp": { ok: true } },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    const details = await openRow(user, "France");
    const food = line(details, "food");
    expect(food).toHaveTextContent("Food and supplies · Not held");
    expect(food).toHaveTextContent(/A file you imported: Shops30 places/);
    expect(within(details).getAllByText("Food and supplies")).toHaveLength(1);
    await user.click(within(food).getByRole("button", { name: "Remove food and supplies for a file you imported: Shops from France…" }));
    const confirm = await screen.findByRole("alertdialog", {
      name: "Remove food and supplies of “Shops”, a file you imported, from France?",
    });
    expect(confirm).toHaveTextContent("The file you imported is left where it is");
    await user.click(within(confirm).getByRole("button", { name: "Remove food and supplies of “Shops”" }));
    await waitFor(() => expect(calledWith("DELETE", "/api/reference/packs/imp?deleteFiles=0")).toBe(true));
  });

  it("takes a set made before coverage was recorded, and a country an older Outpost asked of Overpass, as the country's", async () => {
    const user = userEvent.setup();
    serve(
      mapData({
        countries: [
          country("LU", "Luxembourg", {
            places: [
              set("old", { title: "Luxembourg: nearby places", covers: { type: "unrecorded", name: null }, layers: ["hospitals"] }),
              set("overpass", {
                title: "Shelters: Luxembourg (OpenStreetMap)",
                provider: "osm",
                covers: { type: "country", name: "Luxembourg" },
                layers: ["shelters"],
              }),
            ],
          }),
        ],
      }),
    );
    renderScreen(<MapDataPage />, "/maps/data");
    const details = await openRow(user, "Luxembourg");
    expect(line(details, "hospitals")).toHaveTextContent("Hospitals · Held");
    expect(line(details, "shelters")).toHaveTextContent("Shelters and assembly points · Held");
    expect(details).toHaveTextContent("2 kinds held of 9.");
  });

  describe("Keep a map's held marks", () => {
    const OHIO: MapDataWhereResult = {
      type: "part",
      name: "Ohio",
      country: "US",
      countryName: "United States",
      regionId: "us",
      part: { regionId: "us/ohio", name: "Ohio" },
      bbox: [-125, 24, -66, 50],
      lat: null,
      lon: null,
    };
    const US: MapDataWhereResult = { ...OHIO, type: "country", name: "United States", part: null };
    const whereUs = ({ url }: { url: URL }) =>
      url.searchParams.get("countries") === "US"
        ? { results: [US], regionsListed: true }
        : /^ohio/i.test(url.searchParams.get("q") ?? "")
          ? { results: [OHIO], regionsListed: true }
          : { results: [], regionsListed: true };
    const whole = set("whole", { title: "United States", covers: { type: "country", name: "United States" }, layers: ["food"] });
    const area = set("area", {
      provider: "osm",
      title: "Food: the box drawn",
      covers: { type: "area", name: null, bbox: KESWICK },
      layers: ["food"],
    });

    async function kindsFor(places: ReturnType<typeof item>[], chosen: "country" | "ohio") {
      const user = userEvent.setup();
      serve(usWith(places), { "GET /api/maps/data/where": whereUs });
      if (chosen === "country") renderScreen(<MapDataPage />, "/maps/data?add=1&country=US");
      else {
        renderScreen(<MapDataPage />, "/maps/data?add=1");
        const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
        await user.type(within(dialog).getByRole("searchbox", { name: "Country, region or town" }), "Ohio");
        await user.click(await within(dialog).findByRole("button", { name: /^Ohio/ }));
      }
      const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
      await within(dialog).findByRole("heading", { name: chosen === "country" ? "What for United States?" : "What for Ohio?" });
      const nearby = within(dialog).getByRole("checkbox", { name: /^Nearby places/ });
      if (!(nearby as HTMLInputElement).checked && nearby.getAttribute("aria-checked") !== "true") await user.click(nearby);
      return within(dialog).getByRole("checkbox", { name: "Food and supplies" });
    }

    it("for a country holding food only for a part: not held, ticked, and says for which part", async () => {
      const food = await kindsFor([part("ohio", "Ohio", "us/ohio", [["food", 5]])], "country");
      expect(food).toBeChecked();
      expect(food).toHaveAccessibleDescription(/Held for Ohio$/);
    });

    it("for a country holding food only for a drawn area: not held and ticked", async () => {
      const food = await kindsFor([area], "country");
      expect(food).toBeChecked();
      expect(food).not.toHaveAccessibleDescription(/Held/);
    });

    it("for a country holding it whole: held, and not ticked", async () => {
      const food = await kindsFor([whole], "country");
      expect(food).not.toBeChecked();
      expect(food).toHaveAccessibleDescription(/Held$/);
    });

    it("for a part: held where the country or the part holds it, never for another part's or a drawn area's", async () => {
      expect(await kindsFor([whole], "ohio")).toHaveAccessibleDescription(/Held$/);
    });

    it("for a part held by its own set", async () => {
      const food = await kindsFor([part("ohio", "Ohio", "us/ohio", [["food", 5]])], "ohio");
      expect(food).not.toBeChecked();
      expect(food).toHaveAccessibleDescription(/Held$/);
    });

    it("for a part when only another part holds it", async () => {
      const food = await kindsFor([part("kentucky", "Kentucky", "us/kentucky", [["food", 5]])], "ohio");
      expect(food).toBeChecked();
      expect(food).not.toHaveAccessibleDescription(/Held/);
    });

    it("for a part when only a drawn area holds it", async () => {
      const food = await kindsFor([area], "ohio");
      expect(food).toBeChecked();
      expect(food).not.toHaveAccessibleDescription(/Held/);
    });
  });
});

describe("Keep a map for a place already held", () => {
  const franceMap = {
    id: "fr",
    regionId: "country-fr",
    name: "France",
    tileType: "vector",
    bounds: [-5, 41, 10, 51],
    minZoom: 0,
    maxZoom: 15,
    sizeBytes: 3_000_000_000,
    sourceBuild: null,
    installedAt: 1,
    locationId: "loc1",
    locationName: "Internal storage",
    available: true,
    status: "installed",
  };
  const overview = { regions: [franceMap], places: [], counts: { markers: 0, tracks: 0, places: 0 } };

  it("arrives with nothing ticked when the map and the routes are held, each saying what is held and where to change it", async () => {
    // The finding: with Map and Routes both held, the fallback ticked Routes, so Download rebuilt routes held already.
    serve(
      mapData({
        countries: [
          country("FR", "France", {
            map: [item({ key: "fr", collectionId: "fr", title: "France" })],
            roads: [
              item({ key: "road-network:n1", kind: "roads", title: "France", collectionId: null, networkId: "n1", regionId: "france" }),
            ],
          }),
        ],
      }),
      { "GET /api/maps/overview": overview },
    );
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=FR");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for France?" });
    const map = within(dialog).getByRole("checkbox", { name: /^Map/ });
    const routes = within(dialog).getByRole("checkbox", { name: /^Routes/ });
    expect(map).not.toBeChecked();
    expect(routes).not.toBeChecked();
    // A copy would add nothing: not offered, and the place to change it is named.
    expect(map).toBeDisabled();
    expect(routes).toBeDisabled();
    expect(map).toHaveAccessibleDescription(/Held already at Everything, 3\.00 GB, on Internal storage\..*Change detail…/);
    expect(map).toHaveAccessibleDescription(/Held$/);
    expect(routes).toHaveAccessibleDescription(
      /Held already, roads from 17 Nov 2026\. To bring them up to date, use Update in France's menu/,
    );
    expect(within(dialog).getByRole("checkbox", { name: /^Nearby places/ })).not.toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Check size" })).toBeDisabled();
    expect(within(dialog).getByText("Choose what to add.")).toBeInTheDocument();
  });

  it("does not take the world's map for France's own: Map stays to be added, at more detail than the world's shows", async () => {
    // The finding, on the owner's device: France, which was not held, was said to be "held already at Roads and towns"
    // with a row to open that it does not have, because the map of the whole world covers it.
    const worldMap = {
      ...franceMap,
      id: "world",
      regionId: "world",
      name: "World",
      bounds: [-180, -85, 180, 85],
      maxZoom: 10,
      sizeBytes: 3_810_000_000,
    };
    serve(mapData(), { "GET /api/maps/overview": { ...overview, regions: [worldMap] } });
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=FR");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for France?" });
    const map = within(dialog).getByRole("checkbox", { name: /^Map/ });
    expect(map).toBeEnabled();
    expect(map).toBeChecked();
    expect(map).toHaveAccessibleDescription(
      /“World”, a map you hold, already shows France at Roads and towns\. Tick Map to add France at more detail\./,
    );
    expect(map).not.toHaveAccessibleDescription(/Change detail|Held$/);
    // The detail the world's map shows already is not offered again.
    await userEvent.click(within(dialog).getByText("More choices"));
    const detail = within(dialog).getByRole("radiogroup", { name: "Detail" });
    expect(within(detail).queryByRole("radio", { name: "Roads and towns" })).not.toBeInTheDocument();
    expect(within(detail).getAllByRole("radio").length).toBeGreaterThan(0);
    expect(
      within(detail)
        .getAllByRole("radio")
        .some((radio) => (radio as HTMLInputElement).checked || radio.getAttribute("aria-checked") === "true"),
    ).toBe(true);
  });

  it("ticks Routes, not Map, where only the map is held", async () => {
    serve(mapData({ countries: [country("FR", "France", { map: [item({ key: "fr", collectionId: "fr", title: "France" })] })] }), {
      "GET /api/maps/overview": overview,
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=FR");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for France?" });
    expect(within(dialog).getByRole("checkbox", { name: /^Map/ })).not.toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: /^Routes/ })).toBeChecked();
  });

  it("hides More choices when there is nothing in it, and says where routes and nearby places from the source file are kept", async () => {
    const user = userEvent.setup();
    serve(mapData({ countries: [country("FR", "France", { map: [item({ key: "fr", collectionId: "fr", title: "France" })] })] }), {
      "GET /api/maps/overview": overview,
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=FR");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for France?" });
    // Only Routes ticked: no control that would open to nothing.
    expect(within(dialog).queryByText("More choices")).not.toBeInTheDocument();
    expect(
      within(dialog).getByText(/^Routes and street names are kept in Outpost's own data, in its database on the server's own disk/),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Move… in a row's menu moves files \(maps, hills and heights, a kept source file\), not these\./),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("checkbox", { name: /^Nearby places/ }));
    expect(
      within(dialog).getByText(/^Routes, nearby places read from the source file and street names are kept in Outpost's own data/),
    ).toBeInTheDocument();
  });

  it("still offers the whole world while any of its sets is not held, naming those not held", async () => {
    const user = userEvent.setup();
    const held = (id: string, provider: string) => ({
      id,
      count: 10,
      countries: [],
      providers: [{ id: provider, name: provider, count: 10 }],
      kinds: [],
      provenance: [],
    });
    serve(
      mapData({
        world: [
          item({ key: "world", collectionId: "world", title: "World" }),
          item({ key: "ne", kind: "places", title: "Country boundaries", packId: "ne", provider: "natural-earth", layers: ["boundaries"] }),
        ],
      }),
      {
        "GET /api/reference/layers": {
          layers: [
            held("boundaries", "natural-earth"),
            held("regions", "natural-earth"),
            held("towns", "natural-earth"),
            held("airports", "ourairports"),
          ],
          population: [],
          credits: [],
        },
      },
    );
    renderScreen(<MapDataPage />, "/maps/data?add=1");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    const world = await within(dialog).findByRole("button", { name: /The whole world/ });
    expect(world).toHaveTextContent("Some of it is held. Not held yet: nuclear power stations and research reactors");
    await user.click(world);
    await within(dialog).findByRole("heading", { name: "What for The whole world?" });
    await user.click(within(dialog).getByRole("checkbox", { name: /^Nearby places/ }));
    // The usual kinds are held: what is not held is ticked instead.
    expect(within(dialog).getByRole("checkbox", { name: "Nuclear power stations and research reactors" })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "Country boundaries" })).not.toBeChecked();
  });
});

describe("Keep a map", () => {
  it("finds a town offline and offers its part or all of its country", async () => {
    const user = userEvent.setup();
    const server = serve(mapData());
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click((await screen.findAllByRole("button", { name: /Keep a map/ }))[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    expect(within(dialog).getByRole("heading", { name: "Where?" })).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Country, region or town"), "Chamonix");
    expect(await within(dialog).findByText(/is in France: Rhône-Alpes \(smaller\) or all of France\./)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Rhône-Alpes" }));
    expect(await within(dialog).findByRole("heading", { name: "What for Rhône-Alpes?" })).toBeInTheDocument();
    expect(within(dialog).getByText("Part of France")).toBeInTheDocument();
    // Found here: nothing was asked of anyone else.
    expect(server.calls.filter((call) => call.startsWith("POST"))).toEqual([]);
  });

  it("finds a part of a country once Geofabrik's list is read from the Where step, on a press", async () => {
    const user = userEvent.setup();
    let listed = false;
    const server = serve(mapData({ regionsListed: false }), {
      "GET /api/maps/data/where": ({ url }: { url: URL }) =>
        /^rh/i.test(url.searchParams.get("q") ?? "") && listed
          ? {
              results: [
                {
                  ...FRANCE,
                  type: "part",
                  name: "Rhône-Alpes",
                  regionId: "france",
                  part: { regionId: "rhone-alpes", name: "Rhône-Alpes" },
                },
              ],
              regionsListed: true,
            }
          : { results: [], regionsListed: listed },
      "POST /api/reference/regions": () => {
        listed = true;
        return { held: true, readAt: 1, source: "https://download.geofabrik.de/index-v1-nogeom.json", regions: [], suggested: [] };
      },
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await user.type(within(dialog).getByRole("searchbox", { name: "Country, region or town" }), "Rhône");
    expect(await within(dialog).findByText(/Nothing is called that/)).toBeInTheDocument();
    // Nothing is asked of Geofabrik until the press.
    expect(server.calls.filter((call) => call.startsWith("POST"))).toEqual([]);
    expect(within(dialog).getByText(/A part of a country .* is found once Geofabrik's list of its files is read/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Read the list of parts" }));
    expect(await within(dialog).findByRole("button", { name: /Rhône-Alpes/ })).toBeInTheDocument();
    expect(server.calls.filter((call) => call.startsWith("POST"))).toEqual(["POST /api/reference/regions"]);
    expect(within(dialog).queryByRole("button", { name: "Read the list of parts" })).not.toBeInTheDocument();
  });

  it("says as an alert when Geofabrik's list of parts could not be read", async () => {
    const user = userEvent.setup();
    serve(mapData({ regionsListed: false }), {
      "GET /api/maps/data/where": { results: [], regionsListed: false },
      "POST /api/reference/regions": { status: 502, error: { code: "upstream", message: "download.geofabrik.de could not be reached." } },
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await user.type(within(dialog).getByRole("searchbox", { name: "Country, region or town" }), "Rhône");
    await user.click(await within(dialog).findByRole("button", { name: "Read the list of parts" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("download.geofabrik.de could not be reached.");
  });

  it("builds routes from the person's own .osm.pbf already in storage, downloading nothing and leaving the file", async () => {
    const user = userEvent.setup();
    const server = serve(mapData(), { "POST /api/roads/networks": { downloadId: null, jobId: "j1" } });
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click((await screen.findAllByRole("button", { name: /Keep a map/ }))[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await user.click(within(dialog).getByRole("button", { name: /Routes from your own file/ }));
    expect(await within(dialog).findByRole("heading", { name: "Routes from your own file" })).toBeInTheDocument();
    expect(within(dialog).getByText(/Nothing is downloaded\. Your file stays where it is, untouched/)).toBeInTheDocument();
    // Not a source file: said, and nothing sent.
    await user.type(within(dialog).getByLabelText(/Path in that location/), "maps/notes.txt");
    await user.click(within(dialog).getByRole("button", { name: "Build routes" }));
    expect(within(dialog).getByText("Give an OpenStreetMap source file, ending .osm.pbf.")).toBeInTheDocument();
    expect(posted("/api/roads/networks")).toEqual([]);
    await user.clear(within(dialog).getByLabelText(/Path in that location/));
    await user.type(within(dialog).getByLabelText(/Path in that location/), "maps/kent-latest.osm.pbf");
    expect(within(dialog).getByLabelText(/^Name/)).toHaveAttribute("placeholder", "Kent");
    await user.type(within(dialog).getByLabelText(/^Country/), "gb");
    await user.click(within(dialog).getByRole("button", { name: "Build routes" }));
    await waitFor(() =>
      expect(posted("/api/roads/networks")).toEqual([
        { locationId: "loc1", relPath: "maps/kent-latest.osm.pbf", name: "Kent", country: "GB" },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Keep a map" })).toBeNull());
    expect(server.calls.filter((call) => call.startsWith("POST"))).toEqual(["POST /api/roads/networks"]);
  });

  it("starts the own-file form at a storage location that is connected", async () => {
    const user = userEvent.setup();
    serve(mapData(), {
      "POST /api/roads/networks": { downloadId: null, jobId: "j1" },
      "GET /api/storage/locations": {
        roots: ["/srv"],
        locations: [
          location({ status: "missing" }),
          location({ id: "nas", name: "NAS", kind: "network", isDefault: false, freeBytes: 1_030_000_000_000 }),
        ],
      },
    });
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click((await screen.findAllByRole("button", { name: /Keep a map/ }))[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await user.click(within(dialog).getByRole("button", { name: /Routes from your own file/ }));
    await user.type(await within(dialog).findByLabelText(/Path in that location/), "kent.osm.pbf");
    await user.click(within(dialog).getByRole("button", { name: "Build routes" }));
    await waitFor(() => expect(posted("/api/roads/networks")).toMatchObject([{ locationId: "nas" }]));
  });

  it("arrives with several countries from a route, Routes ticked, reads the list of regions on Check size, and adds each", async () => {
    const user = userEvent.setup();
    const server = serve(mapData());
    renderScreen(<MapDataPage />, "/maps/data?add=1&countries=FR,CH");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    expect(await within(dialog).findByRole("heading", { name: "What for France and Switzerland?" })).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: /Routes/ })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: /^Map/ })).not.toBeChecked();
    expect(within(dialog).getByText(/Asks the map sources how large it is\. Nothing is downloaded yet\./)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Check size" }));
    await within(dialog).findByRole("button", { name: /^Download · / });
    expect(server.calls.filter((call) => call.startsWith("POST"))).toEqual(["POST /api/reference/regions", "POST /api/reference/estimate"]);
    // Asked the first time Routes are added: keep the source file, or delete it once read.
    await user.click(within(dialog).getByRole("radio", { name: /Delete it after reading/ }));
    await user.click(within(dialog).getByRole("button", { name: /^Download · 5\.40 GB$/ }));
    await waitFor(() => expect(posted("/api/maps/data/add")).toHaveLength(2));
    expect(posted("/api/maps/data/add")).toEqual([
      { regionId: "france", kinds: ["roads", "street-names"], keep: false, remember: true },
      { regionId: "switzerland", kinds: ["roads", "street-names"], keep: false, remember: true },
    ]);
  });

  it("adds walking and cycling as a tick, keeping the source file, saying what the build takes and where it works", async () => {
    const user = userEvent.setup();
    serve(mapData({ streetsInstalled: true, countryFileChoice: { keep: false, locationId: null } }), {
      "GET /api/reference/regions": {
        held: true,
        readAt: 1,
        source: "x",
        regions: [{ id: "france", name: "France", country: "FR", parent: null, depth: 0 }],
        suggested: [],
      },
      "POST /api/streets/tiles/estimate": {
        regions: [{ regionId: "france", name: "France", country: "FR", dataDate: null }],
        inputBytes: 4_900_000_000,
        joined: false,
        minutes: 130,
        memoryBytes: 5e9,
        writtenBytes: 110e9,
        freeSpaceBytes: 14.7e9,
        resultBytes: 6e9,
        measured: false,
        warnings: [
          "This takes about 2 hours on a Raspberry Pi 5.",
          "It writes about 110 GB to the disk it works on.",
          "Hills are not in this build: no hills and heights are installed for this area, so routes are chosen as if the ground were flat. Add hills and heights for the place first, then build, to have them.",
        ],
        hills: {
          included: false,
          terrain: [],
          squares: 0,
          bytes: 0,
          minutes: 0,
          line: "Hills are not in this build: no hills and heights are installed for this area, so routes are chosen as if the ground were flat. Add hills and heights for the place first, then build, to have them.",
        },
      },
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=FR&kinds=streets");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for France?" });
    const walk = within(dialog).getByRole("checkbox", { name: /Walking and cycling/ });
    expect(walk).toBeChecked();
    expect(within(dialog).getByText(/Needs France's source file: downloaded and kept first/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Check size" }));
    await within(dialog).findByRole("button", { name: /^Download · / });
    // The build's own figures, inside the flow: the time on a Raspberry Pi and the writes to the disk.
    expect(await within(dialog).findByText("It writes about 110 GB to the disk it works on.")).toBeInTheDocument();
    // Whether hills will be in the build, said where it is started, once.
    expect(
      within(within(dialog).getByRole("region", { name: "What building it takes" })).getAllByText(/^Hills are not in this build: /),
    ).toHaveLength(1);
    expect(posted("/api/streets/tiles/estimate")).toEqual([
      { regions: [], coming: [{ regionId: "france", name: "France", country: "FR", bytes: 4_900_000_000 }] },
    ]);
    expect(within(dialog).queryByRole("radio", { name: /Delete it after reading/ })).not.toBeInTheDocument();
    // Said on the main view, and the same as the tick says: kept, because it is built from it.
    expect(within(dialog).getByRole("region", { name: "The source file" })).toHaveTextContent(
      /^Source file \(\d\.\d+ GB\): kept on .+\. Walking and cycling is built from it, so it is kept\./,
    );
    expect(within(dialog).queryByText(/keep working without it/)).not.toBeInTheDocument();
    // The NAS is not offered to work on (a build cannot work on a network share), and one line says why.
    expect(within(dialog).queryByRole("radiogroup", { name: "Where it works" })).not.toBeInTheDocument();
    expect(within(dialog).getByText(/^It works on this device's own disk\. A build cannot work on a network share: /)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /^Download · / }));
    await waitFor(() =>
      expect(posted("/api/maps/data/add")).toEqual([
        { regionId: "france", kinds: ["extract"], keep: true, streets: {}, locationId: expect.any(String) },
      ]),
    );
  });

  it.each([
    ["building", "Another build is under way", "are being built now"],
    ["waiting", "Another build is waiting", "are waiting to be built"],
  ] as const)("says before the press when walking and cycling must wait for a build %s", async (state, title, words) => {
    serve(mapData({ streetsInstalled: true, countryFileChoice: { keep: true, locationId: null } }), {
      "GET /api/streets/status": {
        state: "building",
        installed: true,
        message: null,
        tileset: null,
        build: {
          jobId: "j1",
          name: "Kent",
          state,
          stage: null,
          stageLabel: null,
          step: null,
          message: null,
          startedAt: 1,
          expectedMs: null,
        },
      },
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=FR&kinds=streets");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for France?" });
    expect(await within(dialog).findByText(title)).toBeInTheDocument();
    expect(within(dialog).getByText(new RegExp(`Walking and cycling for Kent ${words}.*can be cancelled there`))).toBeInTheDocument();
  });

  it("says on a place's walking and cycling whether hills are in the build, and not while it is building", async () => {
    const user = userEvent.setup();
    const note =
      "Hills are not in this build: walks and rides are chosen as if the ground were flat. Hills and heights are installed now: build walking and cycling again to have them.";
    const built = item({
      key: "streets:current",
      kind: "streets",
      title: "Streets for routes: Kent",
      collectionId: null,
      note,
    });
    const building = item({
      key: "task:j9:streets",
      kind: "streets",
      title: "Streets for routes: Kent",
      state: "processing",
      collectionId: null,
      sizeBytes: null,
      taskId: "j9",
      note: "Never shown while it builds.",
      progress: { current: 0, total: 5, unit: null, message: "Making heights from the terrain: 12 of 80 squares", step: { at: 1, of: 5 } },
    });
    serve(
      mapData({
        streetsInstalled: true,
        countries: [
          country("GB", "United Kingdom", { map: [item()], streets: [built] }),
          country("FR", "France", { map: [item({ key: "f" })], streets: [building] }),
        ],
      }),
      { "GET /api/jobs": { jobs: [] } },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: "United Kingdom" }));
    expect(await screen.findByText(note)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "France" }));
    // The step of the build that makes the heights is said as the server says it.
    expect(await screen.findByText(/Making heights from the terrain: 12 of 80 squares/)).toBeInTheDocument();
    expect(screen.queryByText("Never shown while it builds.")).not.toBeInTheDocument();
  });

  it("cancels a walking and cycling build waiting from its row, and tries again or dismisses one that failed", async () => {
    const user = userEvent.setup();
    const waiting = item({
      key: "task:j2:streets",
      kind: "streets",
      title: "Streets for routes: East Sussex",
      state: "waiting",
      collectionId: null,
      sizeBytes: null,
      taskId: "j2",
      progress: {
        current: 0,
        total: null,
        unit: null,
        message: "Starts once the walking and cycling build under way (Kent) has finished.",
        step: null,
      },
    });
    const failed = item({
      key: "task:j3:streets",
      kind: "streets",
      title: "Streets for routes: Kent",
      state: "failed",
      collectionId: null,
      sizeBytes: null,
      taskId: "j3",
      reason: "Kent's source file is no longer kept on a connected storage location.",
    });
    serve(
      mapData({
        streetsInstalled: true,
        countries: [
          country("GB", "United Kingdom", { map: [item()], streets: [waiting] }),
          country("FR", "France", { map: [item({ key: "f" })], streets: [failed] }),
        ],
      }),
      {
        "GET /api/jobs": { jobs: [{ id: "j2", state: "queued", progress: { current: 0, total: null, message: null } }] },
        "POST /api/jobs/j2/cancel": { job: {} },
        "POST /api/jobs/j3/resume": { job: {} },
        "POST /api/streets/builds/j3/dismiss": { ok: true },
      },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: "United Kingdom" }));
    expect(await screen.findByText("Starts once the walking and cycling build under way (Kent) has finished.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel walking and cycling for East Sussex" }));
    await waitFor(() => expect(postedTimes("/api/jobs/j2/cancel")).toBe(1));
    await user.click(screen.getByRole("button", { name: "France" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(postedTimes("/api/jobs/j3/resume")).toBe(1));
    await user.click(screen.getByRole("button", { name: "Dismiss: walking and cycling for Kent" }));
    await waitFor(() => expect(postedTimes("/api/streets/builds/j3/dismiss")).toBe(1));
  });

  it("says as an alert when trying a failed walking and cycling build again could not be started", async () => {
    const user = userEvent.setup();
    const failed = item({
      key: "task:j3:streets",
      kind: "streets",
      title: "Streets for routes: Kent",
      state: "failed",
      collectionId: null,
      sizeBytes: null,
      taskId: "j3",
      reason: "Kent's source file is no longer kept on a connected storage location.",
    });
    serve(mapData({ streetsInstalled: true, countries: [country("FR", "France", { map: [item({ key: "f" })], streets: [failed] })] }), {
      "POST /api/jobs/j3/resume": { status: 409, error: { code: "conflict", message: "That task has already finished." } },
    });
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: "France" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That task has already finished.");
  });

  it("says the remembered source-file choice in one line on the main view, with Change, and in the total", async () => {
    const user = userEvent.setup();
    serve(mapData({ countryFileChoice: { keep: true, locationId: "nas" } }), {
      "GET /api/reference/regions": {
        held: true,
        readAt: 1,
        source: "x",
        regions: [{ id: "france", name: "France", country: "FR", parent: null, depth: 0 }],
        suggested: [],
      },
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=FR&kinds=roads");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for France?" });
    // Not folded into More choices, and nothing silently applied: the choice is said, with Change beside it.
    const line = within(dialog).getByRole("region", { name: "The source file" });
    expect(line).toHaveTextContent(
      /^Source file: kept on NAS\. Needed to add walking and cycling or update without downloading again · Change/,
    );
    await user.click(within(dialog).getByRole("button", { name: "Check size" }));
    await within(dialog).findByRole("button", { name: /^Download · / });
    const total = () =>
      within(dialog)
        .getByText(/ to download$/)
        .closest("p");
    expect(total()).toHaveTextContent(/to download, the source file \(\d\.\d+ GB\) kept on NAS\./);
    // Change opens both choices, each with its reason.
    await user.click(within(line).getByRole("button", { name: /Change/ }));
    expect(within(dialog).getByRole("radio", { name: /Keep it on NAS/ })).toBeChecked();
    await user.click(within(dialog).getByRole("radio", { name: /Delete it after reading.*Routes and nearby places keep working/ }));
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(within(dialog).getByRole("region", { name: "The source file" })).toHaveTextContent(
      /^Source file \(\d\.\d+ GB\): deleted after reading\. Routes and nearby places keep working · Change/,
    );
    expect(total()).toHaveTextContent(/the source file \(\d\.\d+ GB\) deleted once read\./);
    await user.click(within(dialog).getByRole("button", { name: /^Download · / }));
    await waitFor(() =>
      expect(posted("/api/maps/data/add")).toEqual([{ regionId: "france", kinds: ["roads", "street-names"], keep: false, remember: true }]),
    );
  });

  it("asks which kinds of nearby places, reads those ticked from the source file, and makes the whole row the target", async () => {
    const user = userEvent.setup();
    serve(mapData({ countryFileChoice: { keep: false, locationId: null } }), {
      "GET /api/reference/regions": {
        held: true,
        readAt: 1,
        source: "x",
        regions: [{ id: "france", name: "France", country: "FR", parent: null, depth: 0 }],
        suggested: [],
      },
    });
    // From the Layers tab: "Add shelters for France".
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=FR&kinds=places&layers=shelters");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for France?" });
    expect(within(dialog).getByRole("checkbox", { name: /^Nearby places/ })).toBeChecked();
    const fromFile = within(dialog).getByRole("list", { name: "Kinds from OpenStreetMap, read from the source file" });
    expect(within(fromFile).getByRole("checkbox", { name: "Shelters and assembly points" })).toBeChecked();
    expect(within(fromFile).getByRole("checkbox", { name: "Hospitals" })).not.toBeChecked();
    // A press anywhere on the row ticks it: the label covers the row.
    await user.click(within(fromFile).getByText("Hospitals"));
    expect(within(fromFile).getByRole("checkbox", { name: "Hospitals" })).toBeChecked();
    expect(within(fromFile).getByText("Hospitals").closest("label")).toHaveClass("before:absolute", "before:inset-0");
    // No separate dialog and no other source's question for what the source file holds.
    expect(within(dialog).queryByText(/Nearby places from other sources/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Check size" }));
    const download = await within(dialog).findByRole("button", { name: /^Download · / });
    // Each kind ticked says what its places take, from the source file's size (5.4 GB here); one left unticked says nothing.
    expect(within(fromFile).getByRole("checkbox", { name: "Hospitals" })).toHaveAccessibleDescription(/up to 126 MB/);
    expect(within(fromFile).getByRole("checkbox", { name: "Food and supplies" })).not.toHaveAccessibleDescription(/up to/);
    expect(within(dialog).getByText(/Nothing more is downloaded for these: each size is the most its places take/)).toBeInTheDocument();
    await user.click(download);
    await waitFor(() =>
      expect(posted("/api/maps/data/add")).toEqual([
        { regionId: "france", kinds: ["places"], keep: false, layers: ["hospitals", "shelters"] },
      ]),
    );
  });

  it("adds World basics' borders from their own source, the size shown first, and asks before telling a source Outpost's name", async () => {
    const user = userEvent.setup();
    const estimate = (provider: string, layers: string[], bytes: number) => ({
      estimateId: `e-${provider}`,
      provider,
      items: [
        {
          key: provider,
          title: provider,
          layers,
          bytes,
          exact: true,
          basis: "",
          records: null,
          host: `${provider}.example.org`,
          replaces: null,
        },
      ],
      totalBytes: bytes,
      databaseBytes: bytes,
      notes: [],
    });
    serve(mapData(), {
      "GET /api/reference/catalogue": {
        providers: [{ id: "wikidata", name: "Wikidata", clientName: "Outpost/0.1 (+https://example.org/outpost)", scopes: ["world"] }],
        linked: [],
        countries: [],
      },
      "POST /api/reference/estimate": ({ url: _url }: { url: URL }) => {
        const body = posted("/api/reference/estimate").at(-1) as { provider: string; layers: string[] };
        return estimate(body.provider, body.layers ?? [], body.provider === "wikidata" ? 40_000 : 2_000_000);
      },
      "POST /api/reference/downloads": { downloads: [] },
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&world=1&kinds=places&layers=boundaries");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for The whole world?" });
    expect(within(dialog).getByRole("checkbox", { name: "Country boundaries" })).toBeChecked();
    expect(within(dialog).getByText("From Natural Earth, public domain")).toBeInTheDocument();
    // Wikidata asks to be told what is asking: nothing is asked of it until that is ticked.
    await user.click(within(dialog).getByRole("checkbox", { name: "Nuclear power stations and research reactors" }));
    expect(within(dialog).getByRole("button", { name: "Check size" })).toBeDisabled();
    expect(within(dialog).getByText(/Tick to send Outpost's name to Wikidata, or leave its kinds out\./)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("checkbox", { name: /Send Outpost's name to Wikidata/ }));
    await user.click(within(dialog).getByRole("button", { name: "Check size" }));
    const download = await within(dialog).findByRole("button", { name: /^Download · 2\.04 MB$/ });
    expect(posted("/api/reference/estimate")).toEqual([
      { provider: "natural-earth", scope: {}, layers: ["boundaries"] },
      { provider: "wikidata", scope: {}, layers: ["nuclear"], clientNameAgreed: true },
    ]);
    // Each kind's own size, once asked.
    expect(within(dialog).getByRole("checkbox", { name: "Country boundaries" }).closest("li")).toHaveTextContent("2.00 MB");
    await user.click(download);
    await waitFor(() =>
      expect(posted("/api/reference/downloads")).toEqual([
        { estimateId: "e-natural-earth", keys: ["natural-earth"], locationId: expect.any(String) },
        { estimateId: "e-wikidata", keys: ["wikidata"], locationId: expect.any(String) },
      ]),
    );
    expect(posted("/api/maps/data/add")).toEqual([]);
  });

  it("adds satellite pictures of an area as a tick, then chooses the day of the picture in the same dialog", async () => {
    const user = userEvent.setup();
    serve(mapData(), {
      "GET /api/maps/imagery": { sets: [], world: [], sources: [], limits: { noticeKm2: 400, warnKm2: 2500, maxKm2: 10000 } },
      "POST /api/maps/imagery/scenes": {
        bbox: [6.8, 45.9, 7.0, 46.0],
        areaKm2: 170,
        from: "2025-11-23",
        to: "2026-11-23",
        searchedAt: 1,
        notes: [],
        options: [
          {
            key: "A",
            source: "sentinel-2",
            resolutionMeters: 10,
            date: "2026-07-12",
            dateText: "12 July 2026",
            platform: "sentinel-2b",
            sceneIds: ["A"],
            sceneCloudPercent: 0.4,
            coveragePercent: 100,
          },
        ],
      },
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&bbox=6.8,45.9,7.0,46.0&name=Chamonix%20valley");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for Chamonix valley?" });
    await user.click(within(dialog).getByRole("checkbox", { name: /^Map/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: /Satellite pictures/ }));
    expect(within(dialog).getByText(/Free, from Sentinel-2 \(10 m\) or a government's aerial photographs/)).toBeInTheDocument();
    expect(posted("/api/maps/imagery/scenes")).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Choose the picture" }));
    expect(await within(dialog).findByRole("heading", { name: "Satellite pictures of Chamonix valley" })).toBeInTheDocument();
    expect(await within(dialog).findByRole("radio", { name: /12 July 2026/ })).toBeInTheDocument();
    expect(within(dialog).getByText(/cloud over the scene 0\.4%/)).toBeInTheDocument();
    expect(posted("/api/maps/imagery/scenes")).toEqual([{ bbox: [6.8, 45.9, 7, 46] }]);
  });

  it("leaves Map unticked for an area a held map already covers, so its satellite pictures are one tick away", async () => {
    const region = (over: Record<string, unknown>) => ({
      id: "fr",
      regionId: null,
      name: "France",
      tileType: "vector",
      bounds: [-5, 41, 10, 51],
      minZoom: 0,
      maxZoom: 15,
      sizeBytes: 1,
      sourceBuild: null,
      installedAt: 1,
      locationId: "loc1",
      locationName: "Internal storage",
      available: true,
      status: "installed",
      ...over,
    });
    serve(mapData(), { "GET /api/maps/overview": { regions: [region({})], places: [], counts: { markers: 0, tracks: 0, places: 0 } } });
    renderScreen(<MapDataPage />, "/maps/data?add=1&bbox=6.8,45.9,7.0,46.0&name=Chamonix%20valley");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for Chamonix valley?" });
    expect(within(dialog).getByRole("checkbox", { name: /^Map/ })).not.toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: /^Map/ })).toHaveAccessibleDescription(/A map you hold already covers this view\./);
    expect(within(dialog).getByRole("checkbox", { name: /Satellite pictures/ })).not.toBeChecked();
  });

  it("ticks Map for an area whose covering map is on a drive not connected now", async () => {
    serve(mapData(), {
      "GET /api/maps/overview": {
        regions: [{ id: "fr", tileType: "vector", bounds: [-5, 41, 10, 51], maxZoom: 15, status: "installed", available: false }],
        places: [],
        counts: { markers: 0, tracks: 0, places: 0 },
      },
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&bbox=6.8,45.9,7.0,46.0&name=Chamonix%20valley");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for Chamonix valley?" });
    expect(within(dialog).getByRole("checkbox", { name: /^Map/ })).toBeChecked();
    expect(within(dialog).queryByText(/A map you hold already covers this view/)).not.toBeInTheDocument();
  });

  it("ticks Map for an area no held map covers in detail", async () => {
    serve(mapData(), {
      "GET /api/maps/overview": {
        regions: [{ id: "w", tileType: "vector", bounds: [-180, -85, 180, 85], maxZoom: 6, status: "installed", available: true }],
        places: [],
        counts: { markers: 0, tracks: 0, places: 0 },
      },
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&bbox=6.8,45.9,7.0,46.0&name=Chamonix%20valley");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for Chamonix valley?" });
    expect(within(dialog).getByRole("checkbox", { name: /^Map/ })).toBeChecked();
  });

  it("offers a country in parts, all ticked, and reads only the parts left ticked", async () => {
    const user = userEvent.setup();
    serve(mapData({ countryFileChoice: { keep: false, locationId: null } }), {
      "GET /api/reference/regions": {
        held: true,
        readAt: 1,
        source: "x",
        regions: [
          { id: "germany", name: "Germany", country: "DE", parent: null, depth: 0 },
          { id: "bayern", name: "Bayern", country: "DE", parent: "germany", depth: 1 },
          { id: "berlin", name: "Berlin", country: "DE", parent: "germany", depth: 1 },
        ],
        suggested: [],
      },
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=DE&kinds=roads");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for Germany?" });
    expect(within(dialog).getByText(/Germany comes in 2 parts\. All are ticked\./)).toBeInTheDocument();
    await user.click(within(dialog).getByText("Choose parts"));
    await user.click(within(dialog).getByRole("checkbox", { name: "Berlin" }));
    expect(within(dialog).getByText(/1 of them are ticked\./)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Check size" }));
    await user.click(await within(dialog).findByRole("button", { name: /^Download · / }));
    await waitFor(() =>
      expect(posted("/api/maps/data/add")).toEqual([{ regionId: "bayern", kinds: ["roads", "street-names"], keep: false }]),
    );
  });

  it("fetches a country's parts when Geofabrik sends its whole file from a mirror, and says so where the button is", async () => {
    const user = userEvent.setup();
    let asked = 0;
    const scrolled = vi.fn();
    serve(mapData({ countryFileChoice: { keep: false, locationId: null } }), {
      "GET /api/reference/regions": {
        held: true,
        readAt: 1,
        source: "x",
        regions: [
          { id: "germany", name: "Germany", country: "DE", parent: null, depth: 0 },
          { id: "bayern", name: "Bayern", country: "DE", parent: "germany", depth: 1 },
          { id: "berlin", name: "Berlin", country: "DE", parent: "germany", depth: 1 },
        ],
        suggested: [],
      },
      "POST /api/reference/estimate": () =>
        ++asked === 1
          ? {
              status: 400,
              error: {
                code: "bad_request",
                message:
                  "Geofabrik sends Germany's file from another server (a mirror), which Outpost does not download from. Choose its parts instead: each is its own, smaller file.",
              },
            }
          : {
              estimateId: "e",
              provider: "osm-extract",
              items: ["bayern", "berlin"].map((key) => ({
                key,
                title: key,
                layers: [],
                bytes: 800_000_000,
                exact: true,
                basis: "",
                records: null,
                host: "download.geofabrik.de",
                replaces: null,
              })),
            },
    });
    Element.prototype.scrollIntoView = scrolled;
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=DE&kinds=roads");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for Germany?" });
    await user.click(within(dialog).getByRole("button", { name: "Check size" }));
    expect(await within(dialog).findByRole("button", { name: /^Download · 1\.60 GB/ })).toBeInTheDocument();
    expect(within(dialog).getByText(/each part is fetched as its own file instead/)).toBeInTheDocument();
    expect(asked).toBe(2);
    expect(scrolled).toHaveBeenCalled();
  });

  it("shows why Check size failed and brings it into view", async () => {
    const user = userEvent.setup();
    const scrolled = vi.fn();
    serve(mapData({ countryFileChoice: { keep: false, locationId: null } }), {
      "GET /api/reference/regions": {
        held: true,
        readAt: 1,
        source: "x",
        regions: [{ id: "germany", name: "Germany", country: "DE", parent: null, depth: 0 }],
        suggested: [],
      },
      "POST /api/reference/estimate": { status: 502, error: { code: "upstream", message: "Outpost could not reach the map source." } },
    });
    Element.prototype.scrollIntoView = scrolled;
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=DE&kinds=roads");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for Germany?" });
    await user.click(within(dialog).getByRole("button", { name: "Check size" }));
    expect(await within(dialog).findByText("Could not check the size")).toBeInTheDocument();
    expect(within(dialog).getByText("Outpost could not reach the map source.")).toBeInTheDocument();
    await waitFor(() => expect(scrolled).toHaveBeenCalled());
  });

  const germanyHeld = {
    "GET /api/reference/regions": {
      held: true,
      readAt: 1,
      source: "x",
      regions: [{ id: "germany", name: "Germany", country: "DE", parent: null, depth: 0 }],
      suggested: [],
    },
  };
  const sized = (bytes: number) => ({
    estimateId: "e",
    provider: "osm-extract",
    items: [
      { key: "a", title: "a", layers: [], bytes, exact: true, basis: "", records: null, host: "download.geofabrik.de", replaces: null },
    ],
    totalBytes: bytes,
    databaseBytes: 0,
    notes: [],
  });

  it("says at Check size that there is no room for the source file, with the figures, and holds Download back", async () => {
    const user = userEvent.setup();
    serve(mapData({ countryFileChoice: { keep: false, locationId: null } }), {
      ...germanyHeld,
      "POST /api/reference/estimate": sized(4_000_000_000_000_000),
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=DE&kinds=roads");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for Germany?" });
    await user.click(within(dialog).getByRole("button", { name: "Check size" }));
    expect(await within(dialog).findByText("Not enough room")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "“Internal storage” does not have room for the source file: 4.00 PB would be needed and 60.0 GB is free, of which Outpost keeps 256 MB clear. Free some space there, or keep the source file on a storage location with room.",
    );
    expect(within(dialog).queryByText("Could not check the size")).toBeNull();
    expect(within(dialog).getByRole("button", { name: /^Download/ })).toBeDisabled();
  });

  it("says a refusal at Download as what it is, not as a size that could not be checked", async () => {
    const user = userEvent.setup();
    serve(mapData({ countryFileChoice: { keep: false, locationId: null } }), {
      ...germanyHeld,
      "POST /api/reference/estimate": sized(4_900_000),
      "POST /api/maps/data/add": {
        status: 507,
        error: {
          code: "insufficient_space",
          message: '"Internal storage" does not have enough free space for this: 4.90 MB would be needed.',
        },
      },
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=DE&kinds=roads");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for Germany?" });
    await user.click(within(dialog).getByRole("button", { name: "Check size" }));
    await user.click(await within(dialog).findByRole("button", { name: "Download · 4.90 MB" }));
    expect(await within(dialog).findByText("Not enough room")).toBeInTheDocument();
    expect(within(dialog).getByText(/does not have enough free space for this: 4\.90 MB would be needed/)).toBeInTheDocument();
    expect(within(dialog).queryByText("Could not check the size")).toBeNull();
  });
});

describe("removing and updating by place", () => {
  it("removes a place with ticks, the source file left unless ticked, saying what it frees", async () => {
    const user = userEvent.setup();
    serve(
      mapData({
        countries: [
          country("MC", "Monaco", {
            map: [item({ key: "m", collectionId: "m", title: "Monaco", sizeBytes: 3_000_000_000 })],
            roads: [item({ key: "r", kind: "roads", collectionId: null, networkId: "n1", sizeBytes: 90_000_000, locationName: null })],
            extract: [item({ key: "x", kind: "extract", collectionId: "x", sizeBytes: 4_900_000_000 })],
          }),
        ],
      }),
      { "DELETE /api/collections/m": { ok: true }, "DELETE /api/roads/networks/n1": { ok: true } },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: "Actions for Monaco" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove…" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove Monaco?" });
    expect(within(dialog).getByRole("checkbox", { name: /Map/ })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: /Routes/ })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: /Source file/ })).not.toBeChecked();
    expect(dialog).toHaveTextContent("Saved routes keep their directions.");
    await user.click(within(dialog).getByRole("button", { name: "Remove · frees 3.09 GB" }));
    await waitFor(() =>
      expect(
        (fetch as unknown as { mock: { calls: Array<[string, RequestInit | undefined]> } }).mock.calls
          .filter(([, init]) => init?.method === "DELETE")
          .map(([url]) => new URL(String(url), "http://x").pathname),
      ).toEqual(["/api/collections/m", "/api/roads/networks/n1"]),
    );
  });

  it("never deletes a file the person imported when a place is removed: the map, its hills and nearby places stop being used, the files stay", async () => {
    const user = userEvent.setup();
    serve(
      mapData({
        countries: [
          country("GB", "United Kingdom", {
            map: [item({ key: "m", collectionId: "m", title: "Llyn valley", sizeBytes: 2_000_000, imported: true })],
            terrain: [
              item({ key: "t", kind: "terrain", collectionId: "t", title: "Llyn valley terrain", sizeBytes: 1_000_000, imported: true }),
            ],
            places: [
              item({
                key: "p",
                kind: "places",
                collectionId: null,
                packId: "p",
                title: "My shelters",
                sizeBytes: 500_000,
                imported: true,
                layers: ["shelters"],
              }),
            ],
          }),
        ],
      }),
      {
        "DELETE /api/collections/m": { ok: true },
        "DELETE /api/collections/t": { ok: true },
        "DELETE /api/reference/packs/p": { ok: true },
      },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: "Actions for United Kingdom" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove…" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove United Kingdom?" });
    // Nothing is freed on disk: the files are the person's, and are said to stay.
    expect(dialog).toHaveTextContent("Files of your own stay where they are: Llyn valley, Llyn valley terrain and My shelters.");
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(
        (fetch as unknown as { mock: { calls: Array<[string, RequestInit | undefined]> } }).mock.calls
          .filter(([, init]) => init?.method === "DELETE")
          .map(([url]) => {
            const at = new URL(String(url), "http://x");
            return `${at.pathname}${at.search}`;
          }),
      ).toEqual(["/api/collections/m?deleteFiles=false", "/api/collections/t?deleteFiles=false", "/api/reference/packs/p?deleteFiles=0"]),
    );
  });

  it("says that deleting a map imported from the person's own file deletes their file, which cannot be downloaded again", async () => {
    const user = userEvent.setup();
    serve(
      mapData({
        countries: [
          country("GB", "United Kingdom", {
            // Two maps: each has its own Remove….
            map: [
              item({ key: "m", collectionId: "m", title: "Llyn valley", sizeBytes: 2_000_000, imported: true }),
              item({ key: "w", collectionId: "w", title: "Wales", sizeBytes: 9_000_000 }),
            ],
          }),
        ],
      }),
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^United Kingdom/ }));
    await user.click(await screen.findByRole("button", { name: /^Remove Llyn valley/ }));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove “Llyn valley”?" });
    expect(within(dialog).getByRole("radio", { name: /Delete the file/ })).toHaveAccessibleName(
      /Your own file, imported from Internal storage: it is deleted there and cannot be downloaded again/,
    );
  });

  it("offers to repair a damaged source file by fetching only the damaged part, saying from where", async () => {
    const user = userEvent.setup();
    serve(
      mapData({
        countries: [
          country("MC", "Monaco", {
            extract: [
              item({
                key: "x",
                kind: "extract",
                title: "Monaco: source file",
                collectionId: "x",
                state: "damaged",
                reason: "Its file no longer matches its checksum. Download it again.",
                update: { how: "download", hosts: ["download.geofabrik.de"], note: null },
              }),
            ],
          }),
        ],
      }),
      { "POST /api/maps/data/repair": { taskId: "t1" } },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^Monaco/ }));
    expect(
      await screen.findByText("Fetches only the damaged part again, from download.geofabrik.de, not the whole file."),
    ).toBeInTheDocument();
    expect(posted("/api/maps/data/repair")).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Repair the damaged part" }));
    await waitFor(() => expect(posted("/api/maps/data/repair")).toEqual([{ collectionId: "x" }]));
    expect(await screen.findByText("Repairing: follow it in Downloads and tasks.")).toBeInTheDocument();
  });

  it("says as an alert, in the danger colour, when a repair could not be started", async () => {
    const user = userEvent.setup();
    serve(
      mapData({
        countries: [
          country("MC", "Monaco", {
            extract: [item({ key: "x", kind: "extract", title: "Monaco: source file", collectionId: "x", state: "damaged" })],
          }),
        ],
      }),
      { "POST /api/maps/data/repair": { status: 400, error: { code: "bad_request", message: "Check it under Storage first." } } },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^Monaco/ }));
    await user.click(await screen.findByRole("button", { name: "Repair the damaged part" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Check it under Storage first.");
    expect(alert).toHaveClass("text-danger");
  });

  it("lists updates by place, each said with what is old, and never a set made once", async () => {
    const user = userEvent.setup();
    serve(ukAndMore());
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: "Check for updates" }));
    const dialog = await screen.findByRole("dialog", { name: "Check for updates" });
    expect(within(dialog).getByRole("heading", { name: "France · Map from 1 Jun 2025" })).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent("Natural Earth");
  });

  it("says hills and heights have no date to compare, before and after Check, rather than a date they do not have", async () => {
    const user = userEvent.setup();
    const undated = "Mapterhorn gives no date for its heights";
    serve(
      mapData({
        countries: [
          country("FR", "France", {
            terrain: [
              item({
                key: "t",
                kind: "terrain",
                title: "France (terrain)",
                collectionId: "t",
                dataDate: null,
                undated,
                update: { how: "download", hosts: ["download.mapterhorn.com"], note: null },
              }),
            ],
          }),
        ],
      }),
      {
        "POST /api/maps/data/check": { hosts: ["download.mapterhorn.com"], sizeBytes: 1_200_000_000, dataDate: null, newer: null },
      },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: "Actions for France" }));
    await user.click(await screen.findByRole("menuitem", { name: /Update/ }));
    const dialog = await screen.findByRole("dialog", { name: /Update/ });
    expect(dialog).toHaveTextContent(`France (terrain) · Hills and heights · ${undated}`);
    expect(dialog).toHaveTextContent(`${undated}, so Outpost cannot tell whether it is newer than yours`);
    await user.click(within(dialog).getByRole("button", { name: /Check for a newer copy/ }));
    expect(await within(dialog).findByText(new RegExp(`^${undated} to compare with yours: 1\\.20 GB to download`))).toBeInTheDocument();
  });
});

describe("street names from OpenStreetMap", () => {
  const streets = item({
    key: "collection:sn",
    kind: "names",
    title: "Street names from OpenStreetMap: United Kingdom",
    collectionId: "sn",
    namesDataset: "osm-streets",
    count: 412_345,
    sizeBytes: 96_000_000,
    locationId: null,
    locationName: "Outpost's own data",
    dataDate: "2026-11-21",
    regionId: "united-kingdom",
    update: { how: "country-file", hosts: ["download.geofabrik.de"], note: null },
  });
  const ukWith = (names: ReturnType<typeof item>[], more: Parameters<typeof country>[2] = {}) =>
    mapData({
      countries: [country("GB", "United Kingdom", { map: [item()], names, ...more })],
      countryFiles: more.extract ?? [],
    });
  const UK: MapDataWhereResult = {
    ...FRANCE,
    name: "United Kingdom",
    country: "GB",
    countryName: "United Kingdom",
    regionId: "united-kingdom",
    bbox: [-8.7, 49.8, 1.8, 60.9],
  };
  const whereUk = { "GET /api/maps/data/where": { results: [UK], regionsListed: true } };

  it("lists them under Map with their count, size, date and where they are kept, each with Remove of its own", async () => {
    const user = userEvent.setup();
    serve(
      ukWith([item({ key: "os", kind: "names", collectionId: "os", title: "OS Open Names", namesDataset: "os-open-names" }), streets]),
      {
        "DELETE /api/maps/places/datasets/sn": { ok: true },
      },
    );
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^United Kingdom/ }));
    const details = screen.getByRole("region", { name: "United Kingdom in detail" });
    const line = within(details).getByText("Street names from OpenStreetMap: United Kingdom").closest("p")!;
    expect(line).toHaveTextContent(
      /^Street names from OpenStreetMap: United Kingdom.*412,345 streets.*96\.0 MB.*Outpost's own data.*from 21 Nov 2026$/,
    );
    // Held: nothing more to offer.
    expect(within(details).queryByRole("button", { name: "Add street names" })).not.toBeInTheDocument();
    await user.click(within(details).getByRole("button", { name: "Remove Street names from OpenStreetMap: United Kingdom…" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove “Street names from OpenStreetMap: United Kingdom”?" });
    expect(dialog).toHaveTextContent(
      /Search will no longer find streets by these names\. They can be read again from the country's source file/,
    );
    expect(dialog).toHaveTextContent("Frees 96.0 MB in Outpost's own data.");
    await user.click(within(dialog).getByRole("button", { name: "Remove street names" }));
    await waitFor(() =>
      expect(
        (fetch as unknown as { mock: { calls: Array<[string, RequestInit | undefined]> } }).mock.calls
          .filter(([, init]) => init?.method === "DELETE")
          .map(([url]) => new URL(String(url), "http://x").pathname),
      ).toEqual(["/api/maps/places/datasets/sn"]),
    );
  });

  it("says removing the country takes them too, and that the source file's removal leaves them", async () => {
    const user = userEvent.setup();
    const kept = item({ key: "x", kind: "extract", collectionId: "x", title: "United Kingdom", regionId: "united-kingdom" });
    serve(ukWith([streets], { extract: [kept] }));
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: "Actions for United Kingdom" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove…" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove United Kingdom?" });
    expect(dialog).toHaveTextContent("Its street names from OpenStreetMap go too.");
    await user.click(within(dialog).getByRole("checkbox", { name: /Map/ }));
    expect(dialog).not.toHaveTextContent("Its street names from OpenStreetMap go too.");
    expect(dialog).toHaveTextContent("Without the source file, building routes, nearby places or street names again downloads it again.");
  });

  it("offers Add street names on a country held without them, which opens Keep a map with them alone ticked", async () => {
    const user = userEvent.setup();
    const kept = item({
      key: "x",
      kind: "extract",
      collectionId: "x",
      title: "United Kingdom",
      regionId: "united-kingdom",
      sizeBytes: 2_300_000_000,
    });
    serve(ukWith([], { extract: [kept] }), {
      ...whereUk,
      "GET /api/reference/regions": {
        held: false,
        readAt: 1,
        source: "x",
        regions: [],
        suggested: [],
      },
      "POST /api/maps/data/add": { countryFile: { source: "kept" }, downloadIds: [], taskIds: ["t1"] },
    });
    renderScreen(<MapDataPage />, "/maps/data");
    await user.click(await screen.findByRole("button", { name: /^United Kingdom/ }));
    const details = screen.getByRole("region", { name: "United Kingdom in detail" });
    // Never read on its own: offered, on a press.
    expect(postedTimes("/api/maps/data/add")).toBe(0);
    await user.click(within(details).getByRole("button", { name: "Add street names" }));
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for United Kingdom?" });
    const tick = within(dialog).getByRole("checkbox", { name: "Street names from OpenStreetMap" });
    expect(tick).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: /^Routes/ })).not.toBeChecked();
    expect(within(dialog).queryByRole("button", { name: "Check size" })).not.toBeInTheDocument();
    await within(dialog).findByRole("button", { name: "Build from the kept file" });
    expect(postedTimes("/api/reference/regions")).toBe(0);
    expect(postedTimes("/api/reference/estimate")).toBe(0);
    // Worked out from the kept file's size before anything is read.
    expect(tick).toHaveAccessibleDescription(/up to \d+(\.\d+)? MB/);
    expect(within(dialog).getByText(/^Street names are kept in Outpost's own data/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Build from the kept file" }));
    await waitFor(() =>
      expect(posted("/api/maps/data/add")).toEqual([
        { regionId: "united-kingdom", kinds: ["street-names"], keep: true, locationId: "loc1" },
      ]),
    );
  });

  it("ticks them with Routes for a new country, unticked with it, and says them held where they are", async () => {
    const user = userEvent.setup();
    serve(mapData(), {
      "GET /api/reference/regions": {
        held: true,
        readAt: 1,
        source: "x",
        regions: [{ id: "france", name: "France", country: "FR", parent: null, depth: 0 }],
        suggested: [],
      },
    });
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=FR");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for France?" });
    const tick = within(dialog).getByRole("checkbox", { name: "Street names from OpenStreetMap" });
    expect(tick).toBeChecked();
    await user.click(within(dialog).getByRole("checkbox", { name: /^Routes/ }));
    expect(tick).not.toBeChecked();
    await user.click(tick);
    expect(tick).toBeChecked();
    await user.click(within(dialog).getByRole("checkbox", { name: /^Routes/ }));
    await user.click(tick);
    expect(tick).not.toBeChecked();
  });

  it("is not offered again for a country that holds them", async () => {
    serve(ukWith([streets]), whereUk);
    renderScreen(<MapDataPage />, "/maps/data?add=1&country=GB");
    const dialog = await screen.findByRole("dialog", { name: "Keep a map" });
    await within(dialog).findByRole("heading", { name: "What for United Kingdom?" });
    const tick = within(dialog).getByRole("checkbox", { name: "Street names from OpenStreetMap" });
    expect(tick).not.toBeChecked();
    expect(tick).toBeDisabled();
    expect(tick).toHaveAccessibleDescription(/Held already\..*Held$/);
  });
});

describe("Storage", () => {
  it("is one row, Offline maps · size · where › Manage, that opens by place with the same marks", async () => {
    const user = userEvent.setup();
    serve(ukAndMore());
    renderScreen(
      <table>
        <tbody>
          <OfflineMapsRows color="green" bytes={1} />
        </tbody>
      </table>,
      "/storage",
    );
    const row = await screen.findByRole("row", { name: /Offline maps/ });
    await waitFor(() => expect(row).toHaveTextContent("3.10 GB"));
    expect(row).toHaveTextContent("Internal storage");
    expect(row).toHaveTextContent("4 places");
    expect(within(row).getByRole("link", { name: "Manage" })).toHaveAttribute("href", "/maps/data");
    expect(screen.queryByRole("list", { name: "Offline maps by place" })).not.toBeInTheDocument();

    const toggle = within(row).getByRole("button", { name: "Offline maps" });
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("list", { name: "Offline maps by place" });
    expect(within(list).getByRole("link", { name: "United Kingdom" })).toHaveAttribute("href", "/maps/data");
    // Built from the pattern: a row each, with the marks and words Offline maps uses.
    const places = [...list.querySelectorAll<HTMLElement>('[data-pattern="row"]')];
    expect(places).toHaveLength(4);
    const uk = places[0]!;
    expect([...uk.querySelectorAll<HTMLElement>('[data-pattern="state"]')].map((mark) => mark.dataset.state)).toEqual([
      "ready",
      "downloading",
    ]);
    expect(uk).toHaveTextContent("Map");
    expect(uk).toHaveTextContent("Routes");
    expect(uk).toHaveTextContent("43%");
    expect(screen.getByText(/1 place is over a year old\./)).toBeInTheDocument();
    // Nothing in Outpost's own data here: the location's bar and this figure are the same, and nothing more is said.
    expect(screen.queryByTestId("maps-own-data")).not.toBeInTheDocument();
  });

  it("says what of its figure is in Outpost's own data, which the locations' bars do not show", async () => {
    serve(
      mapData({
        summary: {
          totalBytes: 3_500_000_000,
          locations: [
            { locationId: "loc1", name: "Internal storage", bytes: 3_000_000_000, available: true },
            { locationId: null, name: "Outpost's own data", bytes: 500_000_000, available: true },
          ],
          active: 0,
        },
        countries: [country("GB", "United Kingdom", { map: [item()] })],
      }),
    );
    renderScreen(
      <table>
        <tbody>
          <OfflineMapsRows color="green" bytes={1} />
        </tbody>
      </table>,
      "/storage",
    );
    const row = await screen.findByRole("row", { name: /Offline maps/ });
    await waitFor(() => expect(row).toHaveTextContent("3.50 GB"));
    expect(screen.getByTestId("maps-own-data")).toHaveTextContent(
      "3.00 GB on Internal storage, as in its bar above; 500 MB of routes, walking and cycling and nearby places in Outpost's own data, which the bars above do not show.",
    );
  });
});

describe("Downloads and tasks", () => {
  it("titles map downloads and builds in Offline maps' words: the place, then the bundle", async () => {
    installBrowserStubs();
    const job: JobDto = {
      id: "j1",
      type: "roads.build",
      queue: "import",
      state: "running",
      title: "Building the road network: France",
      subject: "roads:fr",
      progress: { current: 1, total: 4, message: null, unit: null, ratePerSecond: null },
      error: null,
      errorKind: null,
      attempts: 1,
      maxAttempts: 1,
      result: null,
      createdAt: 1,
      startedAt: 2,
      finishedAt: null,
      updatedAt: 3,
    } as JobDto;
    fakeServer({
      "GET /api/downloads": {
        downloads: [
          // An older row, stored with the retired words, and a new one.
          download({ id: "d1", kind: "extract", title: "Country file: United Kingdom (Geofabrik)", state: "running" }),
          download({ id: "d2", kind: "extract", title: "Switzerland: routes and nearby places", state: "queued" }),
        ],
      },
      "GET /api/downloads/plan": plan(),
      "GET /api/jobs": { jobs: [job] },
      "GET /api/collections": { collections: [] },
    });
    renderScreen(<DownloadsPage />, "/downloads");
    const bundles = Object.values(BUNDLE_NAMES).map((name) => name.toLowerCase());
    const words = new RegExp(`^(.+): (${[...bundles, "source file"].join("|")})( and (${bundles.join("|")}))?$`);
    const titles = await waitFor(() => {
      const found = screen.getAllByRole("link", { name: /^Details of / }).map((each) => each.getAttribute("aria-label")!.slice(11));
      expect(found).toEqual(
        expect.arrayContaining(["United Kingdom: source file", "Switzerland: routes and nearby places", "France: routes"]),
      );
      return found;
    });
    for (const title of titles) expect(title).toMatch(words);
    expect(mapTaskTitle("OpenStreetMap: Bavaria, Germany (Geofabrik)")).toBe("Bavaria, Germany: nearby places");
    expect(document.body.textContent?.match(/.{0,80}(country file|road network|Geofabrik).{0,40}/i)?.[0] ?? null).toBeNull();
  });
});

/**
 * From a layer in the map's Layers to its line here (`/maps/data?kind=food`): the place that holds it opened, the line
 * in view, given the keyboard and lit for a few seconds; on a cold load, for World basics, and where several places
 * hold it (the largest opened, the others named). And a folded row says which kinds it holds before it is opened.
 */
describe("arriving from the map's Layers, and what a folded row holds", () => {
  const pack = (key: string, over: Partial<ReturnType<typeof item>>) =>
    item({ key, kind: "places", collectionId: key, packId: key, provider: "osm-extract", sizeBytes: 1_000_000, ...over });
  const ukSet = pack("gb-osm", {
    title: "United Kingdom: nearby places",
    covers: { type: "country", name: "United Kingdom" },
    layers: ["food", "hospitals", "military", "nuclear", "emergency", "shelters"],
    byLayer: [
      { layer: "food", records: 79_872, sizeBytes: 48_700_000 },
      { layer: "hospitals", records: 1_204, sizeBytes: 3_100_000 },
      { layer: "military", records: 900, sizeBytes: 2_000_000 },
      { layer: "nuclear", records: 40, sizeBytes: 100_000 },
      { layer: "emergency", records: 3_000, sizeBytes: 4_000_000 },
      { layer: "shelters", records: 300, sizeBytes: 500_000 },
    ],
  });
  const worldSet = (key: string, provider: string, layer: string, records: number) =>
    pack(key, {
      title: key,
      provider,
      covers: { type: "world", name: null },
      layers: [layer],
      count: records,
      byLayer: [{ layer, records, sizeBytes: records * 100 }],
    });
  const owners = () =>
    mapData({
      countries: [
        country("GB", "United Kingdom", { map: [item()], places: [ukSet] }),
        country("FR", "France", { map: [item({ key: "fr" })] }),
      ],
      world: [
        worldSet("ne-boundaries", "natural-earth", "boundaries", 250),
        worldSet("ourairports", "ourairports", "airports", 70_000),
        worldSet("wikidata-nuclear", "wikidata", "nuclear", 600),
      ],
    });

  it("opens the place that holds the kind on a cold load, with its line in view, given the keyboard and lit, then unlit", async () => {
    serve(owners());
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    renderScreen(<MapDataPage />, "/maps/data?kind=food");
    const details = await screen.findByRole("region", { name: "United Kingdom in detail" });
    const food = details.querySelector<HTMLElement>('li[data-kind="food"]')!;
    expect(food).toHaveTextContent("Food and supplies · Held");
    expect(food).toHaveFocus();
    expect(food).toHaveAttribute("aria-current", "location");
    expect(food).toHaveAttribute("data-marked");
    expect(scrolled).toHaveBeenCalled();
    // Said in words above the places, not by the colour alone.
    expect(screen.getByRole("status")).toHaveTextContent("Food and supplies: held under United Kingdom, opened below.");
    // Only the place that holds it is opened.
    expect(screen.queryByRole("region", { name: "France in detail" })).not.toBeInTheDocument();
    // Lit for a few seconds only.
    await waitFor(() => expect(food).not.toHaveAttribute("data-marked"), { timeout: 6000 });
  }, 10_000);

  it("opens World basics for a world set", async () => {
    serve(owners());
    renderScreen(<MapDataPage />, "/maps/data?kind=airports");
    const details = await screen.findByRole("region", { name: "World basics in detail" });
    expect(details.querySelector('li[data-kind="airports"]')).toHaveFocus();
    expect(screen.queryByRole("region", { name: "United Kingdom in detail" })).not.toBeInTheDocument();
  });

  it("held by more than one place: opens the largest and offers each other, a press away", async () => {
    const user = userEvent.setup();
    serve(owners());
    renderScreen(<MapDataPage />, "/maps/data?kind=nuclear");
    // Wikidata's 600 power stations for the world before the United Kingdom's 40 facilities.
    const world = await screen.findByRole("region", { name: "World basics in detail" });
    expect(world.querySelector('li[data-kind="nuclear"]')).toHaveFocus();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Nuclear power stations and research reactors: held under World basics, opened below.");
    expect(status).toHaveTextContent("Also held under United Kingdom");
    await user.click(
      within(status).getByRole("button", { name: "Open nuclear power stations and research reactors under United Kingdom" }),
    );
    const uk = await screen.findByRole("region", { name: "United Kingdom in detail" });
    await waitFor(() => expect(uk.querySelector('li[data-kind="nuclear"]')).toHaveFocus());
    expect(screen.getByRole("status")).toHaveTextContent("Nuclear facilities: held under United Kingdom, opened below.");
    expect(screen.getByRole("status")).toHaveTextContent("Also held under World basics");
  });

  it("opens the place asked for, where it holds the kind", async () => {
    serve(owners());
    renderScreen(<MapDataPage />, "/maps/data?kind=nuclear&place=country:GB");
    const uk = await screen.findByRole("region", { name: "United Kingdom in detail" });
    expect(uk.querySelector('li[data-kind="nuclear"]')).toHaveFocus();
  });

  it("says so where nothing here holds the kind, and opens nothing", async () => {
    serve(owners());
    renderScreen(<MapDataPage />, "/maps/data?kind=routes");
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Walking and cycling routes: nothing on this device holds it now. Keep a map of it to have it again.",
    );
    expect(screen.queryByRole("region", { name: /in detail$/ })).not.toBeInTheDocument();
  });

  it("says which kinds a folded row holds, the most places first, with a count on a phone", async () => {
    serve(owners());
    renderScreen(<MapDataPage />, "/maps/data");
    const rows = await screen.findByRole("list", { name: "Places" });
    const uk = rows.querySelector<HTMLElement>('[data-place="country:GB"]')!;
    const words = uk.querySelector<HTMLElement>('[data-part="held-kinds"]')!;
    expect(words).toHaveTextContent("Food and supplies; police, fire and ambulance; 4 more");
    expect(words).toHaveClass("hidden", "md:block");
    const count = uk.querySelector<HTMLElement>('[data-part="held-kinds-count"]')!;
    expect(count).toHaveTextContent("6 kinds of nearby places");
    expect(count).toHaveClass("md:hidden");
    expect(words).toHaveAttribute("title", "Food and supplies; police, fire and ambulance; 4 more");
    // Read with the row's button, after its name.
    expect(within(uk).getByRole("button", { name: /^United Kingdom.*Nearby places held:\s*Food and supplies/ })).toBeInTheDocument();
    const world = rows.querySelector<HTMLElement>('[data-place="world"]')!;
    // Its note shares the line.
    expect(world.querySelector('[data-part="held-kinds"]')).toHaveTextContent(
      /^Everywhere, at less detail · .*Airports and airfields; nuclear power stations and research reactors; country boundaries$/,
    );
    // A place holding no nearby places says nothing of them.
    expect(rows.querySelector('[data-place="country:FR"] [data-part="held-kinds"]')).toBeNull();
  });
});
