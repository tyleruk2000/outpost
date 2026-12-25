import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { Contour } from "@/components/contour";
import { LogoMark } from "@/components/logo";
import { Button } from "@/components/ui/button";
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

/** The one screen shown outside the shell: the app loaded but its server is not answering. */
function Frame({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <div className="relative isolate grid min-h-dvh place-items-center overflow-hidden bg-spine px-4 py-10 text-spine-ink">
      <Contour seed={21} columns={96} rows={60} levels={11} className="absolute inset-0 -z-10 size-full text-spine-ink-muted opacity-25" />
      <main className="w-full max-w-[26rem]">
        <div className="mb-6 flex items-center gap-3">
          <LogoMark className="size-8" />
          <span className="font-title text-heading">Outpost</span>
        </div>
        <div className="rounded-panel bg-page p-6 text-ink shadow-dialog sm:p-8">
          <h1 className="font-title text-heading">{title}</h1>
          <p className="mt-1.5 text-small text-ink-muted">{lead}</p>
          <div className="mt-6">{children}</div>
        </div>
        <p className="mt-5 text-small text-spine-ink-muted">
          Knowledge beyond the network. Everything here comes from your own Outpost server, not the internet.
        </p>
      </main>
    </div>
  );
}

/** On the server's own computer the page's address is a loopback one; from a phone or laptop it is the server's. */
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

/** What the screen says, for where the app was opened from. */
export function serverDownWords(where: Pick<Location, "hostname" | "host">): { lead: string; advice: string } {
  if (LOOPBACK.includes(where.hostname)) {
    return {
      lead: "The Outpost app loaded, but its server on this computer is not answering.",
      advice:
        "If you just started or restarted Outpost, give it a few seconds. Otherwise check that the Outpost service or container is running.",
    };
  }
  return {
    lead: `The Outpost app loaded, but the Outpost server at ${where.host} is not answering.`,
    advice:
      "If Outpost was just started or restarted, give it a few seconds. Otherwise check that the computer it runs on is switched on and on the same network as you, and that the Outpost service or container is running on it.",
  };
}

export function ServerDown({ onRetry, checking = false }: { onRetry: () => void; checking?: boolean }) {
  const words = serverDownWords(window.location);
  // Asks again by itself, so the app opens when the server is back without anyone pressing.
  useEffect(() => everyWhileShown(onRetry, ASK_AGAIN_MS), [onRetry]);
  return (
    <Frame title="The server is not responding" lead={words.lead}>
      <p className="text-small text-ink-muted">{words.advice} This page tries again by itself every few seconds.</p>
      <Button variant="primary" className="mt-5" loading={checking} onClick={onRetry}>
        Try again
      </Button>
    </Frame>
  );
}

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

  if (server.isPending) return <StartingUp />;
  if (server.isError) {
    const outOfReach = keptHere && server.error instanceof ApiError && server.error.isUnreachable;
    return outOfReach ? <OutOfReach onReachable={() => void refetch()} /> : <ServerDown onRetry={askAgain} checking={server.isFetching} />;
  }
  return children;
}
