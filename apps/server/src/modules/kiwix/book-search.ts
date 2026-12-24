/**
 * Searching inside one archive through kiwix-serve: its full text (`search`) and its titles (`suggest`), as hits
 * with plain-text snippets, never HTML.
 */
import { XMLParser } from "fast-xml-parser";
import type { CollectionRow } from "../collections/service.ts";
import { decodeEntities } from "./library.ts";
import { zimOf } from "./state.ts";

/** kiwix-serve refused a search (an answer in the 400s): this archive cannot be searched that way. */
export class Refused extends Error {
  status: number;
  body: string;
  constructor(status: number, body: string) {
    super(`kiwix-serve answered ${status}`);
    this.status = status;
    this.body = body;
  }
}

export interface Hit {
  title: string;
  path: string;
  snippet: string;
  segments: Array<{ text: string; hit: boolean }>;
}

/** Turns kiwix-serve's `…words <b>match</b> words…` into plain segments, never HTML. */
export function snippetSegments(raw: string): Hit["segments"] {
  const segments: Hit["segments"] = [];
  let hit = false;
  for (const part of raw.split(/(<\/?b>)/i)) {
    if (/^<b>$/i.test(part)) hit = true;
    else if (/^<\/b>$/i.test(part)) hit = false;
    else {
      const text = decodeEntities(part.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ");
      if (text) segments.push({ text, hit });
    }
  }
  return segments;
}

/** Two answers of one archive as one: their articles taken in turn without repeats. */
export function mergeHits(lists: Hit[][], each: number): Hit[] {
  const seen = new Set<string>();
  const hits: Hit[] = [];
  for (let rank = 0; hits.length < each && lists.some((list) => rank < list.length); rank += 1) {
    for (const list of lists) {
      const hit = list[rank];
      if (hit && !seen.has(hit.path) && hits.length < each) {
        seen.add(hit.path);
        hits.push(hit);
      }
    }
  }
  return hits;
}

export const readerUrl = (collectionId: string, articlePath: string) =>
  `/library/read/${collectionId}/${articlePath.split("/").map(encodeURIComponent).join("/")}`;

export interface BookSearch {
  searchBook(
    row: CollectionRow,
    q: string,
    start: number,
    limit: number,
    signal?: AbortSignal,
    /** Throw when kiwix-serve refuses, so that the caller can say the archive was not searched. */
    strict?: boolean,
  ): Promise<{ total: number; hits: Hit[] }>;
  suggestBook(row: CollectionRow, term: string, count: number, signal?: AbortSignal): Promise<Hit[]>;
}

export function createBookSearch(upstream: (pathAndQuery: string, init?: RequestInit) => Promise<Response>): BookSearch {
  // Descriptions carry <b> around matched words; keep them raw so the matches survive.
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@",
    processEntities: true,
    htmlEntities: true,
    stopNodes: ["*.description"],
  });

  async function searchBook(
    row: CollectionRow,
    q: string,
    start: number,
    limit: number,
    signal?: AbortSignal,
    /** Throw when kiwix-serve refuses, so that the caller can say the archive was not searched. */
    strict = false,
  ): Promise<{ total: number; hits: Hit[] }> {
    const zim = zimOf(row)!;
    const query = new URLSearchParams({
      "books.id": zim.uuid,
      pattern: q,
      start: String(start),
      pageLength: String(Math.min(limit, 100)),
      format: "xml",
    });
    const response = await upstream(`search?${query}`, { signal: signal ?? AbortSignal.timeout(8000) });
    const body = await response.text();
    if (!response.ok) {
      if (strict && response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
        throw new Refused(response.status, body);
      }
      if (strict) throw new Error(`kiwix-serve answered ${response.status}`);
      return { total: 0, hits: [] };
    }
    const channel = parser.parse(body)?.rss?.channel;
    if (!channel) return { total: 0, hits: [] };
    const items = channel.item === undefined ? [] : Array.isArray(channel.item) ? channel.item : [channel.item];
    const prefix = `/content/${zim.bookName}/`;
    const hits: Hit[] = [];
    for (const item of items) {
      const link = decodeEntities(String(item.link ?? ""));
      const at = link.indexOf(prefix);
      if (at === -1) continue;
      const segments = snippetSegments(typeof item.description === "string" ? item.description : "");
      hits.push({
        title: decodeEntities(String(item.title ?? "")),
        path: link.slice(at + prefix.length),
        snippet: segments
          .map((segment) => segment.text)
          .join("")
          .trim(),
        segments,
      });
    }
    return { total: Number(channel["opensearch:totalResults"]) || hits.length, hits };
  }

  /** kiwix-serve's title search: the titles holding these words, best first. Fast: it reads no article. */
  async function suggestBook(row: CollectionRow, term: string, count: number, signal?: AbortSignal): Promise<Hit[]> {
    const query = new URLSearchParams({ content: zimOf(row)!.bookName, term, count: String(count) });
    const response = await upstream(`suggest?${query}`, { signal: signal ?? AbortSignal.timeout(4000) });
    if (!response.ok) {
      await response.body?.cancel();
      return [];
    }
    const raw = (await response.json().catch(() => [])) as Array<{ value?: string; kind?: string; path?: string }>;
    return raw
      .filter((item) => item.kind === "path" && item.path && item.value)
      .map((item) => {
        const title = decodeEntities(item.value!);
        return { title, path: decodeEntities(item.path!), snippet: "", segments: [] };
      });
  }

  return { searchBook, suggestBook };
}
