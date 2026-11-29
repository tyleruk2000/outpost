/**
 * A household write names its household: a save refused because another household was
 * made current since keeps what the person typed, says so in the server's words, and
 * offers to switch back or to open the current household's instead.
 */
import type { CommsResponse, Household, HouseholdMovedDetails, MedicalSheet, PersonDto } from "@outpost/shared";
import { emptyCommsPlan } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import CommsPage from "@/features/household-papers/comms-page";
import { otherWords } from "@/features/household-papers/medical-page";
import { HouseholdView } from "@/features/supplies/household-view";
import { forHousehold } from "./household-moved";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const MOVED = "This was opened for Home, and Outpost is now on Caravan. Nothing was saved.";
const moved: HouseholdMovedDetails = {
  householdMoved: true,
  openedFor: "household",
  openedForName: "Home",
  currentId: "caravan",
  currentName: "Caravan",
};

interface Call {
  method: string;
  url: URL;
  body: unknown;
}

/** A stand-in server: `answer` gives a status and body for a call, or undefined for an empty 200. */
function server(answer: (call: Call) => { status?: number; body: unknown } | undefined) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const call = {
        method: init?.method ?? "GET",
        url: new URL(String(input), "http://outpost.test"),
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      const given = answer(call) ?? { body: {} };
      return new Response(JSON.stringify(given.body), { status: given.status ?? 200, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}
const refused = { status: 409, body: { error: { code: "conflict", message: MOVED, details: moved } } };
const is = (call: Call, method: string, path: string) => call.method === method && call.url.pathname === path;

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>,
  );
}

it("names the household in a write with no body", () => {
  expect(forHousehold("/api/supplies/items/a", "household")).toBe("/api/supplies/items/a?household=household");
  expect(forHousehold("/api/x?today=2026-11-29", "the van")).toBe("/api/x?today=2026-11-29&household=the%20van");
  expect(forHousehold("/api/x", undefined)).toBe("/api/x");
});

describe("the communication plan, saved after another household was made current", () => {
  const home: CommsResponse = {
    householdId: "household",
    plan: { ...emptyCommsPlan(), notes: "Meet at the church", updatedAt: 5 },
    resolved: { contacts: {}, places: {}, repeaters: {}, mesh: {} },
  };

  it("keeps the text typed, says why nothing was saved, and saves it once switched back", async () => {
    let current = "caravan";
    const calls = server((call) => {
      if (is(call, "GET", "/api/keeping-in-touch")) return { body: home };
      if (is(call, "GET", "/api/supplies"))
        return { body: { householdId: "household", items: [], locations: [], household: { members: [] } } };
      if (is(call, "PUT", "/api/keeping-in-touch"))
        return current === "household" ? { body: { ...home, plan: { ...home.plan, ...(call.body as object), updatedAt: 9 } } } : refused;
      if (is(call, "PUT", "/api/households/current")) {
        current = (call.body as { id: string }).id;
        return { body: { households: [], currentId: current } };
      }
      return undefined;
    });
    wrap(<CommsPage />);
    const notes = await screen.findByLabelText(/Anything else everyone should know/);
    await userEvent.clear(notes);
    await userEvent.type(notes, "Meet at the school");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(new RegExp(MOVED.replace(/\./g, "\\.")))).toBeTruthy();
    expect(screen.getByText(/What you typed is still here/)).toBeTruthy();
    // The save named the household the plan was read for.
    expect(calls.find((call) => is(call, "PUT", "/api/keeping-in-touch"))?.body).toMatchObject({ householdId: "household" });
    expect((screen.getByLabelText(/Anything else everyone should know/) as HTMLTextAreaElement).value).toBe("Meet at the school");
    expect(screen.getByRole("button", { name: "Open Caravan’s instead" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Switch back to Home" }));
    await waitFor(() => expect(calls.some((call) => is(call, "PUT", "/api/households/current"))).toBe(true));
    expect(calls.find((call) => is(call, "PUT", "/api/households/current"))?.body).toEqual({ id: "household" });
    const again = await screen.findByLabelText(/Anything else everyone should know/);
    expect((again as HTMLTextAreaElement).value).toBe("Meet at the school");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.filter((call) => is(call, "PUT", "/api/keeping-in-touch"))).toHaveLength(2));
    expect(calls.filter((call) => is(call, "PUT", "/api/keeping-in-touch"))[1]?.body).toMatchObject({
      householdId: "household",
      notes: "Meet at the school",
    });
  });
});

describe("Supplies' Household form", () => {
  const household: Household = {
    daysWanted: 3,
    energyTable: null,
    energyBasis: { table: "uk", country: "GB" },
    drinkingLitres: 3,
    allUsesLitres: 7.5,
    waterBasis: "drinking",
    members: [
      {
        id: "gran",
        kind: "person",
        name: "Gran",
        band: "65-74",
        sex: "female",
        kcalPerDay: null,
        drinkingLitres: null,
        allUsesLitres: null,
        note: "",
      },
    ],
    updatedAt: 1,
  };
  const daysField = () => screen.getByLabelText("Days wanted") as HTMLInputElement;

  it("keeps the figures typed when the save is refused for another household, and offers both ways on", async () => {
    const calls = server((call) => (is(call, "PUT", "/api/supplies/household") ? refused : undefined));
    wrap(<HouseholdView household={household} householdId="household" />);
    await userEvent.clear(daysField());
    await userEvent.type(daysField(), "14");
    await userEvent.click(screen.getByRole("button", { name: "Save household" }));

    expect(await screen.findByText(/This was opened for Home, and Outpost is now on Caravan\. Nothing was saved\./)).toBeTruthy();
    expect(daysField().value).toBe("14");
    expect(calls.find((call) => is(call, "PUT", "/api/supplies/household"))?.body).toMatchObject({
      householdId: "household",
      daysWanted: 14,
    });
    expect(screen.getByRole("button", { name: "Switch back to Home" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Caravan’s instead" })).toBeTruthy();
  });

  it("gives the figures back after switching back, when the form is drawn again for that household", async () => {
    server((call) => (is(call, "PUT", "/api/supplies/household") ? refused : undefined));
    const first = wrap(<HouseholdView household={household} householdId="household" />);
    await userEvent.clear(daysField());
    await userEvent.type(daysField(), "21");
    await userEvent.click(screen.getByRole("button", { name: "Save household" }));
    await userEvent.click(await screen.findByRole("button", { name: "Switch back to Home" }));
    first.unmount();
    // Every screen is read again on the switch: the form comes back for Home with what was typed.
    wrap(<HouseholdView household={household} householdId="household" />);
    expect(daysField().value).toBe("21");
  });

  it("asks before someone left out goes from the People list with their medical sheet, then saves with confirm", async () => {
    const calls = server((call) => {
      if (!is(call, "PUT", "/api/supplies/household")) return undefined;
      if (call.url.searchParams.get("confirm") === "true") return { body: { household: { ...household, members: [] } } };
      return {
        status: 409,
        body: {
          error: {
            code: "conflict",
            message: "Leaving Gran out takes them off the People list.",
            details: { leaving: [{ id: "gran", name: "Gran", medicalSheets: 1 }] },
          },
        },
      };
    });
    wrap(<HouseholdView household={household} householdId="household" />);
    await userEvent.click(screen.getByRole("button", { name: "Remove Gran" }));
    await userEvent.click(screen.getByRole("button", { name: "Save household" }));
    expect(await screen.findByRole("alertdialog", { name: "Delete Gran from the People list?" })).toBeTruthy();
    expect(screen.getByText(/Their medical sheet is kept, linked to nobody, under Medical sheets/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Delete from People and save" }));
    await waitFor(() =>
      expect(calls.some((call) => is(call, "PUT", "/api/supplies/household") && call.url.searchParams.get("confirm") === "true")).toBe(
        true,
      ),
    );
  });
});

describe("a medical sheet still linked to someone no longer on the People list", () => {
  it("is listed under a label that says so, not as someone's in the household", () => {
    const sheet = { memberId: "gone", name: "Gran" } as MedicalSheet;
    const people = [{ id: "mum" }] as PersonDto[];
    expect(otherWords(sheet, people)).toBe("linked to someone no longer on the People list");
    expect(otherWords({ ...sheet, memberId: "mum" }, people)).toBe("no longer in the household");
    expect(otherWords({ ...sheet, memberId: null }, people)).toBe("not in the household");
  });
});
