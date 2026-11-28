/** The repeaters' map marks, the printed sheet, distances in the chosen units, and the screen's state kept in its address. */
import type { RepeaterDto, RepeaterListDto } from "@outpost/shared";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { contentText, renderPdf } from "@/features/print-kit";
import { fakeApi, renderScreen } from "../manage/test-support";
import { bandShape, drawRepeaterImage, repeaterImageId } from "./map/band-shapes";
import { repeatersData } from "./map/layers";
import { repeatersDocument } from "./print";
import RepeatersPage from "./repeaters-page";
import { distanceText, withinOptions, withinText } from "./units";

const repeater = (over: Partial<RepeaterDto>): RepeaterDto =>
  ({
    id: "r1",
    callsign: "QZ3AB",
    outputHz: 145_662_500,
    inputHz: 145_062_500,
    band: "2m",
    modes: ["fm"],
    ctcssHz: 94.8,
    dcsCode: null,
    dmrColourCode: null,
    talkgroups: "",
    accessNote: "",
    channel: "",
    place: "THORNWICK",
    region: "",
    country: "",
    lat: 54.521,
    lon: -3.123,
    locator: "IO84KM",
    positionPrecisionMeters: null,
    antennaMeters: null,
    keeper: "",
    status: "operational",
    statusText: "",
    notes: "",
    listId: "l1",
    edited: false,
    ...over,
  }) as unknown as RepeaterDto;

const list = { id: "l1", name: "North list", source: "A made-up society", dataDate: Date.UTC(2026, 9, 1) } as RepeaterListDto;

describe("the marks on the repeaters' map", () => {
  it("draws each band by its shape, hollow when listed as not operational", () => {
    expect(["2m", "70cm", "6m", "10m", "23cm", "13cm", "4m", "other"].map((band) => bandShape(band as RepeaterDto["band"]))).toEqual([
      "circle",
      "square",
      "triangle",
      "triangle",
      "diamond",
      "diamond",
      "other",
      "other",
    ]);
    const data = repeatersData(
      {
        total: 2,
        cells: [],
        points: [
          { id: "a", callsign: "A", lat: 54, lon: -3, outputHz: 430_000_000, band: "70cm", status: "off-air" },
          { id: "b", callsign: "B", lat: 54, lon: -3, outputHz: 145_000_000, band: "2m", status: "operational" },
        ],
      },
      null,
      { centre: { lat: 54, lon: -3 }, meters: 25_000 },
    );
    expect(data.features.map((feature) => [feature.properties.kind, feature.properties.shape, feature.properties.offAir])).toEqual([
      ["within", undefined, undefined],
      ["point", "square", true],
      ["point", "circle", false],
    ]);
    expect(data.features[0]!.geometry.type).toBe("LineString");
    // Names that are not a repeater's mark are left to the map's other pictures.
    expect(drawRepeaterImage("place-home-teal", 2)).toBeNull();
    expect(repeaterImageId("square", "#111111", "#111111", "#ffffff")).toBe("repeater-square|#111111|#111111|#ffffff");
  });

  it("writes distances in miles where heights are in feet, and offers the within distances in the same units", () => {
    expect(distanceText(9290, "m")).toBe("9.29 km");
    expect(distanceText(9290, "ft")).toBe("5.77 mi");
    expect(withinOptions("ft").map((option) => option.label)).toEqual(["5 mi", "10 mi", "25 mi", "50 mi", "100 mi", "200 mi"]);
    expect(withinText(40.2336, "ft")).toBe("25 mi");
    expect(withinText(25, "m")).toBe("25 km");
  });
});

describe("the printed list", () => {
  it("gives each repeater's callsign, frequency, shift, tone, place, distance and bearing, and where it came from", async () => {
    const document = repeatersDocument({
      repeaters: [repeater({ distanceMeters: 9290, bearingDegrees: 179 }), repeater({ id: "r2", callsign: "QZ7CD", lat: null, lon: null })],
      lists: new Map([["l1", list]]),
      order: "nearest to Home first",
      from: "Home",
      filters: ["2 m"],
      total: 2,
      distance: (meters) => distanceText(meters, "m"),
      made: new Date(Date.UTC(2026, 10, 24)),
      paper: "a4",
    });
    const text = contentText(document.content);
    for (const words of ["QZ3AB", "145.6625", "-0.6 MHz", "CTCSS 94.8 Hz", "THORNWICK", "9.29 km, 179° S", "Distance, bearing (true)"])
      expect(text).toContain(words);
    expect(text).toContain("2 repeaters, nearest to Home first. Filters: 2 m.");
    expect(text).toContain("no position");
    expect(text).toContain("A made-up society, data of 1 Oct 2026");
    expect((await renderPdf(document)).pages).toBe(1);
  });
});

describe("the repeaters screen", () => {
  it("reads its filters and place from the address, and says what matched nothing in words", async () => {
    fakeApi({
      "GET /api/maps/markers": { markers: [] },
      "GET /api/repeaters/overview": {
        total: 6,
        withPosition: 6,
        ownCount: 0,
        lists: [],
        bands: { "2m": 2, "70cm": 4 },
        modes: { fm: 6 },
      },
      "GET /api/repeaters": { total: 0, withoutPosition: 0, repeaters: [] },
      "GET /api/repeaters/sources": { regions: [], sources: [], problems: [] },
      "GET /api/repeaters/overlay": { total: 0, points: [], cells: [] },
      "GET /api/maps/sources": { hasTiles: false, attributions: [], imagery: [] },
      "GET /api/maps/overview": { regions: [] },
    });
    renderScreen(<RepeatersPage />, "/radio/repeaters?q=zzzz&band=2m&within=25&from=point:54.45,-2.95");
    expect(await screen.findByText("Nothing matches “zzzz”.")).toBeInTheDocument();
    expect(screen.getByText(/Filters on: 2 m; within 25 km of a point on the map \(54\.45, -2\.95\)\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear the filters" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Measure from" })).toHaveTextContent("A point on the map (54.45, -2.95)");
    expect(screen.getByRole("searchbox", { name: "Find" })).toHaveValue("zzzz");
    // On a phone the band, mode, distance and sort are folded under More filters, which says how many of them are on:
    // open from the first here, since two of them are.
    const more = screen.getByRole("button", { name: "More filters (2 on)" });
    expect(more).toHaveAttribute("aria-expanded", "true");
    // aria-controls names the whole folded region: the band, mode, distance, sort and not-operational all in it.
    const region = document.getElementById(more.getAttribute("aria-controls")!)!;
    for (const name of ["Band", "Mode", "Within", "Sort"]) expect(within(region).getByText(name)).toBeInTheDocument();
    expect(within(region).getByText("Leave out those listed as not operational")).toBeInTheDocument();
    expect(region.className).not.toMatch(/max-md:hidden/);
    await userEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(region.className).toMatch(/max-md:hidden/);
  });

  it("on a phone keeps one list's filter in sight outside the fold, and counts a sort asked for, opening the fold", async () => {
    fakeApi({
      "GET /api/maps/markers": { markers: [] },
      "GET /api/repeaters/overview": {
        total: 6,
        withPosition: 6,
        ownCount: 0,
        lists: [],
        bands: { "2m": 2, "70cm": 4 },
        modes: { fm: 6 },
      },
      "GET /api/repeaters": { total: 0, withoutPosition: 0, repeaters: [] },
      "GET /api/repeaters/sources": { regions: [], sources: [], problems: [] },
      "GET /api/repeaters/overlay": { total: 0, points: [], cells: [] },
      "GET /api/maps/sources": { hasTiles: false, attributions: [], imagery: [] },
      "GET /api/maps/overview": { regions: [] },
    });
    renderScreen(<RepeatersPage />, "/radio/repeaters?list=l1&sort=frequency");
    const more = await screen.findByRole("button", { name: "More filters (1 on)" });
    expect(more).toHaveAttribute("aria-expanded", "true");
    const region = document.getElementById(more.getAttribute("aria-controls")!)!;
    const showAll = screen.getByRole("button", { name: /Showing one list only/ });
    expect(region.contains(showAll)).toBe(false);
    await userEvent.click(more);
    expect(region.className).toMatch(/max-md:hidden/);
    expect(showAll.closest("[class*='max-md:hidden']")).toBeNull();
  });

  it("says the first list ever got is imported, though the screen behind the dialog changes from empty to the list", async () => {
    let imported = false;
    const overview = () => ({
      total: imported ? 6 : 0,
      withPosition: imported ? 6 : 0,
      ownCount: 0,
      lists: imported ? [{ ...list, count: 6, fetched: { sourceId: "north-list" } }] : [],
      bands: imported ? { "2m": 6 } : {},
      modes: imported ? { fm: 6 } : {},
    });
    const source = {
      id: "north-list",
      region: "world",
      publisher: "A made-up society",
      name: "North list",
      covers: "A made-up hillside.",
      pageUrl: "https://lists.example.org/repeaters",
      kind: "fetch",
      why: "It offers the file to anyone.",
      termsUrl: "https://example.org/terms",
      termsNote: "Read: nothing forbids it.",
      termsRead: "2026-11-16",
      attribution: "",
      held: null,
      fetch: { host: "lists.example.org", url: "https://lists.example.org/north.csv", waitSeconds: 10 },
      steps: [],
    };
    const preview = {
      fileName: "north.csv",
      sizeBytes: 1500,
      format: "etcc-status",
      formatName: "RSGB ETCC list",
      columns: ["callsign"],
      mapping: { callsign: "callsign" },
      rows: 6,
      usable: 6,
      skippedCount: 0,
      skipped: [],
      sample: [{ ...repeater({}), line: 2 }],
      withPosition: 6,
      approximatePositions: 0,
      bands: { "2m": 6 },
      warnings: [],
      update: null,
      duplicates: { held: 0, heldByHand: 0, withinFile: 0, possible: 0, examples: [] },
    };
    const token = "a".repeat(32);
    fakeApi({
      "GET /api/maps/markers": { markers: [] },
      "GET /api/repeaters/overview": () => overview(),
      "GET /api/repeaters": () => ({ total: imported ? 1 : 0, withoutPosition: 0, repeaters: imported ? [repeater({})] : [] }),
      "GET /api/repeaters/sources": { regions: [{ id: "world", name: "Worldwide", bbox: null }], sources: [source], problems: [] },
      "GET /api/repeaters/overlay": { total: 0, points: [], cells: [] },
      "GET /api/maps/sources": { hasTiles: false, attributions: [], imagery: [] },
      "GET /api/maps/overview": { regions: [] },
      "POST /api/repeaters/sources/north-list/fetch": {
        fetched: {
          token,
          sourceId: "north-list",
          url: source.fetch.url,
          fetchedAt: Date.UTC(2026, 10, 24),
          dataDate: Date.UTC(2026, 10, 1),
          sizeBytes: 1500,
          fileName: "north.csv",
          listId: null,
          keptForMs: 1_800_000,
        },
        preview,
      },
      [`POST /api/repeaters/fetched/${token}/import`]: () => {
        imported = true;
        return {
          list: { ...list, count: 6 },
          added: 6,
          updated: 0,
          unchanged: 0,
          removed: 0,
          keptEdits: 0,
          replacedEdits: 0,
          skipped: 0,
          duplicatesSetAside: 0,
          heldSetAside: 0,
          carriedEdits: 0,
        };
      },
    });
    const user = userEvent.setup();
    renderScreen(<RepeatersPage />, "/radio/repeaters");
    expect(await screen.findByRole("heading", { name: "No repeaters yet" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Get the list" }));
    const dialog = await screen.findByRole("dialog", { name: "Import a list of repeaters" });
    await user.click(within(dialog).getByRole("button", { name: "Import 6 repeaters" }));
    // The list is behind the dialog now, and the dialog is the same one, saying what was kept.
    expect(await screen.findByText("“North list” is imported")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "No repeaters yet" })).toBeNull();
    expect(screen.queryByText(/Nothing is kept until you import it/)).toBeNull();
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Done" })).toBeInTheDocument();
  });
});
