/** The server refuses to start on a Node older than it needs, saying which it found (core/node-version.ts). */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { NEEDED_MAJOR, tooOldFor } from "../src/core/node-version.ts";

describe("the Node that Outpost runs on", () => {
  it("is refused when older than Node 26, in words that say which Node it is", () => {
    expect(tooOldFor("v24.15.0")).toBe(
      "Outpost needs Node 26 or later; this is Node 24.15.0. Install Node 26 (nodejs.org) and start Outpost again. Nothing was opened or changed.",
    );
    expect(tooOldFor("v25.9.1")).toMatch(/needs Node 26 or later; this is Node 25\.9\.1/);
    expect(tooOldFor("not a version")).toMatch(/needs Node 26/);
  });

  it("is taken from Node 26 on", () => {
    expect(NEEDED_MAJOR).toBe(26);
    expect(tooOldFor("v26.0.0")).toBeNull();
    expect(tooOldFor("v26.13.1")).toBeNull();
    expect(tooOldFor("v27.1.0")).toBeNull();
    expect(tooOldFor(process.version)).toBeNull();
  });

  it("is checked by the server's entry point before anything else is loaded", () => {
    // index.ts imports it first: an import evaluated later could open the data folder, or fail first.
    const entry = fs.readFileSync(path.join(import.meta.dirname, "../src/index.ts"), "utf8");
    expect(entry.match(/^import .*$/m)?.[0]).toBe('import "./core/node-version.ts";');
  });

  it("refuses at start, saying so, on a Node it will not run on", () => {
    // The check itself, run as the entry point runs it, with the version it sees made older.
    const run = spawnSync(process.execPath, [
      "--input-type=module",
      "-e",
      `Object.defineProperty(process, "version", { value: "v24.15.0" }); await import(${JSON.stringify(
        pathToFileURL(path.join(import.meta.dirname, "../src/core/node-version.ts")).href,
      )}); console.log("went on");`,
    ]);
    expect(run.status).toBe(1);
    expect(run.stderr.toString()).toMatch(/Outpost needs Node 26 or later; this is Node 24\.15\.0/);
    expect(run.stdout.toString()).not.toMatch(/went on/);
  });
});
