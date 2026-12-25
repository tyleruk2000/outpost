/**
 * Before the app is drawn: is its server there? Words while the first answer is awaited, the screen saying the server
 * is not responding when it is not (asking again by itself), or the out-of-reach app where the app is kept on this
 * device. Here, beside app.tsx, rather than in components/: it hands over to features (the kept app).
 */
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { ServerDown } from "@/components/server-down";
import { Skeleton } from "@/components/ui/misc";
import { everyWhileShown, giveUpAfter, OutOfReach, PROBE_TIMEOUT_MS } from "@/features/kept/reach";
import { canOpenOutOfReach } from "@/features/kept/register";
import { ApiError, api } from "@/lib/api";

/**
 * How long the first question to the server may take before the app says it is not responding. Longer than an
 * ordinary request's 15 s: a Raspberry Pi busy with a long task has been seen to take 30 s over it, and with 15 s
 * every try ran out before its answer came, so the app never opened.
 */
export const START_WAIT_MS = 60_000;

/** How soon "Connecting" becomes "Still waiting". */
export const STILL_WAITING_MS = 5_000;

/** How often the screen saying the server is not responding asks again by itself. */
export const ASK_AGAIN_MS = 10_000;

/** While the first answer is awaited: words, so the wait is not a blank screen, and not silent to a screen reader. */
function StartingUp() {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLong(true), STILL_WAITING_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="grid min-h-dvh place-items-center bg-spine px-4 text-spine-ink" aria-busy>
      <div className="flex max-w-[26rem] flex-col items-center gap-4 text-center">
        <Skeleton className="h-2 w-40 opacity-30" />
        <p role="status" className="text-small text-spine-ink-muted">
          {long
            ? "Still waiting for the server. It may be busy with a long task; the app opens as soon as it answers."
            : "Connecting to Outpost…"}
        </p>
      </div>
    </div>
  );
}

/**
 * There are no accounts: the only thing to find out before drawing the app is whether its server is there. Where the
 * app itself is kept on this device, it can open without the server: the question is then asked once, with a limit on
 * the wait, because a phone away from home may get no answer at all rather than a refusal.
 */
export function ServerGate({ children }: { children: ReactNode }) {
  const keptHere = canOpenOutOfReach();
  const server = useQuery({
    queryKey: ["health"],
    queryFn: () =>
      keptHere
        ? api.get<{ status: string }>("/api/health", undefined, giveUpAfter(PROBE_TIMEOUT_MS))
        : api.get<{ status: string }>("/api/health", undefined, undefined, { timeoutMs: START_WAIT_MS }),
    staleTime: Number.POSITIVE_INFINITY,
    ...(keptHere ? { retry: false } : {}),
  });
  const { refetch } = server;
  // A question still waiting for its answer is not cut short by the next.
  const [askAgain] = useState(() => () => void refetch({ cancelRefetch: false }));
  const outOfReach = keptHere && server.error instanceof ApiError && server.error.isUnreachable;
  const down = server.isError && !outOfReach;
  // Not responding: asked again by itself, so the app opens when the server is back without anyone pressing.
  useEffect(() => (down ? everyWhileShown(askAgain, ASK_AGAIN_MS) : undefined), [down, askAgain]);

  if (server.isPending) return <StartingUp />;
  if (outOfReach) return <OutOfReach onReachable={() => void refetch()} />;
  if (down) return <ServerDown onRetry={askAgain} checking={server.isFetching} />;
  return children;
}
