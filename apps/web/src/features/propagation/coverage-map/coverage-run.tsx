/** Asking for a coverage map: the grid, the button, what the grid would be, and how the work is going or how it ended. */
import { COVERAGE_RESOLUTIONS, type CoverageArea, type CoverageResolution, type CoverageResult } from "@outpost/shared";
import { Notice } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Progress, Segmented } from "@/components/ui/misc";
import { formatNumber } from "@/lib/utils";
import type { useEngines } from "../data";
import { gridWords } from "./coverage-words";
import { type CoverageForm, stopJob, type useAskCoverage, type useCoverageJob } from "./data";

export function CoverageRun({
  form,
  set,
  area,
  problem,
  result,
  ask,
  working,
  engine,
  run,
  setSaveName,
  jobId,
  progress,
  failure,
  stopped,
}: {
  form: CoverageForm;
  set: <K extends keyof CoverageForm>(key: K, value: CoverageForm[K]) => void;
  /** The area a grid would be laid over now; null when it is too small. */
  area: CoverageArea | null;
  problem: { field: keyof CoverageForm; problem: string } | null;
  result: CoverageResult | null;
  ask: ReturnType<typeof useAskCoverage>;
  working: boolean;
  engine: NonNullable<ReturnType<typeof useEngines>["data"]>[number] | undefined;
  run: () => void;
  setSaveName: (name: string) => void;
  /** The job working the grid out, while there is one, and how far it has got. */
  jobId: string | null;
  progress: NonNullable<ReturnType<typeof useCoverageJob>["data"]>["progress"] | undefined;
  failure: string | null;
  stopped: boolean;
}) {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="text-small font-medium text-ink">Grid over the area the map shows</p>
          <Segmented<CoverageResolution>
            label="Grid"
            className="mt-1.5"
            value={form.resolution}
            onChange={(value) => set("resolution", value)}
            options={COVERAGE_RESOLUTIONS.map((item) => ({ value: item.id, label: item.label }))}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" loading={ask.isPending} disabled={working || (engine ? !engine.ready : false)} onClick={() => run()}>
            Work out coverage
          </Button>
          {result ? (
            <Button onClick={() => setSaveName(`${result.request.tx.name}, ${result.request.frequencyMhz} MHz, ${result.request.date}`)}>
              Save this map
            </Button>
          ) : null}
        </div>
      </div>
      <p className="tabular mt-2 text-small text-ink-muted">
        {area
          ? `${result ? "A new grid over what the map shows now" : "Over what the map shows now"}: ${gridWords(area, form.resolution)}. One run of the engine for each.`
          : "Zoom out: the area on the map is too small to cut into cells."}
      </p>
      {problem ? (
        <p role="alert" className="mt-2 text-small text-danger">
          {problem.field === "resolution" ? problem.problem : `Not sent: ${problem.problem}`}
        </p>
      ) : null}

      {jobId ? (
        <div className="mt-3 flex flex-wrap items-center gap-3" aria-live="polite">
          <div className="min-w-40 flex-1">
            <Progress tone="lamp" label="Cells worked out" value={progress?.total ? (progress.current ?? 0) / progress.total : null} />
            <p className="tabular mt-1.5 text-small text-ink-muted">
              {progress?.total
                ? `${formatNumber(progress.current ?? 0)} of ${formatNumber(progress.total)} cells`
                : "Waiting for the engine"}
            </p>
          </div>
          <Button size="sm" onClick={() => void stopJob(jobId).catch(() => undefined)}>
            Stop
          </Button>
        </div>
      ) : null}
      {failure ? (
        <Notice tone="danger" title="No coverage map was made" className="mt-3">
          {failure}
        </Notice>
      ) : null}
      {stopped ? (
        <Notice title="Stopped" className="mt-3">
          The grid was stopped before it finished. Nothing of it was kept, and no part of it is shown.
        </Notice>
      ) : null}
    </>
  );
}
