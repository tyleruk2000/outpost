/**
 * The ration calculator: it answers from the household it starts with, keeps a child on a
 * full ration at reduced levels, says who must not be put on a reduced ration, warns of a
 * ration of one food, and takes its household and food from Supplies.
 */
import { DEFAULT_HOUSEHOLD, type SuppliesResponse } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import RationsPage from "./rations-page";

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RationsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const section = (name: string) => screen.getByRole("region", { name });

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("Rations", () => {
  it("says who must not be put on a reduced ration, and gives the two adults' day by the UK figures", () => {
    show();
    expect(screen.getAllByText(/should not be put on a reduced ration by a calculator/).length).toBeGreaterThan(0);
    expect(within(section("A day's energy")).getByText("4,500 kcal")).toBeTruthy();
  });

  it("works out how long food lasts, the reduced rows reducing only those who may be reduced", async () => {
    show();
    const lasts = section("How long food lasts");
    // 60,000 kcal for 4,500 kcal a day.
    expect(within(lasts).getAllByText("13 days").length).toBe(2);
    expect(within(lasts).getByText("3,375 kcal")).toBeTruthy();
    expect(within(lasts).getByText("2,250 kcal")).toBeTruthy();
  });

  it("never says food lasts longer than it does: days are rounded down, as the last day is", async () => {
    show();
    const lasts = section("How long food lasts");
    // 60,000 kcal at 3,375 kcal a day is 17.8 days, and at 2,250 kcal 26.7: the 17th and the 26th days are the last full ones.
    const today = new Date();
    const on = (days: number) =>
      new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(
        new Date(today.getFullYear(), today.getMonth(), today.getDate() + days - 1),
      );
    const row = (kcal: string) => within(lasts).getByText(kcal).closest("tr")!;
    expect(within(row("3,375 kcal")).getByText("17 days")).toBeTruthy();
    expect(within(row("3,375 kcal")).getByText(on(17))).toBeTruthy();
    expect(within(row("2,250 kcal")).getByText("26 days")).toBeTruthy();
    expect(within(row("2,250 kcal")).getByText(on(26))).toBeTruthy();
  });

  it("gives whole days beyond ten, so that a long store's figure and its date agree", async () => {
    show();
    const lasts = section("How long food lasts");
    const energy = within(lasts).getByRole("textbox", { name: "Energy in the food you have" });
    await userEvent.clear(energy);
    // 707,850 kcal at 4,500 kcal a day is 157.3 days.
    await userEvent.type(energy, "707850");
    expect((await within(lasts).findAllByText("157 days")).length).toBeGreaterThan(0);
    expect(within(lasts).queryByText("150 days")).toBeNull();
  });

  it("keeps a child on full at every level", async () => {
    localStorage.setItem(
      "outpost.tools.rations.people",
      JSON.stringify([{ id: "c", name: "Sam", age: 8, sex: "male", pregnant: false, breastfeeding: false, ill: false, ownKcal: null }]),
    );
    show();
    expect(within(section("A day's energy")).getByText(/Kept on a full ration: a child/)).toBeTruthy();
    expect(within(section("How long food lasts")).getByText(/Everyone in the household is kept on a full ration/)).toBeTruthy();
  });

  it("warns when the food to store is nearly all one food", async () => {
    localStorage.setItem(
      "outpost.tools.rations.store.shares",
      JSON.stringify({ rice: "100", lentils: "", oats: "", oil: "", "milk-powder": "", sugar: "" }),
    );
    show();
    expect(within(section("Food to store")).getByText(/Nearly all the energy/)).toBeTruthy();
  });

  it("takes the household from Supplies", async () => {
    const data: SuppliesResponse = {
      householdId: "household",
      items: [],
      locations: [],
      household: {
        ...DEFAULT_HOUSEHOLD,
        members: [
          {
            id: "1",
            kind: "person",
            name: "Ada",
            band: "19-64",
            sex: "female",
            kcalPerDay: null,
            drinkingLitres: null,
            allUsesLitres: null,
            note: "",
          },
          {
            id: "2",
            kind: "pet",
            name: "Rex",
            band: null,
            sex: null,
            kcalPerDay: 800,
            drinkingLitres: null,
            allUsesLitres: null,
            note: "",
          },
        ],
      },
    };
    const households = (names: string[]) => ({
      households: names.map((name, index) => ({ id: index === 0 ? "household" : `h${index}`, name, home: null, country: null })),
      currentId: "household",
    });
    const serve = (names: string[]) =>
      vi.spyOn(api, "get").mockImplementation((async (path: string) => (path === "/api/households" ? households(names) : data)) as never);
    const success = vi.spyOn(toast, "success");
    serve(["Home"]);
    show();
    await userEvent.click(screen.getByRole("button", { name: /Use my household from Supplies/ }));
    expect(await within(section("A day's energy")).findByText("2,000 kcal", { selector: "p" })).toBeTruthy();
    expect(screen.getByDisplayValue("Ada")).toBeTruthy();
    expect(screen.queryByDisplayValue("Rex")).toBeNull();
    expect(success).toHaveBeenLastCalledWith("1 person from Supplies");
  });

  it("with several households, says the people are the current household's", async () => {
    const data: SuppliesResponse = {
      householdId: "household",
      items: [],
      locations: [],
      household: {
        ...DEFAULT_HOUSEHOLD,
        members: [
          {
            id: "1",
            kind: "person",
            name: "Cat",
            band: "19-64",
            sex: "female",
            kcalPerDay: null,
            drinkingLitres: null,
            allUsesLitres: null,
            note: "",
          },
        ],
      },
    };
    vi.spyOn(api, "get").mockImplementation((async (path: string) =>
      path === "/api/households"
        ? {
            households: [
              { id: "household", name: "Caravan", home: null, country: null },
              { id: "h1", name: "Home", home: null, country: null },
            ],
            currentId: "household",
          }
        : data) as never);
    const success = vi.spyOn(toast, "success");
    show();
    // The households are read before the press.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await userEvent.click(screen.getByRole("button", { name: /Use my household from Supplies/ }));
    expect(await screen.findByDisplayValue("Cat")).toBeTruthy();
    expect(success).toHaveBeenLastCalledWith("1 person from Caravan");
  });
});
