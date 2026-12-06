import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { matchOptions, SearchSelect } from "./search-select";

const COUNTRIES = [
  // Likely first, as the screens put them: the one worked out, then those near.
  { value: "FR", label: "France" },
  { value: "BE", label: "Belgium" },
  { value: "DZ", label: "Algeria" },
  { value: "CI", label: "Côte d’Ivoire" },
  { value: "DE", label: "Germany" },
  { value: "NE", label: "Niger" },
  { value: "GB", label: "United Kingdom", keywords: ["UK", "Britain"] },
];

function Country({ onChange = () => {} }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState("FR");
  return (
    <>
      <label htmlFor="country">Country</label>
      <SearchSelect
        id="country"
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
        options={COUNTRIES}
        findLabel="Find a country"
        noneFound={(text) => `No country is called “${text}”.`}
      />
    </>
  );
}

describe("matchOptions", () => {
  it("keeps the order given when nothing is typed, likely ones first", () => {
    expect(matchOptions(COUNTRIES, "").map((option) => option.value)).toEqual(COUNTRIES.map((option) => option.value));
  });

  it("puts names that start with what is typed before names that only hold it, each in the order given", () => {
    expect(matchOptions(COUNTRIES, "ger").map((option) => option.label)).toEqual(["Germany", "Algeria", "Niger"]);
  });

  it("ignores accents and case, and finds a name by its other words", () => {
    expect(matchOptions(COUNTRIES, "COTE").map((option) => option.value)).toEqual(["CI"]);
    expect(matchOptions(COUNTRIES, "uk").map((option) => option.value)).toEqual(["GB"]);
  });
});

describe("SearchSelect", () => {
  it("is a labelled drop-down that names the choice, and opens on a list to scroll or type into, likely ones first", async () => {
    render(<Country />);
    const field = screen.getByRole("combobox", { name: "Country" });
    expect(field).toHaveTextContent("France");
    expect(field).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(field);
    expect(field).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("listbox");
    expect(
      within(list)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(COUNTRIES.map((option) => option.label));
    // The choice made is the one lit, and marked.
    expect(within(list).getByRole("option", { name: "France" })).toHaveAttribute("aria-selected", "true");
  });

  it("finds a country by typing, chooses it with Enter, and gives the focus back to the field", async () => {
    const changed = vi.fn();
    render(<Country onChange={changed} />);
    const field = screen.getByRole("combobox", { name: "Country" });
    await userEvent.click(field);
    const find = screen.getByRole("combobox", { name: "Find a country" });
    await userEvent.type(find, "ger");
    const options = within(screen.getByRole("listbox")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["Germany", "Algeria", "Niger"]);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(changed).toHaveBeenCalledWith("DZ");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(field).toHaveTextContent("Algeria");
    await waitFor(() => expect(field).toHaveFocus());
  });

  it("starts finding at the first letter typed on the closed field, as a drop-down does", async () => {
    render(<Country />);
    screen.getByRole("combobox", { name: "Country" }).focus();
    await userEvent.keyboard("n");
    expect(screen.getByRole("combobox", { name: "Find a country" })).toHaveValue("n");
    expect(within(screen.getByRole("listbox")).getAllByRole("option")[0]).toHaveTextContent("Niger");
  });

  it("says so when nothing is called what was typed, in a live region that was there before the words", async () => {
    render(<Country />);
    await userEvent.click(screen.getByRole("combobox", { name: "Country" }));
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    await userEvent.type(screen.getByRole("combobox", { name: "Find a country" }), "atlantis");
    expect(screen.getByRole("status")).toBe(status);
    expect(status).toHaveTextContent("No country is called “atlantis”.");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("opened by a letter on a hardware keyboard, puts every letter typed after it into the find box", async () => {
    render(<Country />);
    screen.getByRole("combobox", { name: "Country" }).focus();
    await userEvent.keyboard("ger");
    const find = screen.getByRole("combobox", { name: "Find a country" });
    expect(find).toHaveFocus();
    expect(find).toHaveValue("ger");
    expect(within(screen.getByRole("listbox")).getAllByRole("option")[0]).toHaveTextContent("Germany");
  });

  it("opened by touch, puts the focus on the list, not the find box, so no on-screen keyboard rises", async () => {
    render(<Country />);
    const field = screen.getByRole("combobox", { name: "Country" });
    fireEvent.pointerDown(field, { pointerType: "touch" });
    fireEvent.click(field);
    const list = await screen.findByRole("listbox");
    await waitFor(() => expect(list).toHaveFocus());
    expect(screen.getByRole("combobox", { name: "Find a country" })).not.toHaveFocus();
    // A keyboard joined to the tablet still works from there: the arrows move through the countries.
    await userEvent.keyboard("{ArrowDown}");
    expect(within(list).getByRole("option", { name: "Belgium" })).toHaveAttribute("aria-selected", "true");
  });

  it("opened from the keyboard, moves through the countries with the arrows; Escape closes and gives the focus back", async () => {
    const changed = vi.fn();
    render(<Country onChange={changed} />);
    const field = screen.getByRole("combobox", { name: "Country" });
    field.focus();
    await userEvent.keyboard("{ArrowDown}");
    const find = screen.getByRole("combobox", { name: "Find a country" });
    await waitFor(() => expect(find).toHaveFocus());
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getByRole("option", { name: "Algeria" })).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(changed).not.toHaveBeenCalled();
    await waitFor(() => expect(field).toHaveFocus());
  });

  it("keeps its text the body size whatever class a screen gives it", () => {
    render(
      <SearchSelect
        aria-label="Band"
        className="text-small"
        value="a"
        onChange={() => {}}
        options={[{ value: "a", label: "40 m" }]}
        findLabel="Find"
        noneFound={() => ""}
      />,
    );
    expect(screen.getByRole("combobox", { name: "Band" })).not.toHaveClass("text-small");
  });
});
