/**
 * A thing's name at the head of its Details page on a phone, renamed by pressing it: the name
 * becomes one plain field with Save, and Cancel (or Escape) leaves it as it was. The same as
 * renaming in a task's bar (task-bar.tsx `RenameBar`), on the page rather than the spine.
 * `RenameForm` is the field and its buttons alone, for a name renamed where it is said
 * (Directions' "Saved as …").
 */
import { PenLine } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** One plain field with the name in it, Save and Cancel. Save waits for a name, and for one that is new. */
export function RenameForm({
  name,
  saving = false,
  maxLength = 200,
  onSave,
  onCancel,
  className,
}: {
  name: string;
  saving?: boolean;
  maxLength?: number;
  onSave: (name: string) => void;
  onCancel: () => void;
  className?: string;
}) {
  const [text, setText] = useState(name);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const trimmed = text.trim();
  return (
    <form
      className={cn("grid gap-2", className)}
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed && trimmed !== name && !saving) onSave(trimmed);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <label htmlFor={id} className="text-small font-medium text-ink">
        Name
      </label>
      <Input
        ref={field}
        id={id}
        value={text}
        maxLength={maxLength}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" loading={saving} disabled={!trimmed || trimmed === name}>
          Save
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function NameToRename({
  name,
  saving = false,
  maxLength = 200,
  onSave,
  className,
}: {
  name: string;
  saving?: boolean;
  maxLength?: number;
  /** Saves the new name; `done` is called once it is saved, and the name is shown again. */
  onSave: (name: string, done: () => void) => void;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  // The keyboard back on the name once it is drawn again: after the commit, not a frame on, which a slow render can
  // outlast, leaving the keyboard on the page.
  const refocus = useRef(false);
  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    back.current?.focus();
  }, [editing]);
  const stop = () => {
    refocus.current = true;
    setEditing(false);
  };

  if (editing) {
    return (
      <RenameForm
        name={name}
        saving={saving}
        maxLength={maxLength}
        onSave={(wanted) => onSave(wanted, stop)}
        onCancel={stop}
        className={className}
      />
    );
  }
  return (
    <div className={cn("font-title text-lead break-words text-ink", className)}>
      {/* The page's heading is the thing's name; what is pressed says what pressing it does. */}
      <h3 className="sr-only">{name}</h3>
      <button
        ref={back}
        type="button"
        aria-label={`Rename “${name}”`}
        onClick={() => setEditing(true)}
        className="-mx-1 inline-flex min-h-11 max-w-full items-center gap-2 rounded-control px-1 text-left hover:bg-surface focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span className="min-w-0 break-words">{name}</span>
        <PenLine aria-hidden className="size-4 shrink-0 text-ink-muted" />
      </button>
    </div>
  );
}
