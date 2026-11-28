/** What the Weather and hazards screen asks the server for, and the changes it sends. */
import type {
  MetOfficeRegionId,
  PressureReading,
  PressureUnit,
  ReadingImportResult,
  ReadingsClearResult,
  ReadingsRange,
  ReadingsResponse,
  StationReadings,
  UpdateResponse,
  WeatherKind,
  WeatherPlace,
  WeatherPlacesImportResult,
  WeatherResponse,
  WindPoint,
} from "@outpost/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";

export const weatherKeys = {
  all: ["weather"] as const,
  cache: ["weather", "cache"] as const,
  readings: ["weather", "readings"] as const,
};

export const useWeather = () => useQuery({ queryKey: weatherKeys.cache, queryFn: () => api.get<WeatherResponse>("/api/weather") });
export const useReadings = () =>
  useQuery({
    queryKey: weatherKeys.readings,
    queryFn: () => api.get<ReadingsResponse>("/api/weather/readings").then((data) => data.readings),
  });

const refresh = (client: QueryClient) => void client.invalidateQueries({ queryKey: weatherKeys.all });

function useChange<T, R>(run: (input: T) => Promise<R>, options: { quiet?: boolean } = {}) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => refresh(client),
    onError: options.quiet ? undefined : (error) => notify.error(errorMessage(error)),
  });
}

export const useAddPlace = () =>
  useChange(
    (input: { markerId?: string; name?: string; lat?: number; lon?: number; region?: MetOfficeRegionId | null }) =>
      api.post<{ place: WeatherPlace }>("/api/weather/places", input).then((data) => data.place),
    { quiet: true },
  );
/** A file of places (from an export, or any GeoJSON of named points) added to the list. */
export const useImportPlaces = () =>
  useChange((text: string) => api.post<WeatherPlacesImportResult>("/api/weather/places/import", { text }), { quiet: true });
export const useUpdatePlace = () =>
  useChange(({ id, ...patch }: { id: string; name?: string; region?: MetOfficeRegionId | null }) =>
    api.patch<{ place: WeatherPlace }>(`/api/weather/places/${encodeURIComponent(id)}`, patch),
  );
export const useRemovePlace = () => useChange((id: string) => api.delete(`/api/weather/places/${encodeURIComponent(id)}`));
export const useRemoveCopy = () => useChange((id: string) => api.delete(`/api/weather/kept/${encodeURIComponent(id)}`));
export const useSetUpdateOnOpen = () => useChange((updateOnOpen: boolean) => api.put("/api/weather/options", { updateOnOpen }));
/** How far round a place river and sea levels are asked for: kept on the server, for every device. Fetches nothing. */
export const useSetRiversKm = () => useChange((riversKm: number) => api.put("/api/weather/options", { riversKm }));
/** The country national warnings are fetched for instead of Home's ("" goes by Home). Fetches nothing. */
export const useSetAlertCountry = () => useChange((alertCountry: string) => api.put("/api/weather/options", { alertCountry }));
/** The prefecture the current household is in, for JMA's offices; "" forgets it. */
export const useSetJmaPrefecture = () => useChange((jmaPrefecture: string) => api.put("/api/weather/options", { jmaPrefecture }));
/** A station's last few days of readings, on a press on its own view: it makes Outpost contact the Environment Agency. */
export const useStationReadings = () =>
  useChange(
    (input: { placeId: string; stationId: string }) =>
      api.post<{ readings: StationReadings }>("/api/weather/river-readings", input).then((data) => data.readings),
    { quiet: true },
  );

/** The press that fetches. The only call on this screen that makes Outpost contact anybody. */
export const useUpdate = () =>
  useChange((input: { kinds: WeatherKind[]; placeIds?: string[] }) => api.post<UpdateResponse>("/api/weather/update", input), {
    quiet: true,
  });

export const useAddReading = () =>
  useChange(
    (input: { takenAt: number; value: number; unit: PressureUnit; heightM: number; note: string; windFrom: WindPoint | null }) =>
      api.post<{ reading: PressureReading }>("/api/weather/readings", input).then((data) => data.reading),
    { quiet: true },
  );
export const useRemoveReading = () => useChange((id: string) => api.delete(`/api/weather/readings/${encodeURIComponent(id)}`));
/** Removes many readings at once; `expected` is the count the person was shown, so nothing else goes. */
export const useClearReadings = () =>
  useChange((input: { range: ReadingsRange; expected: number }) => api.post<ReadingsClearResult>("/api/weather/readings/clear", input), {
    quiet: true,
  });

/** The address of the CSV file of the readings in a range, for a link to save it. */
export function readingsExportUrl(range: ReadingsRange): string {
  const query =
    range.range === "before"
      ? new URLSearchParams({ before: String(range.before) })
      : range.range === "between"
        ? new URLSearchParams({ from: String(range.from), to: String(range.to) })
        : null;
  return `/api/weather/readings/export${query ? `?${query}` : ""}`;
}

/** A preview changes nothing, so only an import that adds refreshes the screen. */
export const useImportReadings = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { text: string; unit: PressureUnit; heightM: number; zone: string; apply: boolean }) =>
      api.post<ReadingImportResult>("/api/weather/readings/import", input),
    onSuccess: (_, input) => {
      if (input.apply) refresh(client);
    },
  });
};

/** The device's time zone, for times in a file that carry none. */
export const deviceZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
