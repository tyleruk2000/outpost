import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serverDownWords } from "@/components/server-down";
import { createQueryClient } from "@/lib/query-client";
import { ServerGate } from "./server-gate";

function show() {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ServerGate>
        <p>The app itself</p>
      </ServerGate>
    </QueryClientProvider>,
  );
}

const healthy = () => new Response(JSON.stringify({ status: "ok" }), { headers: { "content-type": "application/json" } });

/** A health check answered after `ms`, or given up when its signal says so. */
function answerAfter(ms: number) {
  return (_url: string, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(healthy()), ms);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new DOMException("The operation was aborted.", "AbortError"));
      });
    });
}

const browserTimeout = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");

beforeEach(() => {
  vi.useFakeTimers();
  // The browser's own timeout runs on a clock fake timers do not move; the app's fallback uses setTimeout.
  Object.defineProperty(AbortSignal, "timeout", { value: undefined, configurable: true, writable: true });
});

afterEach(() => {
  vi.useRealTimers();
  if (browserTimeout) Object.defineProperty(AbortSignal, "timeout", browserTimeout);
});

describe("starting up", () => {
  it("says in words that it is connecting, then that it is still waiting", async () => {
    vi.stubGlobal("fetch", vi.fn(answerAfter(60 * 60_000)));
    show();
    expect(screen.getByRole("status")).toHaveTextContent("Connecting to Outpost…");
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    expect(screen.getByRole("status")).toHaveTextContent(/^Still waiting for the server/);
    expect(screen.queryByText("The app itself")).not.toBeInTheDocument();
  });

  it("opens the app when a busy server takes 20 seconds over every answer", async () => {
    vi.stubGlobal("fetch", vi.fn(answerAfter(20_000)));
    show();
    await act(() => vi.advanceTimersByTimeAsync(21_000));
    expect(screen.queryByText("The server is not responding")).not.toBeInTheDocument();
    expect(screen.getByText("The app itself")).toBeInTheDocument();
  });

  it("comes back by itself when a stopped server starts again", async () => {
    const fetch = vi.fn(async (): Promise<Response> => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetch);
    show();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(screen.getByRole("heading", { level: 1, name: "The server is not responding" })).toBeInTheDocument();
    // On the computer Outpost runs on (the tests' page is at localhost), it says so.
    expect(screen.getByText("The Outpost app loaded, but its server on this computer is not answering.")).toBeInTheDocument();

    fetch.mockImplementation(async () => healthy());
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(screen.getByText("The app itself")).toBeInTheDocument();
  });
});

describe("the words when the server does not answer", () => {
  it("names the server's address when the app was opened from another device", () => {
    const words = serverDownWords({ hostname: "192.168.1.20", host: "192.168.1.20:8080" });
    expect(words.lead).toBe("The Outpost app loaded, but the Outpost server at 192.168.1.20:8080 is not answering.");
    expect(words.advice).toMatch(/computer it runs on is switched on/);
    expect(`${words.lead} ${words.advice}`).not.toMatch(/this computer|this device/);
  });

  it("says the server is on this computer only when it is", () => {
    for (const hostname of ["localhost", "127.0.0.1", "[::1]"]) {
      expect(serverDownWords({ hostname, host: `${hostname}:8080` }).lead).toBe(
        "The Outpost app loaded, but its server on this computer is not answering.",
      );
    }
  });
});
