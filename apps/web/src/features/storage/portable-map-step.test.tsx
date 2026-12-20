/**
 * "Also get for this drive", for maps: a ready-made area's map, and its hills and heights, found by name, sized on a
 * press of Check size, and sent with the sizes the map source gave.
 */
import type { PortableFetchable, PortableInspection, PortableMapChoice, PortableRequest, PortableStatus } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Wizard } from "./portable-drive";
import { FetchStep } from "./portable-fetch-step";
import { areasMatching, mapChoiceKey } from "./portable-map-step";

const GB = 1_000_000_000;
const DRIVE = "/storage/usb/Outpost";

const area = (
  regionId: string,
  name: string,
  maxZoom = 12,
  parts: PortableFetchable["maps"]["groups"][number]["areas"][number]["parts"] = ["map", "terrain"],
) => ({
  regionId,
  name,
  maxZoom,
  parts,
});

const fetchable = (change: Partial<PortableFetchable["maps"]> = {}): PortableFetchable => ({
  groups: [],
  maps: {
    sources: { map: "build.protomaps.com", terrain: "download.mapterhorn.com" },
    groups: [
      { name: "World", areas: [area("world", "World overview", 6)] },
      {
        name: "Europe",
        areas: [
          area("france", "France"),
          area("franconia", "Franconia", 13),
          area("spain", "Spain"),
          area("iceland", "Iceland", 12, ["terrain"]),
        ],
      },
    ],
    ...change,
  },
  names: [],
  notOffered: ["Place names are not offered."],
  unavailable: 0,
});

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });

interface Served {
  /** Each press of Check size: what was asked about. */
  sizeRequests: PortableMapChoice[][];
  plans: PortableRequest[];
}

function serve(
  answers: {
    fetchable?: PortableFetchable;
    inspection?: PortableInspection;
    /** What the map source says of a part; a string is why it could not say. */
    sizeOf?: (item: PortableMapChoice) => number | string;
    sizesFail?: boolean;
  } = {},
): Served {
  const served: Served = { sizeRequests: [], plans: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://outpost.test");
      switch (url.pathname) {
        case "/api/storage/browse":
          return json({ path: DRIVE, parent: "/storage/usb", entries: [], writable: true, totalBytes: 64 * GB, freeBytes: 60 * GB });
        case "/api/collections":
          return json({ collections: [] });
        case "/api/documents/facets":
          return json({ total: 0, totalBytes: 0 });
        case "/api/contacts":
          return json({ all: 0, contacts: [] });
        case "/api/portable/fetchable":
          return json(answers.fetchable ?? fetchable());
        case "/api/portable/inspect":
          return json(answers.inspection ?? { path: DRIVE, drive: null, fetched: [] });
        case "/api/portable/map-sizes": {
          if (answers.sizesFail) return json({ error: { code: "internal", message: "Outpost could not ask just now." } }, 500);
          const items = (JSON.parse(String(init?.body)) as { items: PortableMapChoice[] }).items;
          served.sizeRequests.push(items);
          return json({
            items: items.map((item) => {
              const said = (answers.sizeOf ?? ((asked) => (asked.part === "map" ? 1.5 * GB : 0.4 * GB)))(item);
              return typeof said === "number" ? { ...item, sizeBytes: said, error: null } : { ...item, sizeBytes: null, error: said };
            }),
            names: [],
          });
        }
        case "/api/portable/plan":
          served.plans.push(JSON.parse(String(init?.body)) as PortableRequest);
          return json({ error: { code: "internal", message: "Not in this test." } }, 500);
        default:
          return json({ error: { code: "not_found", message: "No such page." } }, 404);
      }
    }),
  );
  return served;
}

const now: { maps: PortableMapChoice[]; sizes: Record<string, number> } = { maps: [], sizes: {} };
function Harness({ initial = [] }: { initial?: PortableMapChoice[] }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [maps, setMaps] = useState<PortableMapChoice[]>(initial);
  const [sizes, setSizes] = useState<Record<string, number>>({});
  now.maps = maps;
  now.sizes = sizes;
  return (
    <FetchStep
      targetPath={DRIVE}
      chosen={chosen}
      onChange={setChosen}
      maps={maps}
      onMapsChange={setMaps}
      mapSizes={sizes}
      onMapSizes={setSizes}
      names={[]}
      onNamesChange={() => {}}
      earlierLeftOut={false}
      onLeaveEarlierOut={() => {}}
    />
  );
}

function wrap(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}

const field = () => screen.findByRole("searchbox", { name: "Country or area" });

afterEach(() => vi.unstubAllGlobals());

describe("maps to get for a drive", () => {
  it("finds an area by name, and offers its map at the detail Outpost suggests", async () => {
    serve();
    wrap(<Harness />);
    expect(await screen.findByText("Maps")).toBeInTheDocument();
    // Nothing is listed until a name is typed: there are a couple of hundred areas.
    expect(screen.getByText("5 areas to choose from. Type a name to find one.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "France" })).not.toBeInTheDocument();
    await userEvent.type(await field(), "fran");
    const france = screen.getByRole("checkbox", { name: "France" });
    expect(france).toHaveAccessibleDescription("Map · Villages and tracks");
    expect(screen.getByRole("checkbox", { name: "Franconia" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Spain" })).not.toBeInTheDocument();
    // No hills and heights are offered for an area until its map is ticked.
    expect(screen.queryByRole("checkbox", { name: "France: hills and heights" })).not.toBeInTheDocument();
    await userEvent.clear(await field());
    await userEvent.type(await field(), "atlantis");
    expect(screen.getByText("No area by that name with a map, or hills and heights, still to get.")).toBeInTheDocument();
  });

  it("lists an area whose map is held here for its hills and heights alone", async () => {
    const served = serve();
    wrap(<Harness />);
    await userEvent.type(await field(), "iceland");
    // Its map is copied on the step before: it is not offered a second time.
    expect(screen.queryByRole("checkbox", { name: "Iceland" })).not.toBeInTheDocument();
    const hills = screen.getByRole("checkbox", { name: "Iceland: hills and heights" });
    expect(hills).not.toBeChecked();
    expect(hills).toHaveAccessibleDescription("Shaded hills, contour lines and heights · its map is held here");
    await userEvent.click(hills);
    expect(now.maps).toEqual([{ regionId: "iceland", part: "terrain" }]);
    // Kept in view when the name typed no longer matches, and sized like any other.
    await userEvent.clear(await field());
    expect(screen.getByRole("checkbox", { name: "Iceland: hills and heights" })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Check size" }));
    await waitFor(() => expect(now.sizes).toEqual({ "terrain:iceland": 0.4 * GB }));
    expect(served.sizeRequests).toEqual([[{ regionId: "iceland", part: "terrain" }]]);
    await userEvent.click(screen.getByRole("checkbox", { name: "Iceland: hills and heights" }));
    expect(now.maps).toEqual([]);
  });

  it("matches a name without its accents or capitals, the start of a word first", () => {
    const areas = [area("a", "Côte d’Ivoire"), area("b", "Ireland"), area("c", "Northern Ireland"), area("d", "Iceland", 12, ["terrain"])];
    expect(areasMatching(areas, "cote").map((found) => found.name)).toEqual(["Côte d’Ivoire"]);
    expect(areasMatching(areas, "IRE").map((found) => found.name)).toEqual(["Ireland", "Northern Ireland"]);
    expect(areasMatching(areas, "ice").map((found) => found.name)).toEqual(["Iceland"]);
    expect(areasMatching(areas, "  ")).toEqual([]);
  });

  it("asks the map source for sizes only on Check size, says who is asked, and adds up what is ticked", async () => {
    const served = serve();
    wrap(<Harness />);
    await userEvent.type(await field(), "fran");
    await userEvent.click(screen.getByRole("checkbox", { name: "France" }));
    expect(now.maps).toEqual([{ regionId: "france", part: "map" }]);
    expect(screen.getByRole("checkbox", { name: "France" })).toHaveAccessibleDescription(/^Map · Villages and tracks\s*Size not checked$/);
    expect(screen.getByTestId("fetch-total")).toHaveTextContent("To download: 1 item, size not known.");
    expect(screen.getByTestId("fetch-maps-unsized")).toHaveTextContent(
      "Press Check size under Maps before going on: the drive’s free space is checked against what the maps take.",
    );
    expect(screen.getByText("Asks the map source (build.protomaps.com) how large it is. Nothing is downloaded yet.")).toBeInTheDocument();
    // Ticking asked no one.
    expect(served.sizeRequests).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Check size" }));
    await waitFor(() => expect(now.sizes).toEqual({ "map:france": 1.5 * GB }));
    expect(served.sizeRequests).toEqual([[{ regionId: "france", part: "map" }]]);
    expect(screen.getByRole("checkbox", { name: "France" })).toHaveAccessibleDescription(/^Map · Villages and tracks\s*About 1\.50 GB$/);
    expect(screen.getByTestId("fetch-total")).toHaveTextContent("To download: 1 item, about 1.50 GB.");
    expect(screen.queryByRole("button", { name: "Check size" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("fetch-maps-unsized")).not.toBeInTheDocument();

    // Hills and heights for a map ticked: its own row, another source, and only what has no size yet is asked about.
    await userEvent.click(screen.getByRole("checkbox", { name: "France: hills and heights" }));
    expect(now.maps).toEqual([
      { regionId: "france", part: "map" },
      { regionId: "france", part: "terrain" },
    ]);
    expect(
      screen.getByText("Asks the map source (download.mapterhorn.com) how large it is. Nothing is downloaded yet."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Check size" }));
    await waitFor(() => expect(now.sizes[mapChoiceKey({ regionId: "france", part: "terrain" })]).toBe(0.4 * GB));
    expect(served.sizeRequests[1]).toEqual([{ regionId: "france", part: "terrain" }]);
    expect(screen.getByRole("checkbox", { name: "France: hills and heights" })).toHaveAccessibleDescription(
      /^Shaded hills, contour lines and heights\s*About 400 MB$/,
    );
    expect(screen.getByTestId("fetch-total")).toHaveTextContent("To download: 2 items, about 1.90 GB.");
  });

  it("takes hills and heights area by area: one area's are not another's", async () => {
    serve();
    wrap(<Harness />);
    await userEvent.type(await field(), "fran");
    await userEvent.click(screen.getByRole("checkbox", { name: "France" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "France: hills and heights" }));
    // Another map ticked brings no hills of its own until they are ticked.
    await userEvent.click(screen.getByRole("checkbox", { name: "Franconia" }));
    expect(now.maps.map(mapChoiceKey)).toEqual(["map:france", "terrain:france", "map:franconia"]);
    expect(screen.getByRole("checkbox", { name: "Franconia: hills and heights" })).not.toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "Franconia: hills and heights" }));
    expect(now.maps.map(mapChoiceKey)).toEqual(["map:france", "terrain:france", "map:franconia", "terrain:franconia"]);
    // One area's hills unticked: the other's stay.
    await userEvent.click(screen.getByRole("checkbox", { name: "France: hills and heights" }));
    expect(now.maps.map(mapChoiceKey)).toEqual(["map:france", "map:franconia", "terrain:franconia"]);
    // A map unticked takes its own hills with it, and their row.
    await userEvent.click(screen.getByRole("checkbox", { name: "Franconia" }));
    expect(now.maps.map(mapChoiceKey)).toEqual(["map:france"]);
    expect(screen.queryByRole("checkbox", { name: "Franconia: hills and heights" })).not.toBeInTheDocument();
  });

  it("keeps a ticked area in view when the name typed no longer matches it", async () => {
    serve();
    wrap(<Harness />);
    await userEvent.type(await field(), "spain");
    await userEvent.click(screen.getByRole("checkbox", { name: "Spain" }));
    // Found and ticked: not said to be missing.
    expect(screen.queryByText(/No area by that name/)).not.toBeInTheDocument();
    await userEvent.clear(await field());
    expect(screen.getByRole("checkbox", { name: "Spain" })).toBeChecked();
  });

  it("says what the map source could not answer, beside the area, and leaves it to be asked again", async () => {
    serve({ sizeOf: (item) => (item.regionId === "spain" ? "Outpost could not reach the map source." : GB) });
    wrap(<Harness />);
    await userEvent.type(await field(), "fran");
    await userEvent.click(screen.getByRole("checkbox", { name: "France" }));
    await userEvent.clear(await field());
    await userEvent.type(await field(), "spain");
    await userEvent.click(screen.getByRole("checkbox", { name: "Spain" }));
    await userEvent.click(screen.getByRole("button", { name: "Check size" }));
    const said = await screen.findByRole("alert");
    expect(within(said).getByText("The size of 1 map could not be checked")).toBeInTheDocument();
    expect(said).toHaveTextContent("Spain: Outpost could not reach the map source.");
    expect(now.sizes).toEqual({ "map:france": GB });
    expect(screen.getByRole("button", { name: "Check size" })).toBeEnabled();
  });

  it("leaves out the one thing a source could not size, on a press beside it, and nothing else", async () => {
    serve({ sizeOf: (item) => (item.regionId === "spain" && item.part === "terrain" ? "The source of hills refused the request." : GB) });
    wrap(<Harness />);
    await userEvent.type(await field(), "fran");
    await userEvent.click(screen.getByRole("checkbox", { name: "France" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "France: hills and heights" }));
    await userEvent.clear(await field());
    await userEvent.type(await field(), "spain");
    await userEvent.click(screen.getByRole("checkbox", { name: "Spain" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Spain: hills and heights" }));
    await userEvent.click(screen.getByRole("button", { name: "Check size" }));
    const said = await screen.findByRole("alert");
    expect(said).toHaveTextContent("Spain: hills and heights: The source of hills refused the request.");
    expect(said).toHaveTextContent("Press Check size to ask again, or leave out what cannot be sized: the rest is not held up by it.");
    expect(screen.getByTestId("fetch-maps-unsized")).toBeInTheDocument();
    await userEvent.click(within(said).getByRole("button", { name: "Leave out Spain: hills and heights" }));
    // Spain's map and France's hills stay; nothing is left to size, so nothing holds the step up.
    expect(now.maps.map(mapChoiceKey)).toEqual(["map:france", "terrain:france", "map:spain"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check size" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("fetch-maps-unsized")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Spain: hills and heights" })).not.toBeChecked();
  });

  it("says so when the question itself fails", async () => {
    serve({ sizesFail: true });
    wrap(<Harness />);
    await userEvent.type(await field(), "spain");
    await userEvent.click(screen.getByRole("checkbox", { name: "Spain" }));
    await userEvent.click(screen.getByRole("button", { name: "Check size" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Outpost could not ask just now.");
  });

  it("offers no hills and heights where no source of them is set", async () => {
    serve({
      fetchable: fetchable({
        sources: { map: "build.protomaps.com", terrain: null },
        groups: [{ name: "Europe", areas: [area("spain", "Spain", 12, ["map"])] }],
      }),
    });
    wrap(<Harness />);
    await userEvent.type(await field(), "spain");
    await userEvent.click(screen.getByRole("checkbox", { name: "Spain" }));
    expect(screen.queryByRole("checkbox", { name: "Spain: hills and heights" })).not.toBeInTheDocument();
  });

  it("shows a map an earlier write got for the drive with the rest of what the drive holds, kept while ticked", async () => {
    const onDrive: PortableInspection = {
      path: DRIVE,
      drive: {},
      fetched: [
        {
          entryId: "map:france",
          map: { regionId: "france", part: "map" },
          title: "France",
          sizeBytes: 1.4 * GB,
          kind: "map",
          licenseNote: null,
        },
      ],
    };
    serve({ inspection: onDrive });
    // The wizard ticks it; the step shows it.
    wrap(<Harness initial={[{ regionId: "france", part: "map" }]} />);
    const held = within(await screen.findByTestId("fetched-before"));
    expect(await held.findByRole("checkbox", { name: "France" })).toBeChecked();
    expect(held.getByText("Kept")).toBeInTheDocument();
    // Held already: no size to check, nothing to download, and not offered a second time.
    expect(screen.getByTestId("fetch-total")).toHaveTextContent("Nothing chosen to download.");
    expect(screen.queryByRole("button", { name: "Check size" })).not.toBeInTheDocument();
    // Its hills and heights can still be got, on their own row.
    expect(screen.getByRole("checkbox", { name: "France: hills and heights" })).toHaveAccessibleDescription(
      "Shaded hills, contour lines and heights · its map is on the drive",
    );
    await userEvent.type(await field(), "fran");
    expect(screen.getAllByRole("checkbox", { name: "France" })).toHaveLength(1);
    await userEvent.click(held.getByRole("checkbox", { name: "France" }));
    expect(now.maps).toEqual([]);
    expect(held.getByText("Left on the drive, not in its library")).toBeInTheDocument();
  });
});

describe("maps in the wizard", () => {
  const status: PortableStatus = {
    runningFromDrive: false,
    packagedAppAvailable: true,
    nodeVersion: "26.0.0",
    thisComputer: "linux-x64",
    runtimeSource: "nodejs.org",
    platforms: [{ platform: "linux-x64", label: "Linux", cached: true }],
  };
  const next = () => screen.getByRole("button", { name: "Continue" });
  async function toFetchStep() {
    wrap(<Wizard status={status} onClose={() => {}} startAt={DRIVE} />);
    await waitFor(() => expect(next()).toBeEnabled());
    await userEvent.click(next());
    await waitFor(() => expect(next()).toBeEnabled());
    await userEvent.click(next());
    expect(await screen.findByText("Also get for this drive", { selector: "legend" })).toBeInTheDocument();
  }

  it("does not go on until the size of each map ticked is known, then plans with the sizes the source gave", async () => {
    const served = serve();
    await toFetchStep();
    await userEvent.type(await field(), "spain");
    await userEvent.click(screen.getByRole("checkbox", { name: "Spain" }));
    expect(next()).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Check size" }));
    await waitFor(() => expect(next()).toBeEnabled());
    await userEvent.click(next());
    await waitFor(() => expect(served.plans.length).toBeGreaterThan(0));
    expect(served.plans.at(-1)?.fetchMaps).toEqual([{ regionId: "spain", part: "map", sizeBytes: 1.5 * GB }]);
    expect(served.plans.at(-1)?.fetchEntryIds).toEqual([]);
  });

  it("ticks what an earlier write got for the drive, and sends it to be kept with no size", async () => {
    const served = serve({
      inspection: {
        path: DRIVE,
        drive: {},
        fetched: [
          {
            entryId: "map:france",
            map: { regionId: "france", part: "map" },
            title: "France",
            sizeBytes: 1.4 * GB,
            kind: "map",
            licenseNote: null,
          },
          { entryId: "wikimed", title: "WikiMed", sizeBytes: 1.1 * GB, kind: "reference", licenseNote: null },
        ],
      },
    });
    await toFetchStep();
    expect(await screen.findByRole("checkbox", { name: "France" })).toBeChecked();
    await waitFor(() => expect(next()).toBeEnabled());
    await userEvent.click(next());
    await waitFor(() => expect(served.plans.length).toBeGreaterThan(0));
    expect(served.plans.at(-1)?.fetchMaps).toEqual([{ regionId: "france", part: "map" }]);
    expect(served.plans.at(-1)?.fetchEntryIds).toEqual(["wikimed"]);
  });
});
