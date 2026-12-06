/**
 * One Outpost to a data folder: a second server started on a folder in use stops before
 * it opens the database, names the one already running, and leaves its work alone. A
 * lock left by a process that died does not stop the next start.
 */
import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AlreadyRunning, takeInstanceLock } from "../src/core/instance-lock.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const apps: TestApp[] = [];
const children: ChildProcess[] = [];

afterEach(async () => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  for (const app of apps.splice(0)) await app.close();
});

const LOCK_MODULE = path.join(import.meta.dirname, "../src/core/instance-lock.ts");

/** Another process holding the lock on `dataDir`, as a running Outpost would. */
async function holder(dataDir: string): Promise<ChildProcess> {
  const script = `import { takeInstanceLock } from ${JSON.stringify(LOCK_MODULE)};
const lock = takeInstanceLock(${JSON.stringify(dataDir)});
lock.noteAddress("http://localhost:8123");
process.stdout.write("locked\\n");
setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  await new Promise<void>((resolve, reject) => {
    child.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("locked")) resolve();
    });
    child.on("exit", (code) => reject(new Error(`the holder exited with ${code}`)));
  });
  return child;
}

describe("one Outpost to a data folder", () => {
  it("refuses a second server on the same folder before it touches the first one's jobs", async () => {
    const first = await createTestApp({ OUTPOST_LOG_LEVEL: "silent" });
    apps.push(first);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    first.ctx.jobs.register("test.slow", {
      queue: "test",
      access: "anyone",
      async run() {
        await gate;
        return {};
      },
    });
    const job = first.ctx.jobs.enqueue("test.slow", {}, { title: "Slow" });
    await expect.poll(() => first.ctx.jobs.get(job.id)?.state).toBe("running");

    const second = createTestApp({ OUTPOST_LOG_LEVEL: "silent" }, first.dir);
    await expect(second).rejects.toBeInstanceOf(AlreadyRunning);
    await expect(second).rejects.toThrow(/Outpost is already running with this data folder/);

    const row = first.ctx.jobs.get(job.id);
    expect(row?.state).toBe("running");
    expect(row?.interruptions).toBe(0);
    expect(row?.progressMessage).toBeNull();
    release();
    await expect.poll(() => first.ctx.jobs.get(job.id)?.state).toBe("succeeded");
  });

  it("starts on the folder once the first has stopped", async () => {
    const first = await createTestApp({ OUTPOST_LOG_LEVEL: "silent" });
    await first.close();
    const again = await createTestApp({ OUTPOST_LOG_LEVEL: "silent" }, first.dir);
    apps.push(again);
    expect((await again.api("GET", "/api/health")).status).toBe(200);
  });

  it("is refused while another process holds the folder, naming where that one answers", async () => {
    const dir = tempDir("outpost-lock-");
    const dataDir = path.join(dir, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    await holder(dataDir);
    let refused: unknown;
    try {
      takeInstanceLock(dataDir);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(AlreadyRunning);
    expect((refused as AlreadyRunning).address).toBe("http://localhost:8123");
    expect((refused as Error).message).toMatch(/already running with this data folder.*http:\/\/localhost:8123/s);
    // Nothing of the database was opened or made.
    expect(fs.existsSync(path.join(dataDir, "outpost.db"))).toBe(false);
  });

  it("takes over a lock left by a process that was killed", async () => {
    const dir = tempDir("outpost-lock-");
    const dataDir = path.join(dir, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    const child = await holder(dataDir);
    const gone = new Promise((resolve) => child.on("exit", resolve));
    child.kill("SIGKILL");
    await gone;
    const app = await createTestApp({ OUTPOST_LOG_LEVEL: "silent" }, dir);
    apps.push(app);
    expect((await app.api("GET", "/api/health")).status).toBe(200);
  });
});
