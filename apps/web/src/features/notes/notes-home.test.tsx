import type { NoteTreeItem } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotesHome } from "./notes-home";

function serve(notes: NoteTreeItem[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://outpost.test");
      const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
      if (url.pathname === "/api/notes/tree") return json({ notes });
      if (url.pathname === "/api/notes/recent") return json({ notes: [] });
      if (url.pathname === "/api/notes/templates") return json({ templates: [] });
      return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
    }),
  );
}

function renderHome() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/notes"]}>
        <NotesHome />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("Notes with no pages yet", () => {
  it("offers a new page once, beside importing, rather than twice", async () => {
    serve([]);
    renderHome();
    expect(await screen.findByRole("heading", { name: "No pages yet" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New page" })).toHaveLength(1);
  });

  it("offers Import, Trash and the templates once each, with no menu standing on its own", async () => {
    serve([]);
    renderHome();
    await screen.findByRole("heading", { name: "No pages yet" });
    const links = (href: string) => screen.getAllByRole("link").filter((link) => link.getAttribute("href") === href);
    expect(links("/import")).toHaveLength(1);
    expect(links("/notes?view=trash")).toHaveLength(1);
    expect(links("/notes?view=templates")).toHaveLength(1);
    // Nothing to export yet, and the rest is on the screen: the "…" menu would only repeat it.
    expect(screen.queryByRole("button", { name: "Import, export, templates and trash" })).not.toBeInTheDocument();
  });

  it("keeps New page at the head of the screen once there are pages", async () => {
    serve([
      { id: "p1", title: "Packing list", icon: null, parentId: null, position: 1, isFavorite: false, childCount: 0, updatedAt: Date.now() },
    ]);
    renderHome();
    expect(await screen.findByRole("button", { name: "New page" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "No pages yet" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import, export, templates and trash" })).toBeInTheDocument();
  });
});

describe("Filtering pages by name", () => {
  const page = (id: string, title: string, parentId: string | null = null): NoteTreeItem => ({
    id,
    title,
    icon: null,
    parentId,
    position: 1,
    isFavorite: false,
    childCount: 0,
    updatedAt: Date.now(),
  });

  it("lists every page whose name holds the words, nested ones too, with the page each is in", async () => {
    serve([page("a", "Packing list"), page("b", "Garden"), page("c", "Café water rota", "b"), page("d", "Water filter")]);
    renderHome();
    const field = await screen.findByRole("searchbox", { name: "Filter pages by name" });
    await userEvent.type(field, "WATER");
    const list = screen.getByRole("list", { name: "Pages named like “WATER”" });
    const rows = within(list).getAllByRole("link");
    expect(rows.map((row) => row.getAttribute("href"))).toEqual(["/notes/c", "/notes/d"]);
    expect(rows[0]).toHaveTextContent("in Garden");
    expect(screen.getByText("2 of 4 pages")).toBeInTheDocument();
    // Accents and case are not asked of the person typing.
    await userEvent.clear(field);
    await userEvent.type(field, "cafe");
    expect(within(screen.getByRole("list", { name: "Pages named like “cafe”" })).getAllByRole("link")).toHaveLength(1);
  });

  it("says when no page matches, with a way to clear the filter", async () => {
    serve([page("a", "Packing list")]);
    renderHome();
    await userEvent.type(await screen.findByRole("searchbox", { name: "Filter pages by name" }), "zebra");
    expect(screen.getByText("No page is named like “zebra”.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear the filter" }));
    expect(screen.getByRole("searchbox", { name: "Filter pages by name" })).toHaveValue("");
    expect(screen.getByRole("heading", { name: "Recently opened" })).toBeInTheDocument();
  });

  it("has no filter while there are no pages", async () => {
    serve([]);
    renderHome();
    await screen.findByRole("heading", { name: "No pages yet" });
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });
});
