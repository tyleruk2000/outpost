/**
 * Knowing whether the server is in reach, and what the app does when it is not.
 *
 * Outpost runs at home and is used from a phone. Carried out of the house, the phone
 * keeps the app (the service worker holds a copy) but loses the server. The app then
 * shows what was kept on the phone, read-only, and says so in one calm line.
 *
 * A screen that is open when reach is lost is left exactly as it is: someone may be
 * half-way through a note, and the notes editor already holds unsaved changes until
 * the server answers. The switch to the kept copies happens on the next move to
 * another screen, and switches back by itself when the server answers again.
 */
import { RefreshCw, WifiOff } from "lucide-react";
import {
  Component,
  createContext,
  type ErrorInfo,
  lazy,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation } from "react-router";
import { toast } from "sonner";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { useServerConnection, useServerEvent } from "@/lib/events";
import { isMissingPart } from "@/lib/missing-part";
import { checkAreas } from "./area";
import { DEVICE } from "./device";
import { refreshKept } from "./keep";
import { sendOutbox } from "./outbox";
import { sentWords } from "./outbox-list";
import { canOpenOutOfReach, tellWorkerReach } from "./register";
import { keepingSupported, listKept } from "./store";

const loadOutOfReachApp = () => import("./out-of-reach-app");

/** How long a question to the server may go unanswered before it counts as out of reach. */
export const PROBE_TIMEOUT_MS = 4_000;

/** A signal that gives up after a while. `AbortSignal.timeout` itself is missing from browsers before 2022. */
export function giveUpAfter(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  const abort = new AbortController();
  window.setTimeout(() => abort.abort(new DOMException("Timed out", "TimeoutError")), ms);
  return abort.signal;
}

/** Asks the server whether it is there. Never throws. */
export async function probeServer(): Promise<boolean> {
  try {
    const response = await fetch("/api/health", { cache: "no-store", signal: giveUpAfter(PROBE_TIMEOUT_MS) });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Said when the kept app could not be opened. The usual cause: Outpost was updated, this page is the new
 * version, and the copy of it kept on this device had not finished when the server went out of reach, so
 * the page asks for files only the server has. A reload is served the copy that is kept, which opens.
 */
function OutOfReachFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const missing = isMissingPart(error);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="min-h-dvh bg-page">
      <Page width="reading">
        <h1 ref={heading} tabIndex={-1} className="font-title text-title text-ink focus:outline-none">
          What is kept on this {DEVICE} could not be opened
        </h1>
        <p className="mt-2 max-w-[60ch] text-ink-muted">
          {missing
            ? `The server is out of reach, and this page is a newer version of Outpost than the one kept on this ${DEVICE}: it was updated, and the new version had not finished being kept. Reloading opens the copy kept on this ${DEVICE}.`
            : `Something went wrong while it was being shown. Nothing kept on this ${DEVICE} is affected. Reloading opens the copy kept on this ${DEVICE}.`}
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => window.location.reload()}>
            <RefreshCw /> Reload
          </Button>
          <Button onClick={onRetry}>Try again</Button>
        </div>
      </Page>
    </div>
  );
}

class OutOfReachBoundary extends Component<{ onRetry: () => void; children: ReactNode }, { error: unknown }> {
  override state = { error: undefined as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("The kept app could not be opened", error, info.componentStack);
  }

  override render() {
    if (this.state.error === undefined) return this.props.children;
    return (
      <OutOfReachFailed
        error={this.state.error}
        onRetry={() => {
          this.setState({ error: undefined });
          this.props.onRetry();
        }}
      />
    );
  }
}

/** The app as it is with the server out of reach. Loaded when needed; its files are kept with the app. */
export function OutOfReach({ onReachable }: { onReachable: () => void }) {
  // A failed load is remembered by `lazy`: trying again makes a new one, which asks for the files again.
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new attempt is what asks for a new load
  const OutOfReachApp = useMemo(() => lazy(loadOutOfReachApp), [attempt]);
  return (
    <OutOfReachBoundary onRetry={() => setAttempt((count) => count + 1)}>
      <Suspense fallback={null}>
        <OutOfReachApp onReachable={onReachable} />
      </Suspense>
    </OutOfReachBoundary>
  );
}

/**
 * Calls `tick` every `ms` while the page is shown, and once each time it is shown again.
 * Nothing runs while it is hidden (a background tab, a locked phone). Returns the way to stop.
 */
export function everyWhileShown(tick: () => void, ms: number): () => void {
  let timer: number | undefined;
  const start = () => {
    window.clearInterval(timer);
    timer = document.visibilityState === "visible" ? window.setInterval(tick, ms) : undefined;
  };
  const changed = () => {
    start();
    if (timer !== undefined) tick();
  };
  start();
  document.addEventListener("visibilitychange", changed);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", changed);
  };
}

const ReachContext = createContext<{ lost: boolean }>({ lost: false });

/** Brings kept copies up to date. Quiet: a failure here is the server going away again, which the app already shows. */
async function freshen(): Promise<void> {
  if (!keepingSupported()) return;
  // What was written here while out of reach goes first, so the board and Notes have it as soon as they can.
  try {
    const words = sentWords(await sendOutbox());
    if (words) toast.success(words);
  } catch {
    // Left on the phone for the next time the server is in reach.
  }
  try {
    const items = await listKept();
    if (items.length === 0) return;
    await refreshKept();
    await checkAreas(items.filter((item) => item.kind === "area"));
  } catch {
    // Tried again the next time the server is in reach or something changes.
  }
}

/**
 * Wraps the app's screens. While the server is in reach it only keeps the kept copies
 * fresh. When reach is lost, the next move to another screen shows the kept copies instead.
 */
export function ReachGate({ children }: { children: ReactNode }) {
  const connected = useServerConnection();
  const location = useLocation();
  const [lost, setLost] = useState(false);
  /** The screen that was open when reach was lost; it stays as it is. */
  const [lostAt, setLostAt] = useState<string | null>(null);
  const [away, setAway] = useState(false);

  // The live connection dropping is the first sign; a plain question to the server settles it. It is
  // asked only where the app can go on without the server, only while the page is shown, and not
  // while the kept copies are up (they ask for themselves).
  useEffect(() => {
    if (connected) {
      setLost(false);
      return;
    }
    if (away || !canOpenOutOfReach()) return;
    let stopped = false;
    let timer: number | undefined;
    let asking = false;
    const check = async () => {
      timer = undefined;
      if (document.visibilityState !== "visible" || asking) return;
      asking = true;
      const reachable = await probeServer();
      asking = false;
      if (stopped) return;
      setLost(!reachable);
      // A server that answers while the live connection is down is asked again only now and then.
      timer = window.setTimeout(check, reachable ? 30_000 : 5_000);
    };
    const shown = () => {
      if (document.visibilityState !== "visible") {
        window.clearTimeout(timer);
        timer = undefined;
      } else if (timer === undefined) void check();
    };
    timer = window.setTimeout(check, 1_200);
    document.addEventListener("visibilitychange", shown);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [connected, away]);

  const key = useRef(location.key);
  key.current = location.key;
  useEffect(() => {
    tellWorkerReach(!lost);
    if (lost) {
      setLostAt((current) => current ?? key.current);
    } else {
      setLostAt(null);
      setAway(false);
    }
  }, [lost]);

  const leaving = lost && lostAt !== null && location.key !== lostAt;
  useEffect(() => {
    if (leaving) setAway(true);
  }, [leaving]);

  // Kept copies follow the server while it is in reach: at the start, when it comes back, and when something changes.
  const pending = useRef<number | undefined>(undefined);
  const soon = (delay: number) => {
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(() => void freshen(), delay);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when reach changes, not when the helper does
  useEffect(() => {
    if (!lost) soon(1_500);
    return () => window.clearTimeout(pending.current);
  }, [lost]);
  useServerEvent("notes.changed", () => soon(3_000));
  useServerEvent("maps.changed", () => soon(3_000));
  useServerEvent("emergency-plans.changed", () => soon(3_000));

  if (lost && (away || leaving) && canOpenOutOfReach()) {
    return <OutOfReach onReachable={() => setLost(false)} />;
  }
  return <ReachContext.Provider value={{ lost: lost && canOpenOutOfReach() }}>{children}</ReachContext.Provider>;
}

/** Whether the out-of-reach line is shown above the screen (the server lost, where the app can go on without it). */
export const useReachLost = () => useContext(ReachContext).lost;

/**
 * The line shown above a screen that was open when the server went out of reach. It
 * appears only where the app can go on without the server; elsewhere the status line at
 * the foot of the sidebar already says the server is not responding.
 */
export function ReachNotice() {
  const { lost } = useContext(ReachContext);
  if (!lost) return null;
  return (
    <div role="status" className="flex items-start gap-3 border-b border-border bg-surface px-4 py-2.5 text-small text-ink md:px-6">
      <WifiOff aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-muted" strokeWidth={1.6} />
      <p className="min-w-0">
        <span className="font-medium">The server is out of reach.</span> This screen stays as it is. Anything else you open now comes from
        what is kept on this {DEVICE}.
      </p>
    </div>
  );
}
