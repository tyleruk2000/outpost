/** Queries and changes for highlights. Keys start with "highlights", so `highlights.changed` refreshes them. */
import type {
  CreateHighlightBody,
  CreateReferenceHighlightBody,
  DocumentType,
  HighlightDto,
  HighlightsResponse,
  HighlightsToNotesBody,
  HighlightsToNotesResponse,
  ReferenceHighlightDto,
  ReferenceHighlightsResponse,
  ReferenceHighlightsToNotesBody,
  UpdateHighlightBody,
} from "@outpost/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";

export const highlightKeys = {
  all: ["highlights"] as const,
  document: (documentId: string) => ["highlights", "document", documentId] as const,
  /** An archive's highlights, or those of one page of it. */
  reference: (collectionId: string, path?: string) => ["highlights", "reference", collectionId, path ?? null] as const,
};

/** The documents a passage can be marked in. */
export const canHighlight = (type: DocumentType): boolean => type === "pdf" || type === "epub" || type === "markdown";

export function useHighlights(documentId: string, enabled = true) {
  return useQuery({
    queryKey: highlightKeys.document(documentId),
    queryFn: () => api.get<HighlightsResponse>(`/api/documents/${documentId}/highlights`),
    enabled,
  });
}

/** Changing a highlight's note and deleting it: the same for a document's and an archive page's. */
export function useHighlightEdits() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: highlightKeys.all });
  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string } & UpdateHighlightBody) =>
      api.patch<{ highlight: HighlightDto | ReferenceHighlightDto }>(`/api/highlights/${id}`, body),
    onSuccess: refresh,
    onError: (error) => notify.error(errorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete<{ ok: true }>(`/api/highlights/${id}`),
    onSuccess: refresh,
    onError: (error) => notify.error(errorMessage(error)),
  });
  return { update, remove };
}

/** The highlights of an archive that is installed, or of one page of it. */
export function useReferenceHighlights(collectionId: string, path?: string, enabled = true) {
  return useQuery({
    queryKey: highlightKeys.reference(collectionId, path),
    queryFn: () =>
      api.get<ReferenceHighlightsResponse>("/api/reference-highlights", path === undefined ? { collectionId } : { collectionId, path }),
    enabled,
  });
}

export function useReferenceHighlightChanges() {
  const client = useQueryClient();
  const create = useMutation({
    mutationFn: (body: CreateReferenceHighlightBody) => api.post<{ highlight: ReferenceHighlightDto }>("/api/reference-highlights", body),
    onSuccess: () => client.invalidateQueries({ queryKey: highlightKeys.all }),
    onError: (error) => notify.error(errorMessage(error)),
  });
  const toNotes = useMutation({
    mutationFn: (body: ReferenceHighlightsToNotesBody) => api.post<HighlightsToNotesResponse>("/api/reference-highlights/to-notes", body),
    onSuccess: () => client.invalidateQueries({ queryKey: ["notes"] }),
    onError: (error) => notify.error(errorMessage(error)),
  });
  return { create, toNotes };
}

export function useHighlightChanges(documentId: string) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: highlightKeys.all });
  const { update, remove } = useHighlightEdits();
  const create = useMutation({
    mutationFn: (body: CreateHighlightBody) => api.post<{ highlight: HighlightDto }>(`/api/documents/${documentId}/highlights`, body),
    onSuccess: refresh,
    onError: (error) => notify.error(errorMessage(error)),
  });
  const toNotes = useMutation({
    mutationFn: () =>
      api.post<HighlightsToNotesResponse>(`/api/documents/${documentId}/highlights/to-notes`, {} satisfies HighlightsToNotesBody),
    onSuccess: () => client.invalidateQueries({ queryKey: ["notes"] }),
    onError: (error) => notify.error(errorMessage(error)),
  });
  return { create, update, remove, toNotes };
}

/** Where a highlight is, in words: "Page 12", "Chapter 3". */
export function placeWords(highlight: Pick<HighlightDto, "page" | "chapter">): string | null {
  if (highlight.page !== null) return `Page ${highlight.page}`;
  if (highlight.chapter !== null) return `Chapter ${highlight.chapter}`;
  return null;
}
