/**
 * The decoders on the Pi under Settings → Receivers: one the Pi says is not installed is said to be so, with how to
 * get it, and is given no switch (the installer's --no-readsb leaves readsb out).
 */
import type { PiDecodersStatus } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PiDecoders } from "./pi-decoders";

const status = (over: Partial<PiDecodersStatus> = {}): PiDecodersStatus => ({
  at: Date.now() - 60_000,
  pending: false,
  lastError: null,
  decoders: [
    { id: "direwolf", installed: true, running: false, device: null, log: [] },
    { id: "readsb", installed: false, running: false, device: null, log: [] },
    { id: "ais-catcher", installed: false, running: false, device: null, log: [] },
  ],
  devices: [{ id: "sdr:0", name: "RTL-SDR 0", kind: "sdr" }],
  ...over,
});
const show = (given: PiDecodersStatus) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PiDecoders status={given} disabled={false} />
    </QueryClientProvider>,
  );
/** The decoders' rows in the order they are listed: Dire Wolf, readsb, AIS-catcher. */
const rows = () => screen.getAllByRole("listitem");

describe("the decoders on this Raspberry Pi", () => {
  it("offers a switch for Dire Wolf, and for readsb left out says it is not installed, how to add it, and offers none", () => {
    show(status());
    expect(within(rows()[0]!).getByRole("button", { name: "Switch on" })).toBeEnabled();
    expect(within(rows()[0]!).getByText("Installed, switched off.")).toBeInTheDocument();
    const readsb = rows()[1]!;
    expect(within(readsb).getByText(/Not installed on this Pi\./)).toHaveTextContent(
      "Not installed on this Pi. The installer leaves it out when run with --no-readsb; run it with --decoders alone to add it, which downloads readsb's own install script and runs it as root.",
    );
    expect(within(readsb).queryByRole("button")).not.toBeInTheDocument();
    expect(within(readsb).queryByRole("combobox")).not.toBeInTheDocument();
    const ships = rows()[2]!;
    expect(within(ships).getByText(/Not installed on this Pi\./)).toHaveTextContent("Outpost uses it once you install it yourself");
    expect(within(ships).queryByRole("button")).not.toBeInTheDocument();
  });

  it("does not call a decoder missing before the Pi has said what it has", () => {
    show(status({ at: null, decoders: status().decoders.map((decoder) => ({ ...decoder, installed: false })) }));
    expect(screen.getByText(/The Pi has not reported yet/)).toBeInTheDocument();
    expect(screen.queryByText(/Not installed on this Pi/)).not.toBeInTheDocument();
    expect(screen.getAllByText("Not known until the Pi reports.")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Switch on" })).not.toBeInTheDocument();
  });
});
