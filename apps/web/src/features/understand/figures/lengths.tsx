import type { ExplainOverview } from "@outpost/shared";
import { useWidth } from "@/lib/use-width";
import { formatNumber, plural } from "@/lib/utils";
import { COLOR } from "../charts/colors";
import { AxisNote, HiddenTable } from "../charts/figure";
import { numberWidth, textFits, useRemPx } from "../charts/measure";
import { Tip, TipBody, useTip } from "../charts/tip";
import { formatShare, linear, niceTicks } from "../lib/scale";
import { readLengths } from "../lib/text";

export function lengthsReading(overview: ExplainOverview): string {
  const target = overview.settings.chunkSize;
  const read = readLengths(overview.chunkLengths, target);
  if (read.total === 0 || !read.peak) return "There are no passages yet.";
  const parts = [
    `The most common length is ${formatNumber(read.peak.from)} to ${formatNumber(read.peak.to)} characters (${plural(read.peak.count, "passage")}).`,
    `${formatShare(read.short / read.total)} are well under the target of ${formatNumber(target)}: the ends of sections, short pages, and one-line entries.`,
  ];
  if (read.over > 0)
    parts.push(
      `${plural(read.over, "passage")} ${read.over === 1 ? "is" : "are"} over the target, because a cut is only made at the end of a word.`,
    );
  return parts.join(" ");
}

/** `centre`, moved so that something `half` wide each side of it stays within 0 to `width`. */
const within = (centre: number, half: number, width: number) => Math.min(Math.max(centre, half), Math.max(half, width - half));

const HEIGHT = 200;
const MARGIN = { top: 26, right: 22, bottom: 30, left: 40 };

/** How long passages are: a column for each band of lengths, with the configured size marked. */
export function LengthHistogram({ overview }: { overview: ExplainOverview }) {
  const [ref, width] = useWidth(720);
  const tip = useTip();
  const rem = useRemPx();
  const buckets = overview.chunkLengths;
  const target = overview.settings.chunkSize;
  const step = buckets[0] ? buckets[0].to - buckets[0].from : 100;
  const last = Math.max(target, ...buckets.map((bucket) => bucket.to));
  const top = Math.max(1, ...buckets.map((bucket) => bucket.count));
  const yTicks = niceTicks(0, top, 3);
  // Room on the left for the widest count beside the axis, at the text size in use: a large library's counts
  // ("20,000"), or any at 200% text, are wider than the usual margin and were cut at the drawing's edge.
  const left = Math.max(MARGIN.left, Math.ceil(Math.max(0, ...yTicks.map((tick) => numberWidth(formatNumber(tick), 0.6875 * rem)))) + 10);
  const x = linear([0, last], [left, width - MARGIN.right]);
  const targetX = x(target);
  const labelLeft = targetX > width * 0.5;
  // The target's name beside its line where it fits whole at the text size in use, with room above the columns
  // for its height; where it does not (a phone at 200% text), above the drawing, in words that say which line it is.
  const targetText = `Target size: ${formatNumber(target)} characters`;
  const labelPx = 0.75 * rem;
  const labelInside = textFits(targetText, (labelLeft ? targetX : width - targetX) - 8, labelPx, 500);
  const margin = { ...MARGIN, top: labelInside ? Math.max(MARGIN.top, Math.ceil(labelPx) + 14) : MARGIN.top };
  const height = HEIGHT - MARGIN.top + margin.top;
  const y = linear([0, yTicks[yTicks.length - 1] ?? top], [height - margin.bottom, margin.top]);
  const band = x(step) - x(0);
  const bar = Math.max(2, Math.min(24, band - 2));
  const total = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
  // Label as many band edges as fit without touching.
  const every = Math.max(1, Math.ceil((46 * rem) / 16 / Math.max(1, band)));
  const edges = Array.from({ length: Math.round(last / step) + 1 }, (_, index) => index * step).filter((_, index) => index % every === 0);

  return (
    <div ref={tip.boxRef} className="relative">
      {labelInside ? null : <p className="tabular mb-1 text-small font-medium text-ink">{targetText}: the upright line.</p>}
      <div ref={ref}>
        <svg width={width} height={height} aria-label="Passage lengths. A column for each band of lengths." className="block max-w-full">
          {yTicks.map((tick) => (
            <g key={tick}>
              <line
                x1={left}
                x2={width - MARGIN.right}
                y1={y(tick)}
                y2={y(tick)}
                stroke={tick === 0 ? COLOR.axis : COLOR.grid}
                strokeWidth={1}
              />
              <text x={left - 8} y={y(tick) + 4} textAnchor="end" className="tabular fill-ink-muted text-[0.6875rem]">
                {formatNumber(tick)}
              </text>
            </g>
          ))}
          {edges.map((edge) => (
            <text
              key={edge}
              // Under its edge, but never past the drawing's own: the last one is moved in at a large text size.
              x={within(x(edge), numberWidth(formatNumber(edge), 0.6875 * rem) / 2, width)}
              y={height - MARGIN.bottom + 16}
              textAnchor="middle"
              className="tabular fill-ink-muted text-[0.6875rem]"
            >
              {formatNumber(edge)}
            </text>
          ))}
          {buckets.map((bucket) => {
            const centre = x(bucket.from + step / 2);
            const topY = y(bucket.count);
            // Its own name: `height` is the drawing's, which the area that takes the pointer is measured from.
            const barHeight = Math.max(1, y(0) - topY);
            const radius = Math.min(4, bar / 2, barHeight);
            const left = centre - bar / 2;
            // Rounded at the data end only; square on the baseline.
            const shape = `M${left},${y(0)} V${topY + radius} Q${left},${topY} ${left + radius},${topY} H${left + bar - radius} Q${left + bar},${topY} ${left + bar},${topY + radius} V${y(0)} Z`;
            const label = `${formatNumber(bucket.from)} to ${formatNumber(bucket.to)} characters`;
            return (
              // biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: each column is focusable so its value can be read from the keyboard
              <g
                key={bucket.from}
                role="img"
                tabIndex={0}
                aria-label={`${label}: ${plural(bucket.count, "passage")}`}
                className="understand-mark"
                {...tip.bind(
                  <TipBody value={plural(bucket.count, "passage")} label={label}>
                    {formatShare(bucket.count / Math.max(1, total))} of all passages
                  </TipBody>,
                )}
              >
                <rect x={centre - band / 2} y={margin.top} width={band} height={height - margin.top - margin.bottom} fill="transparent" />
                <path d={shape} fill={COLOR.axis} />
              </g>
            );
          })}
          <line x1={targetX} x2={targetX} y1={margin.top - 6} y2={y(0)} stroke={COLOR.ink} strokeWidth={1} />
          {labelInside ? (
            <text
              x={labelLeft ? targetX - 6 : targetX + 6}
              y={margin.top - 12}
              textAnchor={labelLeft ? "end" : "start"}
              className="tabular fill-ink text-[0.75rem] font-medium"
            >
              {targetText}
            </text>
          ) : null}
        </svg>
      </div>
      <div className="flex justify-between gap-4" style={{ paddingLeft: left }}>
        <AxisNote>Length of passage, in characters. Height is the number of passages.</AxisNote>
      </div>
      <Tip tip={tip.tip} boxRef={tip.boxRef} />
      <HiddenTable
        caption="Passages by length"
        columns={["Length in characters", "Passages"]}
        rows={buckets.map((bucket) => [`${bucket.from} to ${bucket.to}`, bucket.count])}
      />
    </div>
  );
}
