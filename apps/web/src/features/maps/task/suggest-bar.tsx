/**
 * A task's bar that is a field with suggestions (rule 2 of the Maps model: nothing with
 * suggestions is typed in a sheet): the close button leading, the field, and its rows in a
 * panel straight under the bar, over the map. What the field finds is chosen from the rows;
 * the task's sheet then shows what was chosen.
 */
import { Search, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { TaskBarShell } from "./frame";
import { BarClose } from "./task-bar";

export function SuggestBar({
  title,
  label,
  placeholder,
  value,
  onChange,
  onSubmit,
  closeLabel,
  onClose,
  below,
  rows,
  rowsScrollTop,
  onRowsScroll,
  maxLength,
  autoFocus = true,
}: {
  /** The task's name, its heading for a screen reader: the field's name when left out. */
  title?: string;
  /** The field's name, said to a screen reader and shown as its placeholder when none is given. */
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  /** Enter in the field: for a search that is asked for, not made as the letters are typed. */
  onSubmit?: () => void;
  closeLabel: string;
  onClose: () => void;
  /** A line under the field, in the bar: choices that change what is found. */
  below?: ReactNode;
  /** The rows under the bar, or null when there are none to show. */
  rows: ReactNode | null;
  /** Where the rows were scrolled to when they last went: they come back there (`onRowsScroll` says where that is). */
  rowsScrollTop?: number;
  onRowsScroll?: (top: number) => void;
  /** The most the search behind it reads (200 for the map's and the layers'), so that a long paste is cut, not refused. */
  maxLength?: number;
  autoFocus?: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  const rowsBox = useRef<HTMLDivElement>(null);
  const shown = rows !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: as the rows come back, not as they scroll
  useLayoutEffect(() => {
    if (shown && rowsScrollTop && rowsBox.current) rowsBox.current.scrollTop = rowsScrollTop;
  }, [shown]);
  const id = useId();
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the task is taken up
  useEffect(() => {
    if (autoFocus) field.current?.focus();
  }, []);
  return (
    <TaskBarShell className="relative z-30">
      <form
        className="flex min-h-[60px] items-center gap-[4px] py-2"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit?.();
        }}
      >
        <BarClose label={closeLabel} onClose={onClose} />
        <h2 className="sr-only">{title ?? label}</h2>
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <div className="relative flex min-w-0 flex-1 items-center rounded-control border border-spine-border bg-spine-raised focus-within:outline-2 focus-within:outline-spine-ink">
          <Search aria-hidden className="pointer-events-none ml-2.5 size-4 shrink-0 text-spine-ink-muted" />
          <input
            ref={field}
            id={id}
            type="search"
            value={value}
            placeholder={placeholder ?? label}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            maxLength={maxLength}
            onChange={(event) => onChange(event.target.value)}
            className="h-11 min-w-0 flex-1 bg-transparent px-2 text-body text-spine-ink placeholder:text-spine-ink-muted focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {value ? (
            <button
              type="button"
              aria-label="Clear"
              onClick={() => {
                onChange("");
                field.current?.focus();
              }}
              className="grid size-[44px] shrink-0 place-content-center rounded-control text-spine-ink-muted hover:text-spine-ink focus-visible:outline-spine-ink"
            >
              <X aria-hidden className="size-4" />
            </button>
          ) : null}
        </div>
      </form>
      {below ? <div className="pb-2 pl-[48px]">{below}</div> : null}
      {rows ? (
        // Over the map, under the bar: the page's own surface, so the rows read as a list and not as part of the spine.
        <div data-suggest-rows="" className="absolute inset-x-0 top-full border-b border-border bg-page text-ink shadow-float">
          <div
            ref={rowsBox}
            onScroll={onRowsScroll ? (event) => onRowsScroll(event.currentTarget.scrollTop) : undefined}
            className="scroll-quiet max-h-[min(60dvh,28rem)] overflow-y-auto"
          >
            {rows}
          </div>
        </div>
      ) : null}
    </TaskBarShell>
  );
}

/** One of the rows under a suggesting bar: 56 px, its mark, its name and a line saying what it is, and how far. */
export function SuggestRow({
  mark,
  title,
  detail,
  end,
  onChoose,
}: {
  mark?: ReactNode;
  title: string;
  detail?: string;
  end?: ReactNode;
  onChoose: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onChoose}
        className={cn(
          "flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface",
          "focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus",
        )}
      >
        {mark}
        <span className="min-w-0 flex-1">
          <span className="block font-medium break-words text-ink">{title}</span>
          {detail ? <span className="block text-small break-words text-ink-muted">{detail}</span> : null}
        </span>
        {end ? <span className="tabular shrink-0 text-small text-ink-muted">{end}</span> : null}
      </button>
    </li>
  );
}

/** A line under a suggesting bar where its rows would be: searching, nothing found, or why it failed. */
export function SuggestNote({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "danger" }) {
  return (
    <p
      role={tone === "danger" ? "alert" : "status"}
      className={cn("px-4 py-3 text-small", tone === "danger" ? "text-danger" : "text-ink-muted")}
    >
      {children}
    </p>
  );
}
