/** A power plan's loads: everything that draws from the battery, each with what it uses in a day and where its figures came from. */
import { POWER_PLAN_MAX_LOADS, type PowerLoad, type PowerPlanInput } from "@outpost/shared";
import { EmptyState, Rows, Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { loadDailyWh, radioDuty } from "./calc/plan";
import { FigureSources } from "./device-rows";
import { kindWords } from "./device-text";
import { figure } from "./inputs";

export function LoadsSection({
  draft,
  setEditing,
  setRemoving,
}: {
  draft: PowerPlanInput;
  /** Opens the dialog for a new load or for one in the list. */
  setEditing: (load: PowerLoad | "new") => void;
  /** Asks before a load is taken out. */
  setRemoving: (load: PowerLoad) => void;
}) {
  return (
    <Section
      title="Loads"
      description="Everything that draws from the battery."
      actions={
        <Button disabled={draft.loads.length >= POWER_PLAN_MAX_LOADS} onClick={() => setEditing("new")}>
          Add a load
        </Button>
      }
    >
      {draft.loads.length === 0 ? (
        <EmptyState title="No loads yet" compact level={3} seed={5}>
          Add the first: the Raspberry Pi Outpost runs on, a radio, lights, a phone charger.
        </EmptyState>
      ) : (
        <Rows>
          {draft.loads.map((load) => (
            <li key={load.id} className="py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <span className="block break-words text-ink">
                    {load.name}
                    {load.quantity > 1 ? ` × ${load.quantity}` : ""}
                  </span>
                  <span className="tabular block text-small text-ink-muted">
                    {load.kind === "device"
                      ? `${figure(load.watts, 1)} W for ${figure(load.hoursPerDay, 1)} h`
                      : load.kind === "charge"
                        ? `${figure(load.chargesPerDay, 1)} ${load.chargesPerDay === 1 ? "charge" : "charges"} a day of ${figure(load.wattHours, 1)} Wh`
                        : `${figure(load.transmitW, 1)} W transmitting, ${figure(load.receiveW, 1)} W receiving, ${figure(load.onAirHours, 1)} h on the air, duty ${figure(radioDuty(load) * 100, 1)}%`}{" "}
                    · {load.supply === "ac" ? "AC, through the inverter" : load.supply === "usb" ? "USB, through the converter" : "DC"} ·{" "}
                    {figure(loadDailyWh(load), 0)} Wh a day
                  </span>
                </div>
                <span className="flex gap-2">
                  <Button size="sm" onClick={() => setEditing(load)} aria-label={`Change ${load.name}`}>
                    Change
                  </Button>
                  <Button size="sm" variant="danger-ghost" onClick={() => setRemoving(load)} aria-label={`Remove ${load.name}`}>
                    Remove
                  </Button>
                </span>
              </div>
              {load.origin ? <LoadOrigin load={load} /> : null}
            </li>
          ))}
        </Rows>
      )}
    </Section>
  );
}

/** Where a load's figures came from: a few words, and the sources behind one disclosure. */
function LoadOrigin({ load }: { load: PowerLoad }) {
  const words = kindWords(load);
  return (
    <div className="mt-1 text-small text-ink-muted">
      {load.origin?.library === "own" ? `From your own device “${load.origin.name}”` : `From the library: ${load.origin?.name}`}
      {words ? `, ${words}` : ""}.
      <FigureSources load={load} />
    </div>
  );
}
