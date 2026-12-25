import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import DocumentPage from "./document-page";

describe("a document that is not in the library", () => {
  it("is the page's main heading, so a screen reader moving by heading finds it, with the way on", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "not_found", message: "Document was not found." } }), {
            status: 404,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/library/documents/nope"]}>
          <Routes>
            <Route path="/library/documents/:id" element={<DocumentPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "This document is not in your library" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Go to the Library" })).toHaveAttribute("href", "/library");
  });
});
