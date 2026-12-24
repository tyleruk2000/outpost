import { cva, type VariantProps } from "class-variance-authority";
import { Check, ChevronDown, LoaderCircle } from "lucide-react";
import {
  Checkbox as CheckboxPrimitive,
  Popover as PopoverPrimitive,
  Progress as ProgressPrimitive,
  RadioGroup as RadioPrimitive,
  Select as SelectPrimitive,
  Switch as SwitchPrimitive,
  Tabs as TabsPrimitive,
  ToggleGroup as TogglePrimitive,
  Tooltip as TooltipPrimitive,
} from "radix-ui";
import { type ComponentProps, createContext, type ReactNode, useContext, useId, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { bodySized } from "./input";
import { floating } from "./menu";

// ── Tooltip ────────────────────────────────────────────────────────────────

export const TooltipProvider = TooltipPrimitive.Provider;

export function Tooltip({
  label,
  shortcut,
  side,
  children,
}: {
  label: ReactNode;
  shortcut?: string;
  side?: "top" | "right" | "bottom" | "left";
  children: ReactNode;
}) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="z-(--z-tooltip) flex items-center gap-2 rounded-control bg-ink px-2 py-1 text-micro font-medium text-page shadow-float data-[state=delayed-open]:animate-fade"
        >
          {label}
          {shortcut ? <kbd className="font-mono text-page/70">{shortcut}</kbd> : null}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

// ── Popover ────────────────────────────────────────────────────────────────

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;
export const PopoverClose = PopoverPrimitive.Close;

export function PopoverContent({ className, sideOffset = 6, align = "start", ...props }: ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        sideOffset={sideOffset}
        align={align}
        collisionPadding={8}
        className={cn(floating, "p-3", className)}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

// ── Tabs ───────────────────────────────────────────────────────────────────

export const Tabs = TabsPrimitive.Root;
export const TabsContent = TabsPrimitive.Content;

/**
 * A row of tab names that wraps on to a second line rather than scrolling sideways out of
 * sight, on a phone or with large text. Each name is at least 44 px each way on a phone.
 */
export function TabsList({ className, onFocus, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn("flex flex-wrap gap-x-5 gap-y-1 border-b border-border", className)}
      {...props}
      // The row itself is a stop for Tab that hands the focus to the chosen tab. After a tab was pressed with the mouse
      // and the screen drew itself again (a tab chosen by ?view=), Radix could leave the focus on the row, with no ring
      // and nothing to say: hand it on here whatever Radix thinks.
      onFocus={(event) => {
        onFocus?.(event);
        if (event.target !== event.currentTarget) return;
        const tabs = event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]:not([disabled])');
        const chosen = [...tabs].find((tab) => tab.getAttribute("data-state") === "active") ?? tabs[0];
        chosen?.focus();
      }}
    />
  );
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        "-mb-px flex items-center justify-center gap-2 border-b-2 border-transparent pt-1 pb-2.5 text-small max-md:min-h-11 max-md:min-w-11 md:pointer-coarse:min-h-11 md:pointer-coarse:min-w-11 font-medium whitespace-nowrap text-ink-muted transition-colors hover:text-ink data-[state=active]:border-primary data-[state=active]:text-ink",
        className,
      )}
      {...props}
    />
  );
}

/**
 * On a phone, a row of many tabs as one labelled drop-down ("View") that shows the open tab's name, so that the
 * names do not wrap to rows and rows above the content. Give the `TabsList` beside it `max-md:hidden`: the picker
 * is the phone's (under 768 px), the row the wider screens'. The choices are the tabs, in the same order and words.
 */
export function TabsPicker<T extends string>({
  label = "View",
  value,
  onValueChange,
  options,
  className,
}: {
  label?: string;
  value: T;
  onValueChange: (value: T) => void;
  options: Array<{ value: T; label: string }>;
  className?: string;
}) {
  const id = useId();
  return (
    <div data-tabs-picker className={cn("grid grid-cols-[minmax(0,1fr)] gap-1.5 md:hidden", className)}>
      <label htmlFor={id} className="text-small font-medium text-ink">
        {label}
      </label>
      <Select<T> id={id} value={value} onChange={onValueChange} options={options} />
    </div>
  );
}

// ── Segmented control ──────────────────────────────────────────────────────

const ARROW_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
  disabled,
}: {
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: ReactNode; icon?: ReactNode }>;
  label: string;
  className?: string;
  /** Every choice greyed out and out of reach, as a control is while it cannot be used. */
  disabled?: boolean;
}) {
  // It is announced as a group of radio buttons, where an arrow key chooses as it moves: the arrows move the focus
  // (Radix's roving focus, a moment after the key), and the choice follows the focus they moved.
  const arrowed = useRef(false);
  return (
    <TogglePrimitive.Root
      type="single"
      disabled={disabled}
      value={value}
      onValueChange={(next) => next && onChange(next as T)}
      onKeyDownCapture={(event) => {
        arrowed.current = ARROW_KEYS.has(event.key);
      }}
      aria-label={label}
      // Its choices go on to a second line rather than past the screen, on a narrow phone with large text.
      className={cn("inline-flex max-w-full flex-wrap rounded-control border border-border-strong bg-surface p-0.5", className)}
    >
      {options.map((option) => (
        <TogglePrimitive.Item
          key={option.value}
          value={option.value}
          onFocus={() => {
            if (!arrowed.current) return;
            arrowed.current = false;
            if (option.value !== value) onChange(option.value);
          }}
          // Grows to fill its line once the choices wrap, so a choice left alone on a line is not a stray box.
          className="flex h-8 grow items-center justify-center gap-1.5 rounded-[3px] px-3 text-small font-medium text-ink-muted transition-colors hover:text-ink disabled:opacity-50 disabled:hover:text-ink-muted data-[state=on]:bg-page data-[state=on]:text-ink data-[state=on]:shadow-[0_0_0_1px_var(--border-strong)] max-md:h-11 max-md:min-w-11 md:pointer-coarse:h-11 md:pointer-coarse:min-w-11 [&_svg]:size-4"
        >
          {option.icon}
          {option.label}
        </TogglePrimitive.Item>
      ))}
    </TogglePrimitive.Root>
  );
}

// ── Radio ──────────────────────────────────────────────────────────────────

/**
 * One choice of a radio group with words beside it: a round 18 px mark, with a dot when chosen. Both
 * are in rem, so they grow with the text beside them (at 200% text an 18 px ring held a dot larger
 * than itself), as a tick box and a switch do.
 * The same look wherever a radio is drawn (a native `<input type="radio">` with `accent-primary`
 * looks alike). Its reach is at least 44 px for a finger at any text size (2.75rem, or 44 px where the
 * text is smaller than usual), from an invisible box round it, so the mark itself
 * never grows into a square. `outpost-radio` lets a screen's own touch rule tell it from a
 * segmented control, which is a radio group too.
 */
export function RadioItem({ className, ...props }: Omit<ComponentProps<typeof RadioPrimitive.Item>, "children">) {
  return (
    <RadioPrimitive.Item
      className={cn(
        "outpost-radio relative mt-0.5 grid size-[1.125rem] shrink-0 place-content-center rounded-full border-[1.5px] border-border-strong bg-page transition-colors before:absolute before:top-1/2 before:left-1/2 before:size-[max(2.75rem,44px)] before:-translate-x-1/2 before:-translate-y-1/2 data-[state=checked]:border-primary disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <RadioPrimitive.Indicator className="block size-2.5 rounded-full bg-primary" />
    </RadioPrimitive.Item>
  );
}

// ── Select ─────────────────────────────────────────────────────────────────

export function Select<T extends string>({
  value,
  onChange,
  options,
  placeholder,
  className,
  ...props
}: {
  value: T | undefined;
  onChange: (value: T) => void;
  /** `group`: options that follow one another with the same group are listed under its name. */
  options: Array<{ value: T; label: ReactNode; description?: ReactNode; disabled?: boolean; group?: string }>;
  placeholder?: string;
  className?: string;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  disabled?: boolean;
  /** When the list closes, before the focus goes back to the drop-down: `preventDefault()` to put it elsewhere. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const item = (option: (typeof options)[number]) => (
    <SelectPrimitive.Item
      key={option.value}
      value={option.value}
      disabled={option.disabled}
      className="relative flex cursor-default items-start gap-2 rounded-[4px] py-1.5 pr-8 pl-2.5 outline-none select-none data-highlighted:bg-surface-strong data-disabled:opacity-45 max-md:min-h-11 max-md:py-2.5 md:pointer-coarse:min-h-11 md:pointer-coarse:py-2.5"
    >
      <div className="min-w-0">
        <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
        {option.description ? <div className="text-micro text-ink-muted">{option.description}</div> : null}
      </div>
      <SelectPrimitive.ItemIndicator className="absolute top-2 right-2.5 max-md:top-3 md:pointer-coarse:top-3">
        <Check className="size-4 text-primary" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
  // Runs of options with the same group, in order; an option with none is a run of its own.
  const runs: Array<{ group?: string; options: typeof options }> = [];
  for (const option of options) {
    const last = runs[runs.length - 1];
    if (last && option.group !== undefined && last.group === option.group) last.options.push(option);
    else runs.push({ group: option.group, options: [option] });
  }
  return (
    <SelectPrimitive.Root value={value} onValueChange={(next) => onChange(next as T)} disabled={props.disabled}>
      <SelectPrimitive.Trigger
        id={props.id}
        aria-label={props["aria-label"]}
        aria-describedby={props["aria-describedby"]}
        className={cn(
          "flex h-9 w-full items-center justify-between gap-2 rounded-control border border-border-strong bg-page px-3 text-left text-body text-ink transition-colors hover:border-ink-faint focus-visible:border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60 data-placeholder:text-ink-faint max-md:h-11 md:pointer-coarse:h-11",
          bodySized(className),
        )}
      >
        <span className="truncate">
          <SelectPrimitive.Value placeholder={placeholder} />
        </span>
        <SelectPrimitive.Icon>
          <ChevronDown className="size-4 text-ink-muted" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          collisionPadding={8}
          onCloseAutoFocus={props.onCloseAutoFocus}
          className={cn(
            floating,
            "max-h-(--radix-select-content-available-height) text-body w-(--radix-select-trigger-width) min-w-(--radix-select-trigger-width) overflow-hidden p-0",
          )}
        >
          <SelectPrimitive.Viewport className="p-1">
            {runs.map((run) =>
              run.group === undefined ? (
                run.options.map(item)
              ) : (
                <SelectPrimitive.Group key={`group-${run.group}`}>
                  <SelectPrimitive.Label className="px-2.5 pt-2 pb-1 text-small text-ink-muted">{run.group}</SelectPrimitive.Label>
                  {run.options.map(item)}
                </SelectPrimitive.Group>
              ),
            )}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

// ── Switch and checkbox ────────────────────────────────────────────────────

/**
 * A finger-sized pressable area (44 by 44 px) around a small control on a touch screen, drawn by an empty
 * pseudo-element centred on it: the control looks the same and takes no more room.
 */
const touchArea =
  "pointer-coarse:before:absolute pointer-coarse:before:top-1/2 pointer-coarse:before:left-1/2 pointer-coarse:before:size-[max(2.75rem,44px)] pointer-coarse:before:-translate-x-1/2 pointer-coarse:before:-translate-y-1/2 pointer-coarse:before:content-['']";

export function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border border-border-strong bg-surface-strong transition-colors duration-150 data-[state=checked]:border-primary data-[state=checked]:bg-primary disabled:opacity-50",
        touchArea,
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="block size-4.5 translate-x-0.5 rounded-full bg-page shadow-[0_1px_2px_oklch(0.2_0.02_220/0.3)] transition-transform duration-150 ease-out data-[state=checked]:translate-x-[1.125rem] dark:bg-ink data-[state=checked]:dark:bg-primary-ink" />
    </SwitchPrimitive.Root>
  );
}

export function Checkbox({ className, ...props }: ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      className={cn(
        "relative grid size-[1.125rem] shrink-0 place-content-center rounded-[4px] border-[1.5px] border-border-strong bg-page transition-colors data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary disabled:opacity-50",
        touchArea,
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator>
        <Check className="size-3.5 text-primary-ink" strokeWidth={3} />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

// ── Progress ───────────────────────────────────────────────────────────────

/**
 * A progress bar that only ever shows real progress. With no `value` it shows that
 * work is happening without pretending to know how far along it is.
 */
export function Progress({
  value,
  tone = "primary",
  className,
  label,
}: {
  value?: number | null;
  tone?: "primary" | "lamp" | "success" | "danger" | "muted";
  className?: string;
  label: string;
}) {
  const fill = { primary: "bg-primary", lamp: "bg-lamp", success: "bg-success", danger: "bg-danger", muted: "bg-ink-faint" }[tone];
  const known = typeof value === "number" && Number.isFinite(value);
  const percent = known ? Math.max(0, Math.min(100, value * 100)) : null;
  return (
    <ProgressPrimitive.Root
      value={percent}
      aria-label={label}
      className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-surface-strong", className)}
    >
      {percent === null ? (
        <div className={cn("absolute inset-y-0 w-1/3 animate-[indeterminate_1.4s_ease-in-out_infinite] rounded-full", fill)} />
      ) : (
        <ProgressPrimitive.Indicator
          className={cn("h-full rounded-full transition-[width] duration-300 ease-out", fill)}
          style={{ width: `${percent}%` }}
        />
      )}
    </ProgressPrimitive.Root>
  );
}

// ── Status badge ───────────────────────────────────────────────────────────

// One line while it fits; wraps only when wider than the room it is in, at large text.
const badge = cva("inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-micro font-medium [&_svg]:size-3.5", {
  variants: {
    tone: {
      neutral: "bg-surface-strong text-ink-muted",
      primary: "bg-primary-soft text-primary-soft-ink",
      success: "bg-success-soft text-success",
      warning: "bg-warning-soft text-warning",
      danger: "bg-danger-soft text-danger",
      lamp: "bg-lamp-soft text-lamp-ink",
    },
  },
  defaultVariants: { tone: "neutral" },
});

/** State is always text, optionally with an icon; colour only supports it. */
export function Badge({ tone, className, ...props }: ComponentProps<"span"> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone }), className)} {...props} />;
}

/**
 * Work under way with no measure of how far along it is. With `delay` it is seen only once the work has taken
 * longer than --reveal-delay (300 ms), so a quick answer shows no flicker; it is in the page, and read out, at once.
 */
export function Spinner({ className, label = "Loading", delay }: { className?: string; label?: string; delay?: boolean }) {
  return (
    <LoaderCircle
      role="status"
      aria-label={label}
      // The spin and the late appearance are two animations on the one element.
      className={cn(
        "size-4 animate-spin text-ink-muted",
        delay && "[animation:fade_var(--duration)_var(--ease-out)_var(--reveal-delay)_both,spin_1s_linear_infinite]",
        className,
      )}
    />
  );
}

export function Kbd({ className, ...props }: ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn("rounded-[4px] border border-border bg-surface px-1.5 py-px font-mono text-micro text-ink-muted", className)}
      {...props}
    />
  );
}

/**
 * How something still loading says so to whatever holds it: called when the loading starts, and what it gives back
 * is called when it is over. A section of Settings provides it, and keeps the sections below it out of sight until
 * nothing inside it is loading, so that they do not move when it fills in (components/settings/section-order.tsx).
 * Nothing provides it anywhere else.
 */
export const StillLoading = createContext<(() => () => void) | null>(null);

/** Says that something is still loading where no skeleton stands for it (a part that is simply absent until then). */
export function useStillLoading(loading: boolean): void {
  const mark = useContext(StillLoading);
  useLayoutEffect(() => (loading && mark ? mark() : undefined), [loading, mark]);
}

/** A shape that stands for content still loading. Its shimmer stops after a few seconds (the `skeleton` rule). */
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  useStillLoading(true);
  return <div aria-hidden className={cn("skeleton h-4", className)} {...props} />;
}
