import fs from "node:fs";
import path from "node:path";
import type { InjectOptions } from "fastify";
import { vi } from "vitest";
import { type BuiltApp, buildApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { type FreeSpaceStandIn, standInForFreeSpace } from "../src/core/free-space.ts";
import { guardOutbound } from "./outbound-guard.ts";
import { tempDir } from "./temp.ts";
import { seedVoacapData } from "./voacap-data.ts";

export interface TestApp extends BuiltApp {
  dir: string;
  /** JSON request with the headers the web app sends. */
  // biome-ignore lint/suspicious/noExplicitAny: tests read response bodies loosely and assert on them
  api<T = any>(
    method: string,
    url: string,
    body?: unknown,
    extra?: Partial<InjectOptions>,
  ): Promise<{ status: number; body: T; headers: Record<string, unknown> }>;
  close(): Promise<void>;
  /** States the free space every file system reports from now on (src/core/free-space.ts). */
  setFreeBytes(free: number | FreeSpaceStandIn): void;
}

/**
 * The free space a test server reports for every folder unless the test states another:
 * a terabyte, more than any test writes and less than the sizes the tests that are about
 * a full disk ask for (petabytes, or several terabytes).
 */
export const TEST_FREE_BYTES = 1e12;

/**
 * A complete server on a throwaway data directory. Nothing touches the real one, and it can reach nothing but this
 * computer: a connection or a name looked up elsewhere is refused before it leaves (outbound-guard.ts).
 *
 * VOACAP's coefficients are put in its data directory from the tests' copy, when this
 * computer has one (`voacap-data.ts`); `{ voacapData: false }` starts it without them.
 *
 * Free space is not the host's: every file system reports `TEST_FREE_BYTES` free, or what
 * `{ freeBytes }` (a figure, or one for each folder) or `setFreeBytes` states, so that a
 * test does not pass or fail by how full this disk is. A test that spies on
 * `fs.promises.statfs` or `fs.statfsSync` states its own figures, and they are used as
 * they are.
 */
export async function createTestApp(
  env: Record<string, string> = {},
  existingDir?: string,
  options: { voacapData?: boolean; freeBytes?: number | FreeSpaceStandIn } = {},
): Promise<TestApp> {
  // A server under test reaches nothing but this computer, however the test was started (outbound-guard.ts).
  guardOutbound();
  const dir = existingDir ?? tempDir("outpost-test-");
  const config = loadConfig({
    NODE_ENV: "test",
    OUTPOST_DATA_DIR: path.join(dir, "data"),
    OUTPOST_STORAGE_ROOTS: path.join(dir, "storage"),
    OUTPOST_CATALOG_DIR: path.join(dir, "catalog"),
    OUTPOST_WEB_DIR: path.join(dir, "web"),
    OUTPOST_ALLOW_PRIVATE_DOWNLOADS: "true",
    // The stand-ins a test gives (a local server in a publisher's place) count only with this (src/config.ts).
    OUTPOST_ALLOW_TEST_STAND_INS: "true",
    ...env,
  });
  fs.mkdirSync(path.join(dir, "storage"), { recursive: true });
  if (options.voacapData !== false) seedVoacapData(config.dataDir);
  let stated: number | FreeSpaceStandIn = options.freeBytes ?? TEST_FREE_BYTES;
  const putBack = standInForFreeSpace((folder) => {
    if (vi.isMockFunction(fs.promises.statfs) || vi.isMockFunction(fs.statfsSync)) return undefined;
    return typeof stated === "number" ? stated : stated(folder);
  });
  let built: BuiltApp;
  try {
    built = await buildApp(config);
  } catch (error) {
    putBack();
    throw error;
  }
  await built.app.ready();
  return {
    ...built,
    dir,
    async api(method, url, body, extra = {}) {
      const response = await built.app.inject({
        method: method as "GET",
        url,
        payload: body as never,
        ...extra,
        headers: { host: "localhost", "x-outpost-request": "1", ...(extra.headers as object) },
      });
      let parsed: unknown = response.body;
      try {
        parsed = response.json();
      } catch {
        // Not JSON; leave the raw text.
      }
      return { status: response.statusCode, body: parsed as never, headers: response.headers };
    },
    setFreeBytes(free) {
      stated = free;
    },
    async close() {
      try {
        await built.app.close();
      } finally {
        putBack();
      }
      if (!existingDir) fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * Puts jobs in the queue that are not due for an hour, so nothing runs them: for tests
 * of what a module does while work of some kind is waiting. Each is newer than the last.
 */
/**
 * A binder a household made while Outpost still made binders: the record as that Outpost stored it, for the current
 * household, with the fingerprints of what it holds now (so nothing is out of date) unless others are given. Nothing
 * records one any more; the record is still read (modules/household-papers/binder.ts).
 */
export function storeBinderRecord(
  app: Pick<BuiltApp, "ctx">,
  made: { parts: string[]; contentAt: number; pages: number; fingerprints?: Record<string, string> | null },
): void {
  const { households, householdPapers } = app.ctx.services;
  households.ensure();
  const fingerprints = made.fingerprints === undefined ? householdPapers.binder.status().fingerprints : made.fingerprints;
  app.ctx.sqlite
    .prepare(
      `INSERT INTO household_binder (id, parts, content_at, made_at, pages, fingerprints) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET parts = excluded.parts, content_at = excluded.content_at, made_at = excluded.made_at,
         pages = excluded.pages, fingerprints = excluded.fingerprints`,
    )
    .run(
      households.currentId(),
      JSON.stringify(made.parts),
      made.contentAt,
      Date.now(),
      made.pages,
      fingerprints === null ? null : JSON.stringify(fingerprints),
    );
}

export function queueWaitingJobs(app: TestApp, type: string, count: number): string[] {
  const insert = app.ctx.sqlite.prepare(
    "INSERT INTO jobs (id, type, queue, state, title, payload, run_after, created_at, updated_at) VALUES (?, ?, 'test-waiting', 'queued', ?, '{}', ?, ?, ?)",
  );
  const ids: string[] = [];
  const now = Date.now();
  for (let n = 0; n < count; n++) {
    const id = `waiting-${type}-${now}-${n}`;
    insert.run(id, type, `Waiting ${n}`, now + 3_600_000, now + n, now + n);
    ids.push(id);
  }
  return ids;
}
