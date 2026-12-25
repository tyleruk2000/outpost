/** Settings, Receivers: what the form says about ships over UDP, in a container and out of one (outpost-d0zi). */
import type { HeardReceiversResponse } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReceiversSettingsSection } from "./receivers-section";

const now = Date.now();
const answer = (inContainer: boolean): HeardReceiversResponse => ({
  receivers: [
    {
      id: "r1",
      kind: "ais",
      name: "Ships",
      host: "192.168.1.30",
      port: 10110,
      transport: "udp",
      enabled: true,
      createdAt: now,
      status: {
        state: "listening",
        since: now,
        lastPacketAt: null,
        packets: 0,
        positions: 0,
        malformed: 0,
        refused: 0,
        lastError: null,
        retryAt: null,
      },
    },
  ],
  right: { allowed: true, reason: "local", option: "OUTPOST_ALLOW_REMOTE_SETTINGS", inContainer },
  space: {
    stations: 0,
    reports: 0,
    bytes: 0,
    bySource: {
      aprs: { stations: 0, reports: 0 },
      adsb: { stations: 0, reports: 0 },
      ais: { stations: 0, reports: 0 },
      mesh: { stations: 0, reports: 0 },
    },
  },
  aircraftHours: 0,
  pi: null,
});

afterEach(() => vi.unstubAllGlobals());

async function openForm(inContainer: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(answer(inContainer)), { status: 200, headers: { "content-type": "application/json" } })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ReceiversSettingsSection />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await userEvent.setup().click(await screen.findByRole("button", { name: "Change Ships" }));
}

describe("ships over UDP", () => {
  it("in Docker, says the port must be published and that a decoder on the same computer should be read over TCP", async () => {
    await openForm(true);
    const note = screen.getByText(/Outpost runs in a container/).closest('[role="status"]');
    expect(note).toHaveTextContent(/publish the port for UDP/);
    expect(note).toHaveTextContent(/compose\.yaml/);
    expect(note).toHaveTextContent(/host\.docker\.internal/);
  });

  it("outside a container, says nothing of Docker", async () => {
    await openForm(false);
    expect(screen.getByRole("textbox", { name: "The decoder's address" })).toBeInTheDocument();
    expect(screen.queryByText(/Outpost runs in a container/)).not.toBeInTheDocument();
  });
});
