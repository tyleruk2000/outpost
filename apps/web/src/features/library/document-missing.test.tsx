import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/misc";
import { ThemeProvider } from "@/lib/theme";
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

describe("a chapter of an EPUB whose drive is unplugged", () => {
  it("says the file is not available and does not ask the server for the book it cannot read", async () => {
    const asked: string[] = [];
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://outpost.test");
        asked.push(url.pathname);
        if (url.pathname === "/api/documents/b1")
          return json({
            document: {
              id: "b1",
              title: "The Lamp Room",
              originalName: "lamp.epub",
              type: "epub",
              mime: "application/epub+zip",
              ext: "epub",
              sizeBytes: 10_000,
              sha256: "a".repeat(64),
              locationId: "usb",
              locationAvailable: false,
              relPath: "documents/b1/lamp.epub",
              ownFile: true,
              category: null,
              description: null,
              author: null,
              source: null,
              language: null,
              tags: [],
              pageCount: null,
              extraction: "done",
              extractionDetail: null,
              textChars: 100,
              scanPages: 0,
              ocrPages: null,
              ocrDetail: null,
              fileUrl: "/api/documents/b1/file",
              createdAt: 1,
              updatedAt: 1,
            },
          });
        if (url.pathname === "/api/documents/b1/epub")
          return json({ error: { code: "storage_unavailable", message: "Not connected." } }, 503);
        return json({}, 404);
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <ThemeProvider>
        <TooltipProvider>
          <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={["/library/documents/b1?chapter=2"]}>
              <Routes>
                <Route path="/library/documents/:id" element={<DocumentPage />} />
              </Routes>
            </MemoryRouter>
          </QueryClientProvider>
        </TooltipProvider>
      </ThemeProvider>,
    );
    expect(await screen.findByRole("heading", { name: "This document's file is not available right now" })).toBeInTheDocument();
    expect(asked).not.toContain("/api/documents/b1/epub");
  });
});

describe("a Markdown document whose file has gone from a connected drive", () => {
  it("offers no download of the original in the header either", async () => {
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://outpost.test");
        if (url.pathname === "/api/documents/m1")
          return json({
            document: {
              id: "m1",
              title: "Kit list",
              originalName: "kit.md",
              type: "markdown",
              mime: "text/markdown",
              ext: "md",
              sizeBytes: 100,
              sha256: "a".repeat(64),
              locationId: "internal",
              locationAvailable: true,
              relPath: "documents/m1/kit.md",
              ownFile: true,
              category: null,
              description: null,
              author: null,
              source: null,
              language: null,
              tags: [],
              pageCount: null,
              extraction: "done",
              extractionDetail: null,
              textChars: 10,
              scanPages: 0,
              ocrPages: null,
              ocrDetail: null,
              fileUrl: "/api/documents/m1/file",
              createdAt: 1,
              updatedAt: 1,
            },
          });
        if (url.pathname === "/api/documents/m1/markdown") return json({ error: { code: "not_found", message: "Missing." } }, 404);
        if (url.pathname === "/api/documents/m1/text")
          return json({ sections: [{ page: null, heading: "Kit", text: "Stove.", ocr: false }] });
        return json({}, 404);
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <ThemeProvider>
        <TooltipProvider>
          <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={["/library/documents/m1"]}>
              <Routes>
                <Route path="/library/documents/:id" element={<DocumentPage />} />
              </Routes>
            </MemoryRouter>
          </QueryClientProvider>
        </TooltipProvider>
      </ThemeProvider>,
    );
    expect(await screen.findByText("Stove.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Download original" })).toBeNull();
    expect(screen.getByRole("button", { name: "Download original" })).toHaveAttribute("aria-disabled", "true");
  });
});
