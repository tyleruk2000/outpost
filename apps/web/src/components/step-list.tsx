/**
 * Where a person is in a wizard: its steps in order, numbered, the one they are at marked
 * as the current step and those behind it ticked. The steps are not links: a wizard moves
 * with its own Back and Continue.
 */
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export function StepList({
  steps,
  current,
  className = "mb-8 gap-x-6 gap-y-2 border-y border-border py-3",
}: {
  steps: readonly string[];
  /** The index of the step the person is at. */
  current: number;
  /** The list's spacing and rules, where it is not across the top of a page. */
  className?: string;
}) {
  return (
    <ol className={cn("flex flex-wrap items-center text-small", className)}>
      {steps.map((label, index) => (
        <li
          key={label}
          aria-current={index === current ? "step" : undefined}
          className={cn("flex items-center gap-2", index === current ? "font-semibold text-ink" : "text-ink-muted")}
        >
          <span
            className={cn(
              "tabular grid size-5 place-content-center rounded-full text-micro",
              index < current ? "bg-primary text-primary-ink" : index === current ? "bg-ink text-page" : "border border-border-strong",
            )}
          >
            {index < current ? <Check aria-hidden className="size-3" strokeWidth={3} /> : index + 1}
          </span>
          {label}
          {index < current ? <span className="sr-only">(done)</span> : null}
        </li>
      ))}
    </ol>
  );
}
