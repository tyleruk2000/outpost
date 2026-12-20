import { fat32MayNotHoldWords, type PortableFetchable, type PortableInspection, type PortablePlanFetch } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContactsChoice, FetchLicenceNotes, fetchSummary } from "./portable-drive";
import { emptyWords, FetchStep, fat32Words, totalWords } from "./portable-fetch-step";

const GB = 1_000_000_000;

const catalogue = (change: Partial<PortableFetchable> = {}): PortableFetchable => ({
  groups: [
    {
      slug: "medicine",
      label: "Medicine and first aid",
      entries: [
        {
          id: "wikimed",
          name: "WikiMed",
          publisher: "Kiwix",
          kind: "reference",
          format: "zim",
          sizeBytes: 1.2 * GB,
          sizeIsEstimate: true,
          license: "CC BY-SA 4.0",
          licenseNote: null,
        },
      ],
    },
    {
      slug: "food",
      label: "Food preservation and cooking",
      entries: [
        {
          id: "canning",
          name: "Complete guide to home canning",
          publisher: "USDA",
          kind: "document",
          format: "pdf",
          sizeBytes: 5 * GB,
          sizeIsEstimate: false,
          license: "Public domain",
          licenseNote: null,
        },
      ],
    },
  ],
  maps: { sources: { map: "build.protomaps.com", terrain: null }, groups: [] },
  names: [],
  notOffered: ["Place names are not offered."],
  unavailable: 0,
  ...change,
});

function serve(answers: { fetchable?: PortableFetchable | number; inspection?: PortableInspection | number }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://outpost.test");
      const json = (body: unknown, code = 200) =>
        new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });
      if (url.pathname === "/api/portable/fetchable") {
        return typeof answers.fetchable === "number"
          ? json({ error: { code: "internal", message: "The catalogue is being read again." } }, answers.fetchable)
          : json(answers.fetchable ?? catalogue());
      }
      if (url.pathname === "/api/portable/inspect")
        return typeof answers.inspection === "number"
          ? json({ error: { code: "internal", message: "The drive did not answer." } }, answers.inspection)
          : json(answers.inspection ?? { path: "/d", drive: null, fetched: [] });
      return json({}, 404);
    }),
  );
}

const chosenNow: { ids: string[] } = { ids: [] };
function Harness({ targetPath = "/storage/usb/Outpost", initial = [] }: { targetPath?: string; initial?: string[] }) {
  const [chosen, setChosen] = useState<string[]>(initial);
  chosenNow.ids = chosen;
  const [leftOut, setLeftOut] = useState(false);
  return (
    <FetchStep
      targetPath={targetPath}
      chosen={chosen}
      onChange={setChosen}
      maps={[]}
      onMapsChange={() => {}}
      mapSizes={{}}
      onMapSizes={() => {}}
      names={[]}
      onNamesChange={() => {}}
      earlierLeftOut={leftOut}
      onLeaveEarlierOut={() => setLeftOut(true)}
    />
  );
}

function show(initial: string[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Harness initial={initial} />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("Also get for this drive", () => {
  it("lists what is not at home, grouped and sized as Explore does, and adds up what is ticked", async () => {
    serve({});
    show();
    expect(await screen.findByText("Medicine and first aid")).toBeInTheDocument();
    expect(screen.getByText("Food preservation and cooking")).toBeInTheDocument();
    expect(screen.getByText("About 1.20 GB")).toBeInTheDocument();
    expect(screen.getByText("Nothing chosen to download.")).toBeInTheDocument();
    expect(screen.getByText("Place names are not offered.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "WikiMed" }));
    expect(chosenNow.ids).toEqual(["wikimed"]);
    expect(screen.getByTestId("fetch-total")).toHaveTextContent("To download: 1 item, about 1.20 GB.");
    await userEvent.click(screen.getByRole("checkbox", { name: "Complete guide to home canning" }));
    expect(screen.getByText(/is 4 GB or larger: a drive formatted as FAT32 cannot hold it/)).toBeInTheDocument();
    expect(screen.getByText(/without checking licences/)).toBeInTheDocument();
  });

  it("says when everything is already at home", async () => {
    serve({ fetchable: catalogue({ groups: [] }) });
    show();
    expect(await screen.findByText("Everything in the catalogue is already at home.")).toBeInTheDocument();
  });

  it("says why nothing is offered, when the rest is on the drive or not available", () => {
    expect(emptyWords({ groups: [], unavailable: 0 }, 2)).toBe("Everything else in the catalogue is already at home or on this drive.");
    expect(emptyWords({ groups: [], unavailable: 3 }, 0)).toBe(
      "Everything in the catalogue is already at home. 3 other items were not available from their source when the catalogue was last refreshed.",
    );
  });

  it("says when what the drive holds cannot be read, and goes on only when asked", async () => {
    serve({ inspection: 500 });
    show();
    expect(await screen.findByText("What this drive already holds could not be read")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Go on without them" }));
    expect(screen.queryByText("What this drive already holds could not be read")).not.toBeInTheDocument();
  });

  it("says when the catalogue cannot be read, and offers to try again", async () => {
    serve({ fetchable: 500 });
    show();
    expect(await screen.findByText("The catalogue could not be read")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("shows what an earlier write got for the drive first, kept while ticked", async () => {
    serve({
      inspection: {
        path: "/storage/usb/Outpost",
        drive: {},
        fetched: [{ entryId: "wikimed", title: "WikiMed", sizeBytes: 1.1 * GB, kind: "reference", licenseNote: null }],
      },
    });
    // The wizard ticks it (see portable-drive.test.tsx); the step shows it.
    show(["wikimed"]);
    expect(await screen.findByText("Already on this drive")).toBeInTheDocument();
    expect(await screen.findByRole("checkbox", { name: "WikiMed" })).toBeChecked();
    expect(screen.getByText("Kept")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "WikiMed" }));
    expect(chosenNow.ids).toEqual([]);
    expect(screen.getByText("Left on the drive, not in its library")).toBeInTheDocument();
    // Not offered twice.
    expect(screen.queryByText("Medicine and first aid")).not.toBeInTheDocument();
  });
});

describe("adding up sizes", () => {
  const known = (bytes: number, sizeIsEstimate = false) => ({ bytes, sizeIsEstimate });
  const unknown = { bytes: null, sizeIsEstimate: false };

  it("totals only the sizes it knows, and says how many it does not", () => {
    expect(totalWords([known(GB), known(GB)])).toBe("2.00 GB");
    expect(totalWords([known(GB, true), known(GB)])).toBe("about 2.00 GB");
    expect(totalWords([known(GB), unknown])).toBe("1.00 GB and 1 of unknown size");
    expect(totalWords([known(GB, true), unknown, unknown])).toBe("about 1.00 GB and 2 of unknown size");
  });

  it("says the size is not known when none is, never 0 bytes", () => {
    expect(totalWords([unknown])).toBe("size not known");
    expect(totalWords([unknown, unknown])).toBe("sizes not known");
  });

  it("says so in the step's total", async () => {
    serve({
      fetchable: catalogue({
        groups: [
          {
            slug: "maps",
            label: "Guides",
            entries: [
              {
                id: "guide",
                name: "Field guide",
                publisher: "Somebody",
                kind: "document",
                format: "pdf",
                sizeBytes: null,
                sizeIsEstimate: false,
                license: "CC BY 4.0",
                licenseNote: null,
              },
            ],
          },
        ],
      }),
    });
    show();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Field guide" }));
    expect(screen.getByTestId("fetch-total")).toHaveTextContent("To download: 1 item, size not known.");
  });
});

describe("licences", () => {
  it("shows an item's note on its licence in its row", async () => {
    const note = "Kept for personal use only; not to be passed on.";
    const base = catalogue();
    serve({
      fetchable: catalogue({
        groups: [base.groups[0]!, { ...base.groups[1]!, entries: [{ ...base.groups[1]!.entries[0]!, licenseNote: note }] }],
      }),
    });
    show();
    const box = await screen.findByRole("checkbox", { name: "Complete guide to home canning" });
    expect(screen.getByText(note)).toBeInTheDocument();
    expect(box).toHaveAccessibleDescription(expect.stringContaining(note));
    // Only where there is one.
    expect(screen.getByRole("checkbox", { name: "WikiMed" })).not.toHaveAccessibleDescription(expect.stringContaining(note));
  });
});

describe("licences of what is already on the drive", () => {
  const note = "Kept for personal use only; not to be passed on.";
  const onDrive = (licenseNote: string | null): PortableInspection => ({
    path: "/storage/usb/Outpost",
    drive: {},
    fetched: [{ entryId: "old-guide", title: "Old guide", sizeBytes: GB, kind: "document", licenseNote }],
  });

  it("shows the note in the item's row, as for an item got now", async () => {
    serve({ inspection: onDrive(note) });
    show(["old-guide"]);
    const box = await screen.findByRole("checkbox", { name: "Old guide" });
    expect(screen.getByText(note)).toBeInTheDocument();
    expect(box).toHaveAccessibleDescription(expect.stringContaining(note));
    expect(screen.getByText(/Read the notes on licences above, and check/)).toBeInTheDocument();
  });

  it("says nothing more where there is none", async () => {
    serve({ inspection: onDrive(null) });
    show(["old-guide"]);
    expect(await screen.findByRole("checkbox", { name: "Old guide" })).not.toHaveAccessibleDescription(expect.stringContaining(note));
    expect(screen.queryByText(/Read the notes on licences above/)).not.toBeInTheDocument();
  });
});

describe("what FAT32 cannot hold", () => {
  it("names what is 4 GB or larger, and what has no known size, on a drive whose format is not known", () => {
    expect(fat32Words([{ name: "Big", bytes: 5 * GB }], false)).toEqual([
      "“Big” is 4 GB or larger: a drive formatted as FAT32 cannot hold it. exFAT, NTFS, APFS and ext4 can.",
    ]);
    // The words the server's plan uses for the same thing: one source for both.
    expect(fat32Words([{ name: "Big", bytes: 5 * GB }], false)).toEqual([fat32MayNotHoldWords(["Big"])]);
    expect(
      fat32Words(
        [
          { name: "Big", bytes: 5 * GB },
          { name: "Bigger", bytes: 9 * GB },
        ],
        false,
      ),
    ).toEqual(["“Big”, “Bigger” are 4 GB or larger: a drive formatted as FAT32 cannot hold them. exFAT, NTFS, APFS and ext4 can."]);
    expect(
      fat32Words(
        [
          { name: "A", bytes: null },
          { name: "B", bytes: null },
          { name: "Small", bytes: GB },
        ],
        false,
      ),
    ).toEqual(["Size not known for “A”, “B”: they may not fit a drive formatted as FAT32, which holds no file of 4 GB or more."]);
    expect(fat32Words([{ name: "Small", bytes: GB }], false)).toEqual([]);
  });

  it("on a FAT32 drive, names only what has no known size (the plan stops what is too large)", () => {
    expect(
      fat32Words(
        [
          { name: "A", bytes: null },
          { name: "Big", bytes: 5 * GB },
        ],
        true,
      ),
    ).toEqual(["Size not known for “A”: it may not fit this drive, which is formatted as FAT32 and holds no file of 4 GB or more."]);
  });

  it("says so in the step", async () => {
    serve({
      fetchable: catalogue({
        groups: [
          {
            slug: "guides",
            label: "Guides",
            entries: [
              {
                id: "guide",
                name: "Field guide",
                publisher: "Somebody",
                kind: "document",
                format: "pdf",
                sizeBytes: null,
                sizeIsEstimate: false,
                license: "CC BY 4.0",
                licenseNote: null,
              },
            ],
          },
        ],
      }),
    });
    show();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Field guide" }));
    expect(screen.getByText(/Size not known for “Field guide”: it may not fit a drive formatted as FAT32/)).toBeInTheDocument();
  });
});

describe("the last step's line for it", () => {
  const item = (change: Partial<PortablePlanFetch>): PortablePlanFetch => ({
    entryId: "a",
    title: "A",
    kind: "document",
    bytes: GB,
    sizeIsEstimate: false,
    alreadyOnDrive: false,
    partialBytes: 0,
    license: "x",
    licenseNote: null,
    ...change,
  });

  it("does not count a size nobody knows as nothing", () => {
    expect(fetchSummary({ fetch: [item({ bytes: null })] })).toBe("1 to download, size not known");
    expect(fetchSummary({ fetch: [item({ entryId: "a" }), item({ entryId: "b", bytes: null })] })).toBe(
      "2 to download, 1.00 GB and 1 of unknown size",
    );
    expect(fetchSummary({ fetch: [item({ sizeIsEstimate: true })] })).toBe("1 to download, about 1.00 GB");
  });

  it("counts what is downloaded, what continues and what is kept", () => {
    expect(
      fetchSummary({
        fetch: [
          {
            entryId: "a",
            title: "A",
            kind: "reference",
            bytes: 3 * GB,
            sizeIsEstimate: false,
            alreadyOnDrive: false,
            partialBytes: GB,
            license: "x",
            licenseNote: null,
          },
          {
            entryId: "b",
            title: "B",
            kind: "document",
            bytes: GB,
            sizeIsEstimate: false,
            alreadyOnDrive: true,
            partialBytes: 0,
            license: "x",
            licenseNote: null,
          },
        ],
      }),
    ).toBe("1 to download, 2.00 GB; 1.00 GB already downloaded; 1 kept from before");
  });
});

describe("the last step's notes on licences", () => {
  const item = (change: Partial<PortablePlanFetch>): PortablePlanFetch => ({
    entryId: "a",
    title: "A",
    kind: "document",
    bytes: GB,
    sizeIsEstimate: false,
    alreadyOnDrive: false,
    partialBytes: 0,
    license: "See source",
    licenseNote: null,
    ...change,
  });

  it("names each item with a note on its licence, with the note", () => {
    render(
      <FetchLicenceNotes
        fetch={[
          item({ entryId: "a", title: "Flying handbook", licenseNote: "Images may remain under their owners' copyright." }),
          item({ entryId: "b", title: "Plain one" }),
        ]}
      />,
    );
    const notes = screen.getByTestId("fetch-licence-notes");
    expect(notes).toHaveTextContent("Notes on licences");
    expect(notes).toHaveTextContent("Flying handbook: Images may remain under their owners' copyright.");
    expect(notes).not.toHaveTextContent("Plain one");
  });

  it("says nothing when no item has one", () => {
    render(<FetchLicenceNotes fetch={[item({})]} />);
    expect(screen.queryByTestId("fetch-licence-notes")).not.toBeInTheDocument();
  });
});

function Choice() {
  const [take, setTake] = useState(true);
  return <ContactsChoice count={3} take={take} onChange={setTake} />;
}

describe("contacts left off", () => {
  it("says that plans travel as written", async () => {
    render(<Choice />);
    expect(screen.queryByText(/Plans are included as written/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: /Contacts/ }));
    expect(screen.getByText("Plans are included as written, with any names and numbers typed into them.")).toBeInTheDocument();
  });
});
