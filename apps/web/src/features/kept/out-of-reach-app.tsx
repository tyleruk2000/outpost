/**
 * The app while the server is out of reach: the same spine and the same pages, holding
 * only what can be true without a server. Kept things open; everything else says where
 * it is instead of trying to load.
 */
import { ownValue } from "@outpost/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ChevronDown, Map as MapIcon, PenLine, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { LogoMark } from "@/components/logo";
import { useMobileNavHeight } from "@/components/mobile-nav-height";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { RecordingIndicator } from "@/features/maps/recording/indicator";
import { PageIcon } from "@/features/notes/page-bits";
import { cn } from "@/lib/utils";
import { DEVICE, DeviceIcon, ON_THIS_DEVICE } from "./device";
import { HoldContext, type Holds } from "./hold";
import KeptNoteScreen from "./kept-note-screen";
import KeptPage from "./kept-page";
import { sendOutbox } from "./outbox";
import { everyWhileShown, probeServer } from "./reach";
import { tellWorkerReach } from "./register";
import { useKept } from "./store";

const KeptMapScreen = lazy(() => import("./kept-map-screen"));
const KeptPlanScreen = lazy(() => import("./kept-plan-screen"));
const KeptMedicalScreen = lazy(() => import("./kept-medical-screen"));
const WriteScreen = lazy(() => import("./write-screen"));
const KeptDrillScreen = lazy(() => import("./kept-drill-screen"));

/** On the server's own computer "out of reach" can only mean the server is not running, and the line says what to do about that. */
const ON_THE_SERVER_ITSELF = typeof window !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);

const NAV = [
  { to: "/kept", label: ON_THIS_DEVICE, icon: DeviceIcon },
  { to: "/maps", label: "Maps", icon: MapIcon },
  { to: "/kept/write", label: "Write", icon: PenLine },
];

const spineLink =
  "flex h-9 items-center gap-3 rounded-control px-2.5 text-[0.9375rem] text-spine-ink-muted transition-colors duration-(--duration-fast) hover:bg-spine-raised hover:text-spine-ink focus-visible:outline-spine-ink";
const tab =
  "flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 pt-1.5 pb-1 text-[0.6875rem] font-medium text-ink-muted aria-[current=page]:text-primary";

/** Screens that live on the server, by the first part of their address. */
const SCREENS: Record<string, string> = {
  search: "Search",
  explore: "Explore",
  library: "The library",
  notes: "The list of your pages",
  import: "Importing",
  downloads: "Downloads and tasks",
  storage: "Storage",
  settings: "Settings",
  prepare: "Preparedness",
  tools: "Tools",
};

function NeedsServer() {
  const { pathname } = useLocation();
  const screen = ownValue(SCREENS, pathname.split("/")[1] ?? "") ?? "This screen";
  return (
    <Page width="reading">
      <h1 className="font-title text-title text-ink">{screen} needs the server</h1>
      <p className="mt-2 max-w-[60ch] text-ink-muted">
        It is on the Outpost server, which is out of reach from here, and it is not something that is kept on this {DEVICE}. What you chose
        to keep still opens.
      </p>
      <Button asChild variant="primary" className="mt-5">
        <Link to="/kept">See what is kept</Link>
      </Button>
    </Page>
  );
}

/**
 * The server answered again while something here was being written: "asking" until the person chooses,
 * "carrying-on" once they chose to stay. Null while it is out of reach.
 */
type Back = "asking" | "carrying-on" | null;

function OutOfReachLine({ checking, onCheck }: { checking: boolean; onCheck: () => void }) {
  // On the kept map the line is one row, with what it means behind a button: in full it took a third of a small phone's map.
  const brief = useLocation().pathname === "/maps";
  const [open, setOpen] = useState(false);
  const meaningId = useId();
  const meaning = (
    <>
      Showing what is kept on this {DEVICE}. What is written or changed here is sent when it is back in reach.
      {ON_THE_SERVER_ITSELF
        ? " This is the computer Outpost runs on, so the server is stopped or still starting: give it a few seconds, or check that the Outpost service or container is running."
        : null}
    </>
  );
  if (brief) {
    return (
      <div
        role="status"
        className="border-b border-border bg-surface py-1.5 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] text-small text-ink md:pr-[max(1.5rem,env(safe-area-inset-right))] md:pl-6"
      >
        <div className="flex items-center gap-x-3">
          <WifiOff aria-hidden className="size-4 shrink-0 text-ink-muted" strokeWidth={1.6} />
          <p className="min-w-0 flex-1 truncate font-medium">The server is out of reach.</p>
          <Button
            size="sm"
            variant="ghost"
            aria-label="What this means"
            aria-expanded={open}
            aria-controls={open ? meaningId : undefined}
            onClick={() => setOpen((shown) => !shown)}
          >
            <ChevronDown className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")} />
          </Button>
          <Button size="sm" loading={checking} onClick={onCheck}>
            <RefreshCw /> Try again
          </Button>
        </div>
        {open ? (
          <p id={meaningId} className="pb-1 pl-7">
            {meaning}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface py-2.5 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] text-small text-ink md:pr-[max(1.5rem,env(safe-area-inset-right))] md:pl-6"
    >
      <WifiOff aria-hidden className="size-4 shrink-0 text-ink-muted" strokeWidth={1.6} />
      <p className="min-w-0 flex-1 basis-56">
        <span className="font-medium">The server is out of reach.</span> {meaning}
      </p>
      <Button size="sm" loading={checking} onClick={onCheck}>
        <RefreshCw /> Try again
      </Button>
    </div>
  );
}

/** Said instead of the line above once the server answers while something on this screen is being written. */
function BackLine({
  back,
  leaving,
  onCarryOn,
  onOpen,
}: {
  back: "asking" | "carrying-on";
  leaving: boolean;
  onCarryOn: () => void;
  onOpen: () => void;
}) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface py-2.5 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] text-small text-ink md:pr-[max(1.5rem,env(safe-area-inset-right))] md:pl-6"
    >
      <Wifi aria-hidden className="size-4 shrink-0 text-ink-muted" strokeWidth={1.6} />
      <p className="min-w-0 flex-1 basis-56">
        <span className="font-medium">Outpost is back.</span>{" "}
        {back === "asking"
          ? `Carry on here, or open the full app. What you have written here stays on this ${DEVICE} either way.`
          : "The full app opens when you leave this screen."}
      </p>
      <div className="flex flex-wrap gap-2">
        {back === "asking" ? (
          <Button size="sm" onClick={onCarryOn}>
            Carry on here
          </Button>
        ) : null}
        <Button size="sm" variant="primary" loading={leaving} onClick={onOpen}>
          Open the full app
        </Button>
      </div>
    </div>
  );
}

function Shell({ line }: { line: ReactNode }) {
  const kept = useKept();
  const pages = (kept ?? []).filter((item) => item.kind === "note");
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  // The bar's height for the map, which ends on it (--mobile-nav-height, as the app's own bar says it).
  const bar = useRef<HTMLElement>(null);
  useMobileNavHeight(bar);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on every path change by design
  useEffect(() => {
    main.current?.scrollTo?.({ top: 0 });
  }, [pathname]);

  return (
    <div className="flex min-h-dvh bg-page max-md:flex-col">
      <aside
        aria-label="Main"
        // As the app's own sidebar: clear of the notch on an iPhone held on its side, its width kept for the names.
        className="sticky top-0 z-(--z-nav) box-content hidden h-dvh w-64 shrink-0 flex-col bg-spine pl-[env(safe-area-inset-left)] text-spine-ink md:flex"
      >
        <div className="flex h-14 items-center px-3">
          <Link to="/kept" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-control px-1.5 py-1 focus-visible:outline-spine-ink">
            <LogoMark />
            <span className="font-title text-[1.1875rem] tracking-[-0.01em]">Outpost</span>
          </Link>
        </div>
        <nav aria-label={`Kept on this ${DEVICE}`} className="grid gap-0.5 px-3">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end
              className={({ isActive }) =>
                cn(
                  spineLink,
                  (isActive || (item.to === "/kept" && pathname === "/")) &&
                    "bg-spine-active font-medium text-spine-ink hover:bg-spine-active",
                )
              }
            >
              <item.icon aria-hidden className="size-[18px] shrink-0" strokeWidth={1.6} />
              <span className="flex-1 truncate">{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="scroll-quiet mt-3 min-h-0 flex-1 overflow-y-auto px-3 [scrollbar-color:var(--spine-border)_transparent]">
          {pages.length > 0 ? (
            <nav aria-label="Kept pages" className="grid gap-0.5">
              <p className="px-2.5 pb-1 text-small text-spine-ink-muted">Kept pages</p>
              {pages.map((page) => (
                <NavLink
                  key={page.id}
                  to={`/notes/${page.id}`}
                  className={({ isActive }) =>
                    cn(spineLink, "h-8 text-small", isActive && "bg-spine-active text-spine-ink hover:bg-spine-active")
                  }
                >
                  <PageIcon icon={page.icon} />
                  <span className="truncate">{page.title.trim() || "Untitled"}</span>
                </NavLink>
              ))}
            </nav>
          ) : null}
        </div>
        <div className="border-t border-spine-border px-3 py-2">
          <p className="flex items-center gap-3 px-2.5 py-2 text-small text-spine-ink-muted">
            <span aria-hidden className="size-2 shrink-0 rounded-[2px] bg-spine-ink-muted/60" />
            Server out of reach
          </p>
        </div>
      </aside>

      <header className="sticky top-0 z-(--z-nav) flex h-13 items-center gap-2 bg-spine pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] text-spine-ink md:hidden">
        <Link to="/kept" className="flex flex-1 items-center gap-2.5">
          <LogoMark />
          <span className="font-title text-lead">Outpost</span>
        </Link>
      </header>
      <nav
        ref={bar}
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-(--z-nav) flex border-t border-border bg-page/95 pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] backdrop-blur-sm md:hidden"
      >
        {NAV.map((item) => (
          <NavLink key={item.to} to={item.to} end className={tab}>
            <item.icon aria-hidden className="size-[22px]" strokeWidth={1.6} />
            {item.label}
          </NavLink>
        ))}
      </nav>

      {/* A column, so that the map can take exactly the height the line above it leaves. */}
      <main id="content" ref={main} tabIndex={-1} className="flex min-w-0 flex-1 flex-col focus:outline-none">
        {line}
        {/* A track being recorded goes on out of reach: every kept screen says so and leads to the kept map, where its card is.
            Drawn from the start, so that a recording cut off by a reload or a relaunch is offered back at once. */}
        <RecordingIndicator />
        <Suspense
          fallback={
            <div className="mx-auto w-full max-w-[70rem] px-5 pt-12 md:px-10" aria-busy>
              <Skeleton className="h-8 w-56" />
              <Skeleton className="mt-4 h-4 w-96 max-w-full" />
            </div>
          }
        >
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}

export default function OutOfReachApp({ onReachable }: { onReachable: () => void }) {
  // Nothing here asks the server for anything: a query a shared component declares stays idle instead of failing.
  const client = useMemo(() => new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } }), []);
  const [checking, setChecking] = useState(false);
  const back = useRef(onReachable);
  back.current = onReachable;
  const navigate = useNavigate();
  const location = useLocation();
  const where = useRef(location);
  where.current = location;

  // Screens holding something being written (Write, a kept page being changed): the full app waits for them.
  const holds = useRef(new Map<string, (() => Promise<void>) | undefined>());
  const holdsValue = useMemo<Holds>(
    () => ({
      set: (id, held, keepNow) => {
        if (held) holds.current.set(id, keepNow);
        else holds.current.delete(id);
      },
    }),
    [],
  );
  const [serverBack, setServerBack] = useState<Back>(null);
  /** The screen that was open when the server came back; leaving it opens the full app. */
  const backAt = useRef<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const left = useRef(false);

  // The full app, with what was written here sent first: a kept page then opens there with its changes, not the older text.
  const openFullApp = useCallback(async () => {
    if (left.current) return;
    left.current = true;
    setLeaving(true);
    await Promise.all([...holds.current.values()].map((keepNow) => keepNow?.().catch(() => undefined)));
    await sendOutbox().catch(() => undefined);
    // Addresses under /kept/ (Write) are the kept app's own: the full app shows what is kept, and what waits, at /kept.
    if (where.current.pathname.startsWith("/kept/")) navigate("/kept", { replace: true });
    back.current();
  }, [navigate]);

  const check = useCallback(
    async (shown: boolean) => {
      if (shown) setChecking(true);
      const reachable = await probeServer();
      if (shown) setChecking(false);
      // Said each time: the worker forgets after a while, and would then make every kept tile wait for the server again.
      tellWorkerReach(reachable);
      if (!reachable) {
        setServerBack(null);
        return;
      }
      // Nothing a person is writing is swapped away: the screen stays, and asks.
      if (holds.current.size > 0) {
        if (backAt.current === null) {
          backAt.current = where.current.key;
          // Said where it is seen while typing too: the line is at the top of the page, which may be scrolled away.
          toast(`Outpost is back. Carry on here, or open the full app. What you have written stays on this ${DEVICE}.`, {
            action: { label: "Open the full app", onClick: () => void openFullApp() },
          });
        }
        setServerBack((current) => current ?? "asking");
      } else void openFullApp();
    },
    [openFullApp],
  );

  // Moving to another screen once the server is back opens the full app there, as losing it shows the kept copies.
  useEffect(() => {
    if (serverBack !== null && backAt.current !== null && location.key !== backAt.current) void openFullApp();
  }, [serverBack, location.key, openFullApp]);
  useEffect(() => {
    if (serverBack === null) backAt.current = null;
  }, [serverBack]);

  // The server is asked again now and then while the app is in front (never while it is hidden),
  // and at once when the device says it has a network again or the app comes back to the front.
  useEffect(() => {
    tellWorkerReach(false);
    const stop = everyWhileShown(() => void check(false), 10_000);
    const now = () => {
      if (document.visibilityState === "visible") void check(false);
    };
    window.addEventListener("online", now);
    return () => {
      stop();
      window.removeEventListener("online", now);
    };
  }, [check]);

  const line =
    serverBack === null ? (
      <OutOfReachLine checking={checking} onCheck={() => void check(true)} />
    ) : (
      <BackLine back={serverBack} leaving={leaving} onCarryOn={() => setServerBack("carrying-on")} onOpen={() => void openFullApp()} />
    );

  return (
    <QueryClientProvider client={client}>
      <HoldContext.Provider value={holdsValue}>
        <Routes>
          <Route element={<Shell line={line} />}>
            <Route index element={<KeptPage outOfReach />} />
            <Route path="kept" element={<KeptPage outOfReach />} />
            <Route path="notes/:id" element={<KeptNoteScreen />} />
            <Route path="maps" element={<KeptMapScreen />} />
            <Route path="prepare/plans/:id/use" element={<KeptPlanScreen />} />
            <Route path="prepare/medical" element={<KeptMedicalScreen />} />
            <Route path="kept/write" element={<WriteScreen />} />
            <Route path="prepare/offline-drill" element={<KeptDrillScreen />} />
            <Route path="*" element={<NeedsServer />} />
          </Route>
        </Routes>
      </HoldContext.Provider>
    </QueryClientProvider>
  );
}
