/**
 * Readiness: the requests of the check-in, log, checks and drill screens. Keys start with
 * "readiness" (refreshed by `readiness.changed`), except the roll call's, which starts
 * with "board" because check-ins are the board's (refreshed by `board.changed`).
 */
import type {
  DrillRun,
  DrillRunInput,
  EventLogEditInput,
  EventLogInput,
  EventLogLine,
  EventLogQuery,
  EventLogResponse,
  EventLogToNotesResponse,
  OfflineDrillResponse,
  RollCallAskInput,
  RollCallAskResponse,
  RollCallResponse,
  RoutineCheck,
  RoutineCheckDoneInput,
  RoutineCheckInput,
  RoutineChecksResponse,
} from "@outpost/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { forHousehold, HOLD, namedFor, useHeldQuery } from "@/features/households/household-moved";
import { api } from "@/lib/api";

export const readinessKeys = {
  all: ["readiness"] as const,
  log: (from: number | null, others: boolean) => ["readiness", "log", from, others] as const,
  checks: ["readiness", "checks"] as const,
  drill: ["readiness", "drill"] as const,
};

export const rollCallKey = (since: number | null) => ["board", "roll-call", since] as const;

export const useRollCall = (since: number | null) =>
  useQuery({
    queryKey: rollCallKey(since),
    queryFn: () => api.get<RollCallResponse>("/api/board/roll-call", since ? { since } : undefined),
  });

export function useAskRollCall() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: RollCallAskInput) => api.post<RollCallAskResponse>("/api/board/roll-calls", input),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["board"] }),
  });
}

// The log and the checks are held as they were opened while a form on their screen has changes not saved
// (households/household-moved.tsx).
export const useEventLog = (from: number | null, others: boolean) =>
  useHeldQuery(
    HOLD.log,
    useQuery({
      queryKey: readinessKeys.log(from, others),
      queryFn: () => api.get<EventLogResponse>("/api/event-log", { ...(from ? { from } : {}), ...(others ? { others: "1" } : {}) }),
    }),
  );

function useInvalidate() {
  const client = useQueryClient();
  return () => void client.invalidateQueries({ queryKey: readinessKeys.all });
}

// Every change to the log or the checks names the household they were read for (`householdId` in their answers;
// a dialog or a line being typed keeps the one it opened with): another made current since refuses it.

export function useAddLine(householdId: string | undefined) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: EventLogInput) =>
      api.post<{ line: EventLogLine }>("/api/event-log", namedFor(input, householdId)).then((data) => data.line),
    onSuccess: invalidate,
  });
}

export function useEditLine(householdId: string | undefined) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...input }: EventLogEditInput & { id: string }) =>
      api.patch<{ line: EventLogLine }>(`/api/event-log/${encodeURIComponent(id)}`, namedFor(input, householdId)).then((data) => data.line),
    onSettled: invalidate,
  });
}

export function useRemoveLine(householdId: string | undefined) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.delete(forHousehold(`/api/event-log/${encodeURIComponent(id)}`, householdId)),
    onSuccess: invalidate,
  });
}

export function useLogToNotes(householdId: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: EventLogQuery & { others: boolean }) =>
      api.post<EventLogToNotesResponse>("/api/event-log/to-notes", namedFor(input, householdId)),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["notes"] }),
  });
}

export const useRoutineChecks = () =>
  useHeldQuery(
    HOLD.checks,
    useQuery({ queryKey: readinessKeys.checks, queryFn: () => api.get<RoutineChecksResponse>("/api/routine-checks") }),
  );

export function useSaveCheck(householdId: string | undefined) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, input }: { id: string | null; input: RoutineCheckInput }) =>
      (id
        ? api.put<{ check: RoutineCheck }>(`/api/routine-checks/${encodeURIComponent(id)}`, namedFor(input, householdId))
        : api.post<{ check: RoutineCheck }>("/api/routine-checks", namedFor(input, householdId))
      ).then((data) => data.check),
    onSuccess: invalidate,
  });
}

export function useAddSuggested(householdId: string | undefined) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () =>
      api.post<{ added: RoutineCheck[] }>(forHousehold("/api/routine-checks/suggested", householdId)).then((data) => data.added),
    onSuccess: invalidate,
  });
}

export function useCheckDone(householdId: string | undefined) {
  const invalidate = useInvalidate();
  return useMutation({
    // The check as the screen showed it goes with it: one marked or changed on another device since is refused.
    mutationFn: ({ id, by, at, baseUpdatedAt }: RoutineCheckDoneInput & { id: string; baseUpdatedAt: number }) =>
      api.post<{ check: RoutineCheck }>(
        `/api/routine-checks/${encodeURIComponent(id)}/done`,
        namedFor({ by, ...(at !== undefined ? { at } : {}), baseUpdatedAt } satisfies RoutineCheckDoneInput, householdId),
      ),
    onSuccess: invalidate,
  });
}

export function useRemoveCheck(householdId: string | undefined) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.delete(forHousehold(`/api/routine-checks/${encodeURIComponent(id)}`, householdId)),
    onSuccess: invalidate,
  });
}

export const useOfflineDrill = () =>
  useQuery({ queryKey: readinessKeys.drill, queryFn: () => api.get<OfflineDrillResponse>("/api/offline-drill") });

export function useRecordDrill() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: DrillRunInput) => api.post<{ run: DrillRun }>("/api/offline-drill/runs", input).then((data) => data.run),
    onSuccess: invalidate,
  });
}
