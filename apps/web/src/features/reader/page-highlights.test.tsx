/**
 * Highlights on an archive's page: the script the server adds to the page, run here
 * against a real page, and the reader's side of it, with a frame that reports as the
 * page would.
 */
import { READER_MARKS_SCRIPT, type ReferenceHighlightDto } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/misc";
import { PageHighlights } from "./page-highlights";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** A message as a browser delivers one: jsdom's own MessageEvent will not take a stand-in window as its source. */
function message(source: unknown, origin: string, data: unknown): Event {
  const event = new Event("message");
  Object.defineProperties(event, { source: { value: source }, origin: { value: origin }, data: { value: data } });
  return event;
}

describe("the script on an archive's page", () => {
  class FakeHighlight {
    ranges: Range[] = [];
    add(range: Range) {
      this.ranges.push(range);
    }
  }
  function run(html: string) {
    document.body.innerHTML = html;
    const painted = new Map<string, FakeHighlight>();
    vi.stubGlobal("Highlight", FakeHighlight);
    vi.stubGlobal("CSS", { highlights: painted });
    const sent: Array<{ message: Record<string, unknown>; target: string }> = [];
    vi.spyOn(window, "postMessage").mockImplementation(((data: Record<string, unknown>, target: string) => {
      sent.push({ message: data, target });
    }) as never);
    const listeners: Array<[EventTarget, string, EventListener]> = [];
    for (const target of [window, document]) {
      const add = target.addEventListener.bind(target);
      vi.spyOn(target, "addEventListener").mockImplementation(((type: string, listener: EventListener) => {
        listeners.push([target, type, listener]);
        add(type, listener);
      }) as never);
    }
    new Function(READER_MARKS_SCRIPT)();
    const stop = () => {
      for (const [target, type, listener] of listeners) target.removeEventListener(type, listener);
      document.body.innerHTML = "";
    };
    return { painted, sent, stop };
  }
  const marks = (list: unknown[], current?: string) =>
    message(window.parent, window.location.origin, { type: "outpost:marks", path: window.location.pathname, marks: list, current });

  it("reports what is selected as words with the words either side, leaving out scripts and styles", () => {
    vi.useFakeTimers();
    const page = run(
      "<style>p { color: red }</style><p>Boil water for <em>one\n   minute</em> to make it safe.</p><script>var hidden = 1;</script><p>At altitude, boil for three minutes.</p>",
    );
    const em = document.querySelector("em")!;
    const range = document.createRange();
    range.setStart(document.querySelector("p")!.firstChild!, 5);
    range.setEnd(em.firstChild!, em.firstChild!.textContent!.length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    vi.advanceTimersByTime(200);
    expect(page.sent).toEqual([
      {
        target: window.location.origin,
        message: {
          type: "outpost:selection",
          path: window.location.pathname,
          exact: "water for one minute",
          prefix: "Boil ",
          // Forty-eight characters of what follows, the script and the style sheet not among them.
          suffix: " to make it safe.At altitude, boil for three min",
        },
      },
    ]);

    // Nothing selected is said once, not at every change.
    window.getSelection()!.removeAllRanges();
    document.dispatchEvent(new Event("selectionchange"));
    vi.advanceTimersByTime(200);
    document.dispatchEvent(new Event("selectionchange"));
    vi.advanceTimersByTime(200);
    expect(page.sent.slice(1).map((entry) => entry.message.exact)).toEqual([""]);
    page.stop();
  });

  it("paints the passages it is handed, the one asked for apart, and says which it did not find", () => {
    const page = run("<p>Boil for one minute. Then wait. Boil for one minute at altitude.</p><p>Keep the lid on.</p>");
    const before = document.body.innerHTML;
    window.dispatchEvent(
      marks(
        [
          { id: "h1", exact: "Boil for one minute", prefix: "Then wait. ", suffix: " at altitude." },
          { id: "h2", exact: "Keep the lid on", prefix: "", suffix: "." },
          { id: "h3", exact: "words that were taken out of the page", prefix: "", suffix: "" },
          { id: 4, exact: "not a highlight" },
        ],
        "h2",
      ),
    );
    expect(page.sent.at(-1)!.message).toEqual({
      type: "outpost:marked",
      path: window.location.pathname,
      found: ["h1", "h2"],
      missing: ["h3"],
      painted: true,
    });
    const all = page.painted.get("outpost-highlight")!.ranges;
    expect(all.map((range) => range.toString())).toEqual(["Boil for one minute"]);
    // The second of the two, by the words round it.
    expect(all[0]!.startOffset).toBe("Boil for one minute. Then wait. ".length);
    expect(page.painted.get("outpost-highlight-current")!.ranges.map((range) => range.toString())).toEqual(["Keep the lid on"]);
    // The page's own text is as it was.
    expect(document.body.innerHTML).toBe(before);
    page.stop();
  });

  it("takes passages only from the window that frames it, at the page's own address, for the page it is", () => {
    const page = run("<p>Boil for one minute.</p>");
    const list = [{ id: "h1", exact: "Boil for one minute", prefix: "", suffix: "" }];
    const data = { type: "outpost:marks", path: window.location.pathname, marks: list };
    window.dispatchEvent(message({}, window.location.origin, data));
    window.dispatchEvent(message(window.parent, "https://elsewhere.example", data));
    window.dispatchEvent(message(window.parent, "null", data));
    window.dispatchEvent(message(window.parent, window.location.origin, { ...data, path: "/another/page" }));
    window.dispatchEvent(message(window.parent, window.location.origin, { ...data, type: "outpost:anything" }));
    expect(page.sent).toEqual([]);
    expect(page.painted.size).toBe(0);
    page.stop();
  });
});

const BASE = "/kiwix/secret/content/number-school_en_all_2026-11/";
const highlight = (change: Partial<ReferenceHighlightDto>): ReferenceHighlightDto => ({
  id: "h1",
  archive: "number-school_en_all",
  archiveTitle: "Number school",
  collectionId: "c1",
  path: "lessons/halves",
  title: "Halves",
  exact: "two equal parts",
  prefix: "one of ",
  suffix: " of a whole",
  note: "the whole idea",
  url: "/library/highlights/h1",
  readerUrl: "/library/read/c1/lessons/halves?highlight=h1",
  createdAt: 1,
  updatedAt: 1,
  ...change,
});

describe("the reader's highlights", () => {
  let requests: Array<{ line: string; body?: unknown }> = [];
  function serve(onPage: ReferenceHighlightDto[], elsewhere: ReferenceHighlightDto[] = []) {
    requests = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), "http://outpost.test");
        const method = init?.method ?? "GET";
        requests.push({ line: `${method} ${url.pathname}${url.search}`, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        const json = (body: unknown) =>
          new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
        if (url.pathname === "/api/reference-highlights" && method === "GET") {
          return json({ highlights: url.searchParams.has("path") ? onPage : [...onPage, ...elsewhere] });
        }
        if (url.pathname === "/api/reference-highlights" && method === "POST") return json({ highlight: highlight({ id: "new" }) });
        return json({ ok: true });
      }),
    );
  }

  function show(address = "/library/read/c1/lessons/halves") {
    const frame = createRef<HTMLIFrameElement>();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[address]}>
          <TooltipProvider>
            <iframe ref={frame} title="page" />
            <PageHighlights collectionId="c1" archiveTitle="Number school" frame={frame} frameBase={BASE} />
          </TooltipProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const inside = frame.current!.contentWindow!;
    const posted: Array<{ data: Record<string, unknown>; target: string }> = [];
    vi.spyOn(inside, "postMessage").mockImplementation(((data: Record<string, unknown>, target: string) => {
      posted.push({ data, target });
    }) as never);
    const says = (data: Record<string, unknown>, source: unknown = inside, origin = "null") =>
      act(() => {
        window.dispatchEvent(message(source, origin, data));
      });
    return { posted, says };
  }
  const here = { type: "outpost:reader", path: `${BASE}lessons/halves`, title: "Halves" };

  it("hands the page its passages without their notes once the page says where it is", async () => {
    serve([highlight({})]);
    const { posted, says } = show("/library/read/c1/lessons/halves?highlight=h1");
    // A report from anywhere but the reader's own frame is not taken.
    says(here, window);
    says(here, undefined, "http://outpost.test");
    expect(requests).toEqual([]);

    says(here);
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.data).toEqual({
      type: "outpost:marks",
      path: `${BASE}lessons/halves`,
      marks: [{ id: "h1", exact: "two equal parts", prefix: "one of ", suffix: " of a whole" }],
      current: "h1",
    });
    expect(JSON.stringify(posted)).not.toContain("the whole idea");
    expect(requests[0]!.line).toBe("GET /api/reference-highlights?collectionId=c1&path=lessons%2Fhalves");
    expect(await screen.findByRole("button", { name: "Highlights: 1 highlight on this page" })).toBeInTheDocument();
  });

  it("offers to highlight what the page says is selected, and saves it with a note at a press", async () => {
    serve([]);
    const { says } = show();
    says(here);
    says({ type: "outpost:selection", path: `${BASE}lessons/quarters`, exact: "another page's words", prefix: "", suffix: "" });
    expect(screen.queryByRole("button", { name: "Highlight" })).not.toBeInTheDocument();
    says({ type: "outpost:selection", path: `${BASE}lessons/halves`, exact: "two equal parts", prefix: "one of ", suffix: " of a whole" });
    await userEvent.click(screen.getByRole("button", { name: "Highlight" }));
    expect(screen.getByText("two equal parts")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: /A line about it/ }), "the whole idea");
    await userEvent.click(screen.getByRole("button", { name: "Save highlight" }));
    await waitFor(() => expect(requests.some((request) => request.line === "POST /api/reference-highlights")).toBe(true));
    expect(requests.find((request) => request.line === "POST /api/reference-highlights")!.body).toEqual({
      collectionId: "c1",
      path: "lessons/halves",
      title: "Halves",
      exact: "two equal parts",
      prefix: "one of ",
      suffix: " of a whole",
      note: "the whole idea",
    });
  });

  it("lists this page's and the collection's other highlights, and says when a passage's words are gone from the page", async () => {
    serve(
      [highlight({}), highlight({ id: "h2", exact: "a sentence since rewritten", note: "" })],
      [
        highlight({
          id: "h3",
          path: "lessons/quarters",
          title: "Quarters",
          exact: "four equal parts",
          note: "",
          readerUrl: "/library/read/c1/lessons/quarters?highlight=h3",
        }),
      ],
    );
    const { says } = show();
    says(here);
    await screen.findByRole("button", { name: "Highlights: 2 highlights on this page" });
    says({ type: "outpost:marked", path: `${BASE}lessons/halves`, found: ["h1"], missing: ["h2"], painted: true });
    await userEvent.click(screen.getByRole("button", { name: "Highlights: 2 highlights on this page" }));
    expect(screen.getByRole("link", { name: "two equal parts" })).toHaveAttribute("href", "/library/read/c1/lessons/halves?highlight=h1");
    expect(screen.getByText(/These words are not on the page now/)).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "four equal parts" })).toHaveAttribute(
      "href",
      "/library/read/c1/lessons/quarters?highlight=h3",
    );
    expect(screen.getByText("Quarters")).toBeInTheDocument();
  });

  it("says how to make the first one", async () => {
    serve([]);
    const { says } = show();
    says(here);
    await userEvent.click(await screen.findByRole("button", { name: "Highlights" }));
    expect(await screen.findByText(/Select words on the page/)).toBeInTheDocument();
    expect(await screen.findByText("None yet.")).toBeInTheDocument();
  });
});
