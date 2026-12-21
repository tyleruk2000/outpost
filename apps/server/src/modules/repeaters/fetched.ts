/**
 * Lists Outpost fetches itself: the declared sources, and a fetched file held, unsaved,
 * until the person has seen what it would bring in and decided.
 *
 * Nothing is fetched except when a person presses the button, and nothing fetched is
 * written anywhere until they agree (`sources.ts`, `fetch.ts` and docs/sources.md).
 */
import { createHash } from "node:crypto";
import type {
  RepeaterFetchedFile,
  RepeaterFetchResponse,
  RepeaterImportPreview,
  RepeaterImportResult,
  RepeaterListDto,
  RepeaterListFetch,
  RepeaterSourcesResponse,
} from "@outpost/shared";
import { AppError, notFound } from "../../core/errors.ts";
import { newId } from "../../core/ids.ts";
import type { RepeaterFetchClient } from "./fetch.ts";
import type { ImportOptions, RepeaterUpload } from "./service.ts";
import type { LoadedRepeaterSources, RepeaterSource } from "./sources.ts";

/** How long a fetched file waits, unsaved, for the person to decide; and how many wait at once. */
const FETCHED_KEPT_MS = 30 * 60_000;
const FETCHED_HELD = 3;

/** What the fetched lists need of the rest of the service. */
export interface RepeaterFetchedNeeds {
  sources: LoadedRepeaterSources;
  fetcher: RepeaterFetchClient;
  /** The lists held, as the overview gives them. */
  lists(): RepeaterListDto[];
  preview(upload: RepeaterUpload, options: ImportOptions): Promise<RepeaterImportPreview>;
  /** Brings a file in, recording that Outpost fetched it and where from. */
  bringIn(upload: RepeaterUpload, options: ImportOptions, provenance: { fetched?: RepeaterListFetch }): Promise<RepeaterImportResult>;
}

export function createRepeaterFetched(given: RepeaterFetchedNeeds) {
  interface FetchedFile {
    sourceId: string;
    text: string;
    url: string;
    fetchedAt: number;
    dataDate: number;
    sizeBytes: number;
    fileName: string;
    until: number;
  }
  /** Held in memory only: a file nobody has agreed to keep is not written anywhere. */
  const fetchedFiles = new Map<string, FetchedFile>();

  function fetchedFile(token: string): FetchedFile {
    const file = fetchedFiles.get(token);
    if (!file || file.until < Date.now()) {
      fetchedFiles.delete(token);
      throw new AppError("not_found", "That fetched list is no longer waiting: it is kept for half an hour. Press “Get the list” again.");
    }
    return file;
  }

  const uploadOf = (file: FetchedFile): RepeaterUpload => ({ text: file.text, fileName: file.fileName, sizeBytes: file.sizeBytes });

  const describeFetched = (token: string, file: FetchedFile, listId: string | null): RepeaterFetchedFile => ({
    token,
    sourceId: file.sourceId,
    url: file.url,
    fetchedAt: file.fetchedAt,
    dataDate: file.dataDate,
    sizeBytes: file.sizeBytes,
    fileName: file.fileName,
    listId,
    keptForMs: FETCHED_KEPT_MS,
  });

  function sourceOf(id: string): RepeaterSource {
    const source = given.sources.sources.find((item) => item.id === id);
    if (!source) throw notFound("That source of repeater lists");
    return source;
  }

  /** The list Outpost holds from a source: the one most lately brought up to date, if there are several. */
  const heldFrom = (sourceId: string, lists: RepeaterListDto[]) =>
    lists.filter((list) => list.fetched?.sourceId === sourceId).sort((a, b) => b.updatedAt - a.updatedAt)[0];

  function sources(): RepeaterSourcesResponse {
    const lists = given.lists();
    return {
      regions: given.sources.regions,
      problems: given.sources.problems,
      sources: given.sources.sources.map(({ allowHost: _allowHost, ...source }) => {
        const held = heldFrom(source.id, lists);
        return {
          ...source,
          held: held?.fetched
            ? { listId: held.id, name: held.name, dataDate: held.dataDate, fetchedAt: held.fetched.fetchedAt, count: held.count }
            : null,
        };
      }),
    };
  }

  async function fetchSource(sourceId: string, signal?: AbortSignal): Promise<RepeaterFetchResponse> {
    const source = sourceOf(sourceId);
    const got = await given.fetcher.get(source, { signal });
    const now = Date.now();
    for (const [token, file] of fetchedFiles) if (file.sourceId === sourceId || file.until < now) fetchedFiles.delete(token);
    while (fetchedFiles.size >= FETCHED_HELD) fetchedFiles.delete(fetchedFiles.keys().next().value!);
    // Not guessable from outside, and not a secret either: it names a file every screen of this server may read.
    const token = createHash("sha256").update(`${newId()}|${now}|${got.sizeBytes}`).digest("hex").slice(0, 32);
    const file: FetchedFile = {
      sourceId,
      text: got.text,
      url: got.url,
      fetchedAt: now,
      // The publisher's own date for the file where it gives one; otherwise the file was made when it was asked for.
      dataDate: got.lastModified ?? now,
      sizeBytes: got.sizeBytes,
      fileName: got.fileName,
      until: now + FETCHED_KEPT_MS,
    };
    fetchedFiles.set(token, file);
    const listId = heldFrom(sourceId, given.lists())?.id ?? null;
    let preview: RepeaterImportPreview;
    try {
      preview = await given.preview(uploadOf(file), { listId: listId ?? undefined, dataDate: file.dataDate });
    } catch (error) {
      fetchedFiles.delete(token);
      if (error instanceof AppError) {
        throw new AppError(
          "upstream",
          `${source.fetch?.host ?? "The source"} sent a file, but it is not the list Outpost expected: ${error.message} Nothing was kept.`,
        );
      }
      throw error;
    }
    return { fetched: describeFetched(token, file, listId), preview };
  }

  function previewFetched(token: string, options: ImportOptions): Promise<RepeaterImportPreview> {
    const file = fetchedFile(token);
    return given.preview(uploadOf(file), { ...options, dataDate: options.dataDate ?? file.dataDate });
  }

  async function importFetched(token: string, options: ImportOptions): Promise<RepeaterImportResult> {
    const file = fetchedFile(token);
    const source = sourceOf(file.sourceId);
    const result = await given.bringIn(
      uploadOf(file),
      {
        ...options,
        name: options.name?.trim() || source.name,
        source: options.source?.trim() || source.publisher,
        sourceUrl: source.pageUrl,
        dataDate: options.dataDate ?? file.dataDate,
      },
      {
        fetched: {
          sourceId: source.id,
          url: file.url,
          fetchedAt: file.fetchedAt,
          sizeBytes: file.sizeBytes,
          publisher: source.publisher,
          termsUrl: source.termsUrl,
          termsNote: source.termsNote,
          termsRead: source.termsRead,
          attribution: source.attribution,
        },
      },
    );
    fetchedFiles.delete(token);
    return result;
  }

  function discardFetched(token: string): void {
    fetchedFiles.delete(token);
  }

  return { sources, fetchSource, previewFetched, importFetched, discardFetched };
}
