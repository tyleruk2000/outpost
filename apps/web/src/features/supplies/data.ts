/** What the Supplies screen asks the server for, and the changes it sends. */
import {
  type BarcodeLookup,
  type BoughtInput,
  type HouseholdInput,
  type ImportAction,
  type ImportPreview,
  type ImportResult,
  localDay,
  type ShoppingLine,
  type ShoppingList,
  type SuppliesResponse,
  type SupplyItem,
  type SupplyItemInput,
} from "@outpost/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { forHousehold, HOLD, namedFor, useHeldQuery } from "@/features/households/household-moved";
import { api, errorMessage } from "@/lib/api";
import { notify } from "@/lib/notify";

export const suppliesKeys = {
  all: ["supplies"] as const,
  stock: ["supplies", "stock"] as const,
  item: (id: string) => ["supplies", "item", id] as const,
  shopping: ["supplies", "shopping"] as const,
};

// Held as they were opened while a form on the Supplies screens has unsaved changes (households/household-moved.tsx).
export const useSupplies = () =>
  useHeldQuery(HOLD.supplies, useQuery({ queryKey: suppliesKeys.stock, queryFn: () => api.get<SuppliesResponse>("/api/supplies") }));

export const useSupplyItem = (id: string) =>
  useHeldQuery(
    HOLD.supplies,
    useQuery({
      queryKey: suppliesKeys.item(id),
      queryFn: () => api.get<{ item: SupplyItem }>(`/api/supplies/items/${encodeURIComponent(id)}`).then((data) => data.item),
    }),
    () => undefined,
  );

export const useShopping = () =>
  useHeldQuery(
    HOLD.supplies,
    useQuery({ queryKey: suppliesKeys.shopping, queryFn: () => api.get<ShoppingList>("/api/supplies/shopping") }),
  );

const refresh = (client: QueryClient) => void client.invalidateQueries({ queryKey: suppliesKeys.all });

function useChange<T, R>(run: (input: T) => Promise<R>, options: { quiet?: boolean } = {}) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => refresh(client),
    onError: options.quiet ? undefined : (error) => notify.error(errorMessage(error)),
  });
}

// Every change names the household its screen was read for (`householdId` from `useSupplies`, kept by a form
// from when it was opened): one made current since on another device refuses it and nothing is saved.

export const useAddItem = (householdId: string | undefined) =>
  useChange(
    (input: SupplyItemInput) =>
      api.post<{ item: SupplyItem }>("/api/supplies/items", namedFor(input, householdId)).then((data) => data.item),
    { quiet: true },
  );
export const useUpdateItem = (householdId: string | undefined) =>
  useChange(
    ({ id, input }: { id: string; input: Partial<SupplyItemInput> }) =>
      api
        .patch<{ item: SupplyItem }>(`/api/supplies/items/${encodeURIComponent(id)}`, namedFor(input, householdId))
        .then((data) => data.item),
    { quiet: true },
  );
export const useRemoveItem = (householdId: string | undefined) =>
  useChange((id: string) => api.delete(forHousehold(`/api/supplies/items/${encodeURIComponent(id)}`, householdId)));

/**
 * One press of plus or minus. The list shows the new number at once, before the server
 * answers, so that ten presses in a cupboard are ten steps and not a wait for each.
 */
export function useAdjust(householdId: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, by }: { id: string; by: number }) =>
      api
        .post<{ item: SupplyItem }>(`/api/supplies/items/${encodeURIComponent(id)}/adjust`, namedFor({ by }, householdId))
        .then((data) => data.item),
    onMutate: async ({ id, by }) => {
      // A fetch already under way (after the last press) would answer with the number before this one.
      await Promise.all([
        client.cancelQueries({ queryKey: suppliesKeys.stock }),
        client.cancelQueries({ queryKey: suppliesKeys.item(id) }),
      ]);
      client.setQueryData<SuppliesResponse>(suppliesKeys.stock, (data) =>
        data
          ? { ...data, items: data.items.map((item) => (item.id === id ? { ...item, quantity: Math.max(0, item.quantity + by) } : item)) }
          : data,
      );
      client.setQueryData<SupplyItem>(suppliesKeys.item(id), (item) =>
        item ? { ...item, quantity: Math.max(0, item.quantity + by) } : item,
      );
    },
    onError: (error) => {
      notify.error(errorMessage(error));
      refresh(client);
    },
    onSettled: () => refresh(client),
  });
}

/**
 * The household's settings and people. `confirm` lets someone left out go from the People
 * list with their medical sheets, after the server has said so (409, `PeopleLeavingHolds`).
 */
export const useSetHousehold = () =>
  useChange(
    ({ input, householdId, confirm }: { input: HouseholdInput; householdId: string | undefined; confirm?: boolean }) =>
      api.put<{ household: SuppliesResponse["household"] }>(
        `/api/supplies/household${confirm ? "?confirm=true" : ""}`,
        namedFor(input, householdId),
      ),
    { quiet: true },
  );

export const lookupBarcode = (code: string) => api.get<BarcodeLookup>(`/api/supplies/barcodes/${encodeURIComponent(code)}`);

export const useWorkOutShopping = (householdId: string | undefined) =>
  useChange(() => api.post<ShoppingList>("/api/supplies/shopping/work-out", namedFor({}, householdId), { today: localDay() }));
export const useAddShoppingLine = (householdId: string | undefined, options: { quiet?: boolean } = {}) =>
  useChange(
    (input: { name: string; quantity: number | null; unit: string; note: string }) =>
      api.post<{ line: ShoppingLine }>("/api/supplies/shopping", namedFor(input, householdId)),
    options,
  );
export const useUpdateShoppingLine = (householdId: string | undefined) =>
  useChange(({ id, input }: { id: string; input: Partial<Pick<ShoppingLine, "name" | "quantity" | "unit" | "note">> }) =>
    api.patch<{ line: ShoppingLine }>(`/api/supplies/shopping/${encodeURIComponent(id)}`, namedFor(input, householdId)),
  );
export const useRemoveShoppingLine = (householdId: string | undefined) =>
  useChange((id: string) => api.delete(forHousehold(`/api/supplies/shopping/${encodeURIComponent(id)}`, householdId)));
export const useBought = (householdId: string | undefined) =>
  useChange(
    ({ id, input }: { id: string; input: BoughtInput }) =>
      api.post<{ item: SupplyItem; line: ShoppingLine | null }>(
        `/api/supplies/shopping/${encodeURIComponent(id)}/bought`,
        namedFor(input, householdId),
      ),
    { quiet: true },
  );

export const previewImport = (text: string) => api.post<ImportPreview>("/api/supplies/import/preview", { text });
export const useApplyImport = () =>
  useChange(
    // The household the file was read against: the server brings nothing in if Outpost has been set to another since.
    (input: { householdId: string; rows: Array<{ action: ImportAction; id?: string; item: SupplyItemInput }> }) =>
      api.post<ImportResult>("/api/supplies/import/apply", namedFor(input, input.householdId)),
    { quiet: true },
  );

export const exportHref = () => `/api/supplies/export.csv?today=${localDay()}`;
