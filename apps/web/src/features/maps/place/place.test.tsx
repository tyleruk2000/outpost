/**
 * Saving and changing a place on a phone: the bar says what is being done with Save at its end
 * (a saved place's name renamed by a press), the sheet has the fields with the rest behind
 * More, and where the place is, is chosen with the cross.
 */
import type { MarkerDto } from "@outpost/shared";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { LatLon } from "../lib/geo";
import { draftOf, type PlaceDraft } from "../panels/places";
import { PlaceBar, type PlaceInHand, PlaceSheet } from "./place-task";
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
  const rest = new Set<() => void>();
  return {
    getCenter: () => centre,
    flyTo: vi.fn(),
    on: vi.fn((_name: string, handler: () => void) => {
      rest.add(handler);
      return () => rest.delete(handler);
    }),
    /** The map is moved and comes to rest with its centre here. */
    moveTo: (next: LatLon) =>
      act(() => {
        centre = next;
        for (const handler of rest) handler();
      }),
  };
}

interface HarnessProps {
  engine: ReturnType<typeof fakeEngine>;
  start: PlaceDraft | null;
  saved?: MarkerDto;
  hand: Partial<PlaceInHand>;
  onDraft?: (draft: PlaceDraft | null) => void;
}

function Harness({ engine, start, saved, hand, onDraft }: HarnessProps) {
  const [draft, setDraft] = useState<PlaceDraft | null>(start);
  const [moving, setMoving] = useState<{ id: string; lat: number; lon: number } | null>(null);
  onDraft?.(draft);
  // biome-ignore lint/suspicious/noExplicitAny: the fake engine has what the hook uses
  const task = usePlaceTask({ engine: engine as any, phone: true, draft, setDraft, moving, setMoving });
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
});
