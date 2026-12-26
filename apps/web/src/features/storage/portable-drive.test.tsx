/**
 * The portable drive wizard's "Also get for this drive" step: what an earlier write got for
 * the drive is ticked by the wizard itself, once per drive, and the step cannot be left
 * before it is known.
 */
import type { JobDto, PortableInspection, PortablePlan, PortableRequest, PortableStatus } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Wizard } from "./portable-drive";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const GB = 1_000_000_000;
const DRIVE = "/storage/usb/Outpost";
const OTHER = "/storage/usb/Other";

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
  fetched: [{ entryId: "wikimed", title: "WikiMed", sizeBytes: 1.1 * GB, kind: "reference", licenseNote: null }],
};

const otherInspection: PortableInspection = {
  path: OTHER,
  drive: {},
  fetched: [{ entryId: "canning", title: "Home canning", sizeBytes: 0.2 * GB, kind: "document", licenseNote: null }],
};

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });

/** A plan with nothing against it, for a drive that is new. */
const goodPlan: PortablePlan = {
  target: { path: DRIVE, exists: true, isOutpostDrive: false, freeBytes: 60 * GB, totalBytes: 64 * GB, lastWritten: null },
  app: { available: true, bytes: 0.2 * GB },
  runtimes: [{ platform: "linux-x64", label: "Linux", cached: true }],
  reader: [],
  collections: [],
  roads: [],
  documents: { count: 0, bytes: 0 },
  fetch: [],
  fileSystem: "other",
  bytesToWrite: 0.3 * GB,
  enoughSpace: true,
  needsConnection: false,
  earlierCopies: { copies: [], leftOff: [], removeByDefault: false },
  problems: [],
  warnings: [],
};

const writing: JobDto = {
  id: "job-1",
  type: "portable.build",
  queue: "portable",
  state: "running",
  title: "Writing a portable drive",
  subject: null,
  progress: { current: 0.1 * GB, total: 0.3 * GB, message: "Copying the app" },
  error: null,
  errorKind: null,
  attempts: 1,
  maxAttempts: 1,
  result: null,
  createdAt: 0,
  startedAt: 0,
  finishedAt: null,
  updatedAt: 0,
};

/**
 * Answers the wizard's requests; the inspection waits until `release` is called when held. With
 * `write`, the plan has nothing against it and the write starts; `cancel` is what cancelling it answers.
 */
function serve({
  hold = false,
  write = false,
  cancel,
}: {
  hold?: boolean;
  write?: boolean;
  cancel?: { status: number; body: unknown };
} = {}) {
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
        case "/api/storage/browse": {
          const at = url.searchParams.get("path") ?? DRIVE;
          return at === "/storage/usb"
            ? json({
                path: at,
                parent: "/storage",
                entries: [
                  { name: "Outpost", path: DRIVE },
                  { name: "Other", path: OTHER },
                ],
                writable: true,
                totalBytes: 64 * GB,
                freeBytes: 60 * GB,
              })
            : json({ path: at, parent: "/storage/usb", entries: [], writable: true, totalBytes: 64 * GB, freeBytes: 60 * GB });
        }
        case "/api/collections":
          return json({ collections: [] });
        case "/api/documents/facets":
          return json({ total: 0, totalBytes: 0 });
        case "/api/contacts":
          return json({ all: 0, contacts: [] });
        case "/api/portable/fetchable":
          return json({
            groups: [],
            maps: { sources: { map: "build.protomaps.com", terrain: null }, groups: [] },
            names: [],
            notOffered: [],
            unavailable: 0,
          });
        case "/api/portable/inspect":
          if (hold) await held;
          return json(url.searchParams.get("path") === OTHER ? otherInspection : inspection);
        case "/api/portable/plan":
          plans.push(JSON.parse(String(init?.body)) as PortableRequest);
          return write ? json(goodPlan) : json({ error: { code: "internal", message: "Not in this test." } }, 500);
        case "/api/portable/build":
          return json({ job: writing });
        case "/api/jobs/job-1":
          return json({ job: writing });
        case "/api/jobs/job-1/cancel":
          return json(cancel?.body ?? { job: { ...writing, state: "cancelled" } }, cancel?.status ?? 200);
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

describe("earlier versions of pages", () => {
  /** Goes on from the step that asks to the check step and gives what the plan was asked. */
  const planned = async (server: ReturnType<typeof serve>) => {
    await waitFor(() => expect(next()).toBeEnabled());
    await userEvent.click(next());
    await waitFor(() => expect(next()).toBeEnabled());
    const before = server.plans.length;
    await userEvent.click(next());
    await waitFor(() => expect(server.plans.length).toBeGreaterThan(before));
    return server.plans.at(-1);
  };
  const toContents = async () => {
    await waitFor(() => expect(next()).toBeEnabled());
    await userEvent.click(next());
    return screen.findByRole("switch", { name: "This drive is encrypted" });
  };

  it("stay at home unless the person says the drive is encrypted, and the wizard says which", async () => {
    const server = serve();
    show();
    const encrypted = await toContents();
    expect(encrypted).not.toBeChecked();
    expect(
      screen.getByText(/Their earlier versions stay at home, so words you deleted from a page are not on the drive\./),
    ).toBeInTheDocument();
    expect((await planned(server))?.driveEncrypted).toBe(false);
  });

  it("go on a drive the person says is encrypted", async () => {
    const server = serve();
    show();
    await userEvent.click(await toContents());
    expect(screen.getByText(/Earlier versions of your pages go on the drive too/)).toBeInTheDocument();
    expect((await planned(server))?.driveEncrypted).toBe(true);
  });

  it("are asked about again for another drive", async () => {
    const server = serve();
    show();
    await userEvent.click(await toContents());
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await userEvent.click(await screen.findByRole("button", { name: "Up one folder" }));
    await userEvent.click(await screen.findByRole("button", { name: "Other" }));
    expect(await toContents()).not.toBeChecked();
    expect((await planned(server))?.driveEncrypted).toBe(false);
  });
});

describe("what an earlier write got for the drive", () => {
  it("cannot be skipped before it is known, and goes into the plan ticked", async () => {
    const server = serve({ hold: true });
    show();
    await toFetchStep();
    // Still asking the drive: going on now would leave what it holds out of its library.
    expect(next()).toBeDisabled();
    // And says why.
    expect(screen.getByText("Reading what this drive already holds…").closest("[aria-busy]")).toBeInTheDocument();
    server.release();
    expect(await screen.findByRole("checkbox", { name: "WikiMed" })).toBeChecked();
    expect(screen.queryByText("Reading what this drive already holds…")).not.toBeInTheDocument();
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

  it("starts from each drive's own, when another folder is chosen and when the first is chosen again", async () => {
    const server = serve();
    show();
    const back = () => userEvent.click(screen.getByRole("button", { name: "Back" }));
    const pick = async (name: string) => {
      await userEvent.click(await screen.findByRole("button", { name: "Up one folder" }));
      await userEvent.click(await screen.findByRole("button", { name }));
    };
    /** Goes on to the check step and gives what the plan asked to get. */
    const planned = async () => {
      await waitFor(() => expect(next()).toBeEnabled());
      const before = server.plans.length;
      await userEvent.click(next());
      await waitFor(() => expect(server.plans.length).toBeGreaterThan(before));
      return server.plans.at(-1)?.fetchEntryIds;
    };

    await toFetchStep();
    expect(await screen.findByRole("checkbox", { name: "WikiMed" })).toBeChecked();
    // Back to the start, to another drive: only what that one holds is ticked.
    await back();
    await back();
    await pick("Other");
    await toFetchStep();
    expect(await screen.findByRole("checkbox", { name: "Home canning" })).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "WikiMed" })).not.toBeInTheDocument();
    expect(await planned()).toEqual(["canning"]);
    // The first drive again: its own are ticked again.
    await back();
    await back();
    await back();
    await pick("Outpost");
    await toFetchStep();
    expect(await screen.findByRole("checkbox", { name: "WikiMed" })).toBeChecked();
    expect(await planned()).toEqual(["wikimed"]);
    // And again straight after, by way of the folder above it, without another drive's step between.
    await back();
    await back();
    await back();
    await pick("Outpost");
    await toFetchStep();
    expect(await screen.findByRole("checkbox", { name: "WikiMed" })).toBeChecked();
    expect(await planned()).toEqual(["wikimed"]);
  });
});

describe("while the drive is being written", () => {
  it("says why when cancelling is refused, and goes on showing the writing", async () => {
    serve({
      write: true,
      cancel: { status: 409, body: { error: { code: "conflict", message: "This task has already finished." } } },
    });
    show();
    // The folder, what goes on the drive, what else to get, then the check.
    for (let step = 0; step < 3; step++) {
      await waitFor(() => expect(next()).toBeEnabled());
      await userEvent.click(next());
    }
    const write = await screen.findByRole("button", { name: "Write drive" });
    await waitFor(() => expect(write).toBeEnabled());
    await userEvent.click(write);
    await userEvent.click(await screen.findByRole("button", { name: "Cancel writing" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("This task has already finished."));
    expect(screen.getByRole("progressbar", { name: "Writing the drive" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel writing" })).toBeEnabled();
  });
});
