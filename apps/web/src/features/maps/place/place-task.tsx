/**
 * Saving a place and changing one, as a task on a phone. The bar says "Save a place" or the
 * place's name (pressing a saved place's name renames it) with Save at its trailing edge; the
 * sheet has the name, the note, the colour and the icon, the rest behind More, and Delete for a
 * saved place. Where the place is, is chosen on the map with the cross: before a new place has a
 * form, while "Move with the cross" is in hand, and while a saved place is moved from its card.
 * A wide screen keeps its form in the panel and its pin to drag.
 */
import type { MarkerDto } from "@outpost/shared";
import { haversineMeters } from "@outpost/shared";
import { ChevronDown, ChevronUp, Copy, Crosshair, Star, Trash2, Undo2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { LeaveGuard } from "@/components/leave-guard";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";
import { ShareCodeButton } from "@/features/qr/share-code";
import { copyText } from "@/lib/clipboard";
import { formatDistance } from "@/lib/map/geo";
import { cn } from "@/lib/utils";
import { keepOpen, useBackLayer } from "../back/use-back";
import { formatPosition, type ReadoutFormat } from "../lib/coords";
import { pressWord } from "../lib/press";
import { isDraftChanged, type PlaceDraft } from "../panels/places";
import { SunSection } from "../panels/sun";
import { Locator } from "../radio/locator";
import { sheetPad, TaskSheet } from "../task/frame";
import { barAction, RenameBar, TaskBar } from "../task/task-bar";
import { ColorPicker, IconPicker } from "../ui";
import { isMoveUnsaved, type PlaceTask } from "./use-place-task";

/** What the Maps screen hands the task: the place in hand and what is done with it. */
export interface PlaceInHand {
  /** "Save a place" taken up, with no point chosen yet. */
  adding: boolean;
  draft: PlaceDraft | null;
  /** The place as it is saved, when a saved one is being changed. */
  saved: MarkerDto | undefined;
  setDraft: (draft: PlaceDraft) => void;
  saving: boolean;
  deleting: boolean;
  format: ReadoutFormat;
  /** A saved place being moved from its card or the map's menu: its name and how far it is from where it is saved. */
  moving: { name: string; movedMeters: number } | null;
  /** Starts a new place at the point under the cross. */
  onUseCentre: () => void;
  /** Puts "Save a place" down before a point is chosen. */
  onLeave: () => void;
  /** Closes the place's form: a saved place's card comes back. */
  onClose: () => void;
  onSave: () => void;
  onDelete: () => void;
  onSaveMove: () => void;
  onCancelMove: () => void;
}

const CROSS = "Move the map until the cross is on it";

/**
 * Asks before Maps is left (Back, a link to another screen, a reload) with a place changed and not saved, a saved place
 * moved with the cross on a phone included, as its gate (`PlaceTask.leave`) asks.
 */
export function PlaceLeaveGuard({
  draft,
  saved,
  moving = null,
  phone = false,
}: {
  draft: PlaceDraft | null;
  saved: MarkerDto | undefined;
  moving?: { id: string; lat: number; lon: number } | null;
  phone?: boolean;
}) {
  return (
    <LeaveGuard
      when={(draft !== null && isDraftChanged(draft, saved)) || isMoveUnsaved(phone, moving, saved)}
      what={saved ? `the changes to “${saved.name}”` : "the details of the new place"}
    />
  );
}

/**
 * The question before a place's changes are thrown away, whatever asked: its close button, Escape or Back, or something from outside
 * its task going through its gate (`PlaceTask.leave`). On every screen, whether or not the form is in sight.
 */
export function PlaceQuestion({ saved, task }: { saved: MarkerDto | undefined; task: PlaceTask }) {
  return (
    <ConfirmDialog
      open={task.asking}
      onOpenChange={(open) => {
        if (open) return;
        task.keepEditing();
        // Kept: inside this press, the place has its entry in the history again (back/back-stack.ts).
        keepOpen();
      }}
      title={saved ? `Discard the changes to “${saved.name}”?` : "Discard this place?"}
      description={
        saved ? "The place stays as it was last saved. The changes you made are lost." : "The place has not been saved and will be lost."
      }
      confirmLabel={saved ? "Discard changes" : "Discard place"}
      cancelLabel="Keep editing"
      onConfirm={task.discard}
    />
  );
}

export function PlaceBar({ place, task, formId }: { place: PlaceInHand; task: PlaceTask; formId: string }) {
  const { draft, saved } = place;
  // Back is the bar's way out (back/use-back.ts): a change not saved is asked about first, as the close button asks.
  useBackLayer("place", () =>
    place.moving
      ? place.onCancelMove()
      : !draft
        ? place.onLeave()
        : task.choosing
          ? task.keep()
          : task.requestClose(isDraftChanged(draft, saved), place.onClose),
  );
  useBackLayer(draft && task.renaming ? "place:rename" : null, () => task.setRenaming(false));
  if (place.moving) {
    const moved = place.moving.movedMeters >= 1;
    return (
      <TaskBar
        title={`Move “${place.moving.name}”`}
        detail={moved ? `Moved ${formatDistance(place.moving.movedMeters)}` : CROSS}
        closeLabel="Cancel the move"
        onClose={place.onCancelMove}
      />
    );
  }
  if (!draft) {
    return <TaskBar title="Save a place" detail={CROSS} closeLabel="Stop saving a place" onClose={place.onLeave} />;
  }
  if (task.renaming) {
    return (
      <RenameBar
        name={draft.name}
        maxLength={200}
        placeholder="Name of the place"
        onSave={(name) => {
          place.setDraft({ ...draft, name });
          task.setRenaming(false);
        }}
        onCancel={() => task.setRenaming(false)}
      />
    );
  }
  if (task.choosing) {
    return (
      <TaskBar
        title={saved ? `Move “${saved.name}”` : "Where is the place?"}
        detail={CROSS}
        closeLabel="Stop moving the place"
        onClose={task.keep}
      />
    );
  }
  const changed = isDraftChanged(draft, saved);
  const name = draft.name.trim();
  return (
    <TaskBar
      title={saved ? name || saved.name : "Save a place"}
      onRename={saved ? () => task.setRenaming(true) : undefined}
      detail={saved ? (changed ? "Not saved yet" : undefined) : "A new place"}
      closeLabel={saved ? `Stop changing “${saved.name}”` : "Stop saving a place"}
      // With anything changed, asked first (PlaceForm's question); with nothing changed, put away at once.
      onClose={() => task.requestClose(changed, place.onClose)}
      end={
        <button type="submit" form={formId} disabled={!name || !changed || place.saving} className={cn(barAction, "ml-1")}>
          {place.saving ? "Saving…" : "Save"}
        </button>
      }
    />
  );
}

export function PlaceSheet({ place, task, formId }: { place: PlaceInHand; task: PlaceTask; formId: string }) {
  const { draft } = place;
  if (place.moving) {
    const moved = place.moving.movedMeters >= 1;
    return (
      <TaskSheet label={`Move “${place.moving.name}”`} low>
        <div className={cn("scroll-quiet grid min-h-0 gap-3 overflow-y-auto", sheetPad)}>
          <Button variant="primary" size="lg" onClick={place.onSaveMove} loading={place.saving} disabled={!moved}>
            Save new position
          </Button>
          <p className="tabular text-small text-ink-muted" aria-live="polite">
            {moved
              ? `Moved ${formatDistance(place.moving.movedMeters)} from where it is saved. Not kept until you save.`
              : `${CROSS}: the place goes where the cross is.`}
          </p>
        </div>
      </TaskSheet>
    );
  }
  if (!draft || task.choosing) {
    return (
      <TaskSheet label={draft ? "Where the place is" : "Save a place"} low>
        <div className={cn("scroll-quiet grid min-h-0 gap-3 overflow-y-auto", sheetPad)}>
          <Button variant="primary" size="lg" onClick={draft ? task.take : place.onUseCentre}>
            <Crosshair aria-hidden /> Use this point
          </Button>
          {draft ? (
            <Button variant="ghost" onClick={task.keep}>
              Keep it where it was
            </Button>
          ) : null}
          <p className="text-small text-ink-muted">
            {CROSS}
            {draft ? "." : `, or ${pressWord(true)} the map where the place is.`}
          </p>
        </div>
      </TaskSheet>
    );
  }
  return <PlaceForm place={place} draft={draft} task={task} formId={formId} />;
}

function PlaceForm({ place, draft, task, formId }: { place: PlaceInHand; draft: PlaceDraft; task: PlaceTask; formId: string }) {
  const { saved, setDraft, format } = place;
  const favouriteId = useId();
  const moreId = useId();
  const [confirming, setConfirming] = useState(false);
  const coordinates = formatPosition(draft.lat, draft.lon, format).text;
  const changed = isDraftChanged(draft, saved);
  const moved = saved ? haversineMeters(saved.lat, saved.lon, draft.lat, draft.lon) : 0;
  // Escape puts the place away as the close button does, asking first when something has changed. Not while a dialog has it.
  const onEscape = useRef({ changed, close: place.onClose, request: task.requestClose });
  onEscape.current = { changed, close: place.onClose, request: task.requestClose };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[role="dialog"]:not([hidden]),[role="alertdialog"]'))
        return;
      event.preventDefault();
      onEscape.current.request(onEscape.current.changed, onEscape.current.close);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    // Not held low: the form shows no cross. Its handle raises it to the whole room, as opening the sun times does.
    <TaskSheet label={saved ? saved.name : "Save a place"} raised={task.raised} onRaise={task.setRaised}>
      <form
        id={formId}
        className={cn("scroll-quiet grid min-h-0 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-y-auto", sheetPad)}
        onSubmit={(event) => {
          event.preventDefault();
          if (draft.name.trim() && changed && !place.saving) place.onSave();
        }}
      >
        <Field label="Name">
          {(ids) => (
            <Input
              {...ids}
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              maxLength={200}
              required
              enterKeyHint="done"
              // A new place is named first; a saved one is opened to change any of it.
              autoFocus={!saved}
            />
          )}
        </Field>
        {/* The day's sun times in one line straight under the name, as on a wide screen's form: a press opens them. */}
        <SunSection
          position={{ lat: draft.lat, lon: draft.lon }}
          name={saved?.name}
          onOpen={() => task.setRaised(true)}
          className="-mt-2 border-b border-border pb-1"
        />
        {saved && moved >= 1 ? (
          // A move can be undone by itself, keeping every other change.
          <div className="flex flex-wrap items-center gap-2 rounded-control bg-surface px-3 py-2">
            <p className="tabular min-w-0 flex-1 text-small text-ink" aria-live="polite">
              Moved {formatDistance(moved)} from where it was saved. Save keeps the new position.
            </p>
            <Button size="sm" variant="ghost" onClick={() => setDraft({ ...draft, lat: saved.lat, lon: saved.lon })}>
              <Undo2 aria-hidden /> Undo move
            </Button>
          </div>
        ) : null}
        <Field label="Note" hint="Plain text. Anything worth remembering about this place.">
          {(ids) => (
            <Textarea
              {...ids}
              value={draft.note}
              onChange={(event) => setDraft({ ...draft, note: event.target.value })}
              maxLength={20_000}
              rows={3}
            />
          )}
        </Field>
        <div className="grid gap-1.5">
          <span className="text-small font-medium text-ink">Colour</span>
          <ColorPicker label="Colour" value={draft.color} onChange={(color) => setDraft({ ...draft, color })} />
        </div>
        <div className="grid gap-1.5">
          <span className="text-small font-medium text-ink">Icon</span>
          <IconPicker label="Icon" value={draft.icon} color={draft.color} onChange={(icon) => setDraft({ ...draft, icon })} />
        </div>

        <Button
          variant="ghost"
          aria-expanded={task.more}
          aria-controls={moreId}
          onClick={() => task.setMore(!task.more)}
          className="justify-self-start"
        >
          {task.more ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />} More
        </Button>
        {task.more ? (
          <div id={moreId} className="grid gap-4">
            <div className="flex items-start gap-3">
              <Switch
                id={favouriteId}
                checked={draft.isFavorite}
                onCheckedChange={(checked) => setDraft({ ...draft, isFavorite: checked })}
              />
              <label htmlFor={favouriteId} className="text-small text-ink">
                <span className="flex items-center gap-1.5 font-medium">
                  <Star aria-hidden className={cn("size-4", draft.isFavorite ? "fill-lamp text-lamp" : "text-ink-muted")} /> Favourite
                </span>
                <span className="block text-ink-muted">Listed first, and always named on the map.</span>
              </label>
            </div>
            <div className="grid gap-1.5">
              <span className="text-small font-medium text-ink">Position</span>
              <button
                type="button"
                onClick={async () => {
                  if (await copyText(coordinates)) toast.success(`Copied ${coordinates}`);
                }}
                aria-label={`Copy coordinates ${coordinates}`}
                className="tabular group flex min-h-11 items-center gap-2 self-start font-mono text-[0.8125rem] text-ink"
              >
                {coordinates}
                <Copy aria-hidden className="size-3.5 text-ink-faint group-hover:text-ink" />
              </button>
              {format === "maidenhead" ? null : <Locator position={draft} className="self-start" />}
              <Button onClick={task.startChoosing} className="justify-self-start">
                <Crosshair aria-hidden /> Move with the cross
              </Button>
            </div>
            {saved ? (
              <div>
                <ShareCodeButton
                  target={{ name: saved.name, outpostPath: `/maps?marker=${saved.id}`, geo: { lat: saved.lat, lon: saved.lon } }}
                />
              </div>
            ) : null}
          </div>
        ) : null}

        {saved ? (
          <Button variant="danger-ghost" className="justify-self-start" onClick={() => setConfirming(true)}>
            <Trash2 aria-hidden /> Delete
          </Button>
        ) : null}
      </form>
      {saved ? (
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={`Delete “${saved.name}”?`}
          description="The place and its note are removed from the map and from search. This cannot be undone."
          confirmLabel="Delete place"
          loading={place.deleting}
          onConfirm={place.onDelete}
        />
      ) : null}
    </TaskSheet>
  );
}
