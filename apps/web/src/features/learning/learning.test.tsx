import type { LearningCourse, LearningUnstarted } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { Route, Routes } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/misc";
import { fakeServer, installBrowserStubs, renderScreen } from "../downloads/test-support";
import { chooseLearner, reloadLearningDevice, setRecording } from "./device";
import LearningPanel from "./learning-panel";
import { ReaderLearning } from "./reader-controls";
import { useLearningTracker, WRITE_EVERY_MS } from "./tracker";

beforeAll(installBrowserStubs);
beforeEach(() => {
  localStorage.clear();
  reloadLearningDevice();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const course = (over: Partial<LearningCourse> = {}): LearningCourse => ({
  learner: "Sam",
  archive: "number-school_en_all",
  title: "Number school",
  collectionId: "c1",
  last: { path: "lessons/quarters", title: "Quarters", at: Date.now() - 60_000 },
  pagesOpened: 4,
  pagesDone: 2,
  videosWatched: 0,
  secondsThisWeek: 2 * 3600 + 120,
  secondsInAll: 3 * 3600,
  topics: [{ path: "topics/fractions", title: "Fractions", listed: 3, done: 2 }],
  ...over,
});

const learners = { learners: [{ name: "Sam", courses: 1, pages: 4, lastAt: 1 }], household: ["Robin"] };

describe("the Learning view", () => {
  it("shows a skeleton, then says plainly when nothing held would count, and where to get something that does", async () => {
    chooseLearner("Sam");
    fakeServer({ "GET /api/learning/progress": { courses: [], notStarted: [], weekFrom: 0 }, "GET /api/learning/learners": learners });
    renderScreen(<LearningPanel />);
    expect(screen.getByLabelText("Loading progress")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "No reference collections held yet" })).toBeInTheDocument();
    expect(screen.getByText("This device records progress for Sam.")).toBeInTheDocument();
    expect(screen.getByText(/Every reference collection counts/)).toHaveTextContent("Books, PDFs, maps and other documents are not.");
    expect(screen.getByText(/Anyone in the house can see everyone's progress/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Find collections in Explore" })).toHaveAttribute("href", "/explore");
    expect(screen.queryByRole("heading", { name: "Not started" })).not.toBeInTheDocument();
  });

  it("lists where the learner got to, pages done, time this week and a topic's count, and offers it on paper", async () => {
    chooseLearner("Sam");
    const server = fakeServer({
      "GET /api/learning/progress": { courses: [course()], weekFrom: 0 },
      "GET /api/learning/learners": learners,
    });
    renderScreen(<LearningPanel />);
    const list = await screen.findByRole("list", { name: "Courses Sam has opened" });
    expect(within(list).getByRole("heading", { name: "Number school" })).toBeInTheDocument();
    expect(within(list).getByText("Got to “Quarters”", { exact: false })).toBeInTheDocument();
    expect(within(list).getByText("4 pages opened")).toBeInTheDocument();
    expect(within(list).getByText("2 done")).toBeInTheDocument();
    expect(within(list).getByText("about 2 hours this week")).toBeInTheDocument();
    expect(within(list).getByText("2 of 3 done in Fractions")).toBeInTheDocument();
    expect(within(list).getByRole("link", { name: /Carry on where Sam left off in Number school: Quarters/ })).toHaveAttribute(
      "href",
      "/library/read/c1/lessons/quarters",
    );
    expect(await screen.findByRole("link", { name: /Save as PDF/ }, { timeout: 15_000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add to library/ })).toBeInTheDocument();
    expect(server.calls).toContain("GET /api/learning/progress?learner=Sam");
  }, 30_000);

  it("counts the videos watched apart from the pages marked done", async () => {
    chooseLearner("Sam");
    fakeServer({
      "GET /api/learning/progress": { courses: [course({ pagesOpened: 9, pagesDone: 5, videosWatched: 2 })], weekFrom: 0 },
      "GET /api/learning/learners": learners,
    });
    renderScreen(<LearningPanel />);
    const list = await screen.findByRole("list", { name: "Courses Sam has opened" });
    expect(within(list).getByText("9 pages opened")).toBeInTheDocument();
    expect(within(list).getByText("3 pages marked done")).toBeInTheDocument();
    expect(within(list).getByText("2 videos watched")).toBeInTheDocument();
    expect(within(list).queryByText("5 done")).not.toBeInTheDocument();
  });

  it("says a course no longer installed is kept, and offers no way into it", async () => {
    chooseLearner("Sam");
    fakeServer({
      "GET /api/learning/progress": { courses: [course({ collectionId: null, topics: [] })], weekFrom: 0 },
      "GET /api/learning/learners": learners,
    });
    renderScreen(<LearningPanel />);
    expect(await screen.findByText(/Not installed now/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Carry on/ })).not.toBeInTheDocument();
  });

  it("shows everyone's progress, a row for each learner under each course, where no one is chosen on the device", async () => {
    const server = fakeServer({
      "GET /api/learning/progress": {
        courses: [course(), course({ learner: "", last: { path: "index", title: "Number school", at: 1 } })],
        weekFrom: 0,
      },
      "GET /api/learning/learners": learners,
    });
    renderScreen(<LearningPanel />);
    const section = await screen.findByRole("region", { name: "Number school" });
    expect(within(section).getByRole("heading", { name: "Sam" })).toBeInTheDocument();
    expect(within(section).getByRole("heading", { name: "Just me" })).toBeInTheDocument();
    expect(screen.getByText("Nothing is recorded on this device yet")).toBeInTheDocument();
    expect(server.calls).toContain("GET /api/learning/progress?everyone=1");
  });

  it("switches between one learner and everyone", async () => {
    chooseLearner("Sam");
    const server = fakeServer({
      "GET /api/learning/progress": { courses: [course()], weekFrom: 0 },
      "GET /api/learning/learners": learners,
    });
    renderScreen(<LearningPanel />);
    await screen.findByRole("list", { name: "Courses Sam has opened" });
    await userEvent.click(screen.getByRole("button", { name: "Showing Sam. Change" }));
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Everyone" }));
    await waitFor(() => expect(server.calls).toContain("GET /api/learning/progress?everyone=1"));
    expect(await screen.findByRole("button", { name: "Showing everyone. Change" })).toBeInTheDocument();
  });

  it("shows an error with a way to try again", async () => {
    chooseLearner("Sam");
    fakeServer({
      "GET /api/learning/progress": { status: 500, error: { code: "internal", message: "The database is busy." } },
      "GET /api/learning/learners": learners,
    });
    renderScreen(<LearningPanel />);
    expect(await screen.findByText("The database is busy.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Try again/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Not started" })).not.toBeInTheDocument();
  });
});

describe("what would count, not started", () => {
  const unstarted = (over: Partial<LearningUnstarted> = {}): LearningUnstarted => ({
    archive: "phet_en_all",
    collectionId: "c2",
    title: "PhET simulations",
    description: "Interactive simulations in physics, chemistry and maths.",
    category: "science",
    pages: 1234,
    available: true,
    ...over,
  });
  const guide = unstarted({
    archive: "field-guide_en_all",
    collectionId: "c3",
    title: "A field guide",
    description: null,
    category: null,
    pages: null,
  });

  it("lists every collection held when nothing is started, without misleading zero-page progress, and starts one for the learner", async () => {
    chooseLearner("Sam");
    setRecording(false);
    fakeServer({
      "GET /api/learning/progress": { courses: [], notStarted: [guide, unstarted()], weekFrom: 0 },
      "GET /api/learning/learners": learners,
    });
    renderScreen(
      <Routes>
        <Route path="/" element={<LearningPanel />} />
        <Route path="/library/read/:id/*" element={<p>The reader</p>} />
      </Routes>,
    );
    expect(await screen.findByRole("heading", { name: "Nothing recorded for Sam yet" })).toBeInTheDocument();
    expect(screen.getByText(/Recording is off on this device/)).toBeInTheDocument();
    const part = screen.getByRole("heading", { level: 2, name: "Not started" }).closest("section")!;
    // Grouped by the catalogue's categories, in its order; what has none comes last. Each is a list of its own.
    expect(
      within(part)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(["Science and education", "Other collections"]);
    const science = within(part).getByRole("list", { name: "Reference collections Sam has not started: Science and education" });
    const other = within(part).getByRole("list", { name: "Reference collections Sam has not started: Other collections" });
    const rows = [...within(other).getAllByRole("listitem"), ...within(science).getAllByRole("listitem")];
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByRole("heading", { level: 4, name: "A field guide" })).toBeInTheDocument();
    expect(within(rows[0]!).getByText("Not started")).toBeInTheDocument();
    expect(within(rows[0]!).queryByText(/0 of/)).not.toBeInTheDocument();
    expect(within(rows[1]!).getByText("Interactive simulations in physics, chemistry and maths.")).toBeInTheDocument();
    // The heading says the category once; a row does not say it again.
    expect(rows[1]).not.toHaveTextContent("Science and education");
    expect(rows[1]).toHaveTextContent("Not started");
    expect(within(part).queryByText(/0 of/)).not.toBeInTheDocument();
    // Recording is off here: starting one turns it on, for Sam, as "Carry on" does.
    expect(screen.getByText("Start opens one in the reader, and this device records for Sam from then on.")).toBeInTheDocument();
    const start = within(rows[1]!).getByRole("link", { name: "Start PhET simulations, recorded for Sam" });
    expect(start).toHaveAttribute("href", "/library/read/c2/");
    await userEvent.click(start);
    expect(await screen.findByText("The reader")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("outpost.learning.learner")!)).toEqual({ name: "Sam" });
    expect(localStorage.getItem("outpost.learning.recording")).toBeNull();
  });

  it("groups what is not started by category in the catalogue's order, by title inside each, with a count where there are several", async () => {
    chooseLearner("Sam");
    fakeServer({
      "GET /api/learning/progress": {
        courses: [],
        // As the server sends them: by title.
        notStarted: [
          guide,
          unstarted({ archive: "khan_en", collectionId: "c4", title: "Khan Academy", category: "science" }),
          unstarted({ archive: "medline_en", collectionId: "c5", title: "MedlinePlus", category: "medicine" }),
          unstarted(),
          unstarted({ archive: "old_en", collectionId: "c6", title: "Something older", category: "a-category-since-dropped" }),
        ],
        weekFrom: 0,
      },
      "GET /api/learning/learners": learners,
    });
    renderScreen(<LearningPanel />);
    const part = (await screen.findByRole("heading", { level: 2, name: "Not started" })).closest("section")!;
    expect(
      within(part)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(["Medicine and first aid", "Science and education", "Other collections"]);
    const titles = (name: string) =>
      within(within(part).getByRole("list", { name: `Reference collections Sam has not started: ${name}` }))
        .getAllByRole("heading", { level: 4 })
        .map((heading) => heading.textContent);
    expect(titles("Medicine and first aid")).toEqual(["MedlinePlus"]);
    expect(titles("Science and education")).toEqual(["Khan Academy", "PhET simulations"]);
    expect(titles("Other collections")).toEqual(["A field guide", "Something older"]);
    expect(screen.getByText("5 collections in 3 groups.", { exact: false })).toBeInTheDocument();
  });

  it("puts what was started first, unchanged, then what was not", async () => {
    chooseLearner("Sam");
    fakeServer({
      "GET /api/learning/progress": { courses: [course()], notStarted: [unstarted()], weekFrom: 0 },
      "GET /api/learning/learners": learners,
    });
    renderScreen(<LearningPanel />);
    const started = await screen.findByRole("list", { name: "Courses Sam has opened" });
    const later = screen.getByRole("list", { name: "Reference collections Sam has not started: Science and education" });
    expect(started.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(started).getByText("4 pages opened")).toBeInTheDocument();
    expect(screen.getByText("Start opens one in the reader, where what Sam reads is recorded.")).toBeInTheDocument();
    expect(within(later).getByRole("link", { name: "Start PhET simulations, recorded for Sam" })).toBeInTheDocument();
  });

  it("says so when everything held has been started", async () => {
    chooseLearner("Sam");
    fakeServer({
      "GET /api/learning/progress": { courses: [course()], notStarted: [], weekFrom: 0 },
      "GET /api/learning/learners": learners,
    });
    renderScreen(<LearningPanel />);
    expect(await screen.findByText(/Sam has opened every reference collection held/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Explore" })).toHaveAttribute("href", "/explore");
  });

  it("for everyone with no learner chosen, says up front that nothing is recorded and takes a name in one press", async () => {
    fakeServer({
      "GET /api/learning/progress": { courses: [course()], notStarted: [unstarted(), { ...guide, available: false }], weekFrom: 0 },
      "GET /api/learning/learners": learners,
    });
    renderScreen(<LearningPanel />);
    expect(await screen.findByText("Nothing is recorded on this device yet")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Record for Robin on this device" }));
    expect(JSON.parse(localStorage.getItem("outpost.learning.learner")!)).toEqual({ name: "Robin" });
    // The view turns to that learner, and the notice has nothing left to ask.
    expect(await screen.findByText("This device records progress for Robin.")).toBeInTheDocument();
    expect(screen.queryByText("Nothing is recorded on this device yet")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Showing Robin. Change" })).toBeInTheDocument();
  });

  it("for everyone with no learner chosen, Open asks who is learning before it reads anything, and can read without a record", async () => {
    fakeServer({
      "GET /api/learning/progress": { courses: [course()], notStarted: [unstarted(), { ...guide, available: false }], weekFrom: 0 },
      "GET /api/learning/learners": learners,
    });
    renderScreen(
      <Routes>
        <Route path="/" element={<LearningPanel />} />
        <Route path="/library/read/:id/*" element={<p>The reader</p>} />
      </Routes>,
    );
    const list = (await screen.findByRole("heading", { level: 2, name: "Not started" })).closest("section")!;
    expect(within(list).getByRole("list", { name: "Reference collections no one has started: Science and education" })).toBeInTheDocument();
    expect(screen.getByText("No one has opened these yet. Open asks who is learning, then reads one in the reader.")).toBeInTheDocument();
    // On a drive that is not connected: said, and no way in.
    expect(within(list).getByText(/drive it is on is not connected/)).toBeInTheDocument();
    expect(within(list).queryByRole("button", { name: /A field guide/ })).not.toBeInTheDocument();

    await userEvent.click(within(list).getByRole("button", { name: "Open PhET simulations in the reader" }));
    const dialog = await screen.findByRole("dialog", { name: "Who is learning?" });
    expect(within(dialog).getByText(/What is read in PhET simulations is recorded for the name chosen/)).toBeInTheDocument();
    expect(screen.queryByText("The reader")).not.toBeInTheDocument();
    expect(localStorage.getItem("outpost.learning.learner")).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Sam" }));
    expect(await screen.findByText("The reader")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("outpost.learning.learner")!)).toEqual({ name: "Sam" });
  });

  it("reads without a record when that is what is asked for, and takes a name typed in", async () => {
    fakeServer({
      "GET /api/learning/progress": { courses: [], notStarted: [unstarted()], weekFrom: 0 },
      "GET /api/learning/learners": { learners: [], household: [] },
    });
    renderScreen(
      <Routes>
        <Route path="/" element={<LearningPanel />} />
        <Route path="/library/read/:id/*" element={<p>The reader</p>} />
      </Routes>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Someone else…" }));
    const asked = await screen.findByRole("dialog", { name: "Who is learning?" });
    // Asked for the device alone: there is nothing to read unrecorded.
    expect(within(asked).queryByRole("button", { name: "Read without recording" })).not.toBeInTheDocument();
    await userEvent.click(within(asked).getByRole("button", { name: "Cancel" }));

    await userEvent.click(await screen.findByRole("button", { name: "Open PhET simulations in the reader" }));
    const dialog = await screen.findByRole("dialog", { name: "Who is learning?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Read without recording" }));
    expect(await screen.findByText("The reader")).toBeInTheDocument();
    expect(localStorage.getItem("outpost.learning.learner")).toBeNull();
  });

  it("says when recording is off on this device, turns it on in one press, and until then Open reads with nothing recorded", async () => {
    setRecording(false);
    fakeServer({
      "GET /api/learning/progress": { courses: [], notStarted: [unstarted()], weekFrom: 0 },
      "GET /api/learning/learners": learners,
    });
    renderScreen(<LearningPanel />);
    expect(await screen.findByText("Recording is off on this device")).toBeInTheDocument();
    expect(
      await screen.findByText(
        "No one has opened these yet. Open reads one in the reader; nothing is recorded while recording is off on this device.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open PhET simulations in the reader" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Record on this device" }));
    expect(localStorage.getItem("outpost.learning.recording")).toBeNull();
    expect(await screen.findByText("Nothing is recorded on this device yet")).toBeInTheDocument();
  });
});

describe("the learner switch in the reader's bar", () => {
  const tracker = (learner: string | null) => ({
    learner,
    page: { path: "lessons/halves", title: "Halves" },
    shown: () => {},
    listed: () => {},
    ended: () => false,
  });

  it("asks who is learning, offers the household, and is one press from switching", async () => {
    fakeServer({ "GET /api/learning/learners": learners, "GET /api/learning/page": { page: null } });
    renderScreen(<ReaderLearning tracker={tracker(null)} collectionId="c1" watched={null} />);
    await userEvent.click(screen.getByRole("button", { name: "Choose who is learning" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: "Robin" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemcheckbox", { name: "Sam" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemcheckbox", { name: "Just me" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Robin" }));
    expect(JSON.parse(localStorage.getItem("outpost.learning.learner")!)).toEqual({ name: "Robin" });
    expect(await screen.findByRole("button", { name: "Learning: Robin. Switch learner" })).toBeInTheDocument();
  });

  it("marks the page done, says so, and says when recording is off", async () => {
    chooseLearner("Sam");
    const server = fakeServer({
      "GET /api/learning/learners": learners,
      "GET /api/learning/page": { page: null },
      "POST /api/learning/done": { page: { path: "lessons/halves", doneAt: 5, doneHow: "marked" } },
    });
    renderScreen(
      <TooltipProvider>
        <ReaderLearning tracker={tracker("Sam")} collectionId="c1" watched={null} />
      </TooltipProvider>,
    );
    const done = await screen.findByRole("button", { name: "Mark “Halves” as done" });
    await waitFor(() => expect(done).toBeEnabled());
    expect(done).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(done);
    expect(await screen.findByRole("button", { name: "Done: Halves. Press to undo" })).toHaveAttribute("aria-pressed", "true");
    expect(server.calls).toContain("POST /api/learning/done");
    act(() => setRecording(false));
    expect(await screen.findByRole("button", { name: "Progress is not being recorded on this device. Change" })).toHaveTextContent(
      "Not recording",
    );
  });
});

describe("what the reader records", () => {
  function track(learner: string | null) {
    if (learner !== null) chooseLearner(learner);
    const writes: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string, init?: RequestInit) => {
        if (init?.method === "POST") writes.push(JSON.parse(String(init.body)));
        return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const hook = renderHook(() => useLearningTracker("c1", true), { wrapper });
    return { writes, hook };
  }
  const hide = (hidden: boolean) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    document.dispatchEvent(new Event("visibilitychange"));
  };

  it("writes when a page is left, when the tab is hidden and once a minute, never per second, counting only visible time", async () => {
    vi.useFakeTimers();
    hide(false);
    const { writes, hook } = track("Sam");
    act(() => hook.result.current.shown("lessons/halves", "Halves"));
    act(() => vi.advanceTimersByTime(30_000));
    expect(writes).toEqual([]);
    act(() => hook.result.current.shown("lessons/quarters", "Quarters"));
    expect(writes).toEqual([{ learner: "Sam", collectionId: "c1", path: "lessons/halves", title: "Halves", seconds: 30, opened: true }]);
    act(() => vi.advanceTimersByTime(WRITE_EVERY_MS));
    expect(writes.at(-1)).toMatchObject({ path: "lessons/quarters", seconds: 60, opened: true });
    act(() => vi.advanceTimersByTime(20_000));
    act(() => hide(true));
    expect(writes.at(-1)).toMatchObject({ path: "lessons/quarters", seconds: 20, opened: false });
    const before = writes.length;
    // Hidden: no timer, no time counted, nothing written.
    act(() => vi.advanceTimersByTime(10 * WRITE_EVERY_MS));
    expect(writes).toHaveLength(before);
    act(() => hide(false));
    act(() => vi.advanceTimersByTime(5_000));
    hook.unmount();
    expect(writes.at(-1)).toMatchObject({ path: "lessons/quarters", seconds: 5 });
    expect(writes).toHaveLength(before + 1);
  });

  it("writes nothing at all before anyone is chosen, or with recording off", () => {
    vi.useFakeTimers();
    hide(false);
    const { writes, hook } = track(null);
    act(() => hook.result.current.shown("lessons/halves", "Halves"));
    act(() => vi.advanceTimersByTime(5 * WRITE_EVERY_MS));
    act(() => hook.result.current.shown("lessons/quarters", "Quarters"));
    act(() => hook.result.current.listed("topics/fractions", ["a", "b", "c"], false));
    hook.unmount();
    expect(writes).toEqual([]);
    setRecording(false);
    chooseLearner("Sam");
    const off = track(null);
    act(() => off.hook.result.current.shown("lessons/halves", "Halves"));
    act(() => vi.advanceTimersByTime(5 * WRITE_EVERY_MS));
    off.hook.unmount();
    expect(off.writes).toEqual([]);
  });

  it("gives what was counted to the learner it was counted for when the tablet changes hands", () => {
    vi.useFakeTimers();
    hide(false);
    const { writes, hook } = track("Sam");
    act(() => hook.result.current.shown("lessons/halves", "Halves"));
    act(() => vi.advanceTimersByTime(12_000));
    act(() => chooseLearner("Alex"));
    expect(writes.at(-1)).toMatchObject({ learner: "Sam", path: "lessons/halves", seconds: 12 });
    act(() => vi.advanceTimersByTime(7_000));
    hook.unmount();
    expect(writes.at(-1)).toMatchObject({ learner: "Alex", path: "lessons/halves", seconds: 7, opened: true });
  });

  it("passes on a list of links only for the page on show, however many pages an archive's page names", () => {
    vi.useFakeTimers();
    hide(false);
    const { writes, hook } = track("Sam");
    act(() => hook.result.current.shown("topics/fractions", "Fractions"));
    for (let i = 0; i < 50; i++) act(() => hook.result.current.listed(`made-up/${i}`, ["a", "b", "c"], false));
    expect(writes.filter((write) => "links" in write)).toEqual([]);
    act(() => hook.result.current.listed("topics/fractions", ["a", "b", "c"], false));
    expect(writes.filter((write) => "links" in write)).toEqual([
      { collectionId: "c1", path: "topics/fractions", title: "Fractions", links: ["a", "b", "c"], home: false },
    ]);
    hook.unmount();
  });

  it("counts a video as watched only when most of it was played, on the page on show", () => {
    hide(false);
    const { hook } = track("Sam");
    act(() => hook.result.current.shown("videos/adding-fractions", "Adding fractions"));
    expect(hook.result.current.ended("videos/adding-fractions", 0.95)).toBe(true);
    expect(hook.result.current.ended("videos/adding-fractions", 0.2)).toBe(false);
    expect(hook.result.current.ended("lessons/halves", 1)).toBe(false);
    hook.unmount();
  });
});
