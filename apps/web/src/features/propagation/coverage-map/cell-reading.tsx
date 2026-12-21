/** Reading one cell of a coverage map: every figure the map holds for it at the chosen hour. */
import { type CoverageResult, coverageCellAt, coverageCellCentre, parseCoordinates, sMeter, toMaidenhead, utcLabel } from "@outpost/shared";
import { Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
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

/** The section under the map: a place typed in, or a cell pressed on the map, read out. */
export function ReadCell({
  result,
  utcHour,
  selected,
  setSelected,
  readText,
  setReadText,
  readProblem,
  setReadProblem,
  toPlanner,
}: {
  result: CoverageResult;
  utcHour: number;
  /** The cell chosen, on the map or here. */
  selected: number | null;
  setSelected: (index: number | null) => void;
  readText: string;
  setReadText: (text: string) => void;
  readProblem: string;
  setReadProblem: (problem: string) => void;
  toPlanner: (position: { lat: number; lon: number }) => void;
}) {
  return (
    <Section title="Read a cell" description="Press a cell on the map, or give a place, to read every figure the map holds for it.">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const place = parseCoordinates(readText);
          if (!place) {
            setReadProblem("Give coordinates (52.49, -1.89), a grid reference or a locator (IO92BL).");
            return;
          }
          const index = coverageCellAt(result.grid, place.lat, place.lon);
          setSelected(index);
          setReadProblem(index === null ? "That place is outside the area that was worked out." : "");
        }}
      >
        <Field label="A place" className="min-w-0 flex-1 basis-56">
          {(ids) => (
            <Input
              {...ids}
              value={readText}
              onChange={(event) => setReadText(event.target.value)}
              placeholder="52.49, -1.89"
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
            />
          )}
        </Field>
        <Button type="submit">Read this place</Button>
      </form>
      {readProblem ? (
        <p role="alert" className="mt-2 text-small text-danger">
          {readProblem}
        </p>
      ) : null}
      <div className="mt-4 border-t border-border pt-4">
        {selected === null ? (
          <p className="text-small text-ink-muted">No cell chosen yet.</p>
        ) : (
          <CellReading result={result} index={selected} utcHour={utcHour} onPlanner={toPlanner} />
        )}
      </div>
    </Section>
  );
}
