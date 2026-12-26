import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReaderPage from "../reader/reader-page";
import HighlightPage from "./highlights/highlight-page";

/** Every request answered as the server answers for something that is not there. */
function nothingThere(message: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: "not_found", message } }), {
          status: 404,
          headers: { "content-type": "application/json" },
        }),
    ),
  );
}

function at(path: string, route: string, element: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={element} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("an address of something no longer in the library", () => {
  it("a highlight that has gone says so as the screen's heading, with the way on, and offers no Try again", async () => {
    nothingThere("That highlight was not found.");
    at("/library/highlights/gone", "/library/highlights/:id", <HighlightPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "This highlight is no longer here" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Go to the Library" })).toHaveAttribute("href", "/library");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("a reference collection that has gone, opened in the reader, says so as the collection's own screen does", async () => {
    nothingThere("Collection was not found.");
    at("/library/read/gone/A/Water", "/library/read/:collectionId/*", <ReaderPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "This collection is not in the library" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "See collections" })).toHaveAttribute("href", "/library?tab=collections");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

describe("a collection the reader cannot open, that is still in the library", () => {
  it("is not said to be gone", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://outpost.test");
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
        if (url.pathname === "/api/collections/here") return json({ collection: { id: "here", kind: "zim", title: "Being added" } });
        return json({ error: { code: "not_found", message: "Collection was not found." } }, 404);
      }),
    );
    at("/library/read/here/", "/library/read/:collectionId/*", <ReaderPage />);
    expect(await screen.findByText("This could not be loaded")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "This collection is not in the library" })).toBeNull();
  });
});
