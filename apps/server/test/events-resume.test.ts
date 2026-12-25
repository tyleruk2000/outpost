/**
 * A tab that was away asks for what it missed (PF-8): the server keeps the latest events,
 * each with its place in the run, and a stream opened with the last place heard is sent
 * what was published after it, or told that it cannot be said.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AppEvent, EVENTS_KEPT, EventBus } from "../src/core/events.ts";
import { EVENTS_HEARTBEAT_MS } from "../src/modules/system/index.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

const page = (id: string): AppEvent => ({ type: "notes.changed", id });

describe("the events kept for a tab that was away", () => {
  it("gives what was published after a place, in order, each with its own place", () => {
    const bus = new EventBus();
    const start = bus.cursor;
    bus.publish(page("a"));
    const afterA = bus.cursor;
    bus.publish({ type: "settings.changed" });
    bus.publish(page("b"));
    expect(bus.since(start)?.map((each) => each.event)).toEqual([page("a"), { type: "settings.changed" }, page("b")]);
    expect(bus.since(afterA)?.map((each) => each.event)).toEqual([{ type: "settings.changed" }, page("b")]);
    expect(bus.since(afterA)?.at(-1)?.cursor).toBe(bus.cursor);
    expect(bus.since(bus.cursor)).toEqual([]);
  });

  it("gives a listener each event's place as it is published", () => {
    const bus = new EventBus();
    const heard: string[] = [];
    bus.subscribe((_event, cursor) => heard.push(cursor));
    bus.publish(page("a"));
    const first = bus.cursor;
    bus.publish(page("b"));
    expect(heard).toEqual([first, bus.cursor]);
  });

  it("cannot say what was missed from another run's place, a place not reached yet, or words that are no place", () => {
    const bus = new EventBus();
    bus.publish(page("a"));
    const [run, seq] = bus.cursor.split("-") as [string, string];
    expect(new EventBus().since(bus.cursor)).toBeNull();
    expect(bus.since(`${run}-${Number(seq) + 1}`)).toBeNull();
    for (const words of ["", "nonsense", `${run}-`, `${run}-x`, `${run}-1-2`, `${run}--1`, `${run}-1.5`])
      expect(bus.since(words)).toBeNull();
  });

  it("keeps the latest events only, and says so to a tab that last heard an earlier one", () => {
    const bus = new EventBus();
    const start = bus.cursor;
    bus.publish(page("first"));
    const afterFirst = bus.cursor;
    for (let n = 1; n < EVENTS_KEPT; n += 1) bus.publish(page(`p${n}`));
    expect(bus.since(start)).toHaveLength(EVENTS_KEPT);
    bus.publish(page("one more"));
    // The first event is no longer kept: a tab that had not heard it cannot be told; one that had, can.
    expect(bus.since(start)).toBeNull();
    expect(bus.since(afterFirst)).toHaveLength(EVENTS_KEPT);
  });

  it("keeps only the latest progress of each job and download, so a long download is not all it remembers", () => {
    const bus = new EventBus();
    const start = bus.cursor;
    bus.publish(page("renamed"));
    for (let n = 1; n <= EVENTS_KEPT * 2; n += 1) {
      bus.publish({ type: "job.updated", id: "j1", data: { state: "running", progress: { current: n } } });
      bus.publish({ type: "download.updated", id: "d1", data: { state: "running", bytes: n } });
    }
    bus.publish({ type: "job.updated", id: "j2", data: { state: "succeeded" } });
    expect(bus.since(start)?.map((each) => each.event)).toEqual([
      page("renamed"),
      { type: "job.updated", id: "j1", data: { state: "running", progress: { current: EVENTS_KEPT * 2 } } },
      { type: "download.updated", id: "d1", data: { state: "running", bytes: EVENTS_KEPT * 2 } },
      { type: "job.updated", id: "j2", data: { state: "succeeded" } },
    ]);
  });
});

describe("the live-events stream", () => {
  let app: TestApp | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  interface Heard {
    event: string;
    id: string;
    data: unknown;
  }

  /** Opens the stream as a tab does and gives what it has said so far, parsed. */
  async function listen(address: string, since?: string) {
    const controller = new AbortController();
    const response = await fetch(`${address}/api/events${since === undefined ? "" : `?since=${encodeURIComponent(since)}`}`, {
      headers: { "x-outpost-request": "1" },
      signal: controller.signal,
    });
    let text = "";
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    void (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          text += decoder.decode(value, { stream: true });
        }
      } catch {
        // Closed by the test.
      }
    })();
    const heard = (): Heard[] =>
      text
        .split("\n\n")
        .filter((block) => block.startsWith("event: "))
        .map((block) => {
          const field = (name: string) => block.match(new RegExp(`^${name}: (.*)$`, "m"))?.[1] ?? "";
          return { event: field("event"), id: field("id"), data: JSON.parse(field("data")) as unknown };
        });
    const until = async (count: number): Promise<Heard[]> => {
      for (let tries = 0; heard().length < count; tries += 1) {
        if (tries > 200) throw new Error(`the stream said ${heard().length} things, not ${count}: ${text}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return heard();
    };
    return { until, close: () => controller.abort() };
  }

  it("says first that nothing can be resumed, gives every event its place, and sends a tab that comes back what it missed", async () => {
    app = await createTestApp();
    const address = await app.app.listen({ port: 0, host: "127.0.0.1" });

    const first = await listen(address);
    const [opened] = await first.until(1);
    expect(opened).toEqual({ event: "stream.opened", id: app.ctx.events.cursor, data: { resumed: false } });
    app.ctx.events.publish(page("seen"));
    const seen = (await first.until(2))[1] as Heard;
    expect(seen).toEqual({ event: "notes.changed", id: app.ctx.events.cursor, data: { id: "seen" } });
    first.close();

    // Away: two things happen.
    app.ctx.events.publish(page("missed"));
    app.ctx.events.publish({ type: "supplies.changed" });

    const back = await listen(address, seen.id);
    const told = await back.until(3);
    expect(told.map((each) => [each.event, each.data])).toEqual([
      ["stream.opened", { resumed: true }],
      ["notes.changed", { id: "missed" }],
      ["supplies.changed", {}],
    ]);
    expect(told[0]?.id).toBe(seen.id);
    expect(told[2]?.id).toBe(app.ctx.events.cursor);
    // And what happens from then on follows as ever.
    app.ctx.events.publish(page("live"));
    expect((await back.until(4))[3]).toEqual({ event: "notes.changed", id: app.ctx.events.cursor, data: { id: "live" } });
    back.close();
  });

  it("says something a page can hear every so often, so that a tab notices a server gone silent without closing the stream", async () => {
    // Only the interval is the test's: the sockets are real.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      app = await createTestApp();
      const address = await app.app.listen({ port: 0, host: "127.0.0.1" });
      const stream = await listen(address);
      await stream.until(1);
      // Often enough that a page treating 45 s of silence as a lost server never mistakes a quiet one for it,
      // and below the minute a reverse proxy allows a quiet stream (nginx's default).
      expect(EVENTS_HEARTBEAT_MS).toBeLessThanOrEqual(20_000);
      vi.advanceTimersByTime(EVENTS_HEARTBEAT_MS);
      const beats = await stream.until(2);
      // An event, not a comment line: a comment never reaches the page's EventSource.
      expect(beats[1]).toEqual({ event: "stream.beat", id: "", data: {} });
      vi.advanceTimersByTime(EVENTS_HEARTBEAT_MS);
      expect((await stream.until(3))[2]?.event).toBe("stream.beat");
      stream.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells a tab whose place it does not know that it cannot say what was missed, and sends nothing old", async () => {
    app = await createTestApp();
    const address = await app.app.listen({ port: 0, host: "127.0.0.1" });
    app.ctx.events.publish(page("before"));
    for (const since of ["00000000-1", "nonsense", "x".repeat(200)]) {
      const stream = await listen(address, since);
      const [opened] = await stream.until(1);
      expect(opened).toEqual({ event: "stream.opened", id: app.ctx.events.cursor, data: { resumed: false } });
      app.ctx.events.publish(page("after"));
      expect((await stream.until(2)).map((each) => each.data)).toEqual([{ resumed: false }, { id: "after" }]);
      stream.close();
    }
  });
});
