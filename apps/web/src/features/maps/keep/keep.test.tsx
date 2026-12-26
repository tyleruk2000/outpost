/**
 * "Keep a map of…" on a phone: the field is in the bar with its rows under it (a town gives the
 * part of its country and the whole country), the sheet holds the other ways to say where, and a
 * place chosen gives the sheet to Keep a map's next step.
 */
import type { MapDataWhereResult } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeepBar, KeepSheet, keepRows } from "./keep-task";
import { type KeepMap, useKeepMap } from "./use-keep-map";

afterEach(() => vi.unstubAllGlobals());

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter>{node}</MemoryRouter>
  </QueryClientProvider>
);

const CHAMONIX: MapDataWhereResult = {
  type: "town",
  name: "Chamonix-Mont-Blanc",
  country: "FR",
  countryName: "France",
  regionId: "europe/france",
  part: { regionId: "europe/france/rhone-alpes", name: "Rhône-Alpes" },
  bbox: [-5, 41, 10, 51],
  lat: 45.92,
  lon: 6.87,
};
const FRANCE: MapDataWhereResult = { ...CHAMONIX, type: "country", name: "France", part: null, lat: null, lon: null };

function Keeping({ onKeep, centre = null }: { onKeep: (keep: KeepMap) => void; centre?: { lat: number; lon: number } | null }) {
  const keep = useKeepMap();
  onKeep(keep);
  if (!keep.active)
    return (
      <button type="button" onClick={() => keep.start(centre)}>
        Take it up
      </button>
    );
  return (
    <>
      <KeepBar keep={keep} onClose={keep.stop} />
      {keep.chosen ? null : <KeepSheet keep={keep} centre={keep.centre} onDraw={() => {}} onImport={() => {}} />}
    </>
  );
}

describe("Keep a map of… on a phone", () => {
  it("gives a town's part of its country and the whole country as two rows, and a country as one", () => {
    expect(keepRows(CHAMONIX).map((row) => [row.title, row.detail, row.part])).toEqual([
      ["Rhône-Alpes", "Chamonix-Mont-Blanc is in Rhône-Alpes, France", true],
      ["All of France", "Chamonix-Mont-Blanc is in France", false],
    ]);
    expect(keepRows(FRANCE).map((row) => row.title)).toEqual(["France"]);
  });

  it("has its field in the bar and its rows under it, found on this device; a row chosen gives the place to the next step", async () => {
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        asked.push(url);
        if (url.includes("/api/maps/data/where")) return Response.json({ results: [CHAMONIX], regionsListed: true });
        return Response.json({});
      }),
    );
    let keep: KeepMap | null = null;
    render(wrap(<Keeping onKeep={(next) => (keep = next)} />));
    await userEvent.click(screen.getByRole("button", { name: "Take it up" }));
    const field = screen.getByRole("searchbox", { name: "Keep a map of… a country, region or town" });
    expect(field).toHaveFocus();
    expect(screen.getAllByRole("button")[0]).toHaveAccessibleName("Stop keeping a map");
    await userEvent.type(field, "Chamonix");
    const rows = await screen.findByRole("list", { name: "Places found" });
    await userEvent.click(within(rows).getByRole("button", { name: /^Rhône-Alpes/ }));
    expect(keep!.chosen?.places?.[0]).toMatchObject({ type: "country", code: "FR", name: "Rhône-Alpes", part: { name: "Rhône-Alpes" } });
    expect(screen.getByRole("heading", { name: "Keep a map of Rhône-Alpes" })).toBeInTheDocument();
    // Asked of this Outpost only.
    expect(asked.every((url) => url.startsWith("/api/"))).toBe(true);
  });

  it("offers where the map is now, the whole world, an area drawn and a file in the sheet", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes("/api/maps/data/where?lat=") ? Response.json({ results: [FRANCE], regionsListed: true }) : Response.json({}),
      ),
    );
    let keep: KeepMap | null = null;
    render(wrap(<Keeping onKeep={(next) => (keep = next)} centre={{ lat: 45.9, lon: 6.8 }} />));
    await userEvent.click(screen.getByRole("button", { name: "Take it up" }));
    const sheet = screen.getByRole("region", { name: "Keep a map of…" });
    expect(await within(sheet).findByRole("button", { name: "Where the map is now: France" })).toBeInTheDocument();
    // The screen a file is imported on is named as the menu names it.
    expect(screen.getByRole("button", { name: /^Import a file/ })).toHaveTextContent("on Offline maps");
    for (const name of [/^Draw an area on the map/, /^The whole world/, /^Import a file/])
      expect(within(sheet).getByRole("button", { name })).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: /^The whole world/ }));
    expect(keep!.chosen?.places?.[0]).toMatchObject({ type: "world" });
  });

  it("says that where the map is now is being found, or could not be, rather than leaving it out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes("/api/maps/data/where?lat=")
          ? Response.json({ error: { code: "internal", message: "No." } }, { status: 500 })
          : Response.json({}),
      ),
    );
    render(wrap(<Keeping onKeep={() => {}} centre={{ lat: 45.9, lon: 6.8 }} />));
    await userEvent.click(screen.getByRole("button", { name: "Take it up" }));
    expect(await screen.findByText("Where the map is now: the country could not be found")).toBeInTheDocument();
  });
});
