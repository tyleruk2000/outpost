/**
 * Drop-downs and text fields are set at the same size, 16 px (`text-body`), across the app (owner's decision,
 * 6 December 2026): a drop-down at 14 px beside a 16 px field read as a lesser thing, and under 16 px a phone's
 * browser zooms the page when the field is tapped. The shared controls carry the size, so no screen sets it.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Input, Textarea } from "./input";
import { Select } from "./misc";
import { SearchSelect } from "./search-select";

const SMALL = /(^|\s)(max-md:|md:)?text-(small|micro|\[\d+px\])(\s|$)/;

describe("the size of a form control's text", () => {
  it("is the body size in a text field, a text area, a drop-down and its list, and a drop-down found by typing", async () => {
    render(
      <>
        <Input aria-label="Name" />
        <Textarea aria-label="Notes" />
        <Select aria-label="Kind" value="a" onChange={() => {}} options={[{ value: "a", label: "Apples" }]} />
        <SearchSelect
          aria-label="Country"
          value="FR"
          onChange={() => {}}
          options={[{ value: "FR", label: "France" }]}
          findLabel="Find a country"
          noneFound={() => "None"}
        />
      </>,
    );
    for (const control of [
      screen.getByRole("textbox", { name: "Name" }),
      screen.getByRole("textbox", { name: "Notes" }),
      screen.getByRole("combobox", { name: "Kind" }),
      screen.getByRole("combobox", { name: "Country" }),
    ]) {
      expect(control.className, control.getAttribute("aria-label") ?? "").toMatch(/(^|\s)text-body(\s|$)/);
      expect(control.className, control.getAttribute("aria-label") ?? "").not.toMatch(SMALL);
    }
    await userEvent.click(screen.getByRole("combobox", { name: "Kind" }));
    await userEvent.keyboard("{Escape}");
    // A screen may change a field's face, not make its text smaller.
    render(
      <>
        <Input aria-label="Path" className="font-mono text-small md:pointer-fine:text-small" />
        <Textarea aria-label="Feeds" className="font-mono text-[13px]" />
        <Select aria-label="Band" className="text-small" value="a" onChange={() => {}} options={[{ value: "a", label: "40 m" }]} />
      </>,
    );
    for (const name of ["Path", "Feeds"]) {
      const field = screen.getByRole("textbox", { name });
      expect(field).toHaveClass("font-mono", "text-body");
      expect(field.className, name).not.toMatch(SMALL);
    }
    expect(screen.getByRole("combobox", { name: "Band" }).className).not.toMatch(SMALL);
    await userEvent.click(screen.getByRole("combobox", { name: "Kind" }));
    const list = screen.getByRole("listbox");
    expect(list.className).toMatch(/(^|\s)text-body(\s|$)/);
    expect(list.className).not.toMatch(SMALL);
  });
});
