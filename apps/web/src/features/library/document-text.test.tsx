import type { DocumentDto } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TextViewer } from "./document-text";

const CUT_SHORT =
  "This document is unusually large, so only the first part of it can be searched. It was read as text: headings are kept, tables are read a row to a line.";

const document: DocumentDto = {
  id: "d1",
  title: "Long report",
  originalName: "report.docx",
  type: "docx",
  mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ext: "docx",
  sizeBytes: 40_478,
  sha256: "a".repeat(64),
  locationId: "loc1",
  locationAvailable: true,
  relPath: "documents/d1/report.docx",
  ownFile: true,
  category: null,
  description: null,
  author: null,
  source: null,
  language: null,
  tags: [],
  pageCount: null,
  extraction: "done",
  extractionDetail: CUT_SHORT,
  textChars: 100,
  scanPages: 0,
  ocrPages: null,
  ocrDetail: null,
  fileUrl: "/api/documents/d1/file",
  createdAt: Date.now() - 60_000,
  updatedAt: Date.now(),
};

afterEach(() => vi.unstubAllGlobals());

describe("the text of a document", () => {
  it("says where it is read when its text was cut short", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://outpost.test");
        const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
        if (url.pathname === "/api/documents/d1/text")
          return json({ sections: [{ page: null, heading: "Start", text: "Words.", ocr: false }] });
        return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <TextViewer document={document} downloadUrl="/api/documents/d1/file?download=1" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/only the first part of it can be searched/)).toBeInTheDocument();
    expect(await screen.findByText("Words.")).toBeInTheDocument();
  });
});

describe("a Markdown document whose file has gone from its drive", () => {
  it("shows the text read before, says the original is missing, and offers no download that cannot work", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), "http://outpost.test");
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
        if (url.pathname === "/api/documents/d1/text")
          return json({ sections: [{ page: null, heading: "Kit", text: "Stove.", ocr: false }] });
        if (url.pathname === "/api/documents/d1/markdown")
          return json({ error: { code: "not_found", message: "The file is missing from its storage location." } }, 404);
        return json({}, 404);
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <TextViewer
            document={{ ...document, type: "markdown", ext: "md", originalName: "kit.md", extractionDetail: null }}
            downloadUrl="/api/documents/d1/file?download=1"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Stove.")).toBeInTheDocument();
    expect(screen.getByText(/The original file is missing from its storage location/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Download the original" })).toBeNull();
  });
});
