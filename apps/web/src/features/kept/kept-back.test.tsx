/**
 * The server coming back while the kept app is open. Nothing a person is writing may be
 * lost to the swap back to the full app: a screen holding unsent writing stays, and asks.
 */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/misc";
import { installFakeCaches } from "./fake-caches";
import { forgetOutboxSnapshot } from "./outbox";
import { forgetKeptSnapshot, type KeptNote, putKept, putKeptJson } from "./store";

const events = vi.hoisted(() => ({ connected: true, set: (_value: boolean) => {} }));
vi.mock("@/lib/events", async () => {
  const { useSyncExternalStore } = await import("react");
  const listeners = new Set<() => void>();
  events.set = (value: boolean) => {
    events.connected = value;
    for (const listener of listeners) listener();
  };
  return {
    useServerConnection: () =>
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => events.connected,
      ),
    useServerEvent: () => {},
  };
});

let restore: () => void;
let reachable = false;
const posts: string[] = [];
const patches: string[] = [];

beforeEach(() => {
  ({ restore } = installFakeCaches());
  forgetKeptSnapshot();
  forgetOutboxSnapshot();
  localStorage.clear();
  events.connected = true;
  reachable = false;
  posts.length = 0;
  patches.length = 0;
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { controller: { postMessage() {} } } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!reachable) throw new TypeError("Failed to fetch");
      const url = String(input);
      if (init?.method === "POST") posts.push(url);
      if (init?.method === "PATCH") patches.push(url);
      const body =
        url === "/api/notes" && init?.method === "POST"
          ? { note: { id: "n1", title: "Below the ridge" } }
          : url.startsWith("/api/notes/")
            ? { note: { id: "plan", updatedAt: 2 } }
            : { status: "ok" };
      return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    }),
  );
});
afterEach(() => {
  restore();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

function Where() {
  const { pathname } = useLocation();
  return <p data-testid="where">{pathname}</p>;
}

async function showKeptApp(at: string, onReachable = vi.fn()) {
  const { default: OutOfReachApp } = await import("./out-of-reach-app");
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[at]}>
        <OutOfReachApp onReachable={onReachable} />
        <Where />
      </MemoryRouter>
    </TooltipProvider>,
  );
  return onReachable;
}

/** The server answers again, and the kept app hears it at once (as it does when the device says it is online). */
async function serverComesBack() {
  reachable = true;
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

describe("the server coming back while something is being written", () => {
  it("keeps a half-written page on screen and asks, instead of swapping to the full app", async () => {
    const user = userEvent.setup();
    const onReachable = await showKeptApp("/kept/write");
    await user.type(await screen.findByRole("textbox", { name: "Title" }), "Below the ridge");
    await serverComesBack();

    expect(onReachable).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Below the ridge");
    const line = screen.getByText(/Outpost is back\./).closest("[role=status]") as HTMLElement;
    expect(line).toHaveTextContent("Outpost is back. Carry on here, or open the full app.");
    expect(screen.getByRole("button", { name: "Carry on here" })).toBeVisible();

    // Carrying on: the question goes, the writing stays, and the full app is still offered.
    await user.click(screen.getByRole("button", { name: "Carry on here" }));
    expect(onReachable).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Below the ridge");
    await user.click(screen.getByRole("button", { name: "Open the full app" }));
    await waitFor(() => expect(onReachable).toHaveBeenCalledTimes(1));
    // The full app has no Write screen: it opens on the list of what is kept, where what waits is listed.
    // The router draws the new address a moment after it is moved to.
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/kept$/));
  });

  it("keeps what was typed on the device as a draft, so it is there when Write opens again", async () => {
    const user = userEvent.setup();
    await showKeptApp("/kept/write");
    await user.type(await screen.findByRole("textbox", { name: "Your name" }), "Ana");
    await user.type(screen.getByRole("textbox", { name: /Where you are/ }), "Below the ridge, south side");
    await user.type(screen.getByRole("textbox", { name: /Your words/ }), "Twisted ankle");
    await user.type(screen.getByRole("textbox", { name: "Text" }), "Need a lift");
    // Gone from the screen without being kept or sent: a reload, or the app closed.
    const { cleanup } = await import("@testing-library/react");
    cleanup();
    await showKeptApp("/kept/write");
    expect(await screen.findByRole("textbox", { name: /Where you are/ })).toHaveValue("Below the ridge, south side");
    expect(screen.getByRole("textbox", { name: /Your words/ })).toHaveValue("Twisted ankle");
    expect(screen.getByRole("textbox", { name: "Text" })).toHaveValue("Need a lift");
    expect(screen.getByRole("textbox", { name: "Your name" })).toHaveValue("Ana");
  });

  it("goes back to the full app by itself when nothing is being written, and not to an address it lacks", async () => {
    const onReachable = await showKeptApp("/kept/write");
    await screen.findByRole("textbox", { name: "Title" });
    await serverComesBack();
    await waitFor(() => expect(onReachable).toHaveBeenCalledTimes(1));
    // The router draws the new address a moment after it is moved to.
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/kept$/));
  });

  it("swaps once the person moves to another screen", async () => {
    const user = userEvent.setup();
    const onReachable = await showKeptApp("/kept/write");
    await user.type(await screen.findByRole("textbox", { name: "Title" }), "Below the ridge");
    await serverComesBack();
    expect(onReachable).not.toHaveBeenCalled();
    await user.click(screen.getAllByRole("link", { name: /On this/ })[0]!);
    await waitFor(() => expect(onReachable).toHaveBeenCalledTimes(1));
  });

  it("sends a page kept while out of reach exactly once when the server comes back", async () => {
    const user = userEvent.setup();
    const onReachable = await showKeptApp("/kept/write");
    const title = await screen.findByRole("textbox", { name: "Title" });
    await user.type(title, "Below the ridge");
    await user.click(screen.getByRole("button", { name: "Keep the page" }));
    await waitFor(() => expect(title).toHaveValue(""));
    // Kept: nothing on screen is unsent, so the server coming back swaps at once, having sent what waits first.
    await serverComesBack();
    await waitFor(() => expect(onReachable).toHaveBeenCalledTimes(1));
    expect(posts.filter((url) => url === "/api/notes")).toHaveLength(1);
    // And what the full app sends a moment later finds nothing left to send.
    const { sendOutbox } = await import("./outbox");
    const sent = await sendOutbox();
    expect(sent.pages).toHaveLength(0);
    expect(posts.filter((url) => url === "/api/notes")).toHaveLength(1);
  });
});

describe("the server coming back while a kept page is being changed", () => {
  const note: KeptNote = {
    kind: "note",
    id: "plan",
    title: "Field plan",
    icon: null,
    pages: [{ id: "plan", title: "Field plan", icon: null, updatedAt: 1 }],
    files: 1,
    skipped: 0,
    bytes: 1024,
    keptAt: 1,
    refreshedAt: 1,
  };

  it("does not replace the page under the person, and sends the changes before the full app shows the page", async () => {
    const user = userEvent.setup();
    await putKept(note);
    await putKeptJson(await caches.open("outpost-kept:note:plan"), "/api/notes/plan", {
      note: {
        id: "plan",
        title: "Field plan",
        icon: null,
        content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Monday: Ana." }] }] },
        tags: [],
        coverUrl: null,
        breadcrumbs: [],
        backlinks: [],
        children: [],
        encrypted: false,
        updatedAt: 1,
      },
    });
    const onReachable = await showKeptApp("/notes/plan");
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const title = screen.getByRole("textbox", { name: /title/i });
    await user.type(title, " for Tuesday");
    await serverComesBack();
    expect(onReachable).not.toHaveBeenCalled();
    expect(screen.getByText(/Outpost is back\./)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open the full app" }));
    await waitFor(() => expect(onReachable).toHaveBeenCalledTimes(1));
    // The page's own changes reached the server first, so the full app opens on them, not on the older text.
    expect(patches).toEqual(["/api/notes/plan"]);
    expect(screen.getByTestId("where")).toHaveTextContent("/notes/plan");
  });
});
