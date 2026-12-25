/**
 * The whole-coverage view from a point: which of the repeaters held stand inside the estimated range drawn from it.
 * Every figure is made up; the range is the fixture the range's own tests use.
 */
import type { RepeaterDto } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { drawnRange } from "@/features/repeaters/map/range";
import { rangeFixture } from "@/features/repeaters/map/range-fixture";
import { api } from "@/lib/api";
import { RangeRepeaters, REPEATERS_CHECKED_MOST, repeatersInRange } from "./range-repeaters";

vi.mock("@/lib/api", () => ({
  api: { get: vi.fn() },
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  ApiError: class extends Error {},
}));
const asked = vi.mocked(api.get);

const AT = { lat: 57, lon: -3.4 };
/** A place a distance from the point along a bearing: near enough over a few tens of kilometres. */
function away(bearingDeg: number, meters: number): { lat: number; lon: number } {
  const north = (meters * Math.cos((bearingDeg * Math.PI) / 180)) / 111_195;
  const east = (meters * Math.sin((bearingDeg * Math.PI) / 180)) / (111_195 * Math.cos((AT.lat * Math.PI) / 180));
  return { lat: AT.lat + north, lon: AT.lon + east };
}
const repeater = (callsign: string, at: { lat: number; lon: number } | null, outputHz = 145_750_000): RepeaterDto =>
  ({ id: callsign.toLowerCase(), callsign, outputHz, lat: at?.lat ?? null, lon: at?.lon ?? null, status: "operational" }) as RepeaterDto;

/** In sight to 18 km on the eastern half of the compass and to 6 km on the western. */
const sight = () => rangeFixture("terrain", { seen: (bearing, meters) => meters <= (bearing < 180 ? 18_000 : 6_000) }, AT);
/** A 2 m handheld's reach: strong to 10 km, good to 20 km, weak to 40 km east and 25 km west. */
const reach = () =>
  drawnRange(
    rangeFixture(
      "terrain",
      {
        seen: (bearing, meters) => meters <= (bearing < 180 ? 18_000 : 6_000),
        reach: {
          radio: "vhf",
          level: (bearing, meters) => (meters <= 10_000 ? 3 : meters <= 20_000 ? 2 : meters <= (bearing < 180 ? 40_000 : 25_000) ? 1 : 0),
        },
      },
      AT,
    ),
  );

const HELD = [
  repeater("GB3EA", away(90, 8_000)),
  repeater("GB3WE", away(270, 9_000), 433_000_000),
  repeater("GB3NR", away(270, 5_000)),
  repeater("GB3FA", away(45, 30_000)),
  repeater("GB3NO", null),
];

describe("which repeaters stand inside a range", () => {
  it("takes those whose listed position is on ground in sight, nearest first, and leaves out the rest and those with no position", () => {
    const inside = repeatersInRange(sight(), HELD);
    expect(inside.map((each) => each.repeater.callsign)).toEqual(["GB3NR", "GB3EA"]);
    expect(inside[1]!.meters).toBeGreaterThan(7_900);
    expect(inside[1]!.meters).toBeLessThan(8_100);
    expect(Math.round(inside[1]!.bearingDeg)).toBe(90);
    // Line of sight has no strengths.
    expect(inside.every((each) => each.level === null)).toBe(true);
  });

  it("with a radio's reach, takes those the reach covers and says how strong it is there", () => {
    const inside = repeatersInRange(reach(), HELD);
    expect(inside.map((each) => [each.repeater.callsign, each.level])).toEqual([
      ["GB3NR", 3],
      ["GB3EA", 3],
      ["GB3WE", 3],
      ["GB3FA", 1],
    ]);
    // Beyond the reach on the western side, inside it on the eastern.
    expect(repeatersInRange(reach(), [repeater("GB3FW", away(270, 30_000))])).toEqual([]);
  });

  it("with no terrain, takes those within the smooth-Earth horizon, the plain circle that is drawn", () => {
    const flat = rangeFixture("none", {}, AT);
    expect(
      repeatersInRange(flat, [repeater("GB3IN", away(200, 17_000)), repeater("GB3OUT", away(200, 19_500))]).map(
        (each) => each.repeater.callsign,
      ),
    ).toEqual(["GB3IN"]);
  });
});

function serve(repeaters: RepeaterDto[], options: { withPosition?: number; total?: number } = {}) {
  asked.mockImplementation(((path: string, query?: Record<string, unknown>) => {
    if (path === "/api/repeaters/overview")
      return Promise.resolve({ lists: [], ownCount: 0, total: 5, withPosition: options.withPosition ?? 4, bands: {}, modes: {} });
    if (path === "/api/repeaters") {
      const offset = Number(query?.offset ?? 0);
      return Promise.resolve({ total: options.total ?? repeaters.length, withoutPosition: 0, repeaters: offset === 0 ? repeaters : [] });
    }
    return Promise.reject(new Error(`not expected: ${path}`));
  }) as never);
}
const show = (range = reach()) =>
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RangeRepeaters range={range} station="a handheld" />
      </QueryClientProvider>
    </MemoryRouter>,
  );

beforeEach(() => {
  asked.mockReset();
});

describe("the repeaters inside a point's range, on its card", () => {
  it("counts them, asking only for those within the furthest reach and not off air, and lists them when opened", async () => {
    serve(HELD.filter((each) => each.lat !== null));
    show();
    const button = await screen.findByRole("button", { name: "4 repeaters inside this range" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    const listCall = asked.mock.calls.find(([path]) => path === "/api/repeaters")!;
    expect(listCall[1]).toMatchObject({ near: "57.00000,-3.40000", withinKm: 40, hideOffAir: "1", limit: 200, offset: 0 });
    expect(screen.queryByRole("list", { name: "Repeaters inside this range" })).not.toBeInTheDocument();
    fireEvent.click(button);
    const rows = within(screen.getByRole("list", { name: "Repeaters inside this range" })).getAllByRole("listitem");
    expect(rows.map((row) => within(row).getByRole("link").textContent)).toEqual(["GB3NR", "GB3EA", "GB3WE", "GB3FA"]);
    expect(within(rows[0]!).getByRole("link")).toHaveAttribute("href", "/radio/repeaters/gb3nr");
    expect(rows[0]).toHaveTextContent("145.7500 MHz");
    expect(rows[0]).toHaveTextContent(/(4\.99|5\.0\d) km/);
    expect(rows[0]).toHaveTextContent("270° W (true)");
    expect(rows[0]).toHaveTextContent("strong");
    expect(rows[3]).toHaveTextContent("weak");
    // What the count is, and is not.
    expect(screen.getByText(/listed position/)).toHaveTextContent("a handheld");
    expect(screen.getByText(/listed position/)).toHaveTextContent("2 m handheld");
  });

  it("says one, and says none, in plain words", async () => {
    serve([HELD[0]!]);
    const { unmount } = show();
    expect(await screen.findByRole("button", { name: "1 repeater inside this range" })).toBeInTheDocument();
    unmount();
    serve([repeater("GB3FW", away(270, 30_000))]);
    show();
    expect(await screen.findByText("None of the repeaters held stands inside this range.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /inside this range/ })).not.toBeInTheDocument();
  });

  it("shows and asks nothing more where no repeater with a position is held", async () => {
    serve([], { withPosition: 0 });
    const { container } = show();
    await waitFor(() => expect(asked.mock.calls.some(([path]) => path === "/api/repeaters/overview")).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked.mock.calls.filter(([path]) => path === "/api/repeaters")).toHaveLength(0);
    expect(container).toBeEmptyDOMElement();
  });

  it("says so when more are held nearby than it checks", async () => {
    serve([HELD[0]!], { total: REPEATERS_CHECKED_MOST + 30 });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "1 repeater inside this range" }));
    expect(screen.getByText(/Only the nearest/)).toHaveTextContent(`Only the nearest ${REPEATERS_CHECKED_MOST} were checked`);
  });

  it("says when the repeaters could not be read, with a way to try again", async () => {
    asked.mockImplementation(((path: string) =>
      path === "/api/repeaters/overview"
        ? Promise.resolve({ lists: [], ownCount: 0, total: 5, withPosition: 4, bands: {}, modes: {} })
        : Promise.reject(new Error("The database is busy."))) as never);
    show();
    expect(await screen.findByText(/The repeaters inside this range could not be counted/)).toHaveTextContent("The database is busy.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
