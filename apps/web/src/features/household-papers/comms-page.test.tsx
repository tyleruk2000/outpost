/**
 * Keeping in touch and the plans under Radio: a radio channel step may link one, by its
 * id, and open it; a household with no radio step is asked nothing and Radio is not read;
 * the plan is shown by the name it has now; and one deleted since is said to be gone,
 * with the step's words kept and a way to choose another or clear the link.
 */
import { type CommsResponse, type CommunicationPlan, emptyCommsPlan, type PaceStep } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { planOf } from "@/features/propagation/print-fixtures";
import CommsPage from "./comms-page";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const step = (over: Partial<PaceStep> = {}): PaceStep => ({
  id: "c",
  level: "contingency",
  means: "radio",
  contactId: null,
  frequency: null,
  repeaterId: null,
  meshChannel: null,
  markerId: null,
  radioPlanId: null,
  when: "On the hour",
  text: "Call on 40 m",
  ...over,
});

const answer = (steps: PaceStep[], radioPlans: CommsResponse["resolved"]["radioPlans"] = {}): CommsResponse => ({
  householdId: "household",
  plan: {
    ...emptyCommsPlan(),
    updatedAt: 5,
    situations: [{ id: "s", name: "Phones down", checkIn: "", contactIds: [], steps }],
  },
  resolved: { contacts: {}, places: {}, repeaters: {}, mesh: {}, radioPlans },
});

interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** The page on a stand-in server holding `comms` and the radio plans `kept`. */
function show(comms: CommsResponse, kept: CommunicationPlan[]) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const call = {
        method: init?.method ?? "GET",
        path: new URL(String(input), "http://outpost.test").pathname,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      if (call.path === "/api/keeping-in-touch")
        return json(call.method === "PUT" ? { ...comms, plan: { ...comms.plan, ...(call.body as object), updatedAt: 9 } } : comms);
      if (call.path === "/api/radio/communication-plans") return json({ plans: kept });
      if (call.path === "/api/mesh") return json({ channels: [] });
      if (call.path === "/api/supplies") return json({ householdId: "household", items: [], locations: [], household: { members: [] } });
      return json({});
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CommsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const asked = (calls: Call[]) => calls.some((call) => call.path === "/api/radio/communication-plans");
const picker = () => screen.queryByRole("combobox", { name: /^Radio plan/ });
const savedStep = async (calls: Call[]) => {
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
  const body = calls.find((call) => call.method === "PUT")!.body as { situations: Array<{ steps: PaceStep[] }> };
  return body.situations[0]!.steps[0]!;
};

describe("a household with no radio step", () => {
  it("is asked nothing about radio plans, and Radio's plans are not read", async () => {
    const calls = show(answer([step({ means: "phone", level: "primary" }), step({ id: "m", means: "meet", level: "emergency" })]), [
      planOf({ id: "rp1", name: "Family HF net" }),
    ]);
    await screen.findByLabelText("Situation");
    await waitFor(() => expect(calls.some((call) => call.path === "/api/supplies")).toBe(true));
    expect(screen.queryByText(/radio plan/i)).toBeNull();
    expect(picker()).toBeNull();
    expect(asked(calls)).toBe(false);
  });

  it("is not asked on a repeater or mesh step either: a radio plan is of HF bands between stations", async () => {
    const calls = show(answer([step({ means: "repeater", level: "primary" }), step({ id: "m", means: "mesh", level: "alternate" })]), [
      planOf({ id: "rp1", name: "Family HF net" }),
    ]);
    await screen.findByLabelText("Situation");
    await waitFor(() => expect(calls.some((call) => call.path === "/api/supplies")).toBe(true));
    expect(screen.queryByText(/radio plan/i)).toBeNull();
    expect(asked(calls)).toBe(false);
  });
});

describe("a radio channel step", () => {
  it("says in one line where a radio plan would come from when none is kept, with no picker and nothing to set up", async () => {
    show(answer([step()]), []);
    expect(await screen.findByText(/No radio plan is kept, and none is needed/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Radio › Communication plans" })).toHaveAttribute("href", "/radio/plans");
    expect(picker()).toBeNull();
    // The step is whole without one.
    expect(screen.getByLabelText(/In your words/)).toHaveValue("Call on 40 m");
  });

  it("chooses a plan kept under Radio, opens it, and saves its id with the step's own words", async () => {
    const calls = show(answer([step()]), [planOf({ id: "rp1", name: "Family HF net" }), planOf({ id: "rp2", name: "Spare net" })]);
    await waitFor(() => expect(picker()).not.toBeNull());
    expect(picker()).toHaveTextContent("No plan linked");
    expect(screen.queryByRole("link", { name: /^Open “/ })).toBeNull();
    fireEvent.click(picker()!);
    fireEvent.click(await screen.findByRole("option", { name: "Family HF net" }));
    expect(await screen.findByRole("link", { name: "Open “Family HF net”" })).toHaveAttribute("href", "/radio/plans/rp1");
    expect(await savedStep(calls)).toMatchObject({ radioPlanId: "rp1", text: "Call on 40 m", when: "On the hour" });
  });

  it("shows a linked plan by the name it has now, not the one it had when it was linked", async () => {
    // The answer kept on screen still says the old name; Radio's own list says the new one.
    show(answer([step({ radioPlanId: "rp1" })], { rp1: { name: "Family net", stations: [], bands: [] } }), [
      planOf({ id: "rp1", name: "Family HF net" }),
    ]);
    expect(await screen.findByRole("link", { name: "Open “Family HF net”" })).toHaveAttribute("href", "/radio/plans/rp1");
    expect(picker()).toHaveTextContent("Family HF net");
    expect(screen.queryByText(/was removed/)).toBeNull();
  });

  it("says a linked plan was removed, keeps the step's words, and clears the link only when asked", async () => {
    const calls = show(answer([step({ radioPlanId: "gone" })], { gone: null }), [planOf({ id: "rp2", name: "Spare net" })]);
    const said = await screen.findByText(/The radio plan this step linked to was removed from Outpost/);
    expect(said).toHaveTextContent("Choose another, or clear the link. The step’s own words are as you wrote them.");
    expect(screen.getByLabelText(/In your words/)).toHaveValue("Call on 40 m");
    expect(screen.getByDisplayValue("On the hour")).toBeInTheDocument();
    expect(picker()).toHaveTextContent("A plan no longer in Outpost");
    expect(screen.queryByRole("link", { name: /^Open “/ })).toBeNull();
    // Nothing is changed for the household: Save has nothing to save until they choose.
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Clear the link" }));
    expect(screen.queryByText(/was removed from Outpost/)).toBeNull();
    expect(picker()).toHaveTextContent("No plan linked");
    expect(await savedStep(calls)).toMatchObject({ radioPlanId: null, text: "Call on 40 m", when: "On the hour" });
  });

  it("offers another plan in place of one removed", async () => {
    const calls = show(answer([step({ radioPlanId: "gone" })], { gone: null }), [planOf({ id: "rp2", name: "Spare net" })]);
    await screen.findByText(/was removed from Outpost/);
    fireEvent.click(picker()!);
    const list = await screen.findByRole("listbox");
    expect(within(list).getByRole("option", { name: "Spare net" })).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("option", { name: "Spare net" }));
    await waitFor(() => expect(screen.queryByText(/was removed from Outpost/)).toBeNull());
    expect(await savedStep(calls)).toMatchObject({ radioPlanId: "rp2", text: "Call on 40 m" });
  });

  it("still says the plan was removed, with the way to clear it, when no radio plan is left at all", async () => {
    show(answer([step({ radioPlanId: "gone" })], { gone: null }), []);
    expect(await screen.findByText(/The radio plan this step linked to was removed from Outpost/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear the link" })).toBeInTheDocument();
    expect(screen.queryByText(/No radio plan is kept/)).toBeNull();
  });
});

describe("writing the plan", () => {
  it("offers “Phones down” for the first situation, selected the first time it takes the focus, so typing replaces it", async () => {
    show({ ...answer([]), plan: { ...emptyCommsPlan(), updatedAt: 5, situations: [] } }, []);
    await userEvent.click(await screen.findByRole("button", { name: "Add a situation" }));
    const name = await screen.findByLabelText("Situation");
    await waitFor(() => expect(name).toHaveFocus());
    expect(name).toHaveValue("Phones down");
    await userEvent.keyboard("Power cut");
    expect(name).toHaveValue("Power cut");
    // Only the untouched suggestion is selected: coming back to it later puts the caret where it is clicked, as anywhere.
    await userEvent.tab();
    await userEvent.click(name);
    await userEvent.keyboard("s");
    expect(name).toHaveValue("Power cuts");
  });

  it("names a step's own time apart from the plan-wide one", async () => {
    show(answer([step({ means: "phone", level: "primary" })]), []);
    expect(await screen.findByRole("textbox", { name: /^When, for this step/ })).toHaveValue("On the hour");
    expect(screen.getAllByRole("textbox", { name: /^When/ })).toHaveLength(2);
    expect(screen.getByRole("textbox", { name: /^When ?\(optional\)$/ })).toBeInTheDocument();
  });
});
