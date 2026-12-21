/** What a coverage map rests on: what was asked, the antennas, the engine and its data, when it was worked out, and its limits. */
import { type CoverageResult, NOISE_ENVIRONMENTS } from "@outpost/shared";
import { Section } from "@/components/page";
import { formatDateTime, formatNumber } from "@/lib/utils";
import { BasisNotice } from "../results";

export function CoverageBasis({ result }: { result: CoverageResult }) {
  return (
    <Section title="What this map rests on">
      <BasisNotice basis={result.basis} />
      <dl className="mt-4 grid gap-x-6 gap-y-2 text-small sm:grid-cols-[auto_1fr]">
        <dt className="text-ink-muted">Asked</dt>
        <dd className="tabular text-ink">
          {result.request.tx.name} ({result.request.tx.lat}, {result.request.tx.lon}), {result.request.frequencyMhz} MHz,{" "}
          {result.mode.label}, {result.request.powerWatts} W, for {result.request.date}
        </dd>
        <dt className="text-ink-muted">Transmitting antenna</dt>
        <dd className="text-ink">{result.antennas.tx}</dd>
        <dt className="text-ink-muted">At every receiver</dt>
        <dd className="text-ink">
          {result.antennas.rx}; {NOISE_ENVIRONMENTS.find((item) => item.id === result.request.noise)?.label.toLowerCase()} noise
        </dd>
        <dt className="text-ink-muted">Engine</dt>
        <dd className="text-ink">
          {result.engine.model}, run by {result.engine.implementation}
        </dd>
        <dt className="text-ink-muted">Data</dt>
        <dd className="font-mono text-ink">{result.datasets.map((item) => `${item.id} ${item.version}`).join("; ")}</dd>
        <dt className="text-ink-muted">Worked out</dt>
        <dd className="tabular text-ink">
          {formatDateTime(result.computedAt)}, in {(result.tookMs / 1000).toFixed(1)} s on this computer (
          {formatNumber(result.cells.length)} cells)
        </dd>
      </dl>
      <ul className="mt-4 grid max-w-[75ch] list-disc gap-1.5 pl-5 text-small text-ink-muted">
        {result.limits.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </Section>
  );
}
