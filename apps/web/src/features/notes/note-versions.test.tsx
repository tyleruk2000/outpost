import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDateTime, formatShortDate } from "@/lib/utils";
import { PageVersionsSection } from "../storage/page-versions-section";
import { NoteVersionsScreen } from "./note-versions";

const doc = (words: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: words }] }] });
const HOUR = 3_600_000;
const now = Date.now();

const note = {
  id: "n1",
  title: "Diary",
  icon: null,
  parentId: null,
  content: doc("what it says now"),
  encrypted: false,
  tags: [],
  isFavorite: false,
  isTemplate: false,
  position: 1,
  coverAttachmentId: null,
  coverUrl: null,
  breadcrumbs: [],
  backlinks: [],
  children: [],
  trashedAt: null as number | null,
  createdAt: now - 48 * HOUR,
  updatedAt: now - 60_000,
  lastViewedAt: null,
};
const versions = [
  { id: "v2", title: "Diary", savedAt: now - 2 * HOUR, encrypted: false, sizeBytes: 900 },
  { id: "v1", title: "Diary", savedAt: now - 30 * HOUR, encrypted: true, sizeBytes: 2100 },
];

let requests: Array<{ call: string; body?: unknown }> = [];

function serve(list = versions, page: typeof note | null = note) {
  requests = [];
  const missing = () =>
    new Response(JSON.stringify({ error: "not_found", message: "Page was not found." }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://outpost.test");
      const method = init?.method ?? "GET";
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      requests.push({ call: `${method} ${url.pathname}`, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (method === "POST") return json({ note });
      if (method === "DELETE") return json({ cleared: 2 });
      if (url.pathname.startsWith("/api/notes/n1") && page === null) return missing();
      if (url.pathname === "/api/notes/n1") return json({ note: page });
      if (url.pathname === "/api/notes/n1/versions") return json({ versions: list });
      if (url.pathname === "/api/notes/n1/versions/v2") return json({ version: { ...versions[0], content: doc("what it said then") } });
      if (url.pathname === "/api/notes/n1/versions/v1") return json({ version: { ...versions[1], content: doc("-----BEGIN PGP") } });
      const other = list.find((entry) => url.pathname === `/api/notes/n1/versions/${entry.id}`);
      if (other) return json({ version: { ...other, content: doc(`what ${other.id} said`) } });
      if (url.pathname === "/api/notes/versions/space") return json({ versions: 2, pages: 1, bytes: 3000 });
      return new Response("{}", { status: 404 });
    }),
  );
}

function show(element: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/notes/n1/versions"]}>
        <Routes>
          <Route path="/notes/:id/versions" element={element} />
          <Route path="/notes/:id" element={<p>The page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("earlier versions of a page", () => {
  it("lists versions, shows the newest beside the page as it is now, and restores it", async () => {
    serve();
    show(<NoteVersionsScreen id="n1" />);
    expect(await screen.findByText("what it said then")).toBeInTheDocument();
    expect(screen.getByText("what it says now")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { current: true })).toHaveLength(1);

    await userEvent.click(screen.getByRole("button", { name: "Restore this version" }));
    expect(await screen.findByText("The page")).toBeInTheDocument();
    expect(requests).toContainEqual({ call: "POST /api/notes/n1/versions/v2/restore", body: { baseUpdatedAt: note.updatedAt } });
  });

  it("says plainly that an encrypted version cannot be read here", async () => {
    serve();
    show(<NoteVersionsScreen id="n1" />);
    await screen.findByText("what it said then");
    await userEvent.click(screen.getByRole("button", { name: /encrypted/ }));
    expect(await screen.findByText("This version is encrypted")).toBeInTheDocument();
    expect(screen.queryByText("-----BEGIN PGP")).not.toBeInTheDocument();
  });

  it("gives the seconds of versions saved within the same minute, and only of those", async () => {
    // Three saves inside one minute, two hours ago, and one a day before.
    const minute = Math.floor((now - 2 * HOUR) / 60_000) * 60_000;
    const close = [
      { id: "v4", title: "Diary", savedAt: minute + 41_000, encrypted: false, sizeBytes: 900 },
      { id: "v3", title: "Diary", savedAt: minute + 17_000, encrypted: false, sizeBytes: 900 },
      { id: "v2", title: "Diary", savedAt: minute + 5_000, encrypted: false, sizeBytes: 900 },
      { id: "v1", title: "Diary", savedAt: now - 30 * HOUR, encrypted: true, sizeBytes: 2100 },
    ];
    serve(close);
    show(<NoteVersionsScreen id="n1" />);
    const rows = await screen.findAllByRole("button", { name: /\d{4}, / });
    const dateOf = (at: number) => formatShortDate(at);
    const two = (value: number) => String(value).padStart(2, "0");
    const withSeconds = (at: number) => {
      const date = new Date(at);
      return `${dateOf(at)}, ${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
    };
    const names = rows.map((row) => row.querySelector(".tabular")?.textContent);
    expect(names).toEqual([
      withSeconds(close[0]!.savedAt),
      withSeconds(close[1]!.savedAt),
      withSeconds(close[2]!.savedAt),
      formatDateTime(close[3]!.savedAt),
    ]);
    expect(new Set(names).size).toBe(4);

    // The comparison's heading gives the time as the row chosen gives it: with seconds here...
    await userEvent.click(rows[1]!);
    expect(await screen.findByText("what v3 said")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: `As it was on ${withSeconds(close[1]!.savedAt)}` })).toBeInTheDocument();
    expect(screen.getByText(`As it was on ${withSeconds(close[1]!.savedAt)}`)).toBeInTheDocument();
    // ...and to the minute where the row is.
    await userEvent.click(rows[3]!);
    expect(await screen.findByText("This version is encrypted")).toBeInTheDocument();
    expect(screen.getByText(`As it was on ${formatDateTime(close[3]!.savedAt)}`)).toBeInTheDocument();
  });

  it("invites editing when there are none", async () => {
    serve([]);
    show(<NoteVersionsScreen id="n1" />);
    expect(await screen.findByText("No earlier versions yet")).toBeInTheDocument();
  });

  it("offers no restore while the page is in the trash, where the server would refuse it, and says why", async () => {
    serve(versions, { ...note, trashedAt: now - 60_000 });
    show(<NoteVersionsScreen id="n1" />);
    expect(await screen.findByText("what it said then")).toBeInTheDocument();
    expect(screen.getByText("This page is in the trash")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restore this version" })).not.toBeInTheDocument();
  });

  it("says a page that is not there does not exist, rather than offering to try again", async () => {
    serve(versions, null);
    show(<NoteVersionsScreen id="n1" />);
    expect(await screen.findByRole("heading", { name: "This page does not exist" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Try again/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "the page" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Notes" })).toHaveAttribute("href", "/notes");
  });
});

describe("earlier versions on the Storage screen", () => {
  it("states the room they take and clears them after asking", async () => {
    serve();
    show(<PageVersionsSection />);
    expect(await screen.findByText("2 versions of 1 page, 3.00 kB.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear earlier versions" }));
    const confirm = await screen.findAllByRole("button", { name: "Clear earlier versions" });
    await userEvent.click(confirm.at(-1)!);
    expect(requests.map((entry) => entry.call)).toContain("DELETE /api/notes/versions");
  });
});
