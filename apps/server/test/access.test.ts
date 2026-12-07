import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { READ_BY_POST } from "../src/modules/access/index.ts";
import { createAttemptLimit } from "../src/modules/access/service.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** The device cookie from a Set-Cookie header. */
function cookieFrom(headers: Record<string, unknown>): string {
  const header = String(headers["set-cookie"] ?? "");
  const value = /outpost_device=([^;]*)/.exec(header)?.[1] ?? "";
  return `outpost_device=${value}`;
}

const withCookie = (cookie: string, remoteAddress?: string) => ({ headers: { cookie }, ...(remoteAddress ? { remoteAddress } : {}) });

describe("the household PIN", () => {
  it("changes nothing until a PIN is set", async () => {
    app = await createTestApp();
    const state = await app.api("GET", "/api/access");
    expect(state.body.access).toMatchObject({ mode: "open", canChange: true, pinSetAt: null });
    expect((await app.api("POST", "/api/notes", { title: "Open" })).status).toBe(200);
  });

  it("lets every device read, and only an unlocked one change or delete", async () => {
    app = await createTestApp();
    const note = (await app.api("POST", "/api/notes", { title: "Before" })).body.note;
    const set = await app.api("POST", "/api/access/pin", { pin: "2468" });
    expect(set.status).toBe(200);
    expect(set.body.access).toMatchObject({ mode: "pin", canChange: true, unlockedDevices: 1 });
    expect(JSON.stringify(set.headers["set-cookie"])).toContain("HttpOnly");
    const unlocked = cookieFrom(set.headers);

    // A guest: reads, and is refused every kind of change.
    expect((await app.api("GET", `/api/notes/${note.id}`)).status).toBe(200);
    expect((await app.api("GET", "/api/access")).body.access).toMatchObject({ mode: "pin", canChange: false });
    for (const [method, url, body] of [
      ["POST", "/api/notes", { title: "Guest" }],
      ["PATCH", `/api/notes/${note.id}`, { title: "Changed" }],
      ["DELETE", `/api/notes/${note.id}`, undefined],
      ["PATCH", "/api/settings", { "downloads.concurrency": 3 }],
      ["POST", "/%61pi/notes", { title: "Escaped" }],
    ] as const) {
      const refused = await app.api(method, url, body);
      expect(refused.status, `${method} ${url}`).toBe(403);
      expect(refused.body.error.code).toBe("locked");
    }
    // A question asked by POST is still a read.
    expect((await app.api("POST", "/api/manage/plan", { action: "remove", items: [] })).body.error?.code).not.toBe("locked");

    // The device that set the PIN changes things.
    const changed = await app.api("PATCH", `/api/notes/${note.id}`, { title: "Changed" }, withCookie(unlocked));
    expect(changed.status).toBe(200);
    // The guard's own checks still apply to it.
    const noHeader = await app.app.inject({
      method: "POST",
      url: "/api/notes",
      headers: { host: "localhost", cookie: unlocked },
      payload: {},
    });
    expect(noHeader.statusCode).toBe(403);
    expect(noHeader.json().error.code).toBe("forbidden");
  });

  it("unlocks with the PIN, locks again, and says which is which", async () => {
    app = await createTestApp();
    await app.api("POST", "/api/access/pin", { pin: "13579" });
    const wrong = await app.api("POST", "/api/access/unlock", { pin: "0000" });
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.details.wrongPin).toBe(true);

    const right = await app.api("POST", "/api/access/unlock", { pin: "13579" });
    expect(right.body.access).toMatchObject({ canChange: true, unlockedDevices: 2 });
    const cookie = cookieFrom(right.headers);
    expect((await app.api("POST", "/api/notes", { title: "Unlocked" }, withCookie(cookie))).status).toBe(200);

    const locked = await app.api("POST", "/api/access/lock", {}, withCookie(cookie));
    expect(locked.body.access.canChange).toBe(false);
    expect((await app.api("POST", "/api/notes", { title: "Locked" }, withCookie(cookie))).body.error.code).toBe("locked");
  });

  it("asks for the PIN in use to change or remove it, and a new PIN locks every other device", async () => {
    app = await createTestApp();
    const first = cookieFrom((await app.api("POST", "/api/access/pin", { pin: "1111" })).headers);
    const second = cookieFrom((await app.api("POST", "/api/access/unlock", { pin: "1111" })).headers);

    expect((await app.api("POST", "/api/access/pin", { pin: "2222" }, withCookie(first))).status).toBe(400);
    expect((await app.api("POST", "/api/access/pin", { pin: "2222", current: "9999" }, withCookie(first))).status).toBe(403);
    // A guest cannot change it even knowing it: it unlocks first.
    expect((await app.api("POST", "/api/access/pin", { pin: "2222", current: "1111" })).body.error.code).toBe("locked");

    const changed = await app.api("POST", "/api/access/pin", { pin: "2222", current: "1111" }, withCookie(first));
    expect(changed.body.access).toMatchObject({ canChange: true, unlockedDevices: 1 });
    const firstNow = cookieFrom(changed.headers);
    expect((await app.api("POST", "/api/notes", {}, withCookie(second))).body.error.code).toBe("locked");
    expect((await app.api("POST", "/api/notes", {}, withCookie(firstNow))).status).toBe(200);

    expect((await app.api("POST", "/api/access/remove", { current: "1111" }, withCookie(firstNow))).status).toBe(403);
    const removed = await app.api("POST", "/api/access/remove", { current: "2222" }, withCookie(firstNow));
    expect(removed.body.access).toMatchObject({ mode: "open", canChange: true });
    expect((await app.api("POST", "/api/notes", {})).status).toBe(200);
  });

  it("refuses a PIN that is not 4 to 12 digits, and never shows it in the settings", async () => {
    app = await createTestApp();
    expect((await app.api("POST", "/api/access/pin", { pin: "12" })).status).toBe(400);
    expect((await app.api("POST", "/api/access/pin", { pin: "12ab" })).status).toBe(400);
    await app.api("POST", "/api/access/pin", { pin: "864213" });
    const settings = await app.api("GET", "/api/settings");
    expect(JSON.stringify(settings.body)).not.toContain("access.");
    const row = app.ctx.sqlite.prepare("SELECT value FROM settings WHERE key = 'access.pin'").get() as { value: string };
    expect(row.value).not.toContain("864213");
  });

  it("counts wrong PINs by address, an IPv6 device by its /64", async () => {
    app = await createTestApp();
    await app.api("POST", "/api/access/pin", { pin: "4321" });
    const from = (address: string) => ({ remoteAddress: address });
    for (let i = 0; i < 5; i += 1) {
      const wrong = await app.api("POST", "/api/access/unlock", { pin: "0000" }, from(`2001:db8:1:2::${i + 10}`));
      expect(wrong.status).toBe(403);
    }
    // The next address in the same /64 is the same device, and waits: even with the right PIN.
    const waiting = await app.api("POST", "/api/access/unlock", { pin: "4321" }, from("2001:db8:1:2::99"));
    expect(waiting.status).toBe(429);
    expect(Number(waiting.headers["retry-after"])).toBeGreaterThan(0);
    // Another network is not held up by it.
    expect((await app.api("POST", "/api/access/unlock", { pin: "4321" }, from("2001:db8:1:3::1"))).status).toBe(200);
  });

  it("allows a try a minute once the first few are spent", () => {
    const limit = createAttemptLimit({ burst: 2, perMinute: 1 });
    expect(limit.take("a", 0)).toEqual({ wait: 0, key: "a", shared: false });
    expect(limit.take("a", 0).wait).toBe(0);
    expect(limit.wait("a", 0)).toBe(60);
    expect(limit.take("a", 0).wait).toBe(60);
    expect(limit.wait("a", 60_000)).toBe(0);
    expect(limit.wait("b", 0)).toBe(0);
  });

  it("gives a try back when the PIN was right", () => {
    const limit = createAttemptLimit({ burst: 2, perMinute: 1 });
    expect(limit.take("a", 0).wait).toBe(0);
    const second = limit.take("a", 0);
    limit.refund(second.key, 0);
    expect(limit.wait("a", 0)).toBe(0);
    expect(limit.take("a", 0).wait).toBe(0);
    expect(limit.take("a", 0).wait).toBe(60);
  });

  it("keeps an address held however many other addresses try, in a table of bounded size", () => {
    const limit = createAttemptLimit({ burst: 2, perMinute: 1, addresses: 10 });
    limit.take("held", 0);
    limit.take("held", 0);
    const others = Array.from({ length: 1000 }, (_, i) => limit.take(`other-${i}`, 1000));
    expect(limit.size()).toBeLessThanOrEqual(11);
    expect(limit.wait("held", 1000)).toBeGreaterThan(0);
    // Those past the table share one count, and say so; a try is given back to the count it was taken from.
    const shared = others.filter((taken) => taken.shared);
    expect(shared.length).toBeGreaterThan(900);
    expect(new Set(shared.map((taken) => taken.key)).size).toBe(1);
    expect(shared.filter((taken) => taken.wait === 0)).toHaveLength(2);
    limit.refund(shared[0]!.key, 1000);
    expect(limit.take("other-999", 1000)).toMatchObject({ wait: 0, shared: true });
    // Addresses that no longer owe any wait make room again.
    expect(limit.take("new", 10 * 60_000)).toMatchObject({ wait: 0, shared: false });
    expect(limit.size()).toBeLessThanOrEqual(11);
  });

  it("is forgotten when Outpost starts with OUTPOST_FORGET_PIN", async () => {
    app = await createTestApp();
    await app.api("POST", "/api/access/pin", { pin: "5555" });
    const dir = app.dir;
    await app.app.close();
    app = undefined;
    const again = await createTestApp({ OUTPOST_FORGET_PIN: "true" }, dir);
    try {
      expect((await again.api("GET", "/api/access")).body.access.mode).toBe("open");
    } finally {
      await again.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not let a guest write the binder's record of what it was made from", async () => {
    app = await createTestApp();
    const set = await app.api("POST", "/api/access/pin", { pin: "2468" });
    const made = { parts: ["plans"], contentAt: 1, pages: 2 };
    const guest = await app.api("POST", "/api/household-binder/made", made);
    expect(guest.status).toBe(403);
    expect(guest.body.error.code).toBe("locked");
    expect((await app.api("POST", "/api/household-binder/made", made, withCookie(cookieFrom(set.headers)))).status).toBe(200);
  });

  it("admits a new device only when the PIN is typed on it, never on another device's say-so", async () => {
    // The owner's decision of 7 December 2026 (docs/security.md): no unlocked device admits another.
    // Only modules/access issues the device cookie, and there only after the PIN is checked in that request.
    const src = new URL("../src/", import.meta.url);
    const others: string[] = [];
    for (const name of fs.readdirSync(src, { recursive: true }) as string[]) {
      if (!name.endsWith(".ts") || name.split(path.sep).join("/").startsWith("modules/access/")) continue;
      const text = fs.readFileSync(new URL(name, src), "utf8");
      if (/outpost_device|DEVICE_COOKIE|access\.unlock\(/.test(text)) others.push(name);
    }
    expect(others).toEqual([]);

    // An unlocked device asking the access routes for anything without the PIN gets no new device in.
    app = await createTestApp();
    const owner = cookieFrom((await app.api("POST", "/api/access/pin", { pin: "2468" })).headers);
    for (const url of ["/api/access/unlock", "/api/access/pin", "/api/access/remove", "/api/access/lock-others"]) {
      const asked = await app.api("POST", url, {}, withCookie(owner));
      expect(/outpost_device=[^;]+/.test(String(asked.headers["set-cookie"] ?? "")), url).toBe(false);
    }
    expect((await app.api("GET", "/api/access", undefined, withCookie(owner))).body.access.unlockedDevices).toBe(1);
  });

  it("lets through by POST only routes that exist", async () => {
    app = await createTestApp();
    for (const url of READ_BY_POST) expect(app.app.hasRoute({ method: "POST", url }), url).toBe(true);
  });
});

/** Every route and its methods, from Fastify's printed tree of them. */
function routesOf(tree: string): Array<{ url: string; methods: string[] }> {
  const stack: string[] = [];
  const routes: Array<{ url: string; methods: string[] }> = [];
  for (const line of tree.split("\n")) {
    const at = line.indexOf("── ");
    if (at < 0) continue;
    const depth = Math.round((at - 1) / 4);
    const match = /^(\S+)(?: \(([^)]*)\))?/.exec(line.slice(at + 3));
    if (!match) continue;
    stack.length = depth;
    stack.push(match[1] ?? "");
    if (match[2]) routes.push({ url: stack.join(""), methods: match[2].split(", ") });
  }
  return routes;
}

describe("the household PIN on every route", () => {
  it("refuses a locked device every change on every route but the few that only read", async () => {
    app = await createTestApp();
    expect((await app.api("POST", "/api/access/pin", { pin: "2468" })).status).toBe(200);
    const routes = routesOf(app.app.printRoutes({ commonPrefix: false }));
    const open: string[] = [];
    let tried = 0;
    for (const { url, methods } of routes) {
      if (!url.startsWith("/api/")) continue;
      for (const method of methods) {
        if (["GET", "HEAD", "OPTIONS"].includes(method)) continue;
        if (method === "POST" && READ_BY_POST.has(url)) continue;
        tried += 1;
        const response = await app.app.inject({
          method: method as "POST",
          url: url.replace(/:[^/]+/g, "x").replace(/\*/g, "x"),
          headers: { host: "localhost", "x-outpost-request": "1", "content-type": "application/json" },
          payload: "{}",
        });
        let code: string | undefined;
        try {
          code = response.json().error?.code;
        } catch {
          code = undefined;
        }
        if (response.statusCode !== 403 || code !== "locked") open.push(`${method} ${url} -> ${response.statusCode} ${code ?? ""}`);
      }
    }
    expect(tried).toBeGreaterThan(100);
    expect(open).toEqual([]);
  });
});

describe("wrong PINs sent at once", () => {
  const from = (remoteAddress: string, cookie?: string) => ({ remoteAddress, ...(cookie ? { headers: { cookie } } : {}) });
  const outcome = (response: { status: number; headers: Record<string, unknown> }) => {
    const cookie = /outpost_device=([^;]+)/.exec(String(response.headers["set-cookie"] ?? ""));
    return { status: response.status, cookie: cookie !== null };
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts wrong PINs before they are checked, so many at once from one address are held to the limit", async () => {
    app = await createTestApp();
    await app.api("POST", "/api/access/pin", { pin: "7351" });
    const pins = [...Array.from({ length: 50 }, (_, i) => String(7000 + i)), "7351"];
    const results = (await Promise.all(pins.map((pin) => app!.api("POST", "/api/access/unlock", { pin }, from("192.168.1.66"))))).map(
      outcome,
    );
    const checked = results.filter((result) => result.status === 200 || result.status === 403);
    expect(checked.length).toBeLessThanOrEqual(5);
    expect(results.filter((result) => result.status === 429).length).toBeGreaterThanOrEqual(pins.length - 5);
    expect(results.filter((result) => result.status === 200).length).toBeLessThanOrEqual(1);
    for (const result of results) expect(result.cookie).toBe(result.status === 200);
    // Those refused unchecked were not counted; the address has what is left of its five, and no more.
    let wrong = results.filter((result) => result.status === 403).length;
    for (let i = 0; i < 10 && wrong < 5; i += 1) {
      expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.1.66"))).status).toBe(403);
      wrong += 1;
    }
    expect((await app.api("POST", "/api/access/unlock", { pin: "7351" }, from("192.168.1.66"))).status).toBe(429);
  });

  it("counts wrong PINs for changing and removing the PIN by the unlocked device, not its address", async () => {
    app = await createTestApp();
    const cookie = cookieFrom((await app.api("POST", "/api/access/pin", { pin: "2580" })).headers);
    const tries = Array.from({ length: 20 }, (_, i) =>
      i % 2 === 0
        ? app!.api("POST", "/api/access/pin", { pin: "1234", current: "0000" }, from(`192.168.1.${70 + i}`, cookie))
        : app!.api("POST", "/api/access/remove", { current: "0000" }, from(`192.168.1.${70 + i}`, cookie)),
    );
    let wrong = (await Promise.all(tries)).filter((result) => result.status === 403).length;
    expect(wrong).toBeLessThanOrEqual(5);
    // One after another, from yet more addresses, the device has only what is left of its five.
    for (let i = 0; i < 10; i += 1) {
      const result = await app.api("POST", "/api/access/remove", { current: "0000" }, from(`192.168.3.${i + 1}`, cookie));
      if (result.status === 429) {
        expect(result.body.error.message).toMatch(/^Too many wrong PINs from this device\./);
        break;
      }
      expect(result.status).toBe(403);
      wrong += 1;
    }
    expect(wrong).toBe(5);
    expect((await app.api("GET", "/api/access")).body.access.mode).toBe("pin");
    // The address those came from has its own five for unlocking.
    expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.1.70"))).status).toBe(403);
  });

  it("holds wrong PINs from all addresses together to a ceiling, while unlocked devices carry on", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    app = await createTestApp();
    const owner = cookieFrom((await app.api("POST", "/api/access/pin", { pin: "36925" })).headers);
    for (let i = 0; i < 30; i += 1) {
      expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from(`10.0.${i}.1`))).status).toBe(403);
    }
    const ceiling = await app.api("POST", "/api/access/unlock", { pin: "36925" }, from("10.1.0.1"));
    expect(outcome(ceiling)).toEqual({ status: 429, cookie: false });
    expect(ceiling.body.error.message).toBe(
      "Too many wrong PINs on this network. Try again in 60 seconds. A device that is already unlocked can still make changes.",
    );
    expect(ceiling.headers["retry-after"]).toBe("60");
    // The unlocked device still changes things, and can still change the PIN.
    expect((await app.api("POST", "/api/notes", { title: "Still here" }, withCookie(owner, "10.1.0.2"))).status).toBe(200);
    const changed = await app.api("POST", "/api/access/pin", { pin: "48260", current: "36925" }, withCookie(owner, "10.1.0.2"));
    expect(changed.status).toBe(200);
    // A minute later there is one more try for everyone.
    vi.setSystemTime(new Date("2026-12-01T12:01:00Z"));
    expect(outcome(await app.api("POST", "/api/access/unlock", { pin: "48260" }, from("10.1.0.3")))).toEqual({ status: 200, cookie: true });
  });

  it("lets an address that has given the right PIN before unlock past the network's ceiling, with its own five", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    app = await createTestApp();
    const owner = cookieFrom((await app.api("POST", "/api/access/pin", { pin: "36925" }, from("10.9.0.1"))).headers);
    // A household phone unlocked earlier, then locked out by "Lock every other device".
    expect((await app.api("POST", "/api/access/unlock", { pin: "36925" }, from("10.5.0.1"))).status).toBe(200);
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
    expect((await app.api("POST", "/api/access/lock-others", {}, withCookie(owner, "10.9.0.1"))).body.locked).toBe(1);
    for (let i = 0; i < 30; i += 1) {
      expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from(`10.0.${i}.1`))).status).toBe(403);
    }
    expect((await app.api("POST", "/api/access/unlock", { pin: "36925" }, from("10.1.0.1"))).body.error.message).toMatch(
      /^Too many wrong PINs on this network\./,
    );
    expect(outcome(await app.api("POST", "/api/access/unlock", { pin: "36925" }, from("10.5.0.1")))).toEqual({ status: 200, cookie: true });
    // Still held to its own five wrong ones, then one a minute.
    for (let i = 0; i < 5; i += 1) {
      expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("10.5.0.1"))).status).toBe(403);
    }
    const own = await app.api("POST", "/api/access/unlock", { pin: "36925" }, from("10.5.0.1"));
    expect(own.body.error.message).toMatch(/^Too many wrong PINs from this device\./);
    // Remembered for thirty days from the last right PIN, no longer.
    vi.setSystemTime(new Date("2027-01-10T12:01:00Z"));
    for (let i = 0; i < 30; i += 1) await app.api("POST", "/api/access/unlock", { pin: "0000" }, from(`10.2.${i}.1`));
    expect((await app.api("POST", "/api/access/unlock", { pin: "36925" }, from("10.5.0.1"))).body.error.message).toMatch(
      /^Too many wrong PINs on this network\./,
    );
  });

  it("lets each address have at most two PINs waiting, and refuses the rest uncounted", async () => {
    app = await createTestApp();
    await app.api("POST", "/api/access/pin", { pin: "8642" });
    const access = app.ctx.services.access;
    const check = access.check.bind(access);
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    access.check = async (candidate) => {
      await gate;
      return check(candidate);
    };
    let settled = 0;
    const tries = Array.from({ length: 6 }, () =>
      app!.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.4.1")).then((result) => {
        settled += 1;
        return result;
      }),
    );
    for (let i = 0; i < 500 && settled < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    open();
    const results = await Promise.all(tries);
    expect(results.filter((result) => result.status === 403)).toHaveLength(2);
    const busy = results.filter((result) => result.status === 429);
    expect(busy).toHaveLength(4);
    for (const result of busy) expect(result.body.error.message).toBe("Outpost is busy checking PINs. Try again in a few seconds.");
    access.check = check;
    // Those refused were not counted: three tries are left.
    for (let i = 0; i < 3; i += 1) {
      expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.4.1"))).status).toBe(403);
    }
    expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.4.1"))).status).toBe(429);
  });

  it("answers the right PIN that arrives while the PIN is being removed as there being none, and counts nothing", async () => {
    app = await createTestApp();
    const owner = cookieFrom((await app.api("POST", "/api/access/pin", { pin: "5173" })).headers);
    const access = app.ctx.services.access;
    const check = access.check.bind(access);
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let checks = 0;
    access.check = async (candidate) => {
      checks += 1;
      await gate;
      return check(candidate);
    };
    const removing = app.api("POST", "/api/access/remove", { current: "5173" }, withCookie(owner, "192.168.5.1"));
    for (let i = 0; i < 500 && checks < 1; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    const unlocking = app.api("POST", "/api/access/unlock", { pin: "5173" }, from("192.168.5.2"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    open();
    const [removed, unlocked] = await Promise.all([removing, unlocking]);
    expect(removed.body.access.mode).toBe("open");
    expect(unlocked.status).toBe(200);
    expect(unlocked.body.access).toMatchObject({ mode: "open", canChange: true });
    expect(unlocked.headers["set-cookie"]).toBeUndefined();
    expect(checks).toBe(1);
    access.check = check;
    // The address that sent it still has all five tries.
    await app.api("POST", "/api/access/pin", { pin: "6284" });
    for (let i = 0; i < 5; i += 1) {
      expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.5.2"))).status).toBe(403);
    }
  });

  it("checks one PIN at a time", async () => {
    app = await createTestApp();
    await app.api("POST", "/api/access/pin", { pin: "8642" });
    const access = app.ctx.services.access;
    const check = access.check.bind(access);
    let running = 0;
    let most = 0;
    access.check = async (candidate) => {
      running += 1;
      most = Math.max(most, running);
      try {
        return await check(candidate);
      } finally {
        running -= 1;
      }
    };
    await Promise.all(
      Array.from({ length: 8 }, (_, i) => app!.api("POST", "/api/access/unlock", { pin: "0000" }, from(`192.168.1.${100 + i}`))),
    );
    expect(most).toBe(1);
  });

  it("refuses PINs past those waiting to be checked without counting them", async () => {
    app = await createTestApp();
    await app.api("POST", "/api/access/pin", { pin: "8642" });
    const access = app.ctx.services.access;
    const check = access.check.bind(access);
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    access.check = async (candidate) => {
      await gate;
      return check(candidate);
    };
    let settled = 0;
    const tries = Array.from({ length: 20 }, (_, i) =>
      app!.api("POST", "/api/access/unlock", { pin: "0000" }, from(`192.168.2.${i + 1}`)).then((result) => {
        settled += 1;
        return result;
      }),
    );
    for (let i = 0; i < 500 && settled < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    open();
    const results = await Promise.all(tries);
    expect(results.filter((result) => result.status === 403)).toHaveLength(16);
    const busy = results.filter((result) => result.status === 429);
    expect(busy).toHaveLength(4);
    expect(busy[0]?.body.error.message).toBe("Outpost is busy checking PINs. Try again in a few seconds.");
    // A refused one cost its address nothing: it still has all five tries.
    const address = `192.168.2.${results.indexOf(busy[0]!) + 1}`;
    for (let i = 0; i < 5; i += 1) {
      expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from(address))).status).toBe(403);
    }
  });

  it("still lets the right PIN in after wrong ones, one after another, as before", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    app = await createTestApp();
    await app.api("POST", "/api/access/pin", { pin: "97531" });
    for (let i = 0; i < 4; i += 1) {
      expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.1.80"))).status).toBe(403);
    }
    const right = await app.api("POST", "/api/access/unlock", { pin: "97531" }, from("192.168.1.80"));
    expect(outcome(right)).toEqual({ status: 200, cookie: true });
    // The right PIN cost nothing: one wrong try is left, then the wait.
    expect((await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.1.80"))).status).toBe(403);
    const waiting = await app.api("POST", "/api/access/unlock", { pin: "97531" }, from("192.168.1.80"));
    expect(waiting.status).toBe(429);
    expect(waiting.headers["retry-after"]).toBe("60");
  });

  it("lets the right PIN in once the wait is over", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    app = await createTestApp();
    await app.api("POST", "/api/access/pin", { pin: "11235" });
    for (let i = 0; i < 5; i += 1) await app.api("POST", "/api/access/unlock", { pin: "0000" }, from("192.168.1.90"));
    const early = await app.api("POST", "/api/access/unlock", { pin: "11235" }, from("192.168.1.90"));
    expect(outcome(early)).toEqual({ status: 429, cookie: false });
    expect(early.body.error.message).toBe("Too many wrong PINs from this device. Try again in 60 seconds.");
    vi.setSystemTime(new Date("2026-12-01T12:00:59Z"));
    expect((await app.api("POST", "/api/access/unlock", { pin: "11235" }, from("192.168.1.90"))).status).toBe(429);
    vi.setSystemTime(new Date("2026-12-01T12:01:00Z"));
    expect(outcome(await app.api("POST", "/api/access/unlock", { pin: "11235" }, from("192.168.1.90")))).toEqual({
      status: 200,
      cookie: true,
    });
  });
});
