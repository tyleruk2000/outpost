/** Heard on the radio: the marks on the map, the one card, the range view's outline, and the screen. */
import type { HeardReceiversResponse, HeardStation } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { oneHouseholdOf } from "@/features/households/test-support";
import { repeaterLayers } from "@/features/repeaters/map/layers";
import { FALLBACK_THEME } from "@/lib/map/palette";
import { HeardCard } from "./card";
import { HeardGroup, heardLayers } from "./heard";
import HeardPage from "./heard-page";
import { meshItem, stationItem } from "./items";
import { computeRange, type RangeReport } from "./range";
import { heardUnder, stationFeatures } from "./use-heard-on-map";
import { fromHome, pathWords } from "./words";

const now = Date.now();
const home = { lat: 51.5, lon: -0.1, name: "Home" };

const station = (patch: Partial<HeardStation> = {}): HeardStation => ({
  id: "s1",
  source: "aprs",
  key: "M0ABC-9",
  name: "M0ABC-9",
  kindWords: "Car",
  symbol: "/>",
  receiverId: "r1",
  lat: 51.6,
  lon: -0.1,
  altitude: null,
  course: 90,
  speed: 20,
  comment: "Walking test",
  direct: false,
  via: "M0DIG-3",
  firstAt: now - 3_600_000,
  lastAt: now - 120_000,
  positionAt: now - 120_000,
  reports: 3,
  pinned: false,
  pinName: null,
  details: {},
  ...patch,
});

const receivers: HeardReceiversResponse = {
  receivers: [
    {
      id: "r1",
      kind: "aprs",
      name: "Radio at home",
      host: "192.168.1.20",
      port: 8001,
      transport: "tcp",
      enabled: true,
      createdAt: now,
      status: {
        state: "connected",
        since: now,
        lastPacketAt: now - 60_000,
        packets: 12,
        positions: 9,
        malformed: 1,
        refused: 0,
        lastError: null,
        retryAt: null,
      },
    },
  ],
  right: { allowed: true, reason: "local", option: "OUTPOST_ALLOW_REMOTE_SETTINGS", inContainer: false },
  space: {
    stations: 1,
    reports: 3,
    bytes: 8192,
    bySource: {
      aprs: { stations: 1, reports: 3 },
      adsb: { stations: 0, reports: 0 },
      ais: { stations: 0, reports: 0 },
      mesh: { stations: 0, reports: 0 },
    },
  },
  aircraftHours: 0,
  pi: null,
};

afterEach(() => vi.unstubAllGlobals());

function wrap(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("marks on the map", () => {
  it("keeps the household's pinned stations apart, under their own name, and leaves out what has no position or was taken off", () => {
    const drawn = stationFeatures(
      [
        station(),
        station({ id: "s2", pinned: true, pinName: "Sam walking" }),
        station({ id: "s3", lat: null, lon: null }),
        station({ id: "s4", details: { killed: true } }),
      ],
      now,
    );
    expect(drawn.marks.features).toHaveLength(1);
    expect(drawn.pinned.features).toHaveLength(1);
    expect(String(drawn.pinned.features[0]!.properties.label)).toMatch(/^Sam walking\n2 minutes ago$/);
    expect(drawn.marks.features[0]!.properties).toMatchObject({ source: "aprs", fade: 1 });
  });

  it("says how a report came, and how far from home", () => {
    expect(pathWords(station())).toBe("Heard through M0DIG-3");
    expect(pathWords(station({ direct: true, via: null }))).toBe("Heard directly");
    expect(pathWords(station({ via: "WIDE1" }))).toMatch(/did not give its callsign/);
    expect(fromHome(home, { lat: 51.6, lon: -0.1 })).toMatch(/^11\.\d km 0° N from home$/);
    expect(fromHome(null, { lat: 51.6, lon: -0.1 })).toBeNull();
  });
});

describe("several sources on the map at once", () => {
  const layers = heardLayers(FALLBACK_THEME.light);
  const layout = (id: string) => (layers.find((layer) => layer.id === id) as { layout?: Record<string, unknown> }).layout ?? {};

  it("drops a count's words where they would run into other words, keeping its disc", () => {
    for (const source of ["mesh", "aprs", "adsb", "ais"]) {
      expect(layout(`o-heard-${source}-count-label`)["text-allow-overlap"]).toBe(false);
      expect(layers.some((layer) => layer.id === `o-heard-${source}-count`)).toBe(true);
    }
  });

  it("writes each count's number in its disc, always, so that it stands for the words where they give way (outpost-6dsx)", () => {
    for (const source of ["mesh", "aprs", "adsb", "ais"]) {
      const number = layers.find((layer) => layer.id === `o-heard-${source}-count-number`) as
        | { filter: unknown; layout: Record<string, unknown> }
        | undefined;
      expect(number, source).toBeDefined();
      expect(number!.filter).toEqual(["has", "point_count"]);
      expect(number!.layout["text-field"]).toEqual(["get", "point_count_abbreviated"]);
      // In its disc whatever else is near, taking its place there, so that other words give way to it.
      expect(number!.layout["text-allow-overlap"]).toBe(true);
      expect(number!.layout["text-ignore-placement"]).toBe(false);
    }
  });

  it("draws every source's words over every source's discs, so that one source's marks never cover another's words", () => {
    const discs = layers.flatMap((layer, index) =>
      layer.type === "circle" && /^o-heard-(mesh|aprs|adsb|ais|pinned)-/.test(layer.id) ? [index] : [],
    );
    const words = layers.flatMap((layer, index) =>
      layer.type === "symbol" && /^o-heard-(mesh|aprs|adsb|ais|pinned)-/.test(layer.id) ? [index] : [],
    );
    expect(Math.min(...words)).toBeGreaterThan(Math.max(...discs));
  });

  it("edges each station's mark in ink, under its page-coloured ring, so that APRS's orange stands out on a walk's (outpost-dz4h)", () => {
    for (const source of ["mesh", "aprs", "adsb", "ais"]) {
      const edge = layers.findIndex((layer) => layer.id === `o-heard-${source}-edge`);
      const point = layers.findIndex((layer) => layer.id === `o-heard-${source}-point`);
      expect(edge, source).toBeGreaterThanOrEqual(0);
      expect(edge, "beneath the mark").toBe(point - 1);
      const paint = (layers[edge] as { paint: Record<string, unknown> }).paint;
      const mark = (layers[point] as { paint: Record<string, unknown> }).paint;
      expect(paint["circle-color"]).toBe(FALLBACK_THEME.light.ink);
      // Reaching past the mark and its ring, so that a hairline of ink shows round them.
      expect(paint["circle-radius"] as number).toBeGreaterThan((mark["circle-radius"] as number) + (mark["circle-stroke-width"] as number));
    }
  });

  it("has a repeater count's number take its place, so that the words of the layers under it give way", () => {
    const cell = repeaterLayers(FALLBACK_THEME.light).find((layer) => layer.id === "o-repeaters-cell-label") as {
      layout: Record<string, unknown>;
    };
    expect(cell.layout["text-ignore-placement"]).toBe(false);
  });
});

describe("the group in Layers", () => {
  it("names each source's switch by the source alone, however many it has on the map, and gives the count as its description", () => {
    const source = (count: number | null, on: boolean) => ({ id: "aprs" as const, label: "APRS", count, on, onChange: () => {} });
    const { rerender } = render(<HeardGroup sources={[source(null, false)]} />);
    expect(screen.getByRole("switch", { name: "APRS" })).not.toHaveAccessibleDescription();
    rerender(<HeardGroup sources={[source(300, true)]} />);
    const on = screen.getByRole("switch", { name: "APRS" });
    expect(on).toHaveAccessibleName("APRS");
    expect(on).toHaveAccessibleDescription("300 on the map");
  });
});

describe("a press on the map", () => {
  it("opens a mark pressed on its words as on its dot, prefers the dot, and tells a count and a miss apart", () => {
    const mark = (layer: string, id: string) => ({ layer, properties: { id, source: "aprs" } });
    expect(heardUnder([mark("o-heard-aprs-label", "s1")])).toEqual({ source: "aprs", id: "s1" });
    expect(heardUnder([mark("o-heard-pinned-label", "s2")])).toEqual({ source: "aprs", id: "s2" });
    expect(heardUnder([mark("o-heard-aprs-label", "s1"), mark("o-heard-aprs-point", "s3")])).toEqual({ source: "aprs", id: "s3" });
    expect(heardUnder([{ layer: "o-heard-adsb-count-label", properties: {} }])).toBe("count");
    expect(heardUnder([{ layer: "o-heard-adsb-count", properties: {} }])).toBe("count");
    expect(heardUnder([])).toBeNull();
  });
});

describe("the one card", () => {
  it("has the same parts, in the same order, for a station and for a mesh radio", () => {
    const tools = { measure: vi.fn(), sight: vi.fn(), range: vi.fn(), sun: vi.fn() };
    const { unmount } = wrap(
      <HeardCard item={stationItem(station(), receivers.receivers, [])} home={home} tools={tools} onClose={() => undefined} />,
    );
    expect(screen.getByText(/Heard by Radio at home/)).toBeInTheDocument();
    expect(screen.getByText("Last heard 2 minutes ago")).toBeInTheDocument();
    expect(screen.getByText(/from home$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Measure from here/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pin as one of ours/ })).toBeInTheDocument();
    screen.getByRole("button", { name: /Sun times/ }).click();
    expect(tools.sun).toHaveBeenCalledWith({ lat: 51.6, lon: -0.1 }, "M0ABC-9");
    unmount();
    wrap(
      <HeardCard
        item={meshItem(
          {
            id: "!a1",
            transport: "meshtastic",
            shortName: "SAM",
            longName: "Sam",
            onMap: true,
            at: now - 60_000,
            position: { lat: 51.55, lon: -0.1, altitude: null },
          },
          "Sam",
        )}
        home={home}
        tools={tools}
        onClose={() => undefined}
      />,
    );
    expect(screen.getByText(/Heard by the mesh radio link/)).toBeInTheDocument();
    expect(screen.getByText("Only its last position is kept.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pin as one of ours/ })).toBeNull();
  });

  it("says what a mark is and which source heard it, but not the same word twice", () => {
    const line = (item: Parameters<typeof HeardCard>[0]["item"]) => {
      const { container, unmount } = wrap(<HeardCard item={item} home={home} onClose={() => undefined} />);
      const text = container.querySelector(".outpost-map-card p")?.textContent ?? container.querySelector("p")!.textContent;
      unmount();
      return text;
    };
    expect(line(stationItem(station(), receivers.receivers, []))).toBe("Car · , APRS");
    // An aircraft's kind and its source are both "Aircraft": the card said "Aircraft · Aircraft".
    expect(line(stationItem(station({ source: "adsb", kindWords: "Aircraft", name: "EIN123" }), receivers.receivers, []))).toBe("Aircraft");
    expect(
      line(
        meshItem(
          {
            id: "!a1",
            transport: "meshtastic",
            shortName: "SAM",
            longName: "Sam",
            onMap: true,
            at: now,
            position: { lat: 51.55, lon: -0.1, altitude: null },
          },
          "Sam",
        ),
      ),
    ).toBe("Mesh radio");
    expect(line(stationItem(station({ source: "ais", kindWords: "Cargo ship", name: "EVER GIVEN" }), receivers.receivers, []))).toBe(
      "Cargo ship · , Ships",
    );
  });
});

describe("the range view", () => {
  const report = (lat: number, lon: number, patch: Partial<RangeReport> = {}): RangeReport => ({
    at: now,
    lat,
    lon,
    altitude: null,
    receiverId: "r1",
    direct: true,
    via: null,
    snr: null,
    rssi: null,
    hops: null,
    stationId: "s1",
    name: "M0ABC-9",
    source: "aprs",
    ...patch,
  });

  it("joins the furthest direct report in each direction, and keeps digipeated ones apart", () => {
    const result = computeRange(
      [
        report(51.6, -0.1),
        report(51.55, -0.1),
        report(51.5, 0.05),
        report(51.4, -0.1),
        report(51.5, -0.3, { direct: false, via: "M0DIG-3" }),
      ],
      home,
    );
    expect(result.sectorsHeard).toBe(3);
    expect(result.outline).toHaveLength(4);
    expect(result.outline[0]).toEqual(result.outline.at(-1));
    expect(result.furthest?.lat).toBe(51.6);
    expect(result.via.get("M0DIG-3")).toHaveLength(1);
  });

  it("counts a mesh report through other radios apart, and one that does not say as unknown", () => {
    const result = computeRange(
      [report(51.6, -0.1, { source: "mesh", hops: 2 }), report(51.55, -0.1, { source: "mesh", hops: null })],
      home,
    );
    expect(result.direct).toHaveLength(1);
    expect(result.unknownHops).toBe(1);
    expect(result.outline).toEqual([]);
  });
});

describe("the screen", () => {
  it("lists the receivers, what was heard, and marks every command in the guides as tried or untried", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://outpost.test");
        const body =
          url.pathname === "/api/heard/receivers"
            ? receivers
            : url.pathname === "/api/heard/stations"
              ? { stations: url.searchParams.get("source") === "aprs" ? [station()] : [] }
              : url.pathname === "/api/households"
                ? oneHouseholdOf([{ id: "h", name: "Home", icon: "home", lat: 51.5, lon: -0.1, createdAt: 1 }])
                : url.pathname === "/api/maps/markers"
                  ? { markers: [{ id: "h", name: "Home", icon: "home", lat: 51.5, lon: -0.1, createdAt: 1 }] }
                  : url.pathname === "/api/heard/reports"
                    ? { reports: [], limited: false }
                    : url.pathname === "/api/heard/range-tests"
                      ? { tests: [] }
                      : url.pathname === "/api/settings"
                        ? { settings: { "heard.aircraftHours": 0 } }
                        : {};
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    wrap(<HeardPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Heard on the radio" })).toBeInTheDocument();
    expect(await screen.findByText("Connected to 192.168.1.20:8001.")).toBeInTheDocument();
    expect(screen.getByText(/1 could not be read and were dropped/)).toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "APRS heard" });
    expect(within(list).getByText("M0ABC-9")).toBeInTheDocument();
    expect(within(list).getByText(/from home/)).toBeInTheDocument();
    expect(within(list).getByText(/by Radio at home/)).toBeInTheDocument();
    for (const block of document.querySelectorAll("pre")) {
      const note = block.parentElement?.nextElementSibling?.textContent ?? "";
      expect(note).toMatch(/^(Tried|Untried)/);
    }
    // The one licence line every radio screen has (packages/shared/src/radio-licence.ts), not one of this screen's own.
    expect(screen.queryByText(/Listening only\./)).not.toBeInTheDocument();
    const lines = [...document.querySelectorAll("[data-licence-line]")].map((line) => line.getAttribute("data-licence-line"));
    // The page's own (aircraft and ships among what it hears), then the APRS tab's.
    expect(lines.slice(0, 2)).toEqual(["listen-restricted", "listen"]);
    expect(screen.getAllByText(/the law limits what may be listened to and passed on/).length).toBeGreaterThan(0);
    // The APRS tab's line says something the page's does not, so it stays; Aircraft and Ships would repeat it word for word.
    const sources = screen.getByRole("tablist", { name: "Which source" });
    const panelOf = (tab: RegExp) => {
      const id = within(sources).getByRole("tab", { name: tab }).getAttribute("aria-controls");
      return document.getElementById(id ?? "")!;
    };
    expect(panelOf(/^APRS/).querySelector("[data-licence-line]")).not.toBeNull();
    for (const tab of [/^Aircraft/, /^Ships/]) {
      await userEvent.click(within(sources).getByRole("tab", { name: tab }));
      expect(within(sources).getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
      expect(panelOf(tab).querySelector("[data-licence-line]")).toBeNull();
      expect(panelOf(tab).textContent).not.toMatch(/the law limits what may be listened to/);
    }
  });

  it("names an empty list in its own words, APRS in capitals", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://outpost.test");
        const body =
          url.pathname === "/api/heard/receivers"
            ? receivers
            : url.pathname === "/api/heard/stations"
              ? { stations: [] }
              : url.pathname === "/api/heard/reports"
                ? { reports: [], limited: false }
                : url.pathname === "/api/heard/range-tests"
                  ? { tests: [] }
                  : url.pathname === "/api/settings"
                    ? { settings: {} }
                    : {};
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    wrap(<HeardPage />);
    expect(await screen.findByRole("heading", { level: 3, name: "No APRS stations heard yet" })).toBeInTheDocument();
    // Its sentence too: "an APRS receiver", and the others in lower case mid-sentence. It said "What a APRS receiver
    // hears" and "What a Aircraft (ADS-B) receiver hears".
    expect(screen.getByText(/^What an APRS receiver hears is listed here/)).toBeInTheDocument();
    const user = userEvent.setup();
    const sources = screen.getByRole("tablist", { name: "Which source" });
    await user.click(within(sources).getByRole("tab", { name: /^Aircraft/ }));
    expect(await screen.findByText(/^What an aircraft \(ADS-B\) receiver hears is listed here/)).toBeInTheDocument();
    await user.click(within(sources).getByRole("tab", { name: /^Ships/ }));
    expect(await screen.findByText(/^What a ship \(AIS\) receiver hears is listed here/)).toBeInTheDocument();
  });
});
