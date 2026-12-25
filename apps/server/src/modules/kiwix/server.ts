/**
 * The kiwix-serve process Outpost reads reference collections through.
 *
 * Two ways to have one:
 *  - an address (`OUTPOST_KIWIX_URL`): a server someone else runs, which in the Compose
 *    stack is the `kiwix` container;
 *  - a program (`OUTPOST_KIWIX_BIN`): Outpost starts kiwix-serve itself on a private
 *    port and restarts it if it stops. Portable drives and installs without Docker use
 *    this.
 *
 * Either way kiwix-serve is never exposed directly: browsers reach it only through
 * Outpost's own proxy.
 */
import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import type { FastifyBaseLogger } from "fastify";
import { connectionTimings } from "./tuning.ts";

export interface KiwixConnection {
  readonly mode: "external" | "managed" | "none";
  /** Base address when a server is expected to be there. */
  baseUrl(): string | undefined;
  /**
   * True when kiwix-serve answered recently. A probe that only runs out of time while kiwix-serve has lately answered
   * something else says it is busy, not gone (`connectionTimings.busyForMs`).
   */
  isUp(): Promise<boolean>;
  /** kiwix-serve answered a request of Outpost's, whatever it said: it is there. */
  heard(): void;
  /** Why reference collections cannot be read, in plain words; undefined when they can. */
  problem(): string | undefined;
  /** Asks a kiwix-serve Outpost runs itself to load its library again (SIGHUP). One in another container cannot be asked this way. */
  reload(): boolean;
  /**
   * Stops a kiwix-serve Outpost runs itself and starts it again, once it has exited: kiwix-serve 3.8 keeps an
   * archive it has opened open after it leaves the library, so a deleted archive's space is freed only when the
   * process ends (seen on a Raspberry Pi, 20 December 2026). False for one in another container, which Outpost
   * cannot restart.
   */
  restart(): Promise<boolean>;
  close(): Promise<void>;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

export function createKiwixConnection(options: {
  url?: string;
  bin?: string;
  libraryPath: string;
  log: FastifyBaseLogger;
}): KiwixConnection {
  const { log, libraryPath } = options;
  let base = options.url;
  let child: ChildProcess | undefined;
  let stopping = false;
  /** Stopped on purpose by `restart`, which starts it again itself. */
  let restarting = false;
  let restarts = 0;
  let lastProblem: string | undefined;
  let lastCheck = { at: 0, up: false };
  let heardAt = 0;

  const mode: KiwixConnection["mode"] = options.url ? "external" : options.bin ? "managed" : "none";

  async function start(): Promise<void> {
    if (stopping || !options.bin) return;
    if (!fs.existsSync(options.bin)) {
      lastProblem = `The kiwix-serve program was not found at ${options.bin}.`;
      return;
    }
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    const spawned = spawn(
      options.bin,
      ["--port", String(port), "--address", "127.0.0.1", "--library", "--monitorLibrary", "--nodatealiases", libraryPath],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    child = spawned;
    let stderr = "";
    spawned.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    spawned.on("error", (error) => {
      lastProblem = `kiwix-serve could not be started: ${error.message}`;
      log.error({ err: error }, "kiwix-serve failed to start");
    });
    spawned.on("exit", (code) => {
      if (child === spawned) child = undefined;
      lastCheck = { at: 0, up: false };
      heardAt = 0;
      if (stopping || restarting) return;
      restarts += 1;
      lastProblem = `kiwix-serve stopped (code ${code}). ${stderr.trim().split("\n").at(-1) ?? ""}`.trim();
      log.warn({ code, restarts }, "kiwix-serve exited; restarting");
      // Back off so a binary that cannot run does not spin the processor.
      setTimeout(() => void start(), Math.min(30_000, 1000 * 2 ** Math.min(restarts, 5))).unref();
    });
    lastProblem = undefined;
  }

  if (mode === "managed") void start();

  /** Ends the process, by SIGTERM and after three seconds SIGKILL, and waits for it to have gone. */
  async function end(running: ChildProcess): Promise<void> {
    if (running.exitCode !== null || running.signalCode !== null) return;
    const exited = new Promise<void>((resolve) => running.once("exit", () => resolve()));
    const wait = (ms: number) => new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms).unref());
    running.kill("SIGTERM");
    if (await Promise.race([exited.then(() => true), wait(3000)])) return;
    running.kill("SIGKILL");
    await Promise.race([exited, wait(2000)]);
  }

  return {
    mode,
    baseUrl: () => base,
    async isUp() {
      if (!base) return false;
      if (Date.now() - lastCheck.at < connectionTimings.probeFreshMs) return lastCheck.up;
      let up = false;
      try {
        const response = await fetch(`${base}/catalog/v2/root.xml`, { signal: AbortSignal.timeout(connectionTimings.probeTimeoutMs) });
        await response.body?.cancel();
        up = response.ok;
        heardAt = Date.now();
      } catch (error) {
        // kiwix-serve makes every request wait for one of its few places, this one too, and goes on with a search to
        // its end even once Outpost has stopped waiting: after a burst of searches the probe can wait behind them and
        // run out of time, and the reference collections were then left out of every search for a while (outpost-9wf1).
        // Busy is not gone: a probe that only ran out of time while kiwix-serve is still answering other requests
        // leaves it up, and the searches wait their turn and say which collections were not searched in time. One
        // that cannot connect, or a kiwix-serve that has answered nothing for a while, is down.
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        up = timedOut && Date.now() - heardAt < connectionTimings.busyForMs;
      }
      lastCheck = { at: Date.now(), up };
      if (up) restarts = 0;
      return up;
    },
    heard() {
      heardAt = Date.now();
    },
    problem() {
      if (mode === "none") {
        return "Reading reference collections needs the kiwix-serve program, which this installation does not have. With Docker it is the “kiwix” service in compose.yaml; otherwise set OUTPOST_KIWIX_BIN to the program's path.";
      }
      if (lastCheck.at > 0 && !lastCheck.up) {
        return (
          lastProblem ??
          (mode === "external"
            ? `The Kiwix server at ${base} is not answering. Check that its container is running.`
            : "kiwix-serve is starting.")
        );
      }
      return lastProblem;
    },
    reload() {
      // kiwix-serve 3.8 loads its library files again within a second of SIGHUP, with or without --monitorLibrary.
      return child?.kill("SIGHUP") ?? false;
    },
    async restart() {
      if (mode !== "managed" || stopping) return false;
      restarting = true;
      try {
        if (child) await end(child);
        await start();
      } finally {
        restarting = false;
      }
      return true;
    },
    async close() {
      stopping = true;
      if (child) {
        const exited = new Promise<void>((resolve) => child!.once("exit", () => resolve()));
        child.kill("SIGTERM");
        await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
      }
    },
  };
}
