/**
 * A drop-down of many choices that can be found by typing: a country among two hundred and more. Closed, it is a
 * labelled field that names the choice, like `Select`; open, a list in the order given (the likely ones first, as
 * the screen puts them) under a field to type into. What is typed narrows the list: names that start with it first,
 * then names that hold it, each in the order given, ignoring case and accents, and matching an option's `keywords`
 * ("UK" for the United Kingdom).
 *
 * Built on the parts the app already has: Radix's popover and cmdk's list (as the command palette and the page
 * pickers are), so the arrow keys, Enter, Escape and a screen reader's reading of the lit row behave as there.
 *
 * On a touch screen the list opens without the keyboard, to scroll and tap as before; tapping the field at its top
 * brings the keyboard to type. With a mouse or from the keyboard, the typing field has the focus at once, and a
 * letter typed on the closed drop-down opens it and starts the search, as a drop-down's typeahead does.
 */
import { Command } from "cmdk";
import { Check, ChevronDown, Search } from "lucide-react";
import { type ReactNode, useState } from "react";
import { cn } from "@/lib/utils";
import { searchRowFocus } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./misc";

export interface SearchOption<T extends string> {
  value: T;
  label: string;
  /** Other words it is found by: a code, a shorter or older name. */
  keywords?: readonly string[];
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[’']/g, "'")
    .toLowerCase()
    .trim();

/** The options matching what was typed: those whose name (or another word) starts with it first, then those holding it. */
export function matchOptions<T extends SearchOption<string>>(options: readonly T[], typed: string): T[] {
  const wanted = fold(typed);
  if (!wanted) return [...options];
  const words = (option: T) => [option.label, ...(option.keywords ?? [])].map(fold);
  const starts = options.filter((option) =>
    words(option).some((word) => word.startsWith(wanted) || word.split(/[\s(-]+/).some((part) => part.startsWith(wanted))),
  );
  const holds = options.filter((option) => !starts.includes(option) && words(option).some((word) => word.includes(wanted)));
  return [...starts, ...holds];
}

const coarse = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches);

const itemClass =
  "relative flex cursor-default items-center gap-2 rounded-[4px] py-1.5 pr-8 pl-2.5 text-body text-ink outline-none select-none data-[selected=true]:bg-surface-strong max-md:min-h-11 max-md:py-2.5 md:pointer-coarse:min-h-11 md:pointer-coarse:py-2.5";

export function SearchSelect<T extends string>({
  id,
  value,
  onChange,
  options,
  placeholder,
  findLabel,
  noneFound,
  className,
  disabled,
  ...aria
}: {
  id?: string;
  value: T | undefined;
  onChange: (value: T) => void;
  options: ReadonlyArray<SearchOption<T>>;
  placeholder?: string;
  /** The typing field's name and placeholder: "Find a country". */
  findLabel: string;
  /** What is said when nothing matches what was typed. */
  noneFound: (typed: string) => ReactNode;
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [lit, setLit] = useState<string>("");
  const chosen = options.find((option) => option.value === value);
  const shown = matchOptions(options, typed);

  const openWith = (text: string) => {
    setTyped(text);
    const first = matchOptions(options, text)[0];
    setLit(text ? (first?.value ?? "") : (chosen?.value ?? options[0]?.value ?? ""));
    setOpen(true);
  };
  const choose = (next: T) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) openWith("");
        else setOpen(false);
      }}
    >
      <PopoverTrigger
        id={id}
        role="combobox"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={aria["aria-label"]}
        aria-describedby={aria["aria-describedby"]}
        disabled={disabled}
        onKeyDown={(event) => {
          // A letter typed on the closed drop-down opens it and starts the search with that letter.
          if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            openWith(event.key);
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            openWith("");
          }
        }}
        className={cn(
          "flex h-9 w-full items-center justify-between gap-2 rounded-control border border-border-strong bg-page px-3 text-left text-body text-ink transition-colors hover:border-ink-faint focus-visible:border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60 max-md:h-11 md:pointer-coarse:h-11",
          className,
        )}
      >
        <span className={cn("truncate", !chosen && "text-ink-faint")}>{chosen?.label ?? placeholder}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-ink-muted" />
      </PopoverTrigger>
      <PopoverContent
        aria-label={findLabel}
        className="max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) min-w-64 overflow-hidden p-0"
        // On a touch screen the list opens without the keyboard over half of it; the field takes a tap to type into.
        onOpenAutoFocus={(event) => {
          if (coarse()) event.preventDefault();
        }}
      >
        <Command shouldFilter={false} loop label={findLabel} value={lit} onValueChange={setLit} className="flex max-h-[inherit] flex-col">
          <div className={cn("flex items-center gap-2.5 border-b border-border px-3", searchRowFocus)}>
            <Search aria-hidden className="size-4 shrink-0 text-ink-muted" />
            <Command.Input
              autoFocus={!coarse()}
              value={typed}
              onValueChange={(text) => {
                setTyped(text);
                setLit(matchOptions(options, text)[0]?.value ?? "");
              }}
              aria-label={findLabel}
              placeholder={findLabel}
              autoCapitalize="none"
              autoComplete="off"
              enterKeyHint="go"
              className="h-10 min-w-0 flex-1 bg-transparent text-body text-ink placeholder:text-ink-faint focus:outline-none max-md:h-11 md:pointer-coarse:h-11"
            />
          </div>
          <Command.List className="scroll-quiet max-h-[min(50dvh,20rem)] overflow-y-auto p-1">
            {shown.map((option) => (
              <Command.Item key={option.value} value={option.value} onSelect={() => choose(option.value)} className={itemClass}>
                <span className="min-w-0">{option.label}</span>
                {option.value === value ? <Check aria-hidden className="absolute right-2.5 size-4 text-primary" /> : null}
              </Command.Item>
            ))}
          </Command.List>
          {shown.length === 0 ? (
            <p role="status" className="px-3 py-4 text-small text-ink-muted">
              {noneFound(typed.trim())}
            </p>
          ) : null}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Wherever a country is chosen: a `SearchSelect` with the words for countries. Give each its code as a keyword. */
export function CountrySelect<T extends string>({
  options,
  ...props
}: Omit<Parameters<typeof SearchSelect<T>>[0], "findLabel" | "noneFound">) {
  // The names people type that are not the country's name or code.
  const found = options.map((option) =>
    option.value === "GB" ? { ...option, keywords: [...(option.keywords ?? []), "UK", "Britain", "Great Britain"] } : option,
  );
  return (
    <SearchSelect<T> findLabel="Find a country" noneFound={(typed) => `No country here is called “${typed}”.`} options={found} {...props} />
  );
}
