/**
 * A track being recorded when the kept app takes over: it is shown, can be paused,
 * stopped and saved there, and after a reload away from the server it is offered back
 * with its points, rather than stopping without a word.
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/misc";
import { type PositionLike, Recorder, type RecorderEnv, SendFailure } from "@/features/maps/recording/recorder";
import { createMemoryStore } from "@/features/maps/recording/store";
import { ThemeProvider } from "@/lib/theme";
import { installFakeCaches } from "./fake-caches";
import { forgetKeptSnapshot } from "./store";

vi.mock("@/lib/events", () => ({ useServerConnection: () => true, useServerEvent: () => {} }));

/** The page's one recorder, made here over a store in memory and positions handed in by the test. */
const world = vi.hoisted(() => ({
  recorder: undefined as unknown as Recorder,
  position: undefined as ((position: PositionLike) => void) | undefined,
  sent: [] as string[],
}));
vi.mock("@/features/maps/recording/browser", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    getRecorder: () => world.recorder,
    useRecorder: () => {
      const recorder = world.recorder;
      const state = useSyncExternalStore(recorder.subscribe, recorder.getSnapshot);
      return { recorder, state };
    },
  };
});

let now = Date.UTC(2026, 11, 25, 10, 0, 0);
function envOver(store: ReturnType<typeof createMemoryStore>): RecorderEnv {
  return {
    openStore: async () => store,
    geolocation: {
      watchPosition(success) {
        world.position = success;
        return 1;
      },
      clearWatch() {
        world.position = undefined;
      },
    },
    secure: () => true,
    now: () => now,
    random: (count) => new Uint8Array(count).fill(7),
    visible: () => true,
    onVisibility: () => () => {},
    onOnline: () => () => {},
    requestWakeLock: null,
    tabLock: null,
    send: async (recording) => {
      // Out of reach: nothing reaches the server.
      world.sent.push(recording.id);
      throw new SendFailure("The Outpost server is not responding.", true);
    },
    setTimeout: (run, ms) => window.setTimeout(run, ms),
    clearTimeout: (id) => window.clearTimeout(id),
  };
}

async function walk(steps: number) {
  for (let step = 0; step < steps; step += 1) {
    now += 5_000;
    world.position?.({
      coords: { latitude: 53.06 + step * 0.0002, longitude: -4.1, accuracy: 4, altitude: null, altitudeAccuracy: null },
      timestamp: now,
    });
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
}

let restore: () => void;
beforeEach(() => {
  ({ restore } = installFakeCaches());
  forgetKeptSnapshot();
  world.sent = [];
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { controller: { postMessage() {} } } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }),
  );
});
afterEach(() => {
  restore();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

async function showKeptApp(at: string) {
  const { default: OutOfReachApp } = await import("./out-of-reach-app");
  return render(
    <ThemeProvider>
      <TooltipProvider>
        <MemoryRouter initialEntries={[at]}>
          <OutOfReachApp onReachable={() => {}} />
        </MemoryRouter>
      </TooltipProvider>
    </ThemeProvider>,
  );
}

describe("a recording when the kept app takes over", () => {
  it("is shown on every kept screen, and on the kept map it can be paused, stopped and saved to wait for Outpost", async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    world.recorder = new Recorder(envOver(store));
    expect(await world.recorder.start()).toBe("started");
    await walk(4);

    await showKeptApp("/kept");
    const line = await screen.findByText(/Recording a track: .* so far/);
    expect(line).toBeInTheDocument();
    await user.click(within(line.closest("[role=status]") as HTMLElement).getByRole("link", { name: "Open the map" }));

    // On the kept map: its card, with what a walker needs.
    const card = await screen.findByRole("region", { name: /Recording/ });
    await user.click(within(card).getByRole("button", { name: "Pause" }));
    expect(world.recorder.getSnapshot().phase).toBe("paused");
    await user.click(within(screen.getByRole("region", { name: /Paused/ })).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(world.recorder.getSnapshot().phase).toBe("stopped"));
    // Stopping asks for a name; saving out of reach keeps it waiting on the device, every point with it.
    const dialog = await screen.findByRole("dialog");
    await user.clear(within(dialog).getByRole("textbox", { name: "Name" }));
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Down from the ridge");
    await user.click(within(dialog).getByRole("button", { name: "Save to routes" }));
    await waitFor(() => expect(world.recorder.getSnapshot().pending).toHaveLength(1));
    expect(world.recorder.getSnapshot().pending[0]?.totals.points).toBe(4);
    expect([...store.metas.values()][0]?.status).toBe("queued");
  });

  it("after a reload away from the server, says plainly the recording stopped, that its points are safe, and offers to carry on", async () => {
    const store = createMemoryStore();
    world.recorder = new Recorder(envOver(store));
    await world.recorder.start();
    await walk(3);
    // The page is opened again: a new recorder over the same device storage, and nothing has started it.
    world.recorder = new Recorder(envOver(store));
    world.position = undefined;

    await showKeptApp("/kept");
    expect(await screen.findByText("An unfinished recording is kept on this device.")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("link", { name: "Open the map" }));
    const card = await screen.findByRole("region", { name: "An unfinished recording" });
    expect(card).toHaveTextContent("3 points");
    expect(card).toHaveTextContent("It is kept on this device. Nothing has been recorded since that last point.");
    await user.click(within(card).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(world.recorder.getSnapshot().phase).toBe("recording"));
    await walk(2);
    expect(world.recorder.getSnapshot().totals.points).toBe(5);
  });
});
