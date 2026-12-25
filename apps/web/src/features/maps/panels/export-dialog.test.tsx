import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ExportDialog } from "./routes";

describe("exporting routes and places (outpost-b77z)", () => {
  it("says plainly what each format keeps, for Outpost and for other apps", async () => {
    render(<ExportDialog open onOpenChange={() => {}} tracks={[]} markerCount={2} />);
    const dialog = screen.getByRole("dialog", { name: "Export routes and places" });
    expect(dialog).toHaveTextContent(
      "All three keep everything for Outpost: imported again, the file gives back each route with its name, description, colour and waypoints, and each place with its colour, icon and favourite. Other apps read only what their format holds.",
    );
    expect(dialog).toHaveTextContent("Any GPS or mapping app reads it.");
    await userEvent.click(screen.getByRole("radio", { name: "KML" }));
    expect(dialog).toHaveTextContent("Google Earth and most mapping apps read it.");
  });
});
