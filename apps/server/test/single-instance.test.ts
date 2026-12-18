/**
 * One Outpost to a data folder: a second server started on a folder in use stops before
 * it opens the database, names the one already running, and leaves its work alone. A
 * lock left by a process that died does not stop the next start.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../src/core/errors.ts";
import { openRegularFile } from "../src/core/fs-safe.ts";
import {
  AlreadyRunning,
  answersAt,
  folderInUse,
  INSTANCE_FILE,
  LOCK_FILE,
  proofFor,
  readInstanceRecord,
  safeAddress,
  secondStart,
  serverAddress,
  takeInstanceLock,
} from "../src/core/instance-lock.ts";
import { storageLocations } from "../src/db/schema.ts";
import { createTestApp, type TestApp } from "./helpers.ts";
import { tempDir } from "./temp.ts";

const apps: TestApp[] = [];
const children: ChildProcess[] = [];

afterEach(async () => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  for (const app of apps.splice(0)) await app.close();
});

const LOCK_MODULE = path.join(import.meta.dirname, "../src/core/instance-lock.ts");

/**
 * Another process holding the lock on `dataDir`, as a running Outpost would. It notes
 * `address` at once, or after `laterMs` (still starting until then), or never when null.
 */
async function holder(dataDir: string, address: string | null = "http://localhost:8123", laterMs = 0): Promise<ChildProcess> {
  const note = address === null ? "" : `setTimeout(() => lock.noteAddress(${JSON.stringify(address)}), ${laterMs});`;
  const script = `import { takeInstanceLock } from ${JSON.stringify(LOCK_MODULE)};
const lock = takeInstanceLock(${JSON.stringify(dataDir)});
${laterMs === 0 && address !== null ? `lock.noteAddress(${JSON.stringify(address)});` : note}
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

/** Whether another process finds `dataDir` taken, asked from a fresh process. */
function takenFromOutside(dataDir: string): boolean {
  const script = `import { folderInUse } from ${JSON.stringify(LOCK_MODULE)};
process.stdout.write(folderInUse(${JSON.stringify(dataDir)}) ? "taken" : "free");`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout === "taken";
}

function freshDataDir(): string {
  const dataDir = path.join(tempDir("outpost-lock-"), "data");
  fs.mkdirSync(dataDir, { recursive: true });
  return dataDir;
}

/**
 * A stand-in for a running Outpost's health check. Given the data folder, it answers a
 * challenge with the proof the Outpost holding that folder would give; without, it cannot.
 */
async function healthServer(dataDir?: string, host = "127.0.0.1"): Promise<{ url: string; close(): Promise<void> }> {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== "/api/health") return response.writeHead(404).end();
    const challenge = url.searchParams.get("challenge");
    const token = dataDir ? readInstanceRecord(dataDir)?.token : null;
    const proof = challenge && token ? proofFor(token, challenge) : "0".repeat(64);
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "ok", proof }));
  });
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const { port } = server.address() as AddressInfo;
  return { url: serverAddress(host, port), close: () => new Promise((resolve) => server.close(() => resolve())) };
}

/**
 * An address of one network link on this machine that can be listened on, the link named after
 * a "%" as a server is given it ("fe80::1%lo0"); undefined where there is none (a container
 * without IPv6), and the tests that listen on one are skipped.
 */
async function linkAddress(): Promise<string | undefined> {
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    for (const entry of addresses ?? []) {
      if (entry.family !== "IPv6" || !/^fe80:/i.test(entry.address) || !/^[A-Za-z0-9._~-]+$/.test(name)) continue;
      const host = `${entry.address}%${name}`;
      const server = http.createServer();
      const listens = await new Promise<boolean>((resolve) => {
        server.once("error", () => resolve(false));
        server.listen(0, host, () => resolve(true));
      });
      if (!listens) continue;
      await new Promise((resolve) => server.close(resolve));
      return host;
    }
  }
  return undefined;
}
const LINK = await linkAddress();

const refusal = (dataDir: string): AlreadyRunning => {
  try {
    takeInstanceLock(dataDir).release();
  } catch (error) {
    if (error instanceof AlreadyRunning) return error;
    throw error;
  }
  throw new Error("the folder was not taken");
};

describe("what the running one says of itself", () => {
  it("says it is starting once it has the folder, where it answers once it does, and clears it when it stops", () => {
    const dataDir = freshDataDir();
    const lock = takeInstanceLock(dataDir);
    const token = expect.stringMatching(/^[0-9a-f]{64}$/);
    expect(readInstanceRecord(dataDir)).toEqual({ pid: process.pid, state: "starting", address: null, token });
    const first = readInstanceRecord(dataDir)?.token;
    lock.noteAddress("http://localhost:8080");
    expect(readInstanceRecord(dataDir)).toEqual({ pid: process.pid, state: "ready", address: "http://localhost:8080", token: first });
    if (process.platform !== "win32") expect(fs.statSync(path.join(dataDir, INSTANCE_FILE)).mode & 0o777).toBe(0o600);
    lock.release();
    expect(fs.existsSync(path.join(dataDir, INSTANCE_FILE))).toBe(false);
    lock.release();
  });

  it("carries on when it cannot write or remove that note", () => {
    const dataDir = freshDataDir();
    const warnings: string[] = [];
    const lock = takeInstanceLock(dataDir, (message) => warnings.push(message));
    // Something in the way of the note, that cannot be replaced or removed as a file.
    fs.rmSync(path.join(dataDir, INSTANCE_FILE));
    fs.mkdirSync(path.join(dataDir, INSTANCE_FILE, "in-the-way"), { recursive: true });
    expect(() => lock.noteAddress("http://localhost:8080")).not.toThrow();
    expect(() => lock.release()).not.toThrow();
    expect(warnings.length).toBe(2);
    expect(takenFromOutside(dataDir)).toBe(false);
  });

  it("writes the address it listens at so that it reads back, an IPv6 one in brackets", () => {
    expect(serverAddress("0.0.0.0", 8080)).toBe("http://localhost:8080");
    expect(serverAddress("::", 8080)).toBe("http://localhost:8080");
    expect(serverAddress("127.0.0.1", 8081)).toBe("http://127.0.0.1:8081");
    expect(serverAddress("::1", 8080)).toBe("http://[::1]:8080");
    for (const host of ["0.0.0.0", "::", "127.0.0.1", "::1", "outpost.local"]) {
      const address = serverAddress(host, 8080);
      expect(safeAddress(address), host).toBe(address);
    }
    const dataDir = freshDataDir();
    const lock = takeInstanceLock(dataDir);
    lock.noteAddress(serverAddress("::1", 8080));
    expect(readInstanceRecord(dataDir)?.address).toBe("http://[::1]:8080");
    lock.release();
  });

  it("notes an address of one network link with the link in it, as a URL writes it, and names it to a second start", () => {
    // "fe80::1%en0" is reached only through the link named after the "%", which a URL writes as "%25" (RFC 6874).
    expect(serverAddress("fe80::1%en0", 8080)).toBe("http://[fe80::1%25en0]:8080");
    expect(serverAddress("fe80::1c2d:3e4f:5a6b:7c8d%12", 8081)).toBe("http://[fe80::1c2d:3e4f:5a6b:7c8d%2512]:8081");
    for (const host of ["fe80::1%en0", "fe80::1%lo0", "fe80::1c2d:3e4f:5a6b:7c8d%12", "fe80::1%br-1f2e3d.4_5"]) {
      const address = serverAddress(host, 8080);
      expect(safeAddress(address), host).toBe(address);
    }
    const dataDir = freshDataDir();
    const lock = takeInstanceLock(dataDir);
    lock.noteAddress(serverAddress("fe80::1%en0", 8080));
    expect(readInstanceRecord(dataDir)).toMatchObject({ state: "ready", address: "http://[fe80::1%25en0]:8080" });
    const refused = refusal(dataDir);
    expect(refused.address).toBe("http://[fe80::1%25en0]:8080");
    expect(refused.message).toContain(", at http://[fe80::1%25en0]:8080. Use that one");
    lock.release();
  });

  it("reads its note only when it is a small regular file", () => {
    const tooLarge = freshDataDir();
    fs.writeFileSync(path.join(tooLarge, INSTANCE_FILE), `{"pid":1,"state":"ready","pad":"${"x".repeat(64 * 1024)}"}`);
    expect(readInstanceRecord(tooLarge)).toBeNull();
    const linked = freshDataDir();
    const elsewhere = path.join(freshDataDir(), "note.json");
    fs.writeFileSync(elsewhere, '{"pid":1,"state":"ready","address":"http://localhost:8080"}');
    fs.symlinkSync(elsewhere, path.join(linked, INSTANCE_FILE));
    expect(readInstanceRecord(linked)).toBeNull();
    if (process.platform !== "win32") {
      // A pipe nothing writes to would hold a read for ever.
      const piped = freshDataDir();
      expect(spawnSync("mkfifo", [path.join(piped, INSTANCE_FILE)]).status).toBe(0);
      expect(readInstanceRecord(piped)).toBeNull();
    }
  });

  it("proves through its health check that it holds the folder, without giving away what it proves with", async () => {
    const app = await createTestApp({ OUTPOST_LOG_LEVEL: "silent" });
    apps.push(app);
    const token = readInstanceRecord(app.ctx.config.dataDir)?.token as string;
    const challenge = "a1".repeat(16);
    const answer = await app.api("GET", `/api/health?challenge=${challenge}`);
    expect(answer.status).toBe(200);
    expect(answer.body.proof).toBe(proofFor(token, challenge));
    expect(JSON.stringify(answer.body)).not.toContain(token);
    expect((await app.api("GET", "/api/health")).body.proof).toBeUndefined();
    expect((await app.api("GET", "/api/health?challenge=not-hex")).status).toBe(400);
  });

  it("reads back only a plain address", () => {
    expect(safeAddress("http://localhost:8080")).toBe("http://localhost:8080");
    expect(safeAddress("https://192.168.1.20:8443/")).toBe("https://192.168.1.20:8443");
    expect(safeAddress("http://[::1]:8080")).toBe("http://[::1]:8080");
    expect(safeAddress("https://[FE80::1%25en0]:8443/")).toBe("https://[fe80::1%25en0]:8443");
    for (const bad of [
      "file:///etc/passwd",
      "http://a@localhost:8080",
      "http://localhost:8080/x",
      "http://localhost:8080?a=1",
      "http://localhost:8080/#a",
      "javascript:alert(1)",
      "http://localhost:8080 & calc",
      // An address of one network link, other than as Outpost writes it.
      "http://[fe80::1%en0]:8080",
      "http://[fe80::1%25en0]:8080/x",
      "http://[fe80::1%25en0]:8080?a=1",
      "http://a@[fe80::1%25en0]:8080",
      "http://[fe80::1%25]:8080",
      "http://[fe80::1%25en0%26calc]:8080",
      "http://[fe80::1%25en0 & calc]:8080",
      "http://[fe80::1%25%USERNAME%]:8080",
      "http://[not-an-address%25en0]:8080",
      "http://[fe80::1%25en0]:99999",
      "http://[fe80::1%25en0]:8080 & calc",
      "file://[fe80::1%25en0]:8080",
      8080,
      null,
    ]) {
      expect(safeAddress(bad), String(bad)).toBeNull();
    }
  });
});

describe("a second start", () => {
  const opened: string[] = [];
  const open = async (address: string) => {
    opened.push(address);
  };
  afterEach(() => {
    opened.length = 0;
  });

  it("opens the running one when its launcher asks for the browser, and leaves with success", async () => {
    const dataDir = freshDataDir();
    const health = await healthServer(dataDir);
    await holder(dataDir, health.url);
    const outcome = await secondStart(refusal(dataDir), { openWanted: true, open });
    expect(outcome).toMatchObject({ exitCode: 0, opened: health.url });
    expect(outcome.lines.join(" ")).toMatch(/already running with this data folder.*Opening it in your browser/s);
    expect(opened).toEqual([health.url]);
    await health.close();
  });

  it.skipIf(!LINK)("opens the running one at an address of one network link (fe80::…%en0)", async () => {
    const dataDir = freshDataDir();
    const health = await healthServer(dataDir, LINK);
    expect(health.url).toMatch(/^http:\/\/\[fe80:[0-9a-f:]*%25[A-Za-z0-9._~-]+\]:\d+$/);
    await holder(dataDir, health.url);
    const refused = refusal(dataDir);
    expect(refused.address).toBe(health.url);
    const outcome = await secondStart(refused, { openWanted: true, open });
    expect(outcome).toMatchObject({ exitCode: 0, opened: health.url });
    expect(outcome.lines[0]).toContain(`, at ${health.url}.`);
    expect(opened).toEqual([health.url]);
    await health.close();
    // Nothing answering there any more: said so, with the address, and nothing opened.
    const after = await secondStart(refused, { openWanted: false, open });
    expect(after.exitCode).toBe(1);
    expect(after.lines.join(" ")).toContain(`It noted ${health.url} as its address, but no Outpost holding this folder answered`);
  });

  it.skipIf(!LINK)("is answered by a real server listening on such an address, and by no other holder's token", async () => {
    const app = await createTestApp({ OUTPOST_LOG_LEVEL: "silent", OUTPOST_HOST: LINK as string, OUTPOST_LAN_ACCESS: "true" });
    apps.push(app);
    await app.app.listen({ host: LINK, port: 0 });
    const address = serverAddress(LINK as string, (app.app.server.address() as AddressInfo).port);
    app.instance.noteAddress(address);
    const record = readInstanceRecord(app.ctx.config.dataDir);
    expect(record).toMatchObject({ state: "ready", address });
    expect(await answersAt(address, record?.token ?? null)).toBe(true);
    expect(await answersAt(address, "0".repeat(64))).toBe(false);
  });

  it("names the running one and fails, when no browser was asked for", async () => {
    const dataDir = freshDataDir();
    const health = await healthServer(dataDir);
    await holder(dataDir, health.url);
    const outcome = await secondStart(refusal(dataDir), { openWanted: false, open });
    expect(outcome.exitCode).toBe(1);
    expect(outcome.lines[0]).toContain(health.url);
    expect(opened).toEqual([]);
    await health.close();
  });

  it("waits for one still starting, then opens it", async () => {
    const dataDir = freshDataDir();
    const health = await healthServer(dataDir);
    await holder(dataDir, health.url, 400);
    const outcome = await secondStart(refusal(dataDir), { openWanted: true, open, waitMs: 10_000, pollMs: 100 });
    expect(outcome).toMatchObject({ exitCode: 0, opened: health.url });
    await health.close();
  });

  it("says the other is starting when it has not said where it answers in time", async () => {
    const dataDir = freshDataDir();
    await holder(dataDir, null);
    const outcome = await secondStart(refusal(dataDir), { openWanted: true, open, waitMs: 300, pollMs: 100 });
    expect(outcome).toMatchObject({ exitCode: 0, opened: null });
    expect(outcome.lines[0]).toMatch(/Outpost is starting in the other window/);
    expect(opened).toEqual([]);
  });

  it("says the other is still starting, not that a lock was left behind, when no browser was asked for", async () => {
    const dataDir = freshDataDir();
    await holder(dataDir, null);
    const outcome = await secondStart(refusal(dataDir), { openWanted: false, open });
    const said = outcome.lines.join(" ");
    expect(outcome).toMatchObject({ exitCode: 1, opened: null });
    expect(said).toMatch(/another Outpost is still starting with this data folder/);
    expect(said).not.toMatch(/restarting this computer|left behind/);
    expect(opened).toEqual([]);
  });

  it("does not open a server that answers there but cannot prove it holds the folder", async () => {
    const dataDir = freshDataDir();
    const health = await healthServer();
    await holder(dataDir, health.url);
    const outcome = await secondStart(refusal(dataDir), { openWanted: true, open });
    expect(outcome.exitCode).toBe(1);
    expect(outcome.lines.join(" ")).toMatch(/no Outpost holding this folder answered/);
    expect(opened).toEqual([]);
    await health.close();
  });

  it("does not open an address where nothing answers", async () => {
    const dataDir = freshDataDir();
    const health = await healthServer();
    await health.close();
    await holder(dataDir, health.url);
    const outcome = await secondStart(refusal(dataDir), { openWanted: true, open });
    expect(outcome.exitCode).toBe(1);
    expect(outcome.lines.join(" ")).toMatch(/no Outpost holding this folder answered/);
    expect(opened).toEqual([]);
  });

  it("says another process holds the folder when no Outpost answers for it, and advises deleting nothing", async () => {
    const dataDir = freshDataDir();
    const refused = new AlreadyRunning(dataDir, { pid: 999_999, state: "ready", address: "http://127.0.0.1:9", token: null });
    fs.writeFileSync(path.join(dataDir, LOCK_FILE), "");
    const outcome = await secondStart(refused, { openWanted: true, open, answers: async () => false });
    const said = outcome.lines.join(" ");
    expect(outcome.exitCode).toBe(1);
    expect(said).toMatch(/another process still holds/);
    expect(said).toMatch(/another container, or on another computer/);
    expect(said).toMatch(/restarting this computer/);
    expect(said).not.toMatch(/delete|no longer running|999999|999_999/i);
    expect(fs.existsSync(path.join(dataDir, LOCK_FILE))).toBe(true);
    expect(opened).toEqual([]);
  });

  it("says the same when the one holding the folder has noted no address", async () => {
    const dataDir = freshDataDir();
    const outcome = await secondStart(new AlreadyRunning(dataDir, null), { openWanted: false, open });
    expect(outcome.exitCode).toBe(1);
    expect(outcome.lines.join(" ")).toMatch(/another process still holds.*another container, or on another computer/s);
  });
});

describe("whether another Outpost holds a drive's data folder", () => {
  it("is so only for a lock another process holds", async () => {
    const dataDir = freshDataDir();
    expect(folderInUse(dataDir)).toBe(false);
    expect(folderInUse(path.join(dataDir, "not-there"))).toBe(false);
    const child = await holder(dataDir);
    expect(folderInUse(dataDir)).toBe(true);
    child.kill("SIGKILL");
    await new Promise((resolve) => child.once("exit", resolve));
    expect(folderInUse(dataDir)).toBe(false);
  });

  it("counts anything else of the lock's name as not in use, and opens no link, folder or pipe", async () => {
    const held = freshDataDir();
    await holder(held);
    const cases: Array<[string, (file: string) => void]> = [
      ["a link to a held lock", (file) => fs.symlinkSync(path.join(held, LOCK_FILE), file)],
      ["a folder", (file) => fs.mkdirSync(file)],
      ["a file that is not a lock", (file) => fs.writeFileSync(file, "not a database, just a note\n".repeat(20))],
      ["an empty file", (file) => fs.writeFileSync(file, "")],
    ];
    if (process.platform !== "win32") {
      cases.push(["a pipe", (file) => expect(spawnSync("mkfifo", [file]).status).toBe(0)]);
    }
    for (const [what, make] of cases) {
      const dataDir = freshDataDir();
      make(path.join(dataDir, LOCK_FILE));
      expect(folderInUse(dataDir), what).toBe(false);
    }
    // The held lock the link pointed at is still held.
    expect(takenFromOutside(held)).toBe(true);
  });

  // Permissions do not stop the administrator, and Windows has none of this kind.
  const permissionsHold = process.platform !== "win32" && process.getuid?.() !== 0;

  it.skipIf(!permissionsHold)("says it could not tell, and gives no answer, when the lock cannot be looked at or opened", async () => {
    /** What the check says, with the folder or the lock put out of reach by `shut` and back in reach afterwards. */
    const asked = (dataDir: string, shut: string): unknown => {
      const mode = fs.statSync(shut).mode & 0o777;
      fs.chmodSync(shut, 0);
      try {
        return folderInUse(dataDir);
      } catch (error) {
        return error;
      } finally {
        fs.chmodSync(shut, mode);
      }
    };
    const couldNotTell = (answer: unknown, dataDir: string, what: string) => {
      expect(answer, what).toBeInstanceOf(AppError);
      expect((answer as AppError).code, what).toBe("storage_unavailable");
      const said = (answer as AppError).message;
      expect(said.startsWith(`Outpost could not tell whether another Outpost is using ${dataDir} (`), `${what}: ${said}`).toBe(true);
      expect(said, what).toMatch(/\)\. Check the drive, then try again\.$/);
    };

    // A data folder that cannot be looked into: whether it holds a lock is not known.
    const closed = freshDataDir();
    const closedAnswer = asked(closed, closed);
    couldNotTell(closedAnswer, closed, "a folder that cannot be looked into");
    expect((closedAnswer as AppError).message).toMatch(/EACCES/);
    expect(folderInUse(closed)).toBe(false);

    // A lock that is there but cannot be opened, whether or not an Outpost holds it: neither "in use" nor "free".
    const free = freshDataDir();
    takeInstanceLock(free).release();
    couldNotTell(asked(free, path.join(free, LOCK_FILE)), free, "a lock nobody holds that cannot be opened");
    expect(folderInUse(free)).toBe(false);

    const held = freshDataDir();
    const child = await holder(held);
    couldNotTell(asked(held, path.join(held, LOCK_FILE)), held, "a held lock that cannot be opened");
    // The check let go of nothing: the other Outpost still holds its folder, and once the lock can be opened that is the answer.
    expect(folderInUse(held)).toBe(true);
    expect(takenFromOutside(held)).toBe(true);
    child.kill("SIGKILL");
    await new Promise((resolve) => child.once("exit", resolve));
    expect(folderInUse(held)).toBe(false);
  });
});

describe("the lock while Outpost works", () => {
  it("is never a storage location's, nor inside one", async () => {
    // The storage root holds the data folder, as a careless set-up might.
    const dir = tempDir("outpost-lock-");
    const app = await createTestApp({ OUTPOST_LOG_LEVEL: "silent", OUTPOST_STORAGE_ROOTS: dir }, dir);
    apps.push(app);
    const dataDir = app.ctx.config.dataDir;
    for (const folder of [dir, dataDir]) {
      const refused = await app.api("POST", "/api/storage/locations", { name: "Everything", path: folder, kind: "internal" });
      expect(refused.status, folder).toBe(400);
      expect(refused.body.error.message, folder).toMatch(folder === dir ? /holds Outpost's own data/ : /is Outpost's own data folder/);
    }
    // The default library inside the data folder is still a location.
    expect(
      (await app.api("POST", "/api/storage/locations", { name: "Inside", path: path.join(dataDir, "library"), kind: "internal" })).status,
    ).toBe(200);
  });

  it("is not opened through a saved location that holds the data folder", async () => {
    const dir = tempDir("outpost-lock-");
    const app = await createTestApp({ OUTPOST_LOG_LEVEL: "silent", OUTPOST_STORAGE_ROOTS: dir }, dir);
    apps.push(app);
    const dataDir = app.ctx.config.dataDir;
    // A location saved before such locations were refused.
    const now = Date.now();
    fs.writeFileSync(path.join(dir, ".outpost-location.json"), JSON.stringify({ id: "old-wide", name: "Everything", createdAt: now }));
    app.ctx.db
      .insert(storageLocations)
      .values({
        id: "old-wide",
        name: "Everything",
        path: dir,
        kind: "internal",
        isDefault: false,
        status: "available",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    expect(takenFromOutside(dataDir)).toBe(true);
    // Not used even before its next check: nothing under it is opened.
    for (const name of [LOCK_FILE, INSTANCE_FILE, "outpost.db"]) {
      const opened = await app.api("POST", "/api/kiwix/import", { locationId: "old-wide", relPath: `data/${name}` });
      expect(opened.status, name).toBe(503);
      expect(opened.body.error.message, name).toMatch(/holds Outpost's own data/);
      expect(takenFromOutside(dataDir), name).toBe(true);
    }
    // Checked, it is shown as unavailable with the reason, and the saved entry is kept.
    await app.api("POST", "/api/storage/refresh");
    const shown = (await app.api("GET", "/api/storage/locations")).body.locations.find((row: { id: string }) => row.id === "old-wide");
    expect(shown).toMatchObject({ status: "unavailable", path: dir });
    expect(shown.statusDetail).toMatch(/holds Outpost's own data/);
    expect(fs.existsSync(path.join(dir, ".outpost-location.json"))).toBe(true);
  });

  it("is not opened through a hard link to it in a storage location", async () => {
    const dir = tempDir("outpost-lock-");
    const app = await createTestApp({ OUTPOST_LOG_LEVEL: "silent", OUTPOST_STORAGE_ROOTS: dir }, dir);
    apps.push(app);
    const dataDir = app.ctx.config.dataDir;
    const library = path.join(dir, "library");
    const added = await app.api("POST", "/api/storage/locations", { name: "Library", path: library, kind: "internal" });
    expect(added.status).toBe(200);
    for (const name of [LOCK_FILE, INSTANCE_FILE]) {
      fs.linkSync(path.join(dataDir, name), path.join(library, `${name}.zim`));
      const opened = await app.api("POST", "/api/kiwix/import", { locationId: added.body.location.id, relPath: `${name}.zim` });
      expect(opened.status, name).toBeGreaterThanOrEqual(400);
      expect(takenFromOutside(dataDir), name).toBe(true);
    }
  });

  it("opens a person's file beside it where file numbers are too large for a JavaScript number (exFAT, SMB on macOS)", async () => {
    // macOS's exFAT (FSKit) numbers files from the top of the 64-bit range down (-2, -13, ...
    // as signed), and SMB shares give numbers past 2^53: as a JavaScript number, neighbours
    // come out equal. Stood in for here by giving each file such a number.
    const dataDir = freshDataDir();
    const document = path.join(dataDir, "..", "water.md");
    fs.writeFileSync(document, "# Water\n");
    const lock = takeInstanceLock(dataDir);
    try {
      const numbers = new Map<string, bigint>([
        [fs.realpathSync(path.join(dataDir, LOCK_FILE)), 2n ** 64n - 2n],
        [fs.realpathSync(path.join(dataDir, `${LOCK_FILE}-journal`)), 2n ** 64n - 9n],
        [fs.realpathSync(path.join(dataDir, INSTANCE_FILE)), 2n ** 64n - 5n],
        [fs.realpathSync(document), 2n ** 64n - 13n],
      ]);
      const renumber = (name: "statSync" | "lstatSync") => {
        const real = fs[name].bind(fs) as (...args: unknown[]) => fs.Stats | fs.BigIntStats | undefined;
        return vi.spyOn(fs, name).mockImplementation(((file: fs.PathLike, options?: { bigint?: boolean }) => {
          const stat = real(file, options);
          const ino = numbers.get(fs.realpathSync(String(file)));
          if (!stat || ino === undefined) return stat;
          return Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { ino: options?.bigint ? ino : Number(ino) });
        }) as typeof fs.statSync);
      };
      renumber("statSync");
      renumber("lstatSync");
      const { handle } = await openRegularFile(document);
      expect((await handle.readFile("utf8")).trim()).toBe("# Water");
      await handle.close();
      // Its own files are still kept from opening.
      await expect(openRegularFile(path.join(dataDir, LOCK_FILE))).rejects.toThrow(/the lock Outpost keeps/);
    } finally {
      vi.restoreAllMocks();
      lock.release();
    }
  });

  it("clears what an interrupted write of its own files left, and nothing else", async () => {
    const dir = tempDir("outpost-lock-");
    const update = path.join(dir, "data", "update");
    fs.mkdirSync(update, { recursive: true });
    const leftover = ".last.json.0f8fad5b-d9cb-469f-a165-70867728950e.tmp";
    const notOurs = ".notes.txt.0f8fad5b-d9cb-469f-a165-70867728950e.tmp";
    const folder = ".pending.json.1f8fad5b-d9cb-469f-a165-70867728950e.tmp";
    fs.writeFileSync(path.join(update, leftover), "{");
    fs.writeFileSync(path.join(update, notOurs), "kept");
    fs.mkdirSync(path.join(update, folder));
    const app = await createTestApp({ OUTPOST_LOG_LEVEL: "silent" }, dir);
    apps.push(app);
    expect(fs.existsSync(path.join(update, leftover))).toBe(false);
    expect(fs.existsSync(path.join(update, notOurs))).toBe(true);
    expect(fs.existsSync(path.join(update, folder))).toBe(true);
  });
});
