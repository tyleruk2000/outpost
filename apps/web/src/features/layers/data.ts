/** Data hooks for the reference layers. Every key starts with "layers" so live events refresh them. */
import type {
  Bbox,
  DownloadDto,
  LayerSearchResponse,
  NearestResponse,
  PopulationGridResponse,
  ReferenceCatalogueResponse,
  ReferenceEstimate,
  ReferenceEstimateRequest,
  ReferenceFeatureDetail,
  ReferenceFilter,
  ReferenceLayersResponse,
  ReferenceOverlayResponse,
  ReferencePackDto,
  ReferenceRegionsResponse,
  ReferenceRemoveLayerResponse,
  ReferenceStartRequest,
} from "@outpost/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";

export const layersKeys = {
  all: ["layers"] as const,
  catalogue: ["layers", "catalogue"] as const,
  summary: ["layers", "summary"] as const,
  packs: ["layers", "packs"] as const,
  overlay: (query: string) => ["layers", "overlay", query] as const,
  population: (query: string) => ["layers", "population", query] as const,
  feature: (id: number) => ["layers", "feature", id] as const,
  search: (query: string) => ["layers", "search", query] as const,
  nearest: (query: string) => ["layers", "nearest", query] as const,
  regions: (query: string) => ["layers", "regions", query] as const,
};

const filterParams = (filter: ReferenceFilter) => {
  const params = new URLSearchParams();
  params.set("layers", filter.layers.join(","));
  if (filter.countries?.length) params.set("countries", filter.countries.join(","));
  if (filter.providers?.length) params.set("providers", filter.providers.join(","));
  if (filter.kinds?.length) params.set("kinds", filter.kinds.join(","));
  return params;
};

export const useCatalogue = (enabled = true) =>
  useQuery({
    queryKey: layersKeys.catalogue,
    queryFn: () => api.get<ReferenceCatalogueResponse>("/api/reference/catalogue"),
    staleTime: Number.POSITIVE_INFINITY,
    enabled,
  });

export const useLayersSummary = (enabled = true) =>
  useQuery({ queryKey: layersKeys.summary, queryFn: () => api.get<ReferenceLayersResponse>("/api/reference/layers"), enabled });

export const usePacks = (enabled = true) =>
  useQuery({
    queryKey: layersKeys.packs,
    queryFn: () => api.get<{ packs: ReferencePackDto[] }>("/api/reference/packs"),
    select: (data) => data.packs,
    enabled,
  });

/** What is in a view. `box` is the view rounded outwards (see repeaters' `overlayBox`), so a small nudge asks nothing new. */
export const useOverlay = (box: string | null, zoom: number, filter: ReferenceFilter) => {
  const params = filterParams(filter);
  if (box) params.set("bbox", box);
  params.set("zoom", String(Math.round(zoom)));
  const query = params.toString();
  return useQuery({
    queryKey: layersKeys.overlay(query),
    queryFn: () => api.get<ReferenceOverlayResponse>(`/api/reference/features?${query}`),
    enabled: Boolean(box) && filter.layers.length > 0,
    placeholderData: keepPreviousData,
  });
};

export const usePopulationGrid = (box: string | null, zoom: number, enabled: boolean) => {
  const query = box ? `bbox=${box}&zoom=${Math.round(zoom)}` : "";
  return useQuery({
    queryKey: layersKeys.population(query),
    queryFn: () => api.get<PopulationGridResponse>(`/api/reference/population/grid?${query}`),
    enabled: enabled && Boolean(box),
    placeholderData: keepPreviousData,
  });
};

export const useFeature = (id: number | null) =>
  useQuery({
    queryKey: layersKeys.feature(id ?? 0),
    queryFn: () => api.get<{ feature: ReferenceFeatureDetail }>(`/api/reference/features/${id}`).then((data) => data.feature),
    enabled: id !== null,
    retry: false,
  });

/** `near`: the nearest first, each with its distance and the town it is in or near. */
export const useLayerSearch = (text: string, filter: ReferenceFilter, near?: { lat: number; lon: number } | null) => {
  const params = filterParams(filter);
  params.set("q", text.trim());
  // Rounded, so that a map moved a little does not ask again.
  if (near) params.set("near", `${near.lat.toFixed(3)},${near.lon.toFixed(3)}`);
  const query = params.toString();
  return useQuery({
    queryKey: layersKeys.search(query),
    queryFn: () => api.get<LayerSearchResponse>(`/api/reference/search?${query}`),
    enabled: text.trim().length >= 2,
    placeholderData: keepPreviousData,
  });
};

/** The nearest held records of a layer to a point: Outpost's own answer from what is held; no source is asked. */
export const useNearest = (
  from: { lat: number; lon: number } | null,
  layer: string,
  kind: string | null,
  enabled = true,
  /** The nearest few of the layer whatever their kind, rather than the nearest of each kind. */
  anyKind = false,
) => {
  const params = new URLSearchParams();
  // Rounded to about ten metres, so that a nudge of the map asks nothing new.
  if (from) {
    params.set("lat", from.lat.toFixed(4));
    params.set("lon", from.lon.toFixed(4));
  }
  params.set("layer", layer);
  if (kind) params.set("kind", kind);
  params.set("limit", "5");
  if (anyKind) params.set("any", "1");
  const query = params.toString();
  return useQuery({
    queryKey: layersKeys.nearest(query),
    queryFn: () => api.get<NearestResponse>(`/api/reference/nearest?${query}`),
    enabled: enabled && from !== null,
    placeholderData: keepPreviousData,
  });
};

export async function featuresAt(lat: number, lon: number, filter: ReferenceFilter) {
  const params = filterParams(filter);
  params.set("lat", lat.toFixed(6));
  params.set("lon", lon.toFixed(6));
  return api.get<{ hits: LayerSearchResponse["hits"] }>(`/api/reference/at?${params}`);
}

/** Geofabrik's regions as kept on this device, those for `home` first. Asks nothing of Geofabrik. */
export const useRegions = (home: { lat: number; lon: number } | null, enabled = true) => {
  const query = home ? `lat=${home.lat.toFixed(3)}&lon=${home.lon.toFixed(3)}` : "";
  return useQuery({
    queryKey: layersKeys.regions(query),
    queryFn: () => api.get<ReferenceRegionsResponse>(`/api/reference/regions${query ? `?${query}` : ""}`),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
};

/** Reads Geofabrik's list of regions: one request to download.geofabrik.de, on a press. */
export function useReadRegions() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<ReferenceRegionsResponse>("/api/reference/regions", {}),
    onSuccess: () => client.invalidateQueries({ queryKey: ["layers", "regions"] }),
  });
}

export const useEstimate = () =>
  useMutation({ mutationFn: (request: ReferenceEstimateRequest) => api.post<ReferenceEstimate>("/api/reference/estimate", request) });

export function useStartDownloads() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: ReferenceStartRequest) => api.post<{ downloads: DownloadDto[] }>("/api/reference/downloads", request),
    onSuccess: () => client.invalidateQueries({ queryKey: ["downloads"] }),
    onError: (error) => notify.error(errorMessage(error)),
  });
}

export function useRemovePack() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, deleteFiles }: { id: string; deleteFiles: boolean }) =>
      api.delete<{ ok: true }>(`/api/reference/packs/${id}?deleteFiles=${deleteFiles ? "1" : "0"}`),
    onSuccess: () => client.invalidateQueries({ queryKey: layersKeys.all }),
    onError: (error) => notify.error(errorMessage(error)),
  });
}

/** One kind taken out of a set (food and supplies out of a country's set); its last kind removes the set. */
export function useRemovePackLayer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, layer }: { id: string; layer: string }) =>
      api.delete<ReferenceRemoveLayerResponse>(`/api/reference/packs/${encodeURIComponent(id)}/layers/${encodeURIComponent(layer)}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["maps"] });
      return client.invalidateQueries({ queryKey: layersKeys.all });
    },
  });
}

export type { Bbox };
