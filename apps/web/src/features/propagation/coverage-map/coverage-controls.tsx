/** What a coverage map shows: which figure, at which hour, and whether the grey line is drawn. */
import { type CoverageQuantity, type CoverageResult, utcLabel } from "@outpost/shared";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/misc";
import { CoverageGreyLine } from "@/features/maps/grey-line/coverage";

const QUANTITIES: Array<{ value: CoverageQuantity; label: string }> = [
  { value: "reliability", label: "Reliability" },
  { value: "snr", label: "Signal to noise" },
  { value: "signal", label: "Signal strength" },
];

export function CoverageControls({
  result,
  quantity,
  setQuantity,
  utcHour,
  setUtcHour,
  greyLine,
  setGreyLine,
}: {
  result: CoverageResult;
  quantity: CoverageQuantity;
  setQuantity: (quantity: CoverageQuantity) => void;
  utcHour: number;
  setUtcHour: Dispatch<SetStateAction<number>>;
  greyLine: boolean;
  setGreyLine: (on: boolean) => void;
}) {
  const quantities = result?.mode.requiredSnrDbHz === null ? QUANTITIES.filter((item) => item.value === "signal") : QUANTITIES;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      {quantities.length > 1 ? (
        <Segmented<CoverageQuantity> label="What the map shows" value={quantity} onChange={setQuantity} options={quantities} />
      ) : (
        <p className="text-small text-ink-muted">
          Signal strength only: {result.mode.label} has no stated requirement, so there is no reliability to show.
        </p>
      )}
      {/* With large text on a phone the hour wraps above its slider rather than pushing the row off the screen. */}
      <div className="flex min-w-0 max-w-full items-center gap-1">
        <Button size="icon" variant="ghost" aria-label="An hour earlier" onClick={() => setUtcHour((hour) => (hour === 1 ? 24 : hour - 1))}>
          <ChevronLeft />
        </Button>
        <label className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 text-small text-ink">
          <span className="tabular min-w-[5.5rem] font-medium">{utcLabel(utcHour)} UTC</span>
          <input
            type="range"
            min={1}
            max={24}
            step={1}
            value={utcHour}
            onChange={(event) => setUtcHour(Number(event.target.value))}
            aria-label="Hour, UTC"
            aria-valuetext={`${utcLabel(utcHour)} UTC`}
            className="h-11 w-36 min-w-0 max-w-full accent-primary sm:w-48"
          />
        </label>
        <Button size="icon" variant="ghost" aria-label="An hour later" onClick={() => setUtcHour((hour) => (hour === 24 ? 1 : hour + 1))}>
          <ChevronRight />
        </Button>
      </div>
      <CoverageGreyLine on={greyLine} onChange={setGreyLine} date={result.request.date} utcHour={utcHour} />
    </div>
  );
}
