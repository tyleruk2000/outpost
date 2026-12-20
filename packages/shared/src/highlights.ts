/**
 * Highlights: a passage marked in a library document (a PDF, an EPUB or a Markdown
 * document), with an optional line about it. Kept in Outpost's database only; the
 * document's file is never written to.
 *
 * A passage is found again by its words and a few words either side (`exact`,
 * `prefix`, `suffix`), within a page of a PDF or a chapter of an EPUB.
 */

export interface HighlightDto {
  id: string;
  documentId: string;
  /** Page of a PDF, 1-based; null for other documents. */
  page: number | null;
  /** Chapter of an EPUB, 1-based as in its address; null for other documents. */
  chapter: number | null;
  exact: string;
  prefix: string;
  suffix: string;
  /** The line written about it; empty when none was. */
  note: string;
  /** In-app address that opens the document at the passage and marks it. */
  url: string;
  createdAt: number;
  updatedAt: number;
}

/** A highlight with the title of its document, for the list across every document. */
export interface HighlightListItem extends HighlightDto {
  documentTitle: string;
}

export interface HighlightsResponse {
  highlights: HighlightDto[];
}

export interface HighlightSearchResponse {
  highlights: HighlightListItem[];
  /** Passages marked on pages of reference archives that match the same words. */
  reference: ReferenceHighlightDto[];
}

/**
 * A passage marked on a page of a reference archive (Wikipedia and the like). It is kept
 * under the archive's name without its date, so it stays when the archive is updated or
 * taken away, and is found again on the page by its words.
 */
export interface ReferenceHighlightDto {
  id: string;
  /** The archive's name without its date, as learning progress has it. */
  archive: string;
  /** The archive's title now, or as it was when the passage was marked if it is not installed. */
  archiveTitle: string;
  /** The installed collection that is this archive now; null when it is not installed. */
  collectionId: string | null;
  /** The page's address inside the archive. */
  path: string;
  /** The page's title when the passage was marked. */
  title: string;
  exact: string;
  prefix: string;
  suffix: string;
  note: string;
  /** An in-app address that stays good whichever copy of the archive is installed. */
  url: string;
  /** The reader's address of the page with the passage marked; null when the archive is not installed. */
  readerUrl: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ReferenceHighlightsResponse {
  highlights: ReferenceHighlightDto[];
}

export interface CreateReferenceHighlightBody {
  collectionId: string;
  path: string;
  title?: string;
  exact: string;
  prefix?: string;
  suffix?: string;
  note?: string;
}

/** `GET /api/highlights/:id`: one highlight, whichever kind it is. */
export type HighlightLookupResponse =
  | { kind: "document"; highlight: HighlightDto }
  | { kind: "reference"; highlight: ReferenceHighlightDto };

/** `POST /api/reference-highlights/to-notes`: the highlights of one archive, or of one page of it. */
export interface ReferenceHighlightsToNotesBody {
  collectionId: string;
  path?: string;
}

/** The most highlights one page of an archive may carry (what the page is asked to mark at once). */
export const MAX_REFERENCE_HIGHLIGHTS_PER_PAGE = 500;

/** The address of a highlight on an archive's page that does not depend on which copy is installed. */
export const referenceHighlightUrl = (id: string): string => `/library/highlights/${encodeURIComponent(id)}`;

/** The reader's address of a page of an archive, with a passage marked. */
export function referenceReaderUrl(collectionId: string, path: string, highlightId?: string): string {
  const page = path.split("/").map(encodeURIComponent).join("/");
  return `/library/read/${encodeURIComponent(collectionId)}/${page}${highlightId ? `?highlight=${encodeURIComponent(highlightId)}` : ""}`;
}

export interface CreateHighlightBody {
  page?: number | null;
  chapter?: number | null;
  exact: string;
  prefix?: string;
  suffix?: string;
  note?: string;
}

export interface UpdateHighlightBody {
  note: string;
  /** The highlight's `updatedAt` as it was read. A newer stored highlight refuses it with 409. */
  baseUpdatedAt?: number;
}

/** `POST /api/documents/:id/highlights/to-notes`: every highlight of the document, or these. */
export interface HighlightsToNotesBody {
  highlightIds?: string[];
}

export interface HighlightsToNotesResponse {
  note: { id: string; title: string };
}

/** The most words a highlight may mark, and the longest margin note. */
export const MAX_HIGHLIGHT_CHARS = 4000;
export const MAX_HIGHLIGHT_NOTE_CHARS = 2000;
/** How many characters either side are kept to find the passage again. */
export const HIGHLIGHT_CONTEXT_CHARS = 48;

/** The address of a highlight: the document at its page or chapter, with the passage marked. */
export function highlightUrl(highlight: Pick<HighlightDto, "id" | "documentId" | "page" | "chapter">): string {
  const params: string[] = [];
  if (highlight.chapter !== null) params.push(`chapter=${highlight.chapter}`);
  if (highlight.page !== null && highlight.page > 1) params.push(`page=${highlight.page}`);
  params.push(`highlight=${encodeURIComponent(highlight.id)}`);
  return `/library/documents/${encodeURIComponent(highlight.documentId)}?${params.join("&")}`;
}
