/** What stands between a power plan's battery and its loads: the USB converter and the inverter. */
import type { PowerPlanInput } from "@outpost/shared";
import { USB_CONVERTER } from "@outpost/shared/power-devices-data";
import { Section } from "@/components/page";
import { usbEfficiency } from "./calc/plan";
import { Fields, keep, NumberField, PercentField } from "./inputs";

export function UsbConverterSection({ draft, set }: { draft: PowerPlanInput; set: (patch: Partial<PowerPlanInput>) => void }) {
  return (
    <Section title="USB converter" description="USB loads are supplied through it, from the battery.">
      <Fields>
        <PercentField
          label="Efficiency"
          value={usbEfficiency(draft)}
          keepsWhenEmpty
          keepsOnNought
          onChange={(value) => keep(value, (efficiency) => efficiency > 0 && set({ usb: { efficiency } }))}
          hint="From its data sheet, or the car charger's."
        />
      </Fields>
      <p className="mt-2 text-small text-ink-muted">{USB_CONVERTER.basis}</p>
    </Section>
  );
}

export function InverterSection({
  draft,
  inverter,
  hasAc,
}: {
  draft: PowerPlanInput;
  inverter: (patch: Partial<PowerPlanInput["inverter"]>) => void;
  hasAc: boolean;
}) {
  return (
    <Section title="Inverter" description={hasAc ? "AC loads go through it." : "Used only by AC loads; this plan has none."}>
      <Fields>
        <PercentField
          label="Efficiency under load"
          value={draft.inverter.efficiency}
          keepsWhenEmpty
          keepsOnNought
          onChange={(value) => keep(value, (efficiency) => efficiency > 0 && inverter({ efficiency }))}
          hint="From its data sheet."
        />
        <NumberField
          label="Its own draw when on"
          unit="W"
          value={draft.inverter.idleW}
          keepsWhenEmpty
          onChange={(value) => keep(value, (idleW) => inverter({ idleW }))}
          min={0}
          hint="The data sheet's “no load” or “zero load” power."
        />
        <NumberField
          label="Hours a day switched on"
          unit="h"
          value={draft.inverter.hoursOn}
          keepsWhenEmpty
          onChange={(value) => keep(value, (hoursOn) => inverter({ hoursOn }))}
          min={0}
          max={24}
        />
      </Fields>
      <p className="mt-2 text-small text-ink-muted">88% and 8 W are Outpost's starting figures, not a measured inverter: use yours.</p>
    </Section>
  );
}
