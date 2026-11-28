/**
 * The bar of a task on a phone, in the spine's colour where the app's top bar would be: the close button on its
 * leading edge (the way out), the task's name and a line under it, and at its trailing edge what
 * finishes it (Save, Done) or acts on it. A name that can be changed is a button: pressing it
 * turns the bar into one plain field and Save (RenameBar).
 */
import { PenLine, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { TaskBarShell } from "./frame";

/** A 44 px icon button on the spine: in pixels, as the map's other buttons are, so that at 200% text the names keep the room. */
export const barButton =
  "grid size-[44px] shrink-0 place-content-center rounded-control text-spine-ink hover:bg-spine-active focus-visible:outline-spine-ink";

/** What finishes the task, at the bar's trailing edge: the spine's ink as the fill. */
export const barAction =
  "min-h-11 shrink-0 rounded-control bg-spine-ink px-4 text-small font-semibold text-spine hover:bg-spine-ink/90 focus-visible:outline-spine-ink disabled:opacity-60";

/** The close button, the way out of a task, on the bar's leading edge. */
export function BarClose({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <button type="button" aria-label={label} onClick={onClose} className={barButton}>
      <X aria-hidden className="size-5" strokeWidth={1.8} />
    </button>
  );
}

/** A title and a line under it, with the close button before them and, after them, what finishes the task. */
export function TaskBar({
  title,
  detail,
  closeLabel,
  onClose,
  onRename,
  renameLabel,
  end,
  live = false,
}: {
  /** The line under the title is said as it changes (a running length): politely, after what is being read. */
  live?: boolean;
  title: string;
  detail?: ReactNode;
  closeLabel: string;
  onClose: () => void;
  /** The title is the task's thing's name and pressing it renames it. */
  onRename?: () => void;
  /** What a screen reader hears for the name's button: "Rename “…”" when left out. */
  renameLabel?: string;
  end?: ReactNode;
}) {
  const nameButton = useRef<HTMLButtonElement>(null);
  // Back from renaming (saved or not), the keyboard is on the name it came from.
  useEffect(() => {
    if (!backToName) return;
    backToName = false;
    nameButton.current?.focus();
  }, []);
  return (
    <TaskBarShell>
      <div className="flex min-h-[60px] items-center gap-1 py-1">
        <BarClose label={closeLabel} onClose={onClose} />
        <div className="min-w-0 flex-1 px-1">
          {onRename ? (
            <>
              {/* The task's heading is its thing's name; what is pressed says what pressing it does. */}
              <h2 className="sr-only">{title}</h2>
              <button
                ref={nameButton}
                type="button"
                onClick={onRename}
                aria-label={renameLabel ?? `Rename “${title}”`}
                className="-mx-1 flex min-h-11 max-w-full items-center gap-1.5 rounded-control px-1 text-left hover:bg-spine-active focus-visible:outline-spine-ink"
              >
                <span className="min-w-0 text-body font-semibold break-words">{title}</span>
                <PenLine aria-hidden className="size-4 shrink-0 text-spine-ink-muted" />
              </button>
            </>
          ) : (
            <h2 className="text-body font-semibold break-words">{title}</h2>
          )}
          {detail ? (
            <p className="tabular text-small text-spine-ink-muted" aria-live={live ? "polite" : undefined}>
              {detail}
            </p>
          ) : null}
        </div>
        {end}
      </div>
    </TaskBarShell>
  );
}

/** Set as renaming ends, so that the bar that comes back puts the keyboard on the name. */
let backToName = false;

/**
 * Renaming, in the bar: one plain field with the name in it, and Save. The close button keeps the name as it was. A name cannot
 * be left empty: Save waits for one.
 */
export function RenameBar({
  name,
  saving = false,
  maxLength = 120,
  placeholder,
  onSave,
  onCancel,
}: {
  name: string;
  saving?: boolean;
  maxLength?: number;
  /** Said in the empty field: what kind of thing is being named. */
  placeholder?: string;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(name);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const trimmed = text.trim();
  useEffect(
    () => () => {
      backToName = true;
    },
    [],
  );
  return (
    <TaskBarShell>
      <form
        className="flex min-h-[60px] items-center gap-1 py-1"
        onSubmit={(event) => {
          event.preventDefault();
          if (trimmed && !saving) onSave(trimmed);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
      >
        <BarClose label="Keep the name as it was" onClose={onCancel} />
        <label htmlFor={id} className="sr-only">
          Name
        </label>
        <input
          ref={field}
          id={id}
          value={text}
          maxLength={maxLength}
          placeholder={placeholder}
          autoComplete="off"
          enterKeyHint="done"
          onChange={(event) => setText(event.target.value)}
          className={cn(
            "h-11 min-w-0 flex-1 rounded-control border border-spine-border bg-spine-raised px-3 text-body text-spine-ink",
            "placeholder:text-spine-ink-muted focus-visible:outline-2 focus-visible:outline-spine-ink",
          )}
        />
        <button type="submit" disabled={!trimmed || saving} className={cn(barAction, "ml-1")}>
          {saving ? "Saving…" : "Save"}
        </button>
      </form>
    </TaskBarShell>
  );
}
