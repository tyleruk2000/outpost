import type { StorageLocationsResponse } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import StoragePage from "./storage-page";

const LOCATIONS: StorageLocationsResponse = {
  roots: ["/srv/outpost"],
  locations: [
    {
      id: "internal",
      name: "Internal storage",
      path: "/srv/outpost/internal",
      kind: "internal",
      isDefault: true,
      defaultFor: [],
      status: "available",
      statusDetail: null,
      totalBytes: 64_000_000_000,
      freeBytes: 40_000_000_000,
      lastSeenAt: Date.now(),
      createdAt: Date.now(),
      usage: { locationId: "internal", byKind: {}, totalBytes: 0 },
    },
  ],
};

/** Answers the locations; everything else the screen asks for is not there, which its other sections say for themselves. */
function serve() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      String(url).includes("/api/storage/locations")
        ? new Response(JSON.stringify(LOCATIONS), { status: 200, headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ error: { code: "not_found", message: "Not here" } }), {
            status: 404,
            headers: { "content-type": "application/json" },
          }),
    ),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("the Storage screen", () => {
  it("opens Rename with the location's name again after a rename was cancelled", async () => {
    const user = userEvent.setup();
    serve();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <StoragePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const actions = await screen.findByRole("button", { name: "Actions for Internal storage" });
    await user.click(actions);
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const field = within(await screen.findByRole("dialog", { name: "Rename location" })).getByLabelText("Name");
    await user.clear(field);
    await user.type(field, "Never saved");
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await user.click(actions);
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    expect(within(await screen.findByRole("dialog", { name: "Rename location" })).getByLabelText("Name")).toHaveValue("Internal storage");
  });
});
