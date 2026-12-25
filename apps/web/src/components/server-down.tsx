import type { ReactNode } from "react";
import { Contour } from "@/components/contour";
import { LogoMark } from "@/components/logo";
import { Button } from "@/components/ui/button";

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

/** Shown by the start-up gate (server-gate.tsx), which also asks again by itself every few seconds. */
export function ServerDown({ onRetry, checking = false }: { onRetry: () => void; checking?: boolean }) {
  const words = serverDownWords(window.location);
  return (
    <Frame title="The server is not responding" lead={words.lead}>
      <p className="text-small text-ink-muted">{words.advice} This page tries again by itself every few seconds.</p>
      <Button variant="primary" className="mt-5" loading={checking} onClick={onRetry}>
        Try again
      </Button>
    </Frame>
  );
}
