/** Routes in the drive wizard's "What goes on it": the road networks held here, ticked to take them. */
import type { RoadNetworkDto } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoutesToTake } from "./portable-roads-step";

const network = (id: string, name: string, change: Partial<RoadNetworkDto> = {}): RoadNetworkDto => ({
  id,
  regionId: id,
  name,
  country: "GB",
  dataDate: "2026-11-20",
  builtAt: 0,
  sizeBytes: 412_000_000,
  nodes: 1,
  edges: 1,
  crossings: 0,
  extract: { kept: false, locationId: null, relPath: null, bytes: 0 },
  source: "download.geofabrik.de",
  bbox: null,
  northernIreland: false,
  available: true,
  ...change,
});

function serve(answer: RoadNetworkDto[] | number) {
  const calls = { count: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      calls.count += 1;
      const body =
        typeof answer === "number"
          ? { error: { code: "internal", message: "The roads could not be listed." } }
          : { networks: answer, building: [], credit: { line: "", url: "" } };
      return new Response(JSON.stringify(body), {
        status: typeof answer === "number" ? answer : 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

const now: { ids: string[] } = { ids: [] };
function Harness() {
  const [chosen, setChosen] = useState<string[]>([]);
  now.ids = chosen;
  return <RoutesToTake chosen={chosen} onChange={setChosen} />;
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("routes to take on a drive", () => {
  it("lists the networks held here, none ticked, with the day of their roads and their size", async () => {
    serve([network("gb", "Great Britain"), network("fr", "France", { dataDate: null, sizeBytes: 1_300_000_000 })]);
    show();
    const gb = await screen.findByRole("checkbox", { name: "Great Britain" });
    expect(gb).not.toBeChecked();
    expect(gb).toHaveAccessibleDescription(/^Roads from 20 Nov 2026\s*412 MB$/);
    expect(screen.getByRole("checkbox", { name: "France" })).toHaveAccessibleDescription(/^Roads for planning a drive\s*1\.30 GB$/);
    await userEvent.click(gb);
    expect(now.ids).toEqual(["gb"]);
    await userEvent.click(gb);
    expect(now.ids).toEqual([]);
  });

  it("does not offer a network whose file is missing, and says what to do", async () => {
    serve([network("gb", "Great Britain", { available: false })]);
    show();
    const gb = await screen.findByRole("checkbox", { name: "Great Britain" });
    expect(gb).toBeDisabled();
    expect(gb).toHaveAccessibleDescription(/Its file is missing from this computer: add its routes again under Offline maps/);
  });

  it("says so when none are held", async () => {
    serve([]);
    show();
    expect(await screen.findByText(/No routes are held here\. Add a place’s routes under Offline maps to take them/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("says so when they cannot be read, and tries again on a press", async () => {
    const calls = serve(500);
    show();
    const section = within(await screen.findByTestId("drive-routes"));
    expect(await section.findByText("The routes held here could not be read")).toBeInTheDocument();
    expect(section.getByText(/The roads could not be listed\. The drive can still be made without them\./)).toBeInTheDocument();
    const before = calls.count;
    await userEvent.click(section.getByRole("button", { name: "Try again" }));
    expect(calls.count).toBeGreaterThan(before);
  });
});
