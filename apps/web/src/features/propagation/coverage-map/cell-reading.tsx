/** Reading one cell of a coverage map: every figure the map holds for it at the chosen hour. */
import { type CoverageResult, coverageCellCentre, sMeter, toMaidenhead, utcLabel } from "@outpost/shared";
import { Button } from "@/components/ui/button";
import { km } from "./coverage-words";

/** One cell read out in full: where it is and every figure the map holds for it at the chosen hour. */
export function CellReading({
  result,
  index,
  utcHour,
  onPlanner,
}: {
  result: CoverageResult;
  index: number;
  utcHour: number;
  onPlanner: (position: { lat: number; lon: number }) => void;
}) {
  const centre = coverageCellCentre(result.grid, index);
  const cell = result.cells[index] ?? null;
  const where = `${centre.lat.toFixed(2)}, ${centre.lon.toFixed(2)} (${toMaidenhead(centre.lat, centre.lon, 6) ?? ""})`;
  const tx = result.request.tx.name || "the transmitter";
  if (!cell) {
    const reason = result.unanswered.find((item) => item.index === index)?.reason ?? "The engine gave no answer for this place.";
    return (
      <div aria-live="polite">
        <h3 className="text-body font-semibold text-ink">The cell at {where}</h3>
        <p className="mt-1 text-small text-ink">Not answered. {reason} Nothing is shown for it.</p>
      </div>
    );
  }
  const at = utcHour - 1;
  const reliability = cell.reliability ? cell.reliability[at] : null;
  const snr = cell.snrDbHz[at] ?? null;
  const signal = cell.signalDbw[at] ?? null;
  const needs = result.mode.requiredSnrDbHz;
  const over = snr !== null && needs !== null ? snr - needs : null;
  return (
    <div aria-live="polite">
      <h3 className="text-body font-semibold text-ink">
        The cell at {where}, at {utcLabel(utcHour)} UTC
      </h3>
      <p className="tabular mt-1 text-small text-ink-muted">
        {km(cell.distanceKm)} from {tx}, on a bearing of {Math.round(cell.bearingDeg)}°.
      </p>
      {snr === null || signal === null ? (
        <p className="mt-2 text-small text-ink">
          The engine found no way for the signal to arrive at this hour, so there are no figures for it.
        </p>
      ) : (
        <dl className="tabular mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-small">
          <dt className="text-ink-muted">Reliability</dt>
          <dd className="text-ink">
            {reliability === null || reliability === undefined
              ? "No figure: the mode has no stated requirement"
              : `${Math.round(reliability * 100)}% of days`}
          </dd>
          <dt className="text-ink-muted">Signal to noise</dt>
          <dd className="text-ink">
            {snr.toFixed(1)} dB in 1 Hz, median
            {over === null ? "" : `: ${Math.abs(over).toFixed(1)} dB ${over >= 0 ? "over" : "short of"} what ${result.mode.label} needs`}
          </dd>
          <dt className="text-ink-muted">Signal</dt>
          <dd className="text-ink">
            {signal.toFixed(1)} dBW, median ({sMeter(signal)})
          </dd>
        </dl>
      )}
      <Button size="sm" className="mt-3" onClick={() => onPlanner(centre)}>
        Open this path in the planner
      </Button>
    </div>
  );
}
