/**
 * The portable drive wizard's "Also get for this drive" step: what an earlier write got for
 * the drive is ticked by the wizard itself, once per drive, and the step cannot be left
 * before it is known.
 */
import type { PortableInspection, PortableRequest, PortableStatus } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Wizard } from "./portable-drive";

const GB = 1_000_000_000;
const DRIVE = "/storage/usb/Outpost";

const status: PortableStatus = {
  runningFromDrive: false,
  packagedAppAvailable: true,
  nodeVersion: "26.0.0",
  thisComputer: "linux-x64",
  runtimeSource: "nodejs.org",
  platforms: [{ platform: "linux-x64", label: "Linux", cached: true }],
};

const inspection: PortableInspection = {
  path: DRIVE,
  drive: {},
  fetched: [{ entryId: "wikimed", title: "WikiMed", sizeBytes: 1.1 * GB, kind: "reference" }],
};

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });

/** Answers the wizard's requests; the inspection waits until `release` is called when held. */
function serve({ hold = false }: { hold?: boolean } = {}) {
  const plans: PortableRequest[] = [];
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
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
          return json({ groups: [], notOffered: [], unavailable: 0 });
        case "/api/portable/inspect":
          if (hold) await held;
          return json(inspection);
        case "/api/portable/plan":
          plans.push(JSON.parse(String(init?.body)) as PortableRequest);
          return json({ error: { code: "internal", message: "Not in this test." } }, 500);
        default:
          return json({ error: { code: "not_found", message: "No such page." } }, 404);
      }
    }),
  );
  return { plans, release: () => release() };
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Wizard status={status} onClose={() => {}} startAt={DRIVE} />
    </QueryClientProvider>,
  );
}

const next = () => screen.getByRole("button", { name: "Continue" });

async function toFetchStep() {
  await waitFor(() => expect(next()).toBeEnabled());
  await userEvent.click(next());
  await waitFor(() => expect(next()).toBeEnabled());
  await userEvent.click(next());
  expect(await screen.findByText("Also get for this drive", { selector: "legend" })).toBeInTheDocument();
}

afterEach(() => vi.unstubAllGlobals());

describe("what an earlier write got for the drive", () => {
  it("cannot be skipped before it is known, and goes into the plan ticked", async () => {
    const server = serve({ hold: true });
    show();
    await toFetchStep();
    // Still asking the drive: going on now would leave what it holds out of its library.
    expect(next()).toBeDisabled();
    server.release();
    expect(await screen.findByRole("checkbox", { name: "WikiMed" })).toBeChecked();
    await waitFor(() => expect(next()).toBeEnabled());
    await userEvent.click(next());
    await waitFor(() => expect(server.plans.length).toBeGreaterThan(0));
    expect(server.plans.at(-1)?.fetchEntryIds).toEqual(["wikimed"]);
  });

  it("stays unticked when the person unticked it, after going on and coming back", async () => {
    const server = serve();
    show();
    await toFetchStep();
    const box = await screen.findByRole("checkbox", { name: "WikiMed" });
    await waitFor(() => expect(box).toBeChecked());
    await userEvent.click(box);
    expect(box).not.toBeChecked();
    await userEvent.click(next());
    await waitFor(() => expect(server.plans.length).toBeGreaterThan(0));
    expect(server.plans.at(-1)?.fetchEntryIds).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("checkbox", { name: "WikiMed" })).not.toBeChecked();
  });
});
