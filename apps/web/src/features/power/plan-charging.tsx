/** A power plan's charging: the solar panels, their controller, the sun by month and the losses, and a generator or charger. */
import { type ChargeController, MONTHS, type PowerPlanInput, sunSourceText } from "@outpost/shared";
import { Section } from "@/components/page";
import { Field, Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/misc";
import type { PlanAnswers } from "./calc/plan";
import { LossFields, PVGIS_URL } from "./energy-calculators";
import { Basis, ChoiceField, Fields, figure, keep, NumberField, PercentField } from "./inputs";
import { SunFromWeather } from "./sun-from-weather";

const HOURS = Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: `${String(hour).padStart(2, "0")}:00` }));

export function ChargingSection({
  draft,
  answers,
  solar,
  charger,
}: {
  draft: PowerPlanInput;
  answers: PlanAnswers;
  solar: (patch: Partial<PowerPlanInput["solar"]>) => void;
  charger: (patch: Partial<PowerPlanInput["charger"]>) => void;
}) {
  return (
    <Section title="Charging">
      {draft.solar.arrayWatts === 0 && !draft.charger.enabled ? (
        <p className="mb-4 max-w-[70ch] text-small text-ink-muted">
          No charging yet: the plan runs on the battery alone. Add what you have: your panels' watts and the peak sun hours below, or a
          generator or charger.
        </p>
      ) : null}
      <h3 className="mb-3 text-body font-semibold text-ink">Solar</h3>
      <Fields>
        <NumberField
          label="Panels"
          unit="W"
          value={draft.solar.arrayWatts}
          keepsWhenEmpty
          onChange={(value) => keep(value, (arrayWatts) => solar({ arrayWatts }))}
          min={0}
          hint="The sum of the panels' rated watts. Nought for none."
        />
        <ChoiceField<ChargeController>
          label="Charge controller"
          value={draft.solar.controller}
          onChange={(controller) => solar({ controller })}
          options={[
            { value: "mppt", label: "MPPT" },
            { value: "pwm", label: "PWM" },
          ]}
        />
        {draft.solar.controller === "mppt" ? (
          <PercentField
            label="Controller efficiency"
            value={draft.solar.mpptEfficiency}
            keepsWhenEmpty
            keepsOnNought
            onChange={(value) => keep(value, (mpptEfficiency) => mpptEfficiency > 0 && solar({ mpptEfficiency }))}
            hint="From its data sheet. 95% is a starting figure."
          />
        ) : (
          <>
            <NumberField
              label="Battery voltage while charging"
              unit="V"
              value={draft.solar.pwmBatteryVolts}
              keepsWhenEmpty
              keepsOnNought
              onChange={(value) => keep(value, (pwmBatteryVolts) => pwmBatteryVolts > 0 && solar({ pwmBatteryVolts }))}
              min={0}
            />
            <NumberField
              label="Panel voltage at maximum power (Vmp)"
              unit="V"
              value={draft.solar.pwmPanelVmp}
              keepsWhenEmpty
              keepsOnNought
              onChange={(value) => keep(value, (pwmPanelVmp) => pwmPanelVmp > 0 && solar({ pwmPanelVmp }))}
              min={0}
              hint="On the panel's label."
            />
          </>
        )}
      </Fields>
      <h4 className="mt-5 mb-1 text-small font-semibold text-ink">Peak sun hours, by month</h4>
      <p className="mb-3 max-w-[70ch] text-small text-ink-muted">
        The day's sun on the panels' plane, kWh/m², for your place and tilt. Outpost cannot work these out without weather records; PVGIS,
        from the European Commission's Joint Research Centre, gives them for anywhere in Europe, Africa and much of Asia and the Americas (
        <a href={PVGIS_URL} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
          re.jrc.ec.europa.eu/pvg_tools
        </a>
        , needs the internet: “Monthly data”, in-plane irradiation, divided by the days in the month). Leave a month empty to leave it out.
      </p>
      <SunFromWeather
        sunHours={draft.solar.sunHours}
        source={draft.solar.sunHoursSource}
        onFill={(sunHours, sunHoursSource) => solar({ sunHours, sunHoursSource })}
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        {MONTHS.map((name, index) => (
          <NumberField
            key={name}
            label={name}
            unit="h"
            min={0}
            max={12}
            value={draft.solar.sunHours[index] ?? null}
            onChange={(value) =>
              solar({
                sunHours: draft.solar.sunHours.map((item, at) => (at === index ? value : item)),
                // Typed over: the figures are no longer only PVGIS's, and the plan says so.
                ...(draft.solar.sunHoursSource ? { sunHoursSource: { ...draft.solar.sunHoursSource, edited: true } } : {}),
              })
            }
          />
        ))}
      </div>
      {draft.solar.sunHoursSource ? (
        <p className="mt-2 max-w-[70ch] text-small text-ink-muted">{sunSourceText(draft.solar.sunHoursSource)}</p>
      ) : null}
      <Basis summary="Losses (PVWatts' defaults, change any)">
        <LossFields losses={draft.solar.losses} onChange={(losses) => solar({ losses })} />
        <p>Combined as PVWatts does, 1 − Π(1 − lossᵢ): {figure(answers.loss * 100, 2)}% in all.</p>
      </Basis>

      <div className="mt-6 flex items-center gap-3">
        <Switch id="power-charger" checked={draft.charger.enabled} onCheckedChange={(enabled) => charger({ enabled })} />
        <label htmlFor="power-charger" className="text-body font-semibold text-ink">
          A generator or a charger on grid power as well
        </label>
      </div>
      {draft.charger.enabled ? (
        <Fields className="mt-3">
          <Field label="Name">
            {(ids) => (
              <Input {...ids} value={draft.charger.name} maxLength={80} onChange={(event) => charger({ name: event.target.value })} />
            )}
          </Field>
          <NumberField
            label="Into the battery"
            unit="W"
            value={draft.charger.watts}
            keepsWhenEmpty
            onChange={(value) => keep(value, (watts) => charger({ watts }))}
            min={0}
            hint="The charger's output current × the charging voltage: 20 A at 14 V is 280 W."
          />
          <NumberField
            label="Hours a day"
            unit="h"
            value={draft.charger.hoursPerDay}
            keepsWhenEmpty
            onChange={(value) => keep(value, (hoursPerDay) => charger({ hoursPerDay }))}
            min={0}
            max={24}
          />
          <ChoiceField
            label="From"
            value={String(draft.charger.startHour)}
            onChange={(value) => charger({ startHour: Number(value) })}
            options={HOURS}
          />
        </Fields>
      ) : null}
    </Section>
  );
}
