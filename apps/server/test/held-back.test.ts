/**
 * Wrong household PINs are held back across a restart (outpost-wkri): a guesser cannot
 * start the count again by restarting Outpost, or by waiting for it to restart. The
 * counts are written as each try is taken, so a hard stop keeps them too; and a clock
 * set backwards or forwards neither locks a device out for an absurd time nor lifts a
 * hold-back that should still be there.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const apps: TestApp[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  vi.useRealTimers();
});

const from = (remoteAddress: string, cookie?: string) => ({ remoteAddress, ...(cookie ? { headers: { cookie } } : {}) });

function cookieFrom(headers: Record<string, unknown>): string {
  const value = /outpost_device=([^;]*)/.exec(String(headers["set-cookie"] ?? ""))?.[1] ?? "";
  return `outpost_device=${value}`;
}

async function start(dir: string): Promise<TestApp> {
  const app = await createTestApp({}, dir, { voacapData: false });
  apps.push(app);
  return app;
}

/** Closes a server started with `start`, as a restart does. */
async function stop(app: TestApp): Promise<void> {
  apps.splice(apps.indexOf(app), 1);
  await app.close();
}

const at = (iso: string) => vi.setSystemTime(new Date(iso));

describe("wrong PINs across a restart", () => {
  it("keeps an address held back after Outpost restarts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("2026-12-07T12:00:00Z");
    const dir = tempDir("held-back-");
    let app = await start(dir);
    await app.api("POST", "/api/access/pin", { pin: "4826" }, from("192.168.1.2"));
    for (let i = 0; i < 5; i += 1) {
      expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.1.50"))).status).toBe(403);
    }
    await stop(app);

    app = await start(dir);
    // Even the right PIN waits: the five were spent before the restart.
    const held = await app.api("POST", "/api/access/unlock", { pin: "4826" }, from("192.168.1.50"));
    expect(held.status).toBe(429);
    expect(held.body.error.message).toBe("Too many wrong PINs from this device. Try again in 60 seconds.");
    // Another address is not held up by it.
    expect((await app.api("POST", "/api/access/unlock", { pin: "4826" }, from("192.168.1.51"))).status).toBe(200);
    // And the wait ends as it would have without the restart.
    at("2026-12-07T12:01:00Z");
    expect((await app.api("POST", "/api/access/unlock", { pin: "4826" }, from("192.168.1.50"))).status).toBe(200);
  });

  it("keeps a device's count for changing the PIN after a restart", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("2026-12-07T12:00:00Z");
    const dir = tempDir("held-back-");
    let app = await start(dir);
    const cookie = cookieFrom((await app.api("POST", "/api/access/pin", { pin: "2580" })).headers);
    for (let i = 0; i < 5; i += 1) {
      expect((await app.api("POST", "/api/access/remove", { current: "0000" }, from("192.168.1.9", cookie))).status).toBe(403);
    }
    await stop(app);
    app = await start(dir);
    const held = await app.api("POST", "/api/access/remove", { current: "2580" }, from("192.168.1.9", cookie));
    expect(held.status).toBe(429);
    expect((await app.api("GET", "/api/access")).body.access.mode).toBe("pin");
  });

  it("keeps the network's ceiling after a restart, and the addresses that gave the right PIN lately", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("2026-12-07T12:00:00Z");
    const dir = tempDir("held-back-");
    let app = await start(dir);
    const owner = cookieFrom((await app.api("POST", "/api/access/pin", { pin: "36925" }, from("10.9.0.1"))).headers);
    // A household phone that unlocked before, then was locked by "Lock every other device".
    expect((await app.api("POST", "/api/access/unlock", { pin: "36925" }, from("10.5.0.1"))).status).toBe(200);
    expect((await app.api("POST", "/api/access/lock-others", {}, from("10.9.0.1", owner))).body.locked).toBe(1);
    for (let i = 0; i < 30; i += 1) {
      expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from(`10.0.${i}.1`))).status).toBe(403);
    }
    await stop(app);

    app = await start(dir);
    const ceiling = await app.api("POST", "/api/access/unlock", { pin: "36925" }, from("10.1.0.1"));
    expect(ceiling.status).toBe(429);
    expect(ceiling.body.error.message).toMatch(/^Too many wrong PINs on this network\./);
    // The phone is still remembered, so it is not held to the ceiling.
    expect((await app.api("POST", "/api/access/unlock", { pin: "36925" }, from("10.5.0.1"))).status).toBe(200);
  });

  it("has the count on the disk as soon as a wrong PIN is tried, so a hard stop keeps it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("2026-12-07T12:00:00Z");
    const dir = tempDir("held-back-");
    let app = await start(dir);
    await app.api("POST", "/api/access/pin", { pin: "4826" });
    for (let i = 0; i < 5; i += 1) await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.1.50"));
    // What is on the disk now, while the server runs, is what a power cut would leave.
    const folder = path.join(dir, "data", "held-back");
    const before = Object.fromEntries(fs.readdirSync(folder).map((name) => [name, fs.readFileSync(path.join(folder, name))]));
    await stop(app);
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder);
    for (const [name, bytes] of Object.entries(before)) fs.writeFileSync(path.join(folder, name), bytes);

    app = await start(dir);
    expect((await app.api("POST", "/api/access/unlock", { pin: "4826" }, from("192.168.1.50"))).status).toBe(429);
  });

  it("does not hold an address back for long after the clock is set backwards", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("2026-12-07T12:00:00Z");
    const dir = tempDir("held-back-");
    let app = await start(dir);
    await app.api("POST", "/api/access/pin", { pin: "4826" });
    for (let i = 0; i < 5; i += 1) await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.1.50"));
    await stop(app);

    // A Pi without a clock battery may start a year behind.
    at("2025-12-07T12:00:00Z");
    app = await start(dir);
    const held = await app.api("POST", "/api/access/unlock", { pin: "4826" }, from("192.168.1.50"));
    expect(held.status).toBe(429);
    expect(Number(held.headers["retry-after"])).toBeLessThanOrEqual(60);
    at("2025-12-07T12:01:00Z");
    expect((await app.api("POST", "/api/access/unlock", { pin: "4826" }, from("192.168.1.50"))).status).toBe(200);
  });

  it("does not hold an address back for long when the clock goes backwards while Outpost runs", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("2026-12-07T12:00:00Z");
    const app = await start(tempDir("held-back-"));
    await app.api("POST", "/api/access/pin", { pin: "4826" });
    for (let i = 0; i < 5; i += 1) await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.1.50"));
    at("2026-12-07T11:00:00Z");
    const held = await app.api("POST", "/api/access/unlock", { pin: "4826" }, from("192.168.1.50"));
    expect(held.status).toBe(429);
    expect(Number(held.headers["retry-after"])).toBeLessThanOrEqual(60);
    at("2026-12-07T11:01:00Z");
    expect((await app.api("POST", "/api/access/unlock", { pin: "4826" }, from("192.168.1.50"))).status).toBe(200);
  });

  it("keeps only counts that still matter, in a bounded file", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("2026-12-07T12:00:00Z");
    const dir = tempDir("held-back-");
    const app = await start(dir);
    await app.api("POST", "/api/access/pin", { pin: "4826" });
    for (let i = 0; i < 5; i += 1) await app.api("POST", "/api/access/unlock", { pin: "0000" }, from(`192.168.2.${i + 1}`));
    const file = path.join(dir, "data", "held-back", "pin.json");
    expect(fs.readFileSync(file, "utf8")).toContain("192.168.2.1");
    // Once every count is full again, nothing about those addresses is kept.
    at("2026-12-07T13:00:00Z");
    await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.3.1"));
    const kept = fs.readFileSync(file, "utf8");
    expect(kept).not.toContain("192.168.2.");
    expect(kept).toContain("192.168.3.1");
  });

  it("starts with no counts from a file that is damaged or not its own, and says so", async () => {
    const dir = tempDir("held-back-");
    fs.mkdirSync(path.join(dir, "data", "held-back"), { recursive: true });
    fs.writeFileSync(path.join(dir, "data", "held-back", "pin.json"), "{ not json");
    const app = await start(dir);
    await app.api("POST", "/api/access/pin", { pin: "4826" });
    expect((await app.api("POST", "/api/access/unlock", { pin: "4826" }, from("192.168.1.50"))).status).toBe(200);
  });
});
