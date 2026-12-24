/**
 * What the current household may not see in the index: another household's plans, supplies and medical sheets.
 */
import type { AppContext } from "../../core/context.ts";
import { belongsTo, householdsOf } from "./owners.ts";

/** Hidden passages, and how many of them hold each word as written. */
export interface Hidden {
  passages: ReadonlySet<number>;
  words: ReadonlyMap<string, number>;
}

export function createHiddenHere(ctx: AppContext): () => Hidden {
  const { sqlite } = ctx;

  /**
   * The passages the current household may not see (another household's plans, supplies and medical sheets), and how
   * many of them hold each word as written. Everything that tells what the library holds (how many passages hold a
   * word, the word list for "Did you mean", which items hold every word) leaves them out, or a search in one household
   * would say what another's sheets say. Read again whenever the database or the current household has changed: few
   * items are kept per household, so it is quick.
   */
  const privatePassages = sqlite.prepare(
    `SELECT c.id AS id, c.title AS title, c.heading AS heading, c.text AS text,
            json_extract(e.meta, '$.household') AS household, json_extract(e.meta, '$.households') AS households
     FROM search_entities e JOIN chunks c ON c.entity_row_id = e.id
     WHERE json_extract(e.meta, '$.household') IS NOT NULL OR json_extract(e.meta, '$.households') IS NOT NULL`,
  );
  const changesSoFar = sqlite.prepare("SELECT total_changes() AS n").pluck();
  let hiddenKept: { key: string; passages: ReadonlySet<number>; words: ReadonlyMap<string, number> } | null = null;
  function hiddenHere(): { passages: ReadonlySet<number>; words: ReadonlyMap<string, number> } {
    const household = ctx.services.households.currentId();
    const key = `${household} ${changesSoFar.get() as number}`;
    if (hiddenKept?.key === key) return hiddenKept;
    const passages = new Set<number>();
    const words = new Map<string, number>();
    for (const row of privatePassages.all() as Array<{
      id: number;
      title: string;
      heading: string;
      text: string;
      household: unknown;
      households: unknown;
    }>) {
      if (belongsTo({ kind: "", households: householdsOf(row.household, row.households) }, household)) continue;
      passages.add(row.id);
      // As the word list reads them (unicode61, diacritics removed): each word once per passage.
      const seen = new Set(
        `${row.title} ${row.heading} ${row.text}`
          .normalize("NFKD")
          .replace(/\p{M}/gu, "")
          .toLowerCase()
          .split(/[^\p{L}\p{N}]+/u)
          .filter(Boolean),
      );
      for (const word of seen) words.set(word, (words.get(word) ?? 0) + 1);
    }
    hiddenKept = { key, passages, words };
    return hiddenKept;
  }

  return hiddenHere;
}
