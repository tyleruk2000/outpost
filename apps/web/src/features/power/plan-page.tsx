/**
 * One power plan: the battery bank, the loads, the inverter, the charging, and the
 * answers worked out from them as the person types. Changes are saved a moment after
 * they are made. The plan can be copied, deleted, and written out as a PDF.
 */
import type { PowerLoad, PowerPlan, PowerPlanInput } from "@outpost/shared";
import { Copy, TriangleAlert } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ErrorState, Notice, Page, PageHeader, Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { useHouseholds } from "@/features/households/use-household";
import { PdfButtons, PdfStatus, useMadePdf } from "@/features/library/made/pdf-actions";
import { kitPdfOf, useKitPdf } from "@/features/print-kit/use-kit-pdf";
import { errorMessage } from "@/lib/api";
import { deviceRegion, likelyPaperFor } from "@/lib/region";
import { formatDateTime, formatShortDate, plural } from "@/lib/utils";
import { simulate, workOut } from "./calc/plan";
import { inputOf, useCopyPowerPlan, usePowerPlan, useRemovePowerPlan } from "./data";
import { chartMonth, planDocument } from "./document";
import { ChoiceField, Fields, NumberField } from "./inputs";
import { LoadDialog } from "./load-dialog";
import { AnswersSection } from "./plan-answers";
import { BatterySection } from "./plan-battery";
import { ChargingSection } from "./plan-charging";
import { InverterSection, UsbConverterSection } from "./plan-converters";
import { LoadsSection } from "./plan-loads";
import { useDraft } from "./use-plan-draft";

/** "Power plan, Shack, 16 Nov 2026" */
export const powerPlanTitle = (plan: PowerPlan) => `Power plan, ${plan.name}, ${formatShortDate(new Date(plan.updatedAt))}`;

export default function PowerPlanPage() {
  const { id = "" } = useParams();
  const plan = usePowerPlan(id);
  const { draft, change, state, flush, discard, conflict, keepMine, takeTheirs } = useDraft(plan.data, () =>
    plan.refetch().then((result) => result.data),
  );
  const [choosing, setChoosing] = useState(false);
  const copy = useCopyPowerPlan();
  const remove = useRemovePowerPlan();
  const navigate = useNavigate();
  const [editing, setEditing] = useState<PowerLoad | "new" | null>(null);
  const [removing, setRemoving] = useState<PowerLoad | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [fromEntry, setFromEntry] = useState("own");
  // The answers do not depend on the name or the notes: typing those works nothing out again and leaves the chart as it is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the parts of the plan the answers are worked out from
  const worked = useMemo(() => {
    if (!draft) return null;
    const answers = workOut(draft);
    const month = chartMonth(answers);
    return { answers, month, run: simulate(draft, month, 3) };
  }, [draft?.battery, draft?.loads, draft?.inverter, draft?.usb, draft?.solar, draft?.charger, draft?.cableRatingA]);
  const answers = worked?.answers ?? null;

  // The PDF is made from the plan as saved, so that the file and the library's copy say what is kept.
  const saved = plan.data;
  const make = useCallback(() => {
    if (!saved) throw new Error("The plan is not loaded yet.");
    const input = inputOf(saved);
    return planDocument({
      plan: input,
      answers: workOut(input),
      written: new Date(saved.updatedAt),
      paper: likelyPaperFor(deviceRegion()),
    });
  }, [saved]);
  const kit = useKitPdf(saved ? make : null, {
    title: saved ? powerPlanTitle(saved) : "Power plan",
    kind: "Power plan",
    from: { what: `the power plan “${saved?.name ?? ""}”`, path: `/tools/power/plans/${saved?.id ?? id}` },
  });
  const pdf = kitPdfOf(kit);
  const made = useMadePdf(pdf);

  if (plan.isPending || (plan.data && !draft)) {
    return (
      <Page>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="mt-8 h-40 w-full" />
        <Skeleton className="mt-6 h-64 w-full" />
      </Page>
    );
  }
  if (plan.isError || !draft || !answers || !saved) {
    return (
      <Page>
        <PageHeader title="Power plan" />
        <ErrorState error={plan.error} onRetry={() => void plan.refetch()} />
        <p className="mt-4 text-small">
          <Link to="/tools/power" className="text-primary underline underline-offset-2">
            Power and batteries
          </Link>
        </p>
      </Page>
    );
  }

  const set = (patch: Partial<PowerPlanInput>) => change({ ...draft, ...patch });
  const battery = (patch: Partial<PowerPlanInput["battery"]>) => set({ battery: { ...draft.battery, ...patch } });
  const solar = (patch: Partial<PowerPlanInput["solar"]>) => set({ solar: { ...draft.solar, ...patch } });
  const charger = (patch: Partial<PowerPlanInput["charger"]>) => set({ charger: { ...draft.charger, ...patch } });
  const inverter = (patch: Partial<PowerPlanInput["inverter"]>) => set({ inverter: { ...draft.inverter, ...patch } });
  const hasAc = draft.loads.some((load) => load.supply === "ac");
  const { month, run } = worked!;

  return (
    <Page>
      <PageHeader
        title={draft.name.trim() || saved.name}
        description={
          <>
            A power plan.{" "}
            <Link to="/tools/power" className="text-primary underline underline-offset-2">
              All plans and calculators
            </Link>
            <span className="ml-2 text-small" aria-live="polite">
              {state === "unnamed"
                ? "Not saved: give the plan a name."
                : state === "saving"
                  ? "Saving…"
                  : state === "conflict"
                    ? "Not saved: changed somewhere else."
                    : state === "failed"
                      ? "Not saved: the last change could not be saved."
                      : "Saved."}
            </span>
          </>
        }
        actions={
          <>
            <PdfButtons made={made} lead="none" />
            <Button
              loading={copy.isPending}
              onClick={async () => {
                // The copy is made of the plan as saved, so what is waiting is saved first.
                await flush();
                copy.mutate(saved.id, { onSuccess: (plan) => navigate(`/tools/power/plans/${plan.id}`) });
              }}
            >
              <Copy aria-hidden />
              Copy plan
            </Button>
            <Button variant="danger-ghost" onClick={() => setDeleting(true)}>
              Delete plan
            </Button>
          </>
        }
      />
      {kit.status === "making" ? (
        <p className="-mt-4 mb-6 text-small text-ink-muted" role="status">
          Making the PDF…
        </p>
      ) : kit.status === "failed" ? (
        <Notice tone="warning" title="The PDF could not be made" className="-mt-4 mb-6">
          {kit.error}
        </Notice>
      ) : null}
      <PdfStatus made={made} className="-mt-4 mb-6" />
      {conflict ? (
        <Notice tone="warning" icon={<TriangleAlert />} title="This plan was changed somewhere else" className="mb-6">
          <p>
            Another tab or device saved a newer version at {formatDateTime(conflict.updatedAt)}. Your version is still here, unsaved, and
            nothing has been overwritten. Choose which one to keep.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="primary" disabled={choosing} onClick={keepMine}>
              Keep my version
            </Button>
            <Button
              size="sm"
              loading={choosing}
              onClick={async () => {
                setChoosing(true);
                await takeTheirs().finally(() => setChoosing(false));
              }}
            >
              Load the other version
            </Button>
          </div>
        </Notice>
      ) : null}

      <AnswersSection draft={draft} answers={answers} month={month} run={run} hasAc={hasAc} />

      <BatterySection draft={draft} answers={answers} battery={battery} fromEntry={fromEntry} setFromEntry={setFromEntry} />

      <LoadsSection draft={draft} setEditing={setEditing} setRemoving={setRemoving} />

      {draft.loads.some((load) => load.supply === "usb") ? <UsbConverterSection draft={draft} set={set} /> : null}

      <InverterSection draft={draft} inverter={inverter} hasAc={hasAc} />

      <ChargingSection draft={draft} answers={answers} solar={solar} charger={charger} />

      <Section title="Wiring" description="The cable between the battery and the loads.">
        <Fields>
          <NumberField
            label="Cable's rated current"
            unit="A"
            value={draft.cableRatingA}
            onChange={(cableRatingA) => set({ cableRatingA: cableRatingA && cableRatingA > 0 ? cableRatingA : null })}
            min={0}
            hint="From its maker, or the wiring regulations you work to. The cable calculator above the plans gives one rule's figure, as guidance."
          />
        </Fields>
      </Section>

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

      {editing ? (
        <LoadDialog
          load={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSave={(load) => {
            set({ loads: editing === "new" ? [...draft.loads, load] : draft.loads.map((item) => (item.id === load.id ? load : item)) });
            setEditing(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing?.name ?? "this load"}?`}
        description="It is taken out of this plan."
        confirmLabel="Remove load"
        onConfirm={() => {
          if (removing) set({ loads: draft.loads.filter((item) => item.id !== removing.id) });
          setRemoving(null);
        }}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${saved.name}?`}
        description={`The plan and its ${plural(draft.loads.length, "load")} are deleted. A PDF of it already added to the library stays there.`}
        confirmLabel="Delete plan"
        onConfirm={() => {
          discard();
          remove.mutate(saved.id, { onSuccess: () => navigate("/tools/power") });
        }}
      />
      {remove.isError ? <Notice tone="danger">{errorMessage(remove.error)}</Notice> : null}
    </Page>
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
