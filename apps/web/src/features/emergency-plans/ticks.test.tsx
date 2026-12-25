/**
 * A tick is shown at once, and an answer to a question asked before it (a plan fetched again because the
 * server said it changed) does not take it away again (outpost-mkw0).
 */
import type { EmergencyPlanResponse } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { planKeys, usePlan, useTick } from "./data";

afterEach(() => {
  vi.unstubAllGlobals();
});

const answer = (ticks: Record<string, number>) =>
  ({ plan: { id: "p1", use: { startedAt: 1, ticks } } }) as unknown as EmergencyPlanResponse;

it("keeps a tick shown when a fetch of the plan begun before it answers after it", async () => {
  const late: Array<(response: Response) => void> = [];
  let ticked: ((response: Response) => void) | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), window.location.origin).pathname;
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")));
        if (path.endsWith("/ticks")) ticked = resolve;
        else late.push(resolve);
      });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(planKeys.one("p1"), answer({}));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => ({ plan: usePlan("p1"), tick: useTick("p1") }), { wrapper });

  // The server said the plan changed (another device, or an earlier tick): it is being fetched again.
  await act(async () => void client.invalidateQueries({ queryKey: ["emergency-plans"] }));
  await waitFor(() => expect(late.length).toBeGreaterThan(0));
  act(() => result.current.tick.mutate({ stepId: "s1", done: true }));
  await waitFor(() => expect(result.current.plan.data?.plan.use.ticks.s1).toBeDefined());

  // That fetch answers now, with the plan as it was before the tick reached the server.
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  await act(async () => {
    for (const resolve of late) resolve(json(answer({})));
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(result.current.plan.data?.plan.use.ticks.s1).toBeDefined();

  await act(async () => ticked?.(json(answer({ s1: 5 }))));
  await waitFor(() => expect(result.current.plan.data?.plan.use.ticks.s1).toBe(5));
});
