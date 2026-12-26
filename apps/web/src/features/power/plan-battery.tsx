/** A power plan's battery bank: the batteries, how they are joined, and what the bank comes to. */
import { CHEMISTRIES, chemistryById, type PowerPlanInput } from "@outpost/shared";
import { Section } from "@/components/page";
import { BankDiagram } from "./bank-diagram-view";
import { BANK_ENTRIES, batteryFromEntry } from "./calc/devices";
import type { PlanAnswers } from "./calc/plan";
import { ChoiceField, Fields, figure, keep, NumberField, PercentField } from "./inputs";

export function BatterySection({
  draft,
  answers,
  battery,
  fromEntry,
  setFromEntry,
}: {
  draft: PowerPlanInput;
  answers: PlanAnswers;
  battery: (patch: Partial<PowerPlanInput["battery"]>) => void;
  /** The library's battery the figures were last started from, or "own". */
  fromEntry: string;
  setFromEntry: (id: string) => void;
}) {
  return (
    <Section title="Battery bank">
      <Fields>
        <ChoiceField
          label="Start from"
          value={fromEntry}
          hint="A battery or power station from the library sets one battery of its maker's watt-hours; change any figure after."
          onChange={(id) => {
            setFromEntry(id);
            const entry = BANK_ENTRIES.find((item) => item.id === id);
            if (entry) battery(batteryFromEntry(entry, draft.battery));
          }}
          options={[
            { value: "own", label: "Your own figures" },
            ...BANK_ENTRIES.map((entry) => ({ value: entry.id, label: `${entry.name}, ${figure(entry.battery.value, 1)} Wh` })),
          ]}
        />
        <ChoiceField
          label="Chemistry"
          value={draft.battery.chemistry}
          hint="Choosing one sets its voltage, usable share and efficiency to the starting figures; change any of them after."
          onChange={(id) => {
            const facts = chemistryById(id);
            battery({
              chemistry: id,
              volts: Number((facts.cellVolts * facts.cellsPerBlock).toFixed(2)),
              usableDod: facts.usableDod,
              roundTrip: facts.roundTrip,
            });
          }}
          options={CHEMISTRIES.map((item) => ({ value: item.id, label: item.label }))}
        />
        <NumberField
          label="Voltage of one battery"
          unit="V"
          value={draft.battery.volts}
          keepsWhenEmpty
          keepsOnNought
          onChange={(value) => keep(value, (volts) => volts > 0 && battery({ volts }))}
          min={0}
        />
        <NumberField
          label="Capacity of one battery"
          unit="Ah"
          value={draft.battery.ampHours}
          keepsWhenEmpty
          keepsOnNought
          onChange={(value) => keep(value, (ampHours) => ampHours > 0 && battery({ ampHours }))}
          min={0}
        />
        <NumberField
          label="In series"
          value={draft.battery.series}
          keepsWhenEmpty
          onChange={(value) => keep(value, (series) => battery({ series: Math.max(1, Math.round(series)) }))}
          min={1}
          max={100}
        />
        <NumberField
          label="Strings in parallel"
          value={draft.battery.parallel}
          keepsWhenEmpty
          onChange={(value) => keep(value, (parallel) => battery({ parallel: Math.max(1, Math.round(parallel)) }))}
          min={1}
          max={100}
        />
        <PercentField
          label="Usable share"
          value={draft.battery.usableDod}
          keepsWhenEmpty
          keepsOnNought
          onChange={(value) => keep(value, (usableDod) => usableDod > 0 && battery({ usableDod }))}
          hint={chemistryById(draft.battery.chemistry).basis}
        />
        <PercentField
          label="Round-trip efficiency"
          value={draft.battery.roundTrip}
          keepsWhenEmpty
          keepsOnNought
          onChange={(value) => keep(value, (roundTrip) => roundTrip > 0 && battery({ roundTrip }))}
        />
        <NumberField
          label="Rated discharge current, whole bank"
          unit="A"
          value={draft.battery.maxDischargeA}
          onChange={(maxDischargeA) => battery({ maxDischargeA: maxDischargeA && maxDischargeA > 0 ? maxDischargeA : null })}
          min={0}
          hint="From the maker's data: for lithium, the BMS's continuous rating. Outpost does not guess it."
        />
        <NumberField
          label="Rated charge current, whole bank"
          unit="A"
          value={draft.battery.maxChargeA}
          onChange={(maxChargeA) => battery({ maxChargeA: maxChargeA && maxChargeA > 0 ? maxChargeA : null })}
          min={0}
          hint="From the maker's data."
        />
      </Fields>
      <p className="tabular mt-3 text-small text-ink">
        {figure(answers.bank.volts, 1)} V, {figure(answers.bank.ampHours, 0)} Ah, {figure(answers.bank.wattHours, 0)} Wh rated, of which{" "}
        {figure(answers.bank.usableWh, 0)} Wh is used.
      </p>
      <BankDiagram
        volts={draft.battery.volts}
        ampHours={draft.battery.ampHours}
        series={draft.battery.series}
        parallel={draft.battery.parallel}
      />
      {draft.battery.series * draft.battery.parallel > 1 ? (
        <p className="mt-1 max-w-[70ch] text-small text-ink-muted">
          Batteries joined together should be the same model, capacity and age, at the same charge when connected, and allowed by their
          maker in series or parallel; lithium needs a BMS.
        </p>
      ) : null}
    </Section>
  );
}
