import type { DocumentDto } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/misc";
import { DocumentDetails } from "./document-details";

const doc = (change: Partial<DocumentDto>): DocumentDto => ({
  id: "d1",
  title: "Knots for sailors",
  originalName: "Knots - Jane Doe.epub",
  type: "epub",
  mime: "application/epub+zip",
  ext: "epub",
  sizeBytes: 40_478,
  sha256: "a".repeat(64),
  locationId: "loc1",
  locationAvailable: true,
  relPath: "Calibre Library/Jane Doe/Knots (2)/Knots - Jane Doe.epub",
  ownFile: false,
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
  fileUrl: "/api/documents/d1/file",
  createdAt: 1,
  updatedAt: 1,
  ...change,
});

let requests: Array<{ method: string; url: string }> = [];

beforeEach(() => {
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://outpost.test");
      const method = init?.method ?? "GET";
      const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
      if (method !== "GET") requests.push({ method, url: `${url.pathname}${url.search}` });
      // The book's details never arrive: what the button says must not wait on them.
      if (url.pathname === "/api/documents/d1/book") return new Promise<Response>(() => {});
      if (url.pathname === "/api/documents/d1" && method === "DELETE") return json({ ok: true, fileKept: true });
      if (url.pathname === "/api/documents/facets") return json({ categories: [], languages: [], types: [], tags: [] });
      return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function renderWith(document: DocumentDto) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <DocumentDetails document={document} locationName="Internal" onDeleted={() => {}} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("removing a document", () => {
  it("offers only to forget a file Outpost did not place, while the book's details are still loading", async () => {
    renderWith(doc({}));
    expect(screen.getByText(/Removing it here leaves the file where it is/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Delete document/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Remove from Outpost only/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(/is not deleted/);
    await userEvent.click(screen.getAllByRole("button", { name: "Remove from Outpost only" }).at(-1)!);
    await waitFor(() => expect(requests).toEqual([{ method: "DELETE", url: "/api/documents/d1?forget=true" }]));
  });

  it("offers to delete a file Outpost placed itself", () => {
    renderWith(doc({ relPath: "documents/d1/knots.epub", ownFile: true }));
    expect(screen.getByRole("button", { name: /Delete document/ })).toBeInTheDocument();
  });
});
