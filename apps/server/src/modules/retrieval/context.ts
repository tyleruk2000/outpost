/**
 * Laying passages out as numbered sources for a model, telling which passages must be quoted
 * rather than paraphrased, and checking which sources an answer cited. No language model is
 * needed for any of it.
 */
import type { AssembledContext, Citation, ContextAssembler, RetrievedPassage } from "./types.ts";

/** Collections and tags whose content must be quoted rather than paraphrased. */
const safetyTerms =
  /\b(medic|first aid|health|drug|dose|dosage|wound|poison|canning|preserv|food safety|ferment|foraging|mushroom|water treatment|purif)/i;

export function isSafetyCritical(passage: Pick<RetrievedPassage, "title" | "collection">): boolean {
  return safetyTerms.test(`${passage.title} ${passage.collection ?? ""}`);
}

/**
 * Lays passages out as numbered sources. Passages from the same source are kept
 * together and in reading order so that the context reads coherently.
 */
export const contextAssembler: ContextAssembler = {
  assemble(query, passages, options = {}) {
    const maxChars = options.maxChars ?? 6000;
    const maxPassages = options.maxPassages ?? 12;
    const chosen: RetrievedPassage[] = [];
    let used = 0;
    for (const passage of passages) {
      if (chosen.length >= maxPassages) break;
      if (used + passage.text.length > maxChars && chosen.length > 0) continue;
      chosen.push(passage);
      used += passage.text.length;
    }

    const firstSeen = new Map<string, number>();
    chosen.forEach((passage, index) => {
      const key = `${passage.kind}:${passage.entityId}`;
      if (!firstSeen.has(key)) firstSeen.set(key, index);
    });
    const ordered = [...chosen].sort((a, b) => {
      const groupA = firstSeen.get(`${a.kind}:${a.entityId}`)!;
      const groupB = firstSeen.get(`${b.kind}:${b.entityId}`)!;
      return groupA - groupB || (a.charStart ?? 0) - (b.charStart ?? 0);
    });

    const citations: Citation[] = ordered.map((passage, index) => ({
      marker: index + 1,
      chunkId: passage.chunkId,
      kind: passage.kind,
      entityId: passage.entityId,
      title: passage.title,
      collection: passage.collection,
      url: passage.url,
      page: passage.page,
      heading: passage.heading,
      quote: passage.text,
      contentHash: passage.contentHash,
    }));

    const text = citations
      .map((citation) => {
        const where = [citation.title, citation.heading, citation.page ? `page ${citation.page}` : null].filter(Boolean).join(", ");
        return `[${citation.marker}] ${where}\n${citation.quote}`;
      })
      .join("\n\n");

    return {
      query,
      text,
      citations,
      omitted: passages.length - chosen.length,
      safetyCritical: ordered.some(isSafetyCritical),
    } satisfies AssembledContext;
  },
};

/**
 * The numbers inside one pair of square brackets, when the brackets hold nothing but
 * numbers: "[2]", and "[1, 3]" as some models write it. "[see 2]" and "[1994 edition]"
 * are prose, not markers.
 */
export const CITATION_MARKER = /\[(\d{1,3}(?:\s*[,;]\s*\d{1,3})*)\]/g;

/** Finds which citation markers an answer used, and which of them are not real sources. */
export function checkCitations(answer: string, citations: Citation[]): { used: number[]; unsupported: number[] } {
  const known = new Set(citations.map((citation) => citation.marker));
  const used = new Set<number>();
  for (const match of answer.matchAll(CITATION_MARKER)) {
    for (const number of match[1]!.split(/[,;]/)) used.add(Number(number));
  }
  const all = [...used].sort((a, b) => a - b);
  return { used: all.filter((marker) => known.has(marker)), unsupported: all.filter((marker) => !known.has(marker)) };
}
