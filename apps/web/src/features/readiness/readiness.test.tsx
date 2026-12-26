/**
 * Readiness: the words of the roll call and the checks, Home's one line of what is
 * overdue, the log as it prints, the drill's answers kept on the device, and the roll
 * call and drill screens as a person sees them.
 */
import type { DrillLine, EventLogLine, RollCallLine, RollCallResponse, RoutineCheck } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDeviceName } from "@/features/board/data";
import { ONE_HOUSEHOLD, TWO_HOUSEHOLDS } from "@/features/households/test-support";
import { contentText, renderPdf } from "@/lib/print-kit";
import { writeSample } from "@/lib/print-kit/samples";
import CheckInPage from "./check-in-page";
import ChecksPage from "./checks-page";
import DrillPage, { thisDeviceLine } from "./drill-page";
import { answerStep, drillProgress, setDrillProgress } from "./drill-steps";
import { logDocument } from "./log-document";
import { checkDueWords, everyWords, overdueLine, rollCallWords } from "./words";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 10, 21, 15, 0).getTime();

const check = (over: Partial<RoutineCheck> = {}): RoutineCheck => ({
  id: "c1",
  name: "Run the generator",
  everyDays: 30,
  note: "",
  link: null,
  templateId: null,
  lastDoneAt: null,
  lastDoneBy: null,
  dueAt: null,
  overdue: true,
  position: 0,
  updatedAt: 1,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
  setDrillProgress(null);
  setDeviceName(null);
});

describe("what the screens say", () => {
  it("says a person's latest check-in with its age, and by radio when it came that way", () => {
    const line: RollCallLine = {
      name: "Sam",
      answered: true,
      latest: {
        id: "m",
        status: "safe",
        body: "",
        place: "Gone to Mum's",
        hasPosition: false,
        createdAt: NOW - 2 * 60 * 60_000,
        channel: "board",
        radio: null,
      },
    };
    expect(rollCallWords(line, NOW)).toBe("safe · Gone to Mum's · 13:00 today (2 hours ago)");
    expect(
      rollCallWords({ ...line, latest: { ...line.latest!, channel: "meshtastic:longfast", status: "help", body: "Car stuck." } }, NOW),
    ).toBe("needs help: Car stuck · Gone to Mum's · by radio · 13:00 today (2 hours ago)");
    expect(rollCallWords({ name: "Jo", answered: false, latest: null }, NOW)).toBe("has not checked in");
  });

  it("says how often in a household's words", () => {
    expect(everyWords(182)).toBe("Every 6 months");
    expect(everyWords(30)).toBe("Every 30 days");
    expect(everyWords(365)).toBe("Every year");
    expect(everyWords(14)).toBe("Every 2 weeks");
  });

  it("says when a check was done and when it is due, and Home names only what is overdue", () => {
    const done = check({ lastDoneAt: NOW - 20 * DAY, lastDoneBy: "Sam", dueAt: NOW + 10 * DAY, overdue: false });
    expect(checkDueWords(done, NOW)).toBe("Done 1 Nov 2026 by Sam · due in 10 days");
    expect(checkDueWords(check(), NOW)).toBe("Never done");
    expect(overdueLine([done], NOW)).toBeNull();
    expect(overdueLine([done, check(), check({ id: "c2", name: "Test the torches" })], NOW)).toBe("run the generator and test the torches");
    expect(overdueLine([check(), check({ name: "A" }), check({ name: "B" }), check({ name: "C" })], NOW)).toBe(
      "run the generator, a and 2 more",
    );
  });

  it("prints the log as a table for each day, with check-ins and ticked steps marked, and its names found", async () => {
    const lines: EventLogLine[] = [
      {
        kind: "entry",
        id: "a",
        at: NOW - DAY,
        author: "Ana",
        text: "Power went off",
        planId: null,
        planName: null,
        createdAt: 1,
        updatedAt: 1,
        edited: null,
      },
      {
        kind: "checkin",
        id: "b",
        at: NOW - 60_000,
        author: "Ελένη",
        text: "Checked in: OK",
        planId: null,
        planName: null,
        createdAt: 1,
        updatedAt: 1,
        edited: null,
      },
      {
        kind: "tick",
        id: "p:s",
        at: NOW,
        author: "",
        text: "Done: Switch off the oven",
        planId: "p",
        planName: "Power cut",
        createdAt: 1,
        updatedAt: 1,
        edited: null,
      },
    ];
    const doc = logDocument(lines, { now: NOW, made: new Date(NOW) });
    const words = contentText(doc.content);
    expect(words).toContain("20 Nov 2026 to 21 Nov 2026");
    expect(words).toContain("3 lines, among them 1 check-in and 1 ticked step");
    expect(words.indexOf("20 Nov 2026")).toBeLessThan(words.indexOf("Power went off"));
    expect(words).toContain("Done: Switch off the oven (Power cut)");
    expect(words).toContain("Plan step");
    const printed = await renderPdf(doc);
    writeSample("readiness-log-after", printed.bytes);
    const loading = getDocument({ data: printed.bytes.slice() });
    const page = await (await loading.promise).getPage(1);
    const text = ((await page.getTextContent()).items as Array<{ str: string }>).map((item) => item.str).join(" ");
    await loading.destroy();
    for (const expected of ["Ελένη", "Power went off", "Check-in", "Plan step ticked", "15:00"]) expect(text).toContain(expected);
  });
});

describe("the drill on this device", () => {
  it("keeps each answer as it is given, and takes one back on a second press", () => {
    answerStep("map", "worked", NOW);
    answerStep("radio", "failed", NOW);
    expect(drillProgress()?.answers).toEqual({ map: "worked", radio: "failed" });
    answerStep("map", "worked", NOW);
    expect(drillProgress()?.answers).toEqual({ radio: "failed" });
    expect(drillProgress()?.startedAt).toBe(NOW);
  });

  it("reads back what was last written when the browser's storage refuses it, not an older copy kept there", () => {
    setDrillProgress({ startedAt: NOW, answers: { map: "worked" }, notes: "" });
    const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    try {
      setDrillProgress({ startedAt: NOW, answers: { map: "worked" }, notes: "The map" });
      expect(drillProgress()?.notes).toBe("The map");
    } finally {
      refuse.mockRestore();
    }
    setDrillProgress({ startedAt: NOW, answers: {}, notes: "" });
    expect(drillProgress()?.notes).toBe("");
  });

  it("says what this device keeps, and that a plain http page keeps nothing", () => {
    expect(thisDeviceLine(false, undefined).state).toBe("missing");
    expect(thisDeviceLine(true, [{ kind: "area" }, { kind: "plan" }, { kind: "plan" }]).summary).toBe("1 map area, 2 plans.");
    expect(thisDeviceLine(true, []).state).toBe("missing");
  });
});

function serve(routes: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const { pathname } = new URL(String(input), "http://outpost.test");
      const body = routes[pathname] ?? (pathname === "/api/households" ? ONE_HOUSEHOLD : {});
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
}

function renderScreen(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the screens", () => {
  beforeEach(() => setDeviceName("Ana"));

  it("lists the roll call and names who has not checked in since the last ask", async () => {
    const roll: RollCallResponse = {
      since: Date.now() - 60 * 60_000,
      answered: 1,
      asks: [{ id: "r", askedBy: "Ana", note: "", at: Date.now() - 60 * 60_000 }],
      lines: [
        {
          name: "Sam",
          answered: true,
          latest: {
            id: "m",
            status: "safe",
            body: "",
            place: null,
            hasPosition: false,
            createdAt: Date.now(),
            channel: "board",
            radio: null,
          },
        },
        { name: "Jo", answered: false, latest: null },
      ],
    };
    serve({
      "/api/board/roll-call": roll,
      "/api/board/summary": { checkIns: [], people: ["Sam", "Jo"], newSince: 0, newestAt: null, fileDays: 7, limits: {} },
      "/api/mesh": { channels: [] },
    });
    renderScreen(<CheckInPage />);
    expect(await screen.findByText(/1 of 2 checked in since .*, when Ana asked\./)).toBeTruthy();
    // Whose roll call it is: the whole Outpost's, not one household's.
    expect(
      screen.getByText(
        /^For the whole Outpost: whoever checks in, from any household, with this household's people and everyone in an emergency plan\. 1 of 2 checked in since/,
      ),
    ).toBeTruthy();
    expect(screen.getByText("Not checked in since then:", { exact: false })).toBeTruthy();
    expect(screen.getByRole("button", { name: /I'm safe/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Ask everyone to check in/ }));
    expect(await screen.findByRole("dialog", { name: "Ask everyone to check in" })).toBeTruthy();
  });

  it("shows where a radio that checked in last reported itself, only where that radio is switched on for the map", async () => {
    const now = Date.now();
    const heard = (name: string, radio: string) => ({
      name,
      answered: true,
      latest: {
        id: name,
        status: "safe" as const,
        body: "",
        place: null,
        hasPosition: false,
        createdAt: now - 60_000,
        channel: "meshtastic:longfast",
        radio,
      },
    });
    const roll: RollCallResponse = {
      since: now - 60 * 60_000,
      answered: 3,
      asks: [],
      lines: [heard("Kit", "!a1b2c3d4"), heard("Max", "!00000002"), heard("Ola", "!00000003")],
    };
    serve({
      "/api/board/roll-call": roll,
      "/api/board/summary": { checkIns: [], people: [], newSince: 0, newestAt: null, fileDays: 7, limits: {} },
      "/api/mesh": { channels: [] },
      "/api/mesh/positions": {
        radios: [
          {
            id: "!a1b2c3d4",
            transport: "meshtastic",
            shortName: "KIT",
            longName: "Kit's radio",
            onMap: true,
            at: now - 20 * 60_000,
            position: { lat: 54.6, lon: -3.13, altitude: null },
          },
          // Switched off: the server sends no place, and none is shown.
          { id: "!00000002", transport: "meshtastic", shortName: "MAX", longName: null, onMap: false, at: now, position: null },
        ],
      },
    });
    renderScreen(<CheckInPage />);
    const link = await screen.findByRole("link", { name: /Kit's radio was last at 54\.60° N, 3\.13° W, 20 minutes ago/ });
    expect(link.getAttribute("href")).toBe("/maps?lat=54.60000&lon=-3.13000&z=15");
    const rows = screen.getAllByRole("listitem");
    expect(rows.find((row) => row.textContent?.includes("Max"))?.textContent).not.toMatch(/was last at/);
    expect(rows.find((row) => row.textContent?.includes("Ola"))?.textContent).not.toMatch(/was last at/);
  });

  it("shows each line of the drill as held, missing or not checked, with the screen that fixes it", async () => {
    const lines: DrillLine[] = [
      {
        id: "map",
        title: "A map of home",
        state: "missing",
        summary: "No map that is installed covers Home.",
        link: { to: "/maps?tab=offline", label: "Maps, Offline maps" },
      },
      {
        id: "plan",
        title: "An emergency plan",
        state: "held",
        summary: "1 plan: Power cut.",
        link: { to: "/prepare/plans", label: "Emergency plans" },
      },
      {
        id: "radio-mains",
        title: "The radio receiver is heard with the power off",
        state: "untried",
        summary: "Outpost does not check this yet.",
        link: null,
      },
    ];
    serve({ "/api/offline-drill": { checkedAt: Date.now(), lines, lastRun: null } });
    renderScreen(<DrillPage />);
    expect(await screen.findByText("A map of home")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Maps, Offline maps" })).toBeTruthy();
    expect(screen.getByText("Not checked")).toBeTruthy();
    // The drill's own steps are answered here, and the result offered once one is.
    fireEvent.click(screen.getByRole("button", { name: "Step 3 worked" }));
    expect(await screen.findByRole("button", { name: "Keep the result" })).toBeTruthy();
  });

  it("offers the household's people from Households, where they are kept now", async () => {
    setDeviceName(null);
    serve({
      "/api/board/roll-call": { since: Date.now() - DAY, answered: 0, asks: [], lines: [] },
      "/api/board/summary": { checkIns: [], people: ["Sam"], newSince: 0, newestAt: null, fileDays: 7, limits: {} },
      "/api/mesh": { channels: [] },
    });
    renderScreen(<CheckInPage />);
    expect(await screen.findByRole("button", { name: "Sam" })).toBeTruthy();
    expect(screen.getByText(/The household's people, from Households and the emergency plans/)).toBeTruthy();
    expect(screen.queryByText(/under Supplies/)).toBeNull();
  });

  it("leaves the same room under the choice of since when for an empty roll call as for a list", async () => {
    serve({
      "/api/board/roll-call": { since: Date.now() - DAY, answered: 0, asks: [], lines: [] },
      "/api/board/summary": { checkIns: [], people: [], newSince: 0, newestAt: null, fileDays: 7, limits: {} },
      "/api/mesh": { channels: [] },
    });
    renderScreen(<CheckInPage />);
    const empty = await screen.findByRole("heading", { name: "No one to count yet" });
    expect(empty.closest(".rounded-panel")).toHaveClass("mt-4");
  });

  it("says no radio channel of the household's own is chosen, quietly, and does not count it as missing", async () => {
    const lines: DrillLine[] = [
      {
        id: "frequencies",
        title: "Frequencies",
        state: "untried",
        stateWords: "No channel of your own chosen",
        summary: "The list of frequencies to listen to comes with Outpost. Keeping in touch names no radio channel of your own.",
        link: { to: "/prepare/keeping-in-touch", label: "Keeping in touch" },
      },
    ];
    serve({ "/api/offline-drill": { checkedAt: Date.now(), lines, lastRun: null } });
    renderScreen(<DrillPage />);
    const row = (await screen.findByText("Frequencies")).closest("li")!;
    expect(row).toHaveTextContent("No channel of your own chosen");
    expect(row).not.toHaveTextContent("Missing");
    expect(row).not.toHaveTextContent("Not checked");
    // The quiet mark of a line neither done nor missing, not the red one.
    expect(row.querySelector("svg")!.getAttribute("class")).toContain("text-ink-muted");
    expect(row.querySelector(".text-danger")).toBeNull();
    // Only this device's line (nothing kept: no HTTPS here) is missing.
    expect(screen.getByText("1 thing missing or out of date.")).toBeTruthy();
  });

  it("says Frequencies was not checked, not that no channel is chosen, when Keeping in touch could not be read", async () => {
    const lines: DrillLine[] = [
      {
        id: "frequencies",
        title: "Frequencies",
        state: "untried",
        summary: "Outpost could not read this just now. Try again in a moment.",
        link: null,
      },
    ];
    serve({ "/api/offline-drill": { checkedAt: Date.now(), lines, lastRun: null } });
    renderScreen(<DrillPage />);
    const row = (await screen.findByText("Frequencies")).closest("li")!;
    expect(row).toHaveTextContent("Not checked");
    expect(row).not.toHaveTextContent("No channel of your own chosen");
  });

  it("starts the drill again with nothing in What to put right", async () => {
    serve({ "/api/offline-drill": { checkedAt: Date.now(), lines: [], lastRun: null } });
    renderScreen(<DrillPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Step 1 did not work" }));
    fireEvent.change(await screen.findByLabelText(/What to put right/), { target: { value: "The map did not open." } });
    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    expect(screen.queryByRole("button", { name: "Keep the result" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Step 1 worked" }));
    expect(await screen.findByLabelText(/What to put right/)).toHaveValue("");
    expect(drillProgress()?.notes).toBe("");
  });
});

describe("marking a check done", () => {
  beforeEach(() => setDeviceName("Ana"));

  it("sends the check as the screen showed it, so a newer done on another device is not put back", async () => {
    const bodies: unknown[] = [];
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const { pathname } = new URL(String(input), "http://outpost.test");
        if (pathname.endsWith("/done")) {
          bodies.push(JSON.parse(String(init?.body)));
          return json({ check: check({ updatedAt: 9, lastDoneAt: Date.now(), overdue: false }) });
        }
        return json(
          pathname === "/api/routine-checks"
            ? { householdId: "household", checks: [check({ updatedAt: 7 })], expiringSupplies: 0 }
            : ONE_HOUSEHOLD,
        );
      }),
    );
    renderScreen(<ChecksPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Done today/ }));
    await vi.waitFor(() => expect(bodies).toEqual([{ by: "Ana", baseUpdatedAt: 7, householdId: "household" }]));
  });
});

describe("undoing a check marked done", () => {
  beforeEach(() => setDeviceName("Ana"));

  function serveChecks(first: RoutineCheck) {
    const bodies: Array<{ path: string; body: unknown }> = [];
    let current = first;
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const { pathname } = new URL(String(input), "http://outpost.test");
        if (init?.method && init.method !== "GET") {
          const body = JSON.parse(String(init.body));
          bodies.push({ path: `${init.method} ${pathname}`, body });
          current = pathname.endsWith("/done")
            ? check({ ...current, lastDoneAt: body.at === undefined ? Date.now() : body.at, updatedAt: current.updatedAt + 1 })
            : check({ ...current, ...body, updatedAt: current.updatedAt + 1 });
          return json({ check: current });
        }
        return json(
          pathname === "/api/routine-checks" ? { householdId: "household", checks: [current], expiringSupplies: 0 } : ONE_HOUSEHOLD,
        );
      }),
    );
    return bodies;
  }

  it("keeps Undo on the row after the toast has gone, and puts the last time back", async () => {
    const bodies = serveChecks(check({ lastDoneAt: Date.UTC(2026, 9, 1), lastDoneBy: "Sam", updatedAt: 7 }));
    renderScreen(<ChecksPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Done today/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo “Done today”" }));
    await vi.waitFor(() =>
      expect(bodies.at(-1)).toEqual({
        path: "POST /api/routine-checks/c1/done",
        body: { by: "Sam", at: Date.UTC(2026, 9, 1), baseUpdatedAt: 8, householdId: "household" },
      }),
    );
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Undo “Done today”" })).toBeNull());
  });

  it("clears the last time from Change, for a check marked done by mistake", async () => {
    const bodies = serveChecks(check({ lastDoneAt: Date.now() - 60_000, lastDoneBy: "Ana", updatedAt: 7 }));
    renderScreen(<ChecksPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Change “Run the generator”" }));
    const field = await screen.findByLabelText(/Last done/);
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() =>
      expect(bodies.at(-1)).toEqual({
        path: "POST /api/routine-checks/c1/done",
        body: { by: "", at: null, baseUpdatedAt: 8, householdId: "household" },
      }),
    );
  });
});

describe("with several households", () => {
  it("says under each title which household the screen is for, and nothing with one", async () => {
    serve({ "/api/households": TWO_HOUSEHOLDS, "/api/routine-checks": { checks: [], expiringSupplies: 0 } });
    const several = renderScreen(<ChecksPage />);
    expect((await screen.findByTestId("for-household")).textContent).toBe("For Caravan · Change");
    expect(screen.getByRole("link", { name: "Change" }).getAttribute("href")).toBe("/prepare/households");
    several.unmount();

    serve({ "/api/routine-checks": { checks: [], expiringSupplies: 0 } });
    renderScreen(<ChecksPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Routine checks" })).toBeTruthy();
    await vi.waitFor(() => expect(screen.queryByTestId("for-household")).toBeNull());
  });
});
