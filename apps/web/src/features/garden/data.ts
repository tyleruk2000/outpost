/**
 * Garden: the requests its screen makes. Every key starts with "garden", so all of them
 * are read again when the server says the garden changed (lib/events.tsx).
 */
import type { GardenResponse, GardenSettings, GardenSowing, GardenSowingInput } from "@outpost/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { forHousehold, HOLD, householdMoved, namedFor, useHeldQuery } from "@/features/households/household-moved";
import { api, errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";

export const gardenKeys = { all: ["garden"] as const };

// Held as it was opened while a garden form has changes not saved (households/household-moved.tsx).
export const useGarden = () =>
  useHeldQuery(HOLD.garden, useQuery({ queryKey: gardenKeys.all, queryFn: () => api.get<GardenResponse>("/api/garden") }));

/** Every change names the household the screen was read for (`GardenResponse.householdId`; a dialog keeps the one it opened with). */
export function useSaveLastFrost(householdId: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    // The date the screen showed goes with it: one changed on another device since is refused, not saved over.
    mutationFn: ({ lastFrost, baseUpdatedAt }: { lastFrost: string | null; baseUpdatedAt: number | null }) =>
      api
        .put<{ settings: GardenSettings }>("/api/garden/settings", namedFor({ lastFrost, baseUpdatedAt }, householdId))
        .then((data) => data.settings),
    onSuccess: () => client.invalidateQueries({ queryKey: gardenKeys.all }),
    // A refusal for another household is said on the form, with what was typed.
    onError: (error) => (householdMoved(error) ? undefined : notify.error(errorMessage(error))),
  });
}

export function useSaveSowing(householdId: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string | null; input: GardenSowingInput }) =>
      id
        ? api.put<{ sowing: GardenSowing }>(`/api/garden/sowings/${id}`, namedFor(input, householdId)).then((data) => data.sowing)
        : api.post<{ sowing: GardenSowing }>("/api/garden/sowings", namedFor(input, householdId)).then((data) => data.sowing),
    onSuccess: () => client.invalidateQueries({ queryKey: gardenKeys.all }),
  });
}

export function useRemoveSowing(householdId: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(forHousehold(`/api/garden/sowings/${id}`, householdId)),
    onSuccess: () => client.invalidateQueries({ queryKey: gardenKeys.all }),
    onError: (error) => notify.error(errorMessage(error)),
  });
}
