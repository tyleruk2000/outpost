/**
 * "Also get for this drive", for place names: the world's towns as a row, a country's list found by name, each sized
 * on the one press of Check size with the maps, and sent with the size its publisher gave.
 */
import type {
  PortableFetchable,
  PortableFetchableNames,
  PortableInspection,
  PortableMapChoice,
  PortableNamesChoice,
} from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FetchStep } from "./portable-fetch-step";
import { namesMatching } from "./portable-names-step";

const MB = 1_000_000;
const DRIVE = "/storage/usb/Outpost";

const list = (dataset: string, name: string, world = false): PortableFetchableNames => ({
  dataset,
  name,
  detail: world
    ? "Every town of more than 500 people · GeoNames, CC BY 4.0"
    : "Towns, villages, hills, lakes and landmarks · GeoNames, CC BY 4.0",
  source: "geonames",
  host: "download.geonames.org",
  world,
});

const fetchable = (names: PortableFetchableNames[]): PortableFetchable => ({
  groups: [],
  maps: {
    sources: { map: "build.protomaps.com", terrain: null },
    groups: [{ name: "Europe", areas: [{ regionId: "france", name: "France", maxZoom: 12, parts: ["map"] }] }],
  },
  names,
  notOffered: [],
  unavailable: 0,
});

const LISTS = [
  list("cities500", "Towns and cities of the world", true),
  list("FR", "France"),
  list("GF", "French Guiana"),
  list("ES", "Spain"),
];

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });

interface Asked {
  items: PortableMapChoice[];
  names: PortableNamesChoice[];
}

function serve(
  answers: { names?: PortableFetchableNames[]; inspection?: PortableInspection; sizeOf?: (dataset: string) => number | string } = {},
): Asked[] {
  const asked: Asked[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://outpost.test");
      switch (url.pathname) {
        case "/api/portable/fetchable":
          return json(fetchable(answers.names ?? LISTS));
        case "/api/portable/inspect":
          return json(answers.inspection ?? { path: DRIVE, drive: null, fetched: [] });
        case "/api/portable/map-sizes": {
          const body = JSON.parse(String(init?.body)) as Asked;
          asked.push(body);
          return json({
            items: body.items.map((item) => ({ ...item, sizeBytes: 1500 * MB, error: null })),
            names: body.names.map(({ dataset }) => {
              const said = (answers.sizeOf ?? (() => 3 * MB))(dataset);
              return typeof said === "number" ? { dataset, sizeBytes: said, error: null } : { dataset, sizeBytes: null, error: said };
            }),
          });
        }
        default:
          return json({ error: { code: "not_found", message: "No such page." } }, 404);
      }
    }),
  );
  return asked;
}

const now: { names: PortableNamesChoice[]; maps: PortableMapChoice[]; sizes: Record<string, number> } = { names: [], maps: [], sizes: {} };
function Harness({ initial = [] }: { initial?: PortableNamesChoice[] }) {
  const [maps, setMaps] = useState<PortableMapChoice[]>([]);
  const [names, setNames] = useState<PortableNamesChoice[]>(initial);
  const [sizes, setSizes] = useState<Record<string, number>>({});
  Object.assign(now, { names, maps, sizes });
  return (
    <FetchStep
      targetPath={DRIVE}
      chosen={[]}
      onChange={() => {}}
      maps={maps}
      onMapsChange={setMaps}
      mapSizes={sizes}
      onMapSizes={setSizes}
      names={names}
      onNamesChange={setNames}
      earlierLeftOut={false}
      onLeaveEarlierOut={() => {}}
    />
  );
}

function wrap(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}

const field = () => screen.findByRole("searchbox", { name: "Country" });

afterEach(() => vi.unstubAllGlobals());

describe("place names to get for a drive", () => {
  it("offers the world's towns as a row, and a country's list once its name is typed", async () => {
    serve();
    wrap(<Harness />);
    expect(await screen.findByText("Place names")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Towns and cities of the world" })).toHaveAccessibleDescription(
      "Every town of more than 500 people · GeoNames, CC BY 4.0",
    );
    expect(screen.getByText("3 countries. Type a name to find one.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Spain" })).not.toBeInTheDocument();
    await userEvent.type(await field(), "fr");
    const section = within(screen.getByTestId("fetch-names"));
    expect(section.getByRole("checkbox", { name: "France" })).toBeInTheDocument();
    expect(section.getByRole("checkbox", { name: "French Guiana" })).toBeInTheDocument();
    expect(section.queryByRole("checkbox", { name: "Spain" })).not.toBeInTheDocument();
    await userEvent.clear(await field());
    await userEvent.type(await field(), "atlantis");
    expect(screen.getByText("No country by that name whose place names are not here already.")).toBeInTheDocument();
  });

  it("matches a name without its accents or capitals, the start of the name first", () => {
    const lists = [list("CI", "Côte d’Ivoire"), list("IE", "Ireland"), list("GB", "United Kingdom"), list("AE", "United Arab Emirates")];
    expect(namesMatching(lists, "cote").map((found) => found.name)).toEqual(["Côte d’Ivoire"]);
    expect(namesMatching(lists, "KING").map((found) => found.name)).toEqual(["United Kingdom"]);
    expect(namesMatching(lists, " ")).toEqual([]);
  });

  it("asks for sizes only on Check size, says who is asked, and adds up what is ticked", async () => {
    const asked = serve();
    wrap(<Harness />);
    await userEvent.type(await field(), "fran");
    const section = within(screen.getByTestId("fetch-names"));
    await userEvent.click(section.getByRole("checkbox", { name: "France" }));
    expect(now.names).toEqual([{ dataset: "FR" }]);
    expect(section.getByRole("checkbox", { name: "France" })).toHaveAccessibleDescription(/Size not checked$/);
    expect(screen.getByTestId("fetch-total")).toHaveTextContent("To download: 1 item, size not known.");
    expect(screen.getByTestId("fetch-maps-unsized")).toHaveTextContent(
      "Press Check size under Maps before going on: the drive’s free space is checked against what these take.",
    );
    expect(screen.getByText("Asks download.geonames.org how large it is. Nothing is downloaded yet.")).toBeInTheDocument();
    // Ticking asked no one.
    expect(asked).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Check size" }));
    await waitFor(() => expect(now.sizes).toEqual({ "names:FR": 3 * MB }));
    expect(asked).toEqual([{ items: [], names: [{ dataset: "FR" }] }]);
    expect(section.getByRole("checkbox", { name: "France" })).toHaveAccessibleDescription(/About 3\.00 MB$/);
    expect(screen.getByTestId("fetch-total")).toHaveTextContent("To download: 1 item, about 3.00 MB.");
    expect(screen.queryByRole("button", { name: "Check size" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("fetch-maps-unsized")).not.toBeInTheDocument();
  });

  it("asks about a map and a list on the one press, each of its own source", async () => {
    const asked = serve();
    wrap(<Harness />);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Towns and cities of the world" }));
    await userEvent.type(await screen.findByRole("searchbox", { name: "Country or area" }), "fran");
    await userEvent.click(within(screen.getByTestId("fetch-maps")).getAllByRole("checkbox", { name: "France" })[0]!);
    expect(
      screen.getByText("Asks build.protomaps.com and download.geonames.org how large each is. Nothing is downloaded yet."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Check size" }));
    await waitFor(() => expect(now.sizes).toEqual({ "map:france": 1500 * MB, "names:cities500": 3 * MB }));
    expect(asked).toEqual([{ items: [{ regionId: "france", part: "map" }], names: [{ dataset: "cities500" }] }]);
    expect(screen.getByTestId("fetch-total")).toHaveTextContent("To download: 2 items, about 1.50 GB.");
  });

  it("says which list could not be sized, and why", async () => {
    serve({ sizeOf: (dataset) => (dataset === "FR" ? "download.geonames.org answered 503 for this list. Try again later." : 3 * MB) });
    wrap(<Harness initial={[{ dataset: "FR" }, { dataset: "cities500" }]} />);
    await userEvent.click(await screen.findByRole("button", { name: "Check size" }));
    expect(await screen.findByText("The size of 1 item could not be checked")).toBeInTheDocument();
    expect(screen.getByText("Place names: France: download.geonames.org answered 503 for this list. Try again later.")).toBeInTheDocument();
    // Still to ask, and only of what has no size yet.
    expect(screen.getByRole("button", { name: "Check size" })).toBeInTheDocument();
    expect(now.sizes).toEqual({ "names:cities500": 3 * MB });
  });

  it("lists what an earlier write got with what the drive holds, kept unless unticked, and needing no size", async () => {
    serve({
      inspection: {
        path: DRIVE,
        drive: { format: "outpost-portable" },
        fetched: [
          {
            entryId: "names:FR",
            names: { dataset: "FR" },
            title: "Place names: France",
            sizeBytes: 3 * MB,
            kind: "places",
            licenseNote: null,
          },
        ],
      },
    });
    wrap(<Harness initial={[{ dataset: "FR" }]} />);
    const before = within(await screen.findByTestId("fetched-before"));
    const kept = before.getByRole("checkbox", { name: "Place names: France" });
    expect(kept).toBeChecked();
    expect(kept).toHaveAccessibleDescription(/^Kept/);
    // Not offered a second time, and nothing to size.
    await userEvent.type(await field(), "fran");
    expect(within(screen.getByTestId("fetch-names")).queryByRole("checkbox", { name: "France" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check size" })).not.toBeInTheDocument();
    expect(screen.getByTestId("fetch-total")).toHaveTextContent("Nothing chosen to download.");
    await userEvent.click(kept);
    expect(now.names).toEqual([]);
  });

  it("shows no place names section when every list is held here", async () => {
    serve({ names: [] });
    wrap(<Harness />);
    expect(await screen.findByText("Maps")).toBeInTheDocument();
    expect(screen.queryByTestId("fetch-names")).not.toBeInTheDocument();
  });
});
