/**
 * Searching passages rather than items (`SearchService.searchPassages`): those whose words match and those near in
 * meaning, fused passage by passage. What a language model is given.
 */
import { reciprocalRankFusion } from "./fusion.ts";
import { passageCount, prepared, RELAXED_COVERAGE } from "./keyword.ts";
import { groupExpression, type ParsedQuery, toFtsQuery } from "./query.ts";
import type { PassageHit, PassageSearchParams, PassageSearchResponse, SearchShared } from "./service.ts";

/**
 * A passage found by meaning alone is kept only when it is at least this similar to the
 * question. The model that comes with Outpost scores unrelated text at about 0.1 to 0.3
 * and a passage on the subject at 0.4 and more, with exceptions both ways; this cuts the
 * clearly unrelated and no more.
 */
export const SIMILARITY_FLOOR = 0.3;

/**
 * A passage found by meaning alone is also dropped when it is this much less similar to
 * the question than the nearest passage is: when one passage is clearly the one, the
 * also-rans are left out, and a small model reads less that is beside the point.
 */
export const SIMILARITY_WINDOW = 0.2;

export function createPassageSearch(
  shared: SearchShared,
  understand: (q: string) => { parsed: ParsedQuery },
): (params: PassageSearchParams) => Promise<PassageSearchResponse> {
  const { ctx, sources, ownedHere, unseen } = shared;
  const { sqlite } = ctx;

  /** The passages whose words match, best first, with the share of the question's words each holds. */
  function keywordPassages(
    params: PassageSearchParams,
    pool: number,
    /** With this many passages holding every word, no others are looked for. */
    enough: number,
  ): { rows: Array<{ chunkId: number; entityRowId: number; contentHash: string; coverage: number }>; relaxed: boolean } {
    const { parsed } = understand(params.q);
    const all = toFtsQuery(parsed, "all");
    if (!all) return { rows: [], relaxed: false };
    const kinds = params.kinds?.length ? params.kinds : undefined;
    // Another household's passages are not candidates at all: they would take the places of this one's.
    const hidden = unseen();
    const hiddenIds = JSON.stringify([...hidden]);
    const filters = [
      kinds ? `AND e.kind IN (${kinds.map(() => "?").join(",")})` : "",
      params.within ? "AND e.kind = ? AND e.entity_id = ?" : "",
      "AND c.id NOT IN (SELECT value FROM json_each(?))",
    ].join(" ");
    const bound = [...(kinds ?? []), ...(params.within ? [params.within.kind, params.within.entityId] : []), hiddenIds];
    const statement = sqlite.prepare(
      `SELECT c.id AS chunkId, c.entity_row_id AS entityRowId, c.content_hash AS contentHash
       FROM chunks_fts
       JOIN chunks c ON c.id = chunks_fts.rowid
       JOIN search_entities e ON e.id = c.entity_row_id
       WHERE chunks_fts MATCH ? AND c.text <> '' ${filters}
       ORDER BY bm25(chunks_fts, 8.0, 3.0, 1.0, 4.0)
       LIMIT ?`,
    );
    type Row = { chunkId: number; entityRowId: number; contentHash: string };
    const strict = (statement.all(all, ...bound, pool) as Row[]).map((row) => ({ ...row, coverage: 1 }));
    if (strict.length >= enough || parsed.required.length < 2) return { rows: strict, relaxed: false };

    // Too few passages hold every word. Passages holding any of them are candidates, and each is
    // weighed: which of the words does it hold, and how much do those words say?
    const taken = new Set(strict.map((row) => row.chunkId));
    const candidates = (statement.all(toFtsQuery(parsed, "any")!, ...bound, pool) as Row[]).filter((row) => !taken.has(row.chunkId));
    if (candidates.length === 0) return { rows: strict, relaxed: false };
    const total = passageCount(sqlite, hidden);
    const ids = candidates.map((row) => row.chunkId);
    const held = new Map<number, number>(ids.map((id) => [id, 0]));
    let whole = 0;
    parsed.required.forEach((_, index) => {
      const single = groupExpression(parsed, index, parsed.prefixLast && index === parsed.required.length - 1);
      const containing =
        (prepared(sqlite, "SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH ?").get(single) as { n: number }).n -
        (
          prepared(
            sqlite,
            "SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH ? AND rowid IN (SELECT value FROM json_each(?))",
          ).get(single, hiddenIds) as { n: number }
        ).n;
      // The index's own measure of how much a word says: a word in few passages says a lot. A word the
      // library does not hold at all counts as one found in a single passage: as much as a word can say,
      // though no passage can earn it. (Counted by the formula alone it would outweigh everything in a
      // library of a few pages, and a question with one unknown word in it would find nothing.)
      const weight = Math.max(0.05, Math.log((total - Math.max(containing, 1) + 0.5) / (Math.max(containing, 1) + 0.5)));
      whole += weight;
      if (containing === 0) return;
      const with_ = sqlite
        .prepare(`SELECT rowid AS id FROM chunks_fts WHERE chunks_fts MATCH ? AND rowid IN (${ids.map(() => "?").join(",")})`)
        .all(single, ...ids) as Array<{ id: number }>;
      for (const { id } of with_) held.set(id, (held.get(id) ?? 0) + weight);
    });
    const partial = candidates
      .map((row) => ({ ...row, coverage: whole > 0 ? (held.get(row.chunkId) ?? 0) / whole : 0 }))
      .filter((row) => row.coverage >= RELAXED_COVERAGE);
    // Those that hold every word first, in the index's order; then the others, in theirs.
    return { rows: [...strict, ...partial], relaxed: strict.length === 0 && partial.length > 0 };
  }

  async function searchPassages(params: PassageSearchParams): Promise<PassageSearchResponse> {
    const limit = Math.min(Math.max(params.limit ?? 8, 1), 100);
    const q = params.q.trim();
    const semantic = sources.find((source) => source.layer === "semantic" && source.searchPassages && source.isAvailable());
    let mode = params.mode ?? (semantic ? "hybrid" : "keyword");
    if (mode !== "keyword" && !semantic) mode = "keyword";
    if (!q) return { mode, relaxed: false, hits: [] };
    // More than is wanted is fetched from each side: fusion, the limit on passages from one item and
    // the removal of repeated text all take some away.
    const pool = Math.max(limit * 4, 24);

    // Passages holding every word are topped up, to `limit`, with ones that hold most of them.
    const keyword = mode === "semantic" ? { rows: [], relaxed: false } : keywordPassages({ ...params, q }, pool, limit);
    const byWords = new Set(keyword.rows.map((row) => row.chunkId));
    const strict = keyword.rows.filter((row) => row.coverage === 1);
    const partial = keyword.rows.filter((row) => row.coverage < 1);
    const nearest =
      mode === "keyword" || !semantic
        ? []
        : await semantic.searchPassages!({
            q,
            kinds: params.kinds,
            limit: pool,
            within: params.within,
            exclude: unseen(),
            signal: params.signal,
          });
    const closest = nearest[0]?.similarity ?? 0;
    // A passage found by meaning alone must be on the subject, and not far behind the nearest one.
    const near = nearest.filter(
      (hit) => byWords.has(hit.chunkId) || (hit.similarity >= SIMILARITY_FLOOR && hit.similarity >= closest - SIMILARITY_WINDOW),
    );

    const coverage = new Map(keyword.rows.map((row) => [row.chunkId, row.coverage]));
    const similarity = new Map(near.map((hit) => [hit.chunkId, hit.similarity]));
    // Fused passage by passage: those holding every word, and those near in meaning. A passage holding
    // only some of the words is weak evidence, so it does not count as found by words here; it stays in
    // only if meaning found it too, and such passages are otherwise used when there is nothing better.
    const useMeaning = mode !== "keyword" && Boolean(semantic);
    let fused = reciprocalRankFusion(
      [
        {
          weight: ctx.services.settings.get("search.hybrid.keywordWeight"),
          items: (useMeaning ? strict : keyword.rows).map((row) => row.chunkId),
        },
        { weight: useMeaning ? semantic!.weight() : 0, items: near.map((hit) => hit.chunkId) },
      ],
      (chunkId) => String(chunkId),
      ctx.services.settings.get("search.hybrid.rrfK"),
    );
    if (useMeaning && fused.length === 0 && partial.length > 0) {
      fused = reciprocalRankFusion(
        [
          { weight: 1, items: partial.map((row) => row.chunkId) },
          { weight: 0, items: [] },
        ],
        String,
      );
    }

    // Which item each passage belongs to, and the fingerprint of its text.
    const owner = new Map<number, { entityRowId: number; contentHash: string }>();
    const ids = fused.map((entry) => entry.item);
    if (ids.length > 0) {
      const rows = sqlite
        .prepare(
          `SELECT id AS chunkId, entity_row_id AS entityRowId, content_hash AS contentHash FROM chunks WHERE id IN (${ids.map(() => "?").join(",")})`,
        )
        .all(...ids) as Array<{ chunkId: number; entityRowId: number; contentHash: string }>;
      for (const row of rows) owner.set(row.chunkId, row);
    }

    const perItem = params.within || !params.perItem ? Number.POSITIVE_INFINITY : Math.max(1, params.perItem);
    const fromItem = new Map<number, number>();
    const seenText = new Set<string>();
    const top = fused[0]?.score ?? 1;
    const hits: PassageHit[] = [];
    for (const entry of fused) {
      if (hits.length >= limit) break;
      const row = owner.get(entry.item);
      if (!row || !ownedHere(row.entityRowId)) continue;
      // The same text twice (a file kept in two places) tells a model nothing the first copy did not.
      if (row.contentHash && seenText.has(row.contentHash)) continue;
      const taken = fromItem.get(row.entityRowId) ?? 0;
      if (taken >= perItem) continue;
      fromItem.set(row.entityRowId, taken + 1);
      if (row.contentHash) seenText.add(row.contentHash);
      const [keywordRank, semanticRank] = entry.ranks as [number | null, number | null];
      hits.push({
        chunkId: entry.item,
        keywordRank,
        semanticRank,
        similarity: similarity.get(entry.item) ?? null,
        coverage: coverage.get(entry.item) ?? null,
        score: top > 0 ? entry.score / top : 0,
      });
    }
    return { mode, relaxed: keyword.relaxed, hits };
  }

  return searchPassages;
}
