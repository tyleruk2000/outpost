/**
 * A search of reference collections run to its end: how long it may take, what ends it, and how the collections'
 * answers are put into one list. The reference collections' own module (kiwix) and the search service both use these,
 * which is why they are apart from the service: kiwix needs nothing else of it but types.
 */
import type { ReferenceOutcome, ReferencePart, ReferenceSearchParams, SearchResult, SearchSource } from "./service.ts";

/**
 * What ends a search of reference collections when its budget is spent. The seam a test
 * stands in for, to end it at a moment of its own choosing rather than by the machine's clock.
 */
export const referenceClock = { budget: (ms: number): AbortSignal => AbortSignal.timeout(ms) };

/** How long a search waits for reference collections altogether. Tests shorten these; nothing else changes them. */
export const referenceBudgets = {
  /** A search that answers in one part holds everything back while it waits, so it waits less. */
  onePartMs: 10_000,
  /** A search of reference collections on their own, which sends each collection's results as they come. */
  inPartsMs: 30_000,
};

/** Each collection ranks its own articles; take them in turn so one large collection does not crowd out the rest. */
export function inTurn(parts: ReferencePart[]): SearchResult[] {
  const results: SearchResult[] = [];
  const depth = Math.max(0, ...parts.map((part) => part.results.length));
  for (let rank = 0; rank < depth; rank += 1) {
    for (const part of parts) {
      const hit = part.results[rank];
      if (hit) results.push(hit);
    }
  }
  return results;
}

/** Names the collections missing from a search, as a sentence. Null when none is. */
export function missingMessage(missing: ReferenceOutcome["missing"]): string | null {
  if (missing.length === 0) return null;
  const names = (reason: "slow" | "failed") =>
    missing
      .filter((item) => item.reason === reason)
      .map((item) => `“${item.title}”`)
      .join(", ");
  const slow = names("slow");
  const failed = names("failed");
  return [
    slow ? `Not searched in time, so missing from these results: ${slow}.` : "",
    failed ? `Could not be searched, so missing from these results: ${failed}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Runs a search in parts to its end and gives the whole of it, in a settled order. */
export async function gatherParts(
  source: SearchSource,
  params: Omit<ReferenceSearchParams, "onPart" | "onStart">,
): Promise<{ results: SearchResult[]; outcome: ReferenceOutcome }> {
  const parts: ReferencePart[] = [];
  const outcome = await source.searchInParts!({
    ...params,
    onPart: (part) => {
      if (part.done === false) return;
      const at = parts.findIndex((other) => other.collectionId === part.collectionId);
      if (at === -1) parts.push(part);
      else parts[at] = part;
    },
  });
  // The order collections answered in is chance; their names are not.
  parts.sort((a, b) => a.title.localeCompare(b.title) || a.collectionId.localeCompare(b.collectionId));
  return { results: inTurn(parts), outcome };
}
