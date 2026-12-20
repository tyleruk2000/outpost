/**
 * The Map data screen's data: everything kept for the map in one answer, kept up to date by
 * the server's events, and the one press that adds a country's map data. Keys start with
 * "maps" so that `maps.changed` and `collections.changed` refresh them by themselves.
 */
import type {
  DownloadDto,
  MapDataAddRequest,
  MapDataAddResponse,
  MapDataCheckRequest,
  MapDataCheckResponse,
  MapDataResponse,
  MapDataUpdateRequest,
  MapDataUpdateResponse,
} from "@outpost/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { api } from "@/lib/api";
import { useServerEvent } from "@/lib/events";

export const mapDataKeys = { all: ["maps", "data"] as const };

/** Everything kept for the map. Refreshed when a download or a task changes state, and when roads, places or storage change. */
export function useMapData() {
  const client = useQueryClient();
  const states = useRef(new Map<string, string>());
  const refresh = () => void client.invalidateQueries({ queryKey: mapDataKeys.all });
  // Progress arrives twice a second; the list is asked again only when something starts, stops or finishes.
  const onState = ({ id, data }: { id?: string; data?: unknown }) => {
    const state = (data as { state?: string } | undefined)?.state;
    if (!id || !state || states.current.get(id) === state) return;
    const known = states.current.has(id);
    states.current.set(id, state);
    if (known) refresh();
  };
  useServerEvent("download.updated", onState);
  useServerEvent("job.updated", onState);
  useServerEvent("download.removed", refresh);
  useServerEvent("roads.changed", refresh);
  useServerEvent("layers.changed", refresh);
  useServerEvent("storage.changed", refresh);
  return useQuery({ queryKey: mapDataKeys.all, queryFn: () => api.get<MapDataResponse>("/api/maps/data") });
}

export function useAddMapData() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: MapDataAddRequest) => api.post<MapDataAddResponse>("/api/maps/data/add", request),
    onSuccess: () => {
      for (const key of [["maps"], ["downloads"], ["jobs"], ["roads"], ["layers"], ["settings"]])
        void client.invalidateQueries({ queryKey: key });
    },
  });
}

/** A held map at another detail: a new download that takes the place of the one held once it is in and read. */
export function useChangeDetail() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ collectionId, maxZoom }: { collectionId: string; maxZoom: number }) =>
      api.post<{ download: DownloadDto }>(`/api/maps/regions/${encodeURIComponent(collectionId)}/detail`, { maxZoom }),
    onSuccess: () => {
      for (const key of [["maps"], ["downloads"]]) void client.invalidateQueries({ queryKey: key });
    },
  });
}

/** Hills and heights for a held map's area, where none are held. */
export function useAddTerrain() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (collectionId: string) =>
      api.post<{ download: DownloadDto }>(`/api/maps/regions/${encodeURIComponent(collectionId)}/terrain`, {}),
    onSuccess: () => {
      for (const key of [["maps"], ["downloads"]]) void client.invalidateQueries({ queryKey: key });
    },
  });
}

/** A damaged kept source file, repaired on a press: only the damaged stretch is fetched again. */
export function useRepairSourceFile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (collectionId: string) => api.post<{ taskId: string }>("/api/maps/data/repair", { collectionId }),
    onSuccess: () => {
      for (const key of [["maps"], ["jobs"]]) void client.invalidateQueries({ queryKey: key });
    },
  });
}

/**
 * A walking and cycling build's task, from its row on Offline maps: cancel one under way or waiting,
 * try one that failed again, or dismiss it (it stays under Downloads and tasks).
 */
export function useStreetsBuildAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, action }: { jobId: string; action: "cancel" | "resume" | "dismiss" }) =>
      action === "dismiss"
        ? api.post(`/api/streets/builds/${encodeURIComponent(jobId)}/dismiss`)
        : api.post(`/api/jobs/${encodeURIComponent(jobId)}/${action}`),
    onSuccess: () => {
      for (const key of [["maps"], ["jobs"], ["streets"]]) void client.invalidateQueries({ queryKey: key });
    },
  });
}

/** Asks the source, on a press, how large and how new its newest copy is. Nothing is downloaded. */
export function useCheckUpdate() {
  return useMutation({
    mutationFn: (collectionId: string) =>
      api.post<MapDataCheckResponse>("/api/maps/data/check", { collectionId } satisfies MapDataCheckRequest),
  });
}

/** Downloads the same area or list again; the one kept stays until the new one is in place and checked. */
export function useUpdateMapData() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (collectionId: string) =>
      api.post<MapDataUpdateResponse>("/api/maps/data/update", { collectionId } satisfies MapDataUpdateRequest),
    onSuccess: () => {
      for (const key of [["maps"], ["downloads"], ["jobs"]]) void client.invalidateQueries({ queryKey: key });
    },
  });
}
