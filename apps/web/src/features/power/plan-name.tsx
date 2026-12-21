/** A power plan's name, the household it is for, its notes, and the address to link to it by. */
import type { PowerPlan, PowerPlanInput } from "@outpost/shared";
import { Section } from "@/components/page";
import { Field, Input, Textarea } from "@/components/ui/input";
import { useHouseholds } from "@/features/households/use-household";
import { ChoiceField } from "./inputs";

export function NameSection({
  draft,
  saved,
  set,
}: {
  draft: PowerPlanInput;
  /** The plan as saved, for its address. */
  saved: PowerPlan;
  set: (patch: Partial<PowerPlanInput>) => void;
}) {
  return (
    <Section title="Name and notes">
      <div className="grid gap-4">
        <Field label="Name">
          {(ids) => <Input {...ids} value={draft.name} maxLength={120} onChange={(event) => set({ name: event.target.value })} />}
        </Field>
        <PlanHouseholdField value={draft.householdId ?? null} onChange={(householdId) => set({ householdId })} />
        <Field label="Notes" optional hint="Printed with the plan.">
          {(ids) => <Textarea {...ids} value={draft.notes} maxLength={20_000} onChange={(event) => set({ notes: event.target.value })} />}
        </Field>
        <p className="text-small text-ink-muted">
          To link to this plan from a page in Notes, put this address in the page’s link field:{" "}
          <span className="font-mono break-all text-ink select-all">/tools/power/plans/{saved.id}</span>
        </p>
      </div>
    </Section>
  );
}

/**
 * Which household the plan is for: every household (shared, as every plan was before
 * there were several), or one, such as the caravan's battery. Shown only with several
 * households, or for a plan still tied to one when only one is left.
 */
/** The choice that stands for "shared by every household" (a select cannot hold an empty value). */
const SHARED = "every-household";

function PlanHouseholdField({ value, onChange }: { value: string | null; onChange: (householdId: string | null) => void }) {
  const households = useHouseholds();
  const list = households.data?.households ?? [];
  if (!households.data || (list.length < 2 && value === null)) return null;
  const options = [
    { value: SHARED, label: "Every household" },
    ...list.map((household) => ({ value: household.id, label: household.name })),
    ...(value !== null && !list.some((household) => household.id === value) ? [{ value, label: "A household no longer in Outpost" }] : []),
  ];
  return (
    <ChoiceField
      label="For"
      hint="A plan for one household is listed only while that household is the one Outpost is set to."
      value={value ?? SHARED}
      onChange={(next) => onChange(next === SHARED ? null : next)}
      options={options}
    />
  );
}
