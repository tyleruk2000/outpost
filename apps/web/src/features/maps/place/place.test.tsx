/**
 * Saving and changing a place on a phone: the bar says what is being done with Save at its end
 * (a saved place's name renamed by a press), the sheet has the fields with the rest behind
 * More, and where the place is, is chosen with the cross.
 */
import type { MarkerDto } from "@outpost/shared";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createMemoryRouter, Link, MemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { LatLon } from "@/lib/map/geo";
import { draftOf, type PlaceDraft } from "../panels/places";
import { PlaceBar, type PlaceInHand, PlaceLeaveGuard, PlaceQuestion, PlaceSheet } from "./place-task";
import { usePlaceTask } from "./use-place-task";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

const SAVED: MarkerDto = {
  id: "m1",
  name: "Hut",
  note: "",
  color: "teal",
  icon: "pin",
  isFavorite: false,
  lat: 51,
  lon: -1,
} as MarkerDto;

function fakeEngine() {
  let centre: LatLon = { lat: 51, lon: -1 };
  const listeners = new Map<string, Set<() => void>>();
  const fire = (name: string) => {
    for (const handler of listeners.get(name) ?? []) handler();
  };
  return {
    getCenter: () => centre,
    flyTo: vi.fn(),
    on: vi.fn((name: string, handler: () => void) => {
      const set = listeners.get(name) ?? new Set();
      set.add(handler);
      listeners.set(name, set);
      return () => set.delete(handler);
    }),
    /** The person moves the map and it comes to rest with its centre here. */
    moveTo: (next: LatLon) =>
      act(() => {
        centre = next;
        fire("moveend");
        fire("personmoveend");
      }),
    /** The map is moved by code (a first fix, a fit) and comes to rest with its centre here. */
    movedByCode: (next: LatLon) =>
      act(() => {
        centre = next;
        fire("moveend");
      }),
  };
}

interface HarnessProps {
  engine: ReturnType<typeof fakeEngine>;
  start: PlaceDraft | null;
  saved?: MarkerDto;
  hand: Partial<PlaceInHand>;
  onDraft?: (draft: PlaceDraft | null) => void;
  /** Something outside the task that would end it (a recording saved, a link to another place), through its gate. */
  outside?: () => void;
}

function Harness({ engine, start, saved, hand, onDraft, outside }: HarnessProps) {
  const [draft, setDraft] = useState<PlaceDraft | null>(start);
  const [moving, setMoving] = useState<{ id: string; lat: number; lon: number } | null>(null);
  onDraft?.(draft);
  // biome-ignore lint/suspicious/noExplicitAny: the fake engine has what the hook uses
  const task = usePlaceTask({ engine: engine as any, phone: true, draft, setDraft, moving, setMoving, saved });
  const place: PlaceInHand = {
    adding: start === null,
    draft,
    saved,
    setDraft: (next) => setDraft(next),
    saving: false,
    deleting: false,
    format: "decimal",
    moving: null,
    ...{
      onUseCentre: vi.fn(),
      onLeave: vi.fn(),
      onClose: vi.fn(),
      onSave: vi.fn(),
      onDelete: vi.fn(),
      onSaveMove: vi.fn(),
      onCancelMove: vi.fn(),
    },
    ...hand,
  };
  return (
    <>
      <PlaceBar place={place} task={task} formId="place-form" />
      <PlaceSheet place={place} task={task} formId="place-form" />
      <PlaceQuestion saved={saved} task={task} />
      {outside ? (
        <button
          type="button"
          // As the Maps screen's ways in do: the gate first, and only then the place put down for what comes next.
          onClick={() =>
            task.leave(() =>
              // A way in that goes through the gate again (openMarker into editMarker) is not asked twice.
              task.leave(() => {
                setDraft(null);
                outside();
              }),
            )
          }
        >
          The recording is saved
        </button>
      ) : null}
    </>
  );
}

/** A saved place being moved with the cross; `outside` is what would take its place, through its gate. */
function Moving({ phone, outside }: { phone: boolean; outside: () => void }) {
  const [draft, setDraft] = useState<PlaceDraft | null>(null);
  const [moving, setMoving] = useState<{ id: string; lat: number; lon: number } | null>({ id: SAVED.id, lat: 51, lon: -1 });
  // As the Maps screen hands it in: the place being moved as it is saved.
  // biome-ignore lint/suspicious/noExplicitAny: the fake engine has what the hook uses
  const task = usePlaceTask({ engine: fakeEngine() as any, phone, draft, setDraft, moving, setMoving, saved: SAVED });
  return (
    <>
      <p>{moving ? `Moving to ${moving.lat}` : "Not moving"}</p>
      <button type="button" onClick={() => setMoving((current) => (current ? { ...current, lat: 51.01 } : current))}>
        Move it
      </button>
      <button
        type="button"
        onClick={() =>
          task.leave(() => {
            setMoving(null);
            outside();
          })
        }
      >
        The recording is saved
      </button>
      <PlaceQuestion saved={SAVED} task={task} />
    </>
  );
}

function Widening({ phone }: { phone: boolean }) {
  const [draft, setDraft] = useState<PlaceDraft | null>({ ...draftOf(SAVED), note: "Changed" });
  const [moving, setMoving] = useState<{ id: string; lat: number; lon: number } | null>(null);
  // biome-ignore lint/suspicious/noExplicitAny: the fake engine has what the hook uses
  const task = usePlaceTask({ engine: fakeEngine() as any, phone, draft, setDraft, moving, setMoving });
  return (
    <button type="button" onClick={() => task.requestClose(true, () => {})}>
      {task.asking ? "Asking" : "Not asking"}
    </button>
  );
}

function Maps() {
  const [draft, setDraft] = useState<PlaceDraft | null>(draftOf(SAVED));
  return (
    <>
      <h1>Maps</h1>
      <button type="button" onClick={() => setDraft((current) => (current ? { ...current, note: "Changed" } : current))}>
        Change the note
      </button>
      <Link to="/settings/appearance">Settings → Appearance</Link>
      <PlaceLeaveGuard draft={draft} saved={SAVED} />
    </>
  );
}

/** Maps with a saved place being moved with the cross, and a link to another screen. */
function MovingMaps({ phone }: { phone: boolean }) {
  const [moving, setMoving] = useState({ id: SAVED.id, lat: 51, lon: -1 });
  return (
    <>
      <h1>Maps</h1>
      <button type="button" onClick={() => setMoving((current) => ({ ...current, lat: 51.01 }))}>
        Move it
      </button>
      <Link to="/settings/appearance">Settings → Appearance</Link>
      <PlaceLeaveGuard draft={null} saved={SAVED} moving={moving} phone={phone} />
    </>
  );
}

describe("a place as a task on a phone", () => {
  it("before a point is chosen: the place is where the cross is, or where the map is pressed", async () => {
    const onUseCentre = vi.fn();
    const onLeave = vi.fn();
    render(<Harness engine={fakeEngine()} start={null} hand={{ onUseCentre, onLeave }} />);
    expect(screen.getByRole("heading", { name: "Save a place" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Use this point" }));
    expect(onUseCentre).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("button", { name: "Stop saving a place" }));
    expect(onLeave).toHaveBeenCalledOnce();
  });

  it("a new place: the fields in the sheet, Save in the bar once it has a name, the rest behind More", async () => {
    const onSave = vi.fn();
    render(<Harness engine={fakeEngine()} start={{ ...draftOf(SAVED), id: undefined, name: "" }} hand={{ onSave }} />);
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    expect(screen.getByText("A new place")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "Spring");
    expect(save).toBeEnabled();
    expect(screen.queryByRole("switch", { name: /Favourite/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("switch", { name: /Favourite/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move with the cross" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
    await userEvent.click(save);
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("a saved place: its name in the bar, renamed by a press, and Delete in the sheet", async () => {
    let draft: PlaceDraft | null = null;
    render(<Harness engine={fakeEngine()} start={draftOf(SAVED)} saved={SAVED} hand={{}} onDraft={(next) => (draft = next)} />);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Rename “Hut”" }));
    const field = screen.getAllByRole("textbox", { name: "Name" })[0]!;
    expect(field).toHaveFocus();
    await userEvent.clear(field);
    await userEvent.type(field, "Mountain hut{Enter}");
    expect(draft!.name).toBe("Mountain hut");
    expect(screen.getByText("Not saved yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Delete/ })).toBeInTheDocument();
  });

  it("moves with the cross: the place follows the map's centre, and can be kept where it was", async () => {
    const engine = fakeEngine();
    let draft: PlaceDraft | null = null;
    render(<Harness engine={engine} start={draftOf(SAVED)} saved={SAVED} hand={{}} onDraft={(next) => (draft = next)} />);
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("button", { name: "Move with the cross" }));
    expect(engine.flyTo).toHaveBeenCalledWith({ lat: 51, lon: -1 });
    expect(screen.getByRole("heading", { name: "Move “Hut”" })).toBeInTheDocument();
    engine.moveTo({ lat: 51.001, lon: -1.002 });
    expect(draft).toMatchObject({ lat: 51.001, lon: -1.002 });
    await userEvent.click(screen.getByRole("button", { name: "Keep it where it was" }));
    expect(draft).toMatchObject({ lat: 51, lon: -1 });
    // Back at the form, the place unmoved.
    expect(within(screen.getByRole("region", { name: "Hut" })).getByRole("textbox", { name: "Name" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Move with the cross" }));
    engine.moveTo({ lat: 51.002, lon: -1 });
    await userEvent.click(screen.getByRole("button", { name: "Use this point" }));
    expect(draft).toMatchObject({ lat: 51.002, lon: -1 });
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("moves only with the person's own moves of the map, not with a fly or a fit made by code", async () => {
    const engine = fakeEngine();
    let draft: PlaceDraft | null = null;
    render(<Harness engine={engine} start={draftOf(SAVED)} saved={SAVED} hand={{}} onDraft={(next) => (draft = next)} />);
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("button", { name: "Move with the cross" }));
    engine.movedByCode({ lat: 52, lon: 0 });
    expect(draft).toMatchObject({ lat: 51, lon: -1 });
    engine.moveTo({ lat: 51.003, lon: -1 });
    expect(draft).toMatchObject({ lat: 51.003, lon: -1 });
  });

  it("asks before throwing changes away, with the close button and with Escape; with nothing changed, closes at once", async () => {
    const onClose = vi.fn();
    const { unmount } = render(<Harness engine={fakeEngine()} start={draftOf(SAVED)} saved={SAVED} hand={{ onClose }} />);
    await userEvent.click(screen.getByRole("button", { name: "Stop changing “Hut”" }));
    expect(onClose).toHaveBeenCalledOnce();
    unmount();

    onClose.mockClear();
    render(<Harness engine={fakeEngine()} start={draftOf(SAVED)} saved={SAVED} hand={{ onClose }} />);
    await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "Key under the stone");
    await userEvent.click(screen.getByRole("button", { name: "Stop changing “Hut”" }));
    const question = screen.getByRole("alertdialog", { name: "Discard the changes to “Hut”?" });
    await userEvent.click(within(question).getByRole("button", { name: "Keep editing" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Key under the stone");
    // Escape asks the same.
    screen.getByRole("textbox", { name: "Note" }).blur();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("is not ended from outside its task with changes unsaved: asked first, kept or discarded as answered", async () => {
    // A phone, a recording running, Save a place, a note typed, then the recording stopped and saved: its route's card
    // would take the place's. The same for a link to another place (quick search's /maps?marker=…).
    const outside = vi.fn();
    let draft: PlaceDraft | null = null;
    const { unmount } = render(
      <Harness engine={fakeEngine()} start={draftOf(SAVED)} saved={SAVED} hand={{}} outside={outside} onDraft={(next) => (draft = next)} />,
    );
    // Nothing changed: it goes on at once.
    await userEvent.click(screen.getByRole("button", { name: "The recording is saved" }));
    expect(outside).toHaveBeenCalledOnce();
    expect(draft).toBeNull();
    unmount();

    outside.mockClear();
    render(
      <Harness
        engine={fakeEngine()}
        start={{ ...draftOf(SAVED), id: undefined, name: "" }}
        hand={{}}
        outside={outside}
        onDraft={(next) => (draft = next)}
      />,
    );
    await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "Water here");
    await userEvent.click(screen.getByRole("button", { name: "The recording is saved" }));
    const question = screen.getByRole("alertdialog", { name: "Discard this place?" });
    await userEvent.click(within(question).getByRole("button", { name: "Keep editing" }));
    expect(outside).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Water here");
    await userEvent.click(screen.getByRole("button", { name: "The recording is saved" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Discard place" }));
    // Asked once, though the way in passed the gate twice.
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(outside).toHaveBeenCalledOnce();
    expect(draft).toBeNull();
  });

  it("asks the same of a saved place moved with the cross on a phone and not saved: a move is a change too", async () => {
    const outside = vi.fn();
    const { unmount } = render(<Moving phone outside={outside} />);
    // Not moved yet: nothing to lose.
    await userEvent.click(screen.getByRole("button", { name: "The recording is saved" }));
    expect(outside).toHaveBeenCalledOnce();
    unmount();

    outside.mockClear();
    render(<Moving phone outside={outside} />);
    await userEvent.click(screen.getByRole("button", { name: "Move it" }));
    await userEvent.click(screen.getByRole("button", { name: "The recording is saved" }));
    const question = screen.getByRole("alertdialog", { name: "Discard the changes to “Hut”?" });
    await userEvent.click(within(question).getByRole("button", { name: "Keep editing" }));
    expect(outside).not.toHaveBeenCalled();
    expect(screen.getByText("Moving to 51.01")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "The recording is saved" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));
    expect(outside).toHaveBeenCalledOnce();
    expect(screen.getByText("Not moving")).toBeInTheDocument();
  });

  it("hears Escape with Directions' picker mounted and put away, as it is on every Maps screen", async () => {
    const onClose = vi.fn();
    render(
      <>
        <div role="dialog" aria-label="Where to?" hidden />
        <Harness engine={fakeEngine()} start={{ ...draftOf(SAVED), id: undefined, name: "" }} hand={{ onClose }} />
      </>,
    );
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog", { name: "Discard this place?" })).toBeInTheDocument();
  });

  it("a new place with nothing typed yet is still asked about, as it would be lost", async () => {
    const onClose = vi.fn();
    render(<Harness engine={fakeEngine()} start={{ ...draftOf(SAVED), id: undefined, name: "" }} hand={{ onClose }} />);
    await userEvent.click(screen.getByRole("button", { name: "Stop saving a place" }));
    expect(screen.getByRole("alertdialog", { name: "Discard this place?" })).toBeInTheDocument();
  });

  it("says how far a saved place has been moved, and undoes the move alone", async () => {
    let draft: PlaceDraft | null = null;
    render(
      <Harness
        engine={fakeEngine()}
        start={{ ...draftOf(SAVED), lat: 51.01, note: "Changed too" }}
        saved={SAVED}
        hand={{}}
        onDraft={(next) => (draft = next)}
      />,
    );
    expect(screen.getByText(/^Moved 1\.11 km from where it was saved\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo move" }));
    expect(draft).toMatchObject({ lat: 51, lon: -1, note: "Changed too" });
    expect(screen.queryByRole("button", { name: "Undo move" })).toBeNull();
  });

  it("is a sheet that can be raised, by its handle or by opening the sun times, with the name first", async () => {
    render(
      <MemoryRouter>
        <Harness engine={fakeEngine()} start={draftOf(SAVED)} saved={SAVED} hand={{}} />
      </MemoryRouter>,
    );
    const sheet = screen.getByRole("region", { name: "Hut" });
    expect(within(sheet).getAllByRole("textbox")[0]).toHaveAccessibleName("Name");
    await userEvent.click(within(sheet).getByRole("button", { name: /^Panel height: half/ }));
    expect(sheet).toHaveAttribute("data-full");
    await userEvent.click(within(sheet).getByRole("button", { name: /^Panel height: full/ }));
    expect(sheet).not.toHaveAttribute("data-full");
    await userEvent.click(within(sheet).getByRole("button", { name: /^Sun/ }));
    expect(sheet).toHaveAttribute("data-full");
  });

  it("does not ask again by itself after the screen is widened and narrowed", async () => {
    const { rerender } = render(<Widening phone />);
    await userEvent.click(screen.getByRole("button", { name: "Not asking" }));
    expect(screen.getByRole("button", { name: "Asking" })).toBeInTheDocument();
    rerender(<Widening phone={false} />);
    rerender(<Widening phone />);
    expect(screen.getByRole("button", { name: "Not asking" })).toBeInTheDocument();
  });
});

describe("leaving Maps with a place changed", () => {
  const show = () => {
    const router = createMemoryRouter(
      [
        { path: "/", element: <h1>Home</h1> },
        { path: "/maps", element: <Maps /> },
        { path: "/settings/appearance", element: <h1>Appearance</h1> },
      ],
      { initialEntries: ["/", "/maps"], initialIndex: 1 },
    );
    render(<RouterProvider router={router} />);
    return router;
  };

  it("goes at once with nothing changed", async () => {
    show();
    await userEvent.click(screen.getByRole("link", { name: "Settings → Appearance" }));
    expect(await screen.findByRole("heading", { name: "Appearance" })).toBeInTheDocument();
  });

  it("asks before a link takes it to another screen, and stays or goes as answered", async () => {
    show();
    await userEvent.click(screen.getByRole("button", { name: "Change the note" }));
    await userEvent.click(screen.getByRole("link", { name: "Settings → Appearance" }));
    const ask = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    expect(ask).toHaveTextContent("The changes to “Hut” are not saved yet.");
    await userEvent.click(within(ask).getByRole("button", { name: "Stay here" }));
    expect(screen.getByRole("heading", { name: "Maps" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "Settings → Appearance" }));
    await userEvent.click(await screen.findByRole("button", { name: "Leave without saving" }));
    expect(await screen.findByRole("heading", { name: "Appearance" })).toBeInTheDocument();
  });

  it("asks before Back takes it to the screen before", async () => {
    const router = show();
    await userEvent.click(screen.getByRole("button", { name: "Change the note" }));
    await act(() => router.navigate(-1));
    const ask = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Stay here" }));
    expect(screen.getByRole("heading", { name: "Maps" })).toBeInTheDocument();
    await act(() => router.navigate(-1));
    await userEvent.click(await screen.findByRole("button", { name: "Leave without saving" }));
    expect(await screen.findByRole("heading", { name: "Home" })).toBeInTheDocument();
  });

  it("asks before another screen with a saved place moved with the cross on a phone and not saved", async () => {
    const router = createMemoryRouter(
      [
        { path: "/maps", element: <MovingMaps phone /> },
        { path: "/settings/appearance", element: <h1>Appearance</h1> },
      ],
      { initialEntries: ["/maps"] },
    );
    render(<RouterProvider router={router} />);
    await userEvent.click(screen.getByRole("button", { name: "Move it" }));
    await userEvent.click(screen.getByRole("link", { name: "Settings → Appearance" }));
    const ask = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    expect(ask).toHaveTextContent("The changes to “Hut” are not saved yet.");
    await userEvent.click(within(ask).getByRole("button", { name: "Leave without saving" }));
    expect(await screen.findByRole("heading", { name: "Appearance" })).toBeInTheDocument();
  });

  it("goes at once with a place taken up to be moved and not moved, or moved on a wide screen, as the gate does", async () => {
    const cases: [phone: boolean, move: boolean][] = [
      [true, false],
      [false, true],
    ];
    for (const [phone, move] of cases) {
      const router = createMemoryRouter(
        [
          { path: "/maps", element: <MovingMaps phone={phone} /> },
          { path: "/settings/appearance", element: <h1>Appearance</h1> },
        ],
        { initialEntries: ["/maps"] },
      );
      const { unmount } = render(<RouterProvider router={router} />);
      if (move) await userEvent.click(screen.getByRole("button", { name: "Move it" }));
      await userEvent.click(screen.getByRole("link", { name: "Settings → Appearance" }));
      expect(await screen.findByRole("heading", { name: "Appearance" })).toBeInTheDocument();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      unmount();
    }
  });
});
