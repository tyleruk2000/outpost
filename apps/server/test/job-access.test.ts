/**
 * Acting on a job (pausing, resuming, cancelling it) is held to the rule for starting a
 * job of its kind: a device that may not start one may not resume, pause or cancel one
 * either. Each job type declares that rule where it is registered.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./helpers.ts";

const lan = { OUTPOST_LAN_ACCESS: "true", OUTPOST_HOST: "0.0.0.0" };
const phone = { remoteAddress: "192.168.1.66" };
const apps: TestApp[] = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

async function started(env: Record<string, string>): Promise<TestApp> {
  const app = await createTestApp({ ...lan, ...env });
  apps.push(app);
  return app;
}

/** A job left as one stopped by an error, or paused, would be: nothing is running it. */
function leftJob(app: TestApp, type: string, state: "failed" | "paused" | "queued", payload: Record<string, unknown> = {}): string {
  const id = `left-${type}-${state}`;
  const now = Date.now();
  // A queued one is not due for an hour, so nothing starts it.
  const runAfter = state === "queued" ? now + 3_600_000 : 0;
  app.ctx.sqlite
    .prepare(
      "INSERT INTO jobs (id, type, queue, state, title, payload, run_after, created_at, updated_at, attempts) VALUES (?, ?, 'left', ?, 'Left as it was', ?, ?, ?, ?, 1)",
    )
    .run(id, type, state, JSON.stringify(payload), runAfter, now, now);
  return id;
}

const stateOf = (app: TestApp, id: string) =>
  (app.ctx.sqlite.prepare("SELECT state FROM jobs WHERE id = ?").get(id) as { state: string }).state;

describe("acting on a job", () => {
  it("refuses another device resuming, pausing or cancelling an erase, in the words the erase itself is refused in", async () => {
    const app = await started({});
    await app.api("POST", "/api/notes", { title: "Family plan" });
    const notes = () => (app.ctx.sqlite.prepare("SELECT count(*) AS n FROM notes").get() as { n: number }).n;

    const start = await app.api("POST", "/api/manage/cleanup/everything", { confirm: "erase everything" }, phone);
    expect(start.status).toBe(403);

    const failed = leftJob(app, "manage.erase", "failed");
    const resumed = await app.api("POST", `/api/jobs/${failed}/resume`, undefined, phone);
    expect(resumed.status).toBe(403);
    expect(resumed.body.error.message).toBe(start.body.error.message);
    expect((await app.api("POST", `/api/jobs/${failed}/cancel`, undefined, phone)).status).toBe(403);
    expect(stateOf(app, failed)).toBe("failed");

    const paused = leftJob(app, "manage.erase", "paused");
    expect((await app.api("POST", `/api/jobs/${paused}/resume`, undefined, phone)).status).toBe(403);
    expect((await app.api("POST", `/api/jobs/${paused}/cancel`, undefined, phone)).status).toBe(403);
    // A forwarded request is not this computer's, as at the start route.
    expect(
      (await app.api("POST", `/api/jobs/${paused}/resume`, undefined, { headers: { "x-forwarded-for": "192.168.1.66" } })).status,
    ).toBe(403);
    expect(stateOf(app, paused)).toBe("paused");
    await app.ctx.jobs.whenIdle();
    expect(notes()).toBe(1);

    // At the computer itself it may be cancelled.
    expect((await app.api("POST", `/api/jobs/${paused}/cancel`)).status).toBe(200);
    expect((await app.api("POST", `/api/jobs/${failed}/cancel`)).status).toBe(200);
    expect(notes()).toBe(1);
  });

  it("holds every kind of job to the rule its type declares, and only the kinds started at the computer are held back", async () => {
    // Scanning is opened to every device unless this is set; with it, the scan is held to the computer too.
    const app = await started({ OUTPOST_NETWORK_SCAN_LOCAL_ONLY: "true" });
    const held: string[] = [];
    for (const type of app.ctx.jobs.registeredTypes().sort()) {
      const id = leftJob(app, type, "paused");
      const remote = await app.api("POST", `/api/jobs/${id}/cancel`, undefined, phone);
      if (remote.status === 403) {
        held.push(type);
        expect(remote.body.error.message, type).toMatch(/computer Outpost runs on/);
        expect((await app.api("POST", `/api/jobs/${id}/resume`, undefined, phone)).status, type).toBe(403);
        expect(stateOf(app, id), type).toBe("paused");
        const waiting = leftJob(app, type, "queued");
        expect((await app.api("POST", `/api/jobs/${waiting}/pause`, undefined, phone)).status, type).toBe(403);
        expect((await app.api("POST", `/api/jobs/${waiting}/cancel`)).status, type).toBe(200);
        expect((await app.api("POST", `/api/jobs/${id}/cancel`)).status, type).toBe(200);
      } else {
        expect(remote.status, type).toBe(200);
      }
      expect(stateOf(app, id), type).toBe("cancelled");
    }
    expect(held).toEqual(["database.vacuum", "manage.erase", "network.scan", "update.apply", "update.prepare"]);
  });

  it("lets every device act on those jobs when whoever started Outpost allowed it", async () => {
    const app = await started({ OUTPOST_ALLOW_REMOTE_ERASE: "true" });
    for (const type of ["manage.erase", "update.apply", "update.prepare", "database.vacuum"]) {
      const id = leftJob(app, type, "paused");
      expect((await app.api("POST", `/api/jobs/${id}/cancel`, undefined, phone)).status, type).toBe(200);
    }
  });

  it("holds compacting the database in a clean-up to the rule for reclaiming its space", async () => {
    const app = await started({});
    const reclaim = await app.api("POST", "/api/database/reclaim", undefined, phone);
    expect(reclaim.status).toBe(403);
    const start = await app.api("POST", "/api/manage/cleanup/derived", { steps: ["vectors", "compact"] }, phone);
    expect(start.status).toBe(403);
    expect(start.body.error.message).toBe(reclaim.body.error.message);

    const compacting = leftJob(app, "manage.derived", "paused", { steps: ["vectors", "compact"] });
    expect((await app.api("POST", `/api/jobs/${compacting}/resume`, undefined, phone)).status).toBe(403);
    expect((await app.api("POST", `/api/jobs/${compacting}/cancel`, undefined, phone)).status).toBe(403);
    expect((await app.api("POST", `/api/jobs/${compacting}/cancel`)).status).toBe(200);

    // Clearing and rebuilding search data alone stays open to every device.
    const clearing = leftJob(app, "manage.derived", "failed", { steps: ["vectors"] });
    expect((await app.api("POST", `/api/jobs/${clearing}/cancel`, undefined, phone)).status).toBe(200);
  });

  it("names a job it does not have", async () => {
    const app = await started({});
    expect((await app.api("POST", "/api/jobs/nothing-here/resume", undefined, phone)).status).toBe(404);
  });
});
