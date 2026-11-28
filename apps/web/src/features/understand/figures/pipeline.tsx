import type { ExplainOverview, ExplainResponse } from "@outpost/shared";
import { useEffect, useState } from "react";
import { useWidth } from "@/lib/use-width";
import { formatNumber, plural } from "@/lib/utils";
import { COLOR } from "../charts/colors";
import { HiddenTable } from "../charts/figure";
import { fitLabel } from "../charts/measure";
import { TRACE_LIMIT } from "../data";
import { layoutPipeline, NODE_HEIGHT, type NodeId } from "../lib/pipeline";
import { formatMs } from "../lib/scale";

interface NodeText {
  title: string;
  lines: string[];
  href: string;
  color: string;
  outside?: boolean;
  timing?: number;
  /** What a screen reader hears for this stage. */
  spoken: string;
}

function nodeTexts(overview: ExplainOverview | undefined, trace: ExplainResponse | undefined): Record<NodeId, NodeText> {
  const documents = overview?.entities.document ?? 0;
  const pages = overview?.entities.note ?? 0;
  const demo = (trace?.semantic.source ?? overview?.vectors.source) === "demonstration";
  const cap = TRACE_LIMIT * 2;
  const found = (count: number) => (count >= cap ? `best ${count} kept` : `${formatNumber(count)} found`);
  const union = trace ? new Set([...trace.keyword.hits, ...trace.semantic.hits].map((hit) => hit.chunkId)).size : 0;

  return {
    library: {
      title: "Your library",
      lines: overview ? [plural(documents, "document"), plural(pages, "page")] : [],
      href: "#stage-cutting",
      color: COLOR.borderStrong,
      spoken: overview ? `${plural(documents, "document")} and ${plural(pages, "page")}` : "",
    },
    passages: {
      title: "Passages",
      lines: overview
        ? [
            documents + pages === 0 ? "none of yours yet" : `${formatNumber(overview.chunks)} in all`,
            `up to ${formatNumber(overview.settings.chunkSize)} chars`,
          ]
        : ["cut to size"],
      href: "#stage-cutting",
      color: COLOR.borderStrong,
      spoken: overview ? `${formatNumber(overview.chunks)} passages of about ${formatNumber(overview.settings.chunkSize)} characters` : "",
    },
    index: {
      title: "The index",
      lines: ["by word", demo ? "by vector (demo)" : "by vector"],
      href: "#stage-cutting",
      color: COLOR.borderStrong,
      spoken: "kept by word and by vector",
    },
    question: {
      title: "Your question",
      lines: trace ? [`“${trace.query}”`] : ["typed above"],
      href: "#question",
      color: COLOR.query,
      spoken: trace ? trace.query : "",
    },
    words: {
      title: "Words",
      lines: trace
        ? [plural(trace.parse.words.length, "word"), ...(trace.parse.excluded.length ? [`${trace.parse.excluded.length} left out`] : [])]
        : ["split up"],
      href: "#stage-words",
      color: COLOR.keyword,
      spoken: trace ? plural(trace.parse.words.length, "word") : "",
    },
    vector: {
      title: "Vector",
      lines: trace ? [`${formatNumber(trace.semantic.dimensions ?? 0)} numbers`, ...(demo ? ["word counts"] : [])] : ["turned to numbers"],
      href: "#stage-meaning",
      color: COLOR.meaning,
      spoken: trace ? `${formatNumber(trace.semantic.dimensions ?? 0)} numbers` : "",
    },
    keyword: {
      title: "Keyword search",
      lines: trace ? [found(trace.keyword.hits.length), ...(trace.parse.relaxed ? ["any word"] : [])] : ["matches words"],
      href: "#stage-words",
      color: COLOR.keyword,
      timing: trace?.timings.keywordMs,
      spoken: trace ? `${found(trace.keyword.hits.length)}, ${formatMs(trace.timings.keywordMs)}` : "",
    },
    meaning: {
      title: "Meaning search",
      lines: trace ? [`${formatNumber(trace.semantic.compared)} compared`, found(trace.semantic.hits.length)] : ["compares vectors"],
      href: "#stage-meaning",
      color: COLOR.meaning,
      timing: trace?.timings.semanticMs,
      spoken: trace
        ? `compared with ${formatNumber(trace.semantic.compared)} vectors, ${found(trace.semantic.hits.length)}, ${formatMs(trace.timings.semanticMs)}`
        : "",
    },
    fusion: {
      title: "Fusion",
      lines: trace ? [`${formatNumber(union)} candidates`, "one list"] : ["two lists, one"],
      href: "#stage-fusion",
      color: COLOR.fused,
      timing: trace?.timings.fusionMs,
      spoken: trace ? `${formatNumber(union)} candidates merged into one list, ${formatMs(trace.timings.fusionMs)}` : "",
    },
    context: {
      title: "Context",
      lines: trace
        ? [plural(trace.context.citations.length, "source"), `≈${formatNumber(trace.context.approxTokens)} tokens`]
        : ["numbered sources"],
      href: "#stage-context",
      color: COLOR.fused,
      timing: trace?.timings.contextMs,
      spoken: trace
        ? `${plural(trace.context.citations.length, "source")}, about ${formatNumber(trace.context.approxTokens)} tokens, ${formatMs(trace.timings.contextMs)}`
        : "",
    },
    model: {
      title: "Language model",
      lines: ["your own,", "not Outpost’s"],
      href: "#stage-model",
      color: COLOR.axis,
      outside: true,
      spoken: "a model you run yourself, when one is set up; not part of Outpost",
    },
    answer: {
      title: "Answer",
      lines: ["with citations", "[1] [2]"],
      href: "#stage-model",
      color: COLOR.axis,
      outside: true,
      spoken: "with citations; written by your model, not by Outpost",
    },
  };
}

const ORDER: NodeId[] = [
  "library",
  "passages",
  "index",
  "question",
  "words",
  "vector",
  "keyword",
  "meaning",
  "fusion",
  "context",
  "model",
  "answer",
];

/** How many times the normal size the text is (Settings → Appearance, or the browser's own size), and again when it changes. */
function useTextScale(): number {
  const read = () =>
    typeof document === "undefined" ? 1 : (Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16;
  const [scale, setScale] = useState(read);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read is the same sum each time
  useEffect(() => {
    const update = () => setScale(read());
    update();
    const watch = typeof MutationObserver === "undefined" ? null : new MutationObserver(update);
    watch?.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
    return () => watch?.disconnect();
  }, []);
  return scale;
}

/**
 * The narrowest the drawing is laid out for, in the units of normal-sized text: narrower, the labels would be cut to a
 * letter or two. A phone at 200% text (240 px of column) draws it at this width, at the normal size.
 */
const NARROWEST = 240;

/** The whole journey: what is prepared beforehand, and what happens to one question. */
export function PipelineDiagram({ overview, trace }: { overview: ExplainOverview | undefined; trace: ExplainResponse | undefined }) {
  const [ref, width] = useWidth(760);
  // Drawn at normal size and then enlarged as the text is, boxes and words together: words set in rem in boxes set in
  // pixels ran out of them and over each other at 150% and 200%. The drawing never grows past the column, so at large
  // text on a phone it is laid out as if for a narrower one, down to NARROWEST.
  const textScale = useTextScale();
  const layout = layoutPipeline(Math.min(width, Math.max(width / textScale, NARROWEST)));
  const scale = width / layout.width;
  // The type scale's micro size in the drawing's own units: the token divided by the text size, so that the drawing's
  // scaling alone enlarges it, as it does the boxes.
  const micro = { fontSize: `calc(var(--text-micro) / ${textScale})` };
  /** micro (12.5 px) at normal size, the size every label is measured at. */
  const MICRO_PX = 12.5;
  const texts = nodeTexts(overview, trace);

  return (
    // Clipped at its own edge: with the text at 200% a label drawn past the figure never makes the page scroll sideways.
    <div ref={ref} className="overflow-x-clip">
      <svg
        width={Math.round(layout.width * scale)}
        height={Math.round(layout.height * scale)}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        aria-label="The journey of a question, stage by stage. Each stage links to its section."
        className="block max-w-full overflow-visible"
      >
        <defs>
          <marker id="understand-arrow" viewBox="0 0 8 8" refX="1" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0.5 L7,4 L0,7.5 z" fill={COLOR.axis} />
          </marker>
        </defs>
        {layout.bands.map((band) => (
          <text key={band.id} x={band.x} y={band.y} className="fill-ink-muted" style={micro}>
            {band.id === "before"
              ? layout.width >= 420
                ? "Beforehand, once for each document and page"
                : "Beforehand, for each document"
              : "Then, for every question"}
          </text>
        ))}
        {layout.edges.map((edge) => (
          <path
            key={`${edge.from}-${edge.to}`}
            d={edge.path}
            fill="none"
            stroke={COLOR.axis}
            strokeWidth={1.25}
            strokeDasharray={edge.outside ? "4 4" : undefined}
            markerEnd="url(#understand-arrow)"
          />
        ))}
        {ORDER.map((id) => {
          const node = layout.nodes[id];
          const text = texts[id];
          const room = node.width - 14;
          return (
            <a key={id} href={text.href} aria-label={`${text.title}${text.spoken ? `: ${text.spoken}` : ""}`} className="understand-node">
              <rect
                x={node.x}
                y={node.y}
                width={node.width}
                height={NODE_HEIGHT}
                rx={5}
                fill={COLOR.page}
                stroke={text.color}
                strokeWidth={text.outside ? 1.25 : 1.75}
                strokeDasharray={text.outside ? "4 4" : undefined}
              />
              <text x={node.x + 8} y={node.y + 20} className="fill-ink font-semibold" style={micro}>
                {fitLabel(text.title, room, MICRO_PX, 600)}
              </text>
              {text.lines.slice(0, 2).map((line, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: at most two fixed lines
                <text key={index} x={node.x + 8} y={node.y + 37 + index * 15} className="tabular fill-ink-muted" style={micro}>
                  {fitLabel(line, room, MICRO_PX)}
                </text>
              ))}
              {text.timing !== undefined ? (
                <text x={node.x + 8} y={node.y + NODE_HEIGHT + 13} className="tabular fill-ink-muted" style={micro}>
                  {formatMs(text.timing)}
                </text>
              ) : null}
            </a>
          );
        })}
      </svg>
      <HiddenTable
        caption="The stages a question passes through"
        columns={["Stage", "What happened", "Time"]}
        rows={ORDER.map((id) => [
          texts[id].title,
          texts[id].spoken || texts[id].lines.join(", "),
          texts[id].timing === undefined ? null : formatMs(texts[id].timing!),
        ])}
      />
    </div>
  );
}
