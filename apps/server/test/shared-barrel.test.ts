/**
 * What the root of `@outpost/shared` loads (AR-11). The server runs TypeScript directly and
 * loads the whole barrel at start, so data only the browser shows is kept out of it, behind
 * a subpath export of its own (`@outpost/shared/power-devices-data`).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../../packages/shared/src");

/** Data only the browser shows: each has a subpath export, and nothing the barrel loads may load it. */
const BROWSER_ONLY = [
  "country-languages.ts",
  "power-devices-data.ts",
  "radio-licence-doc.ts",
  "radio-licence-statements.ts",
  "radio-licences/index.ts",
];

/** Files a file loads when it runs: its imports and re-exports that are not of types alone. */
function loadedBy(file: string): string[] {
  const text = fs.readFileSync(path.join(root, file), "utf8");
  const found: string[] = [];
  for (const match of text.matchAll(/^(?:import|export)\s+(type\s+)?[^;]*?from\s+"(\.[^"]+)";/gm)) {
    if (!match[1]) found.push(path.normalize(path.join(path.dirname(file), match[2] as string)));
  }
  return found;
}

function reachableFromBarrel(): Set<string> {
  const seen = new Set<string>();
  const queue = ["index.ts"];
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...loadedBy(file));
  }
  return seen;
}

describe("the root of @outpost/shared", () => {
  it("does not load data that only the browser shows", () => {
    const reached = reachableFromBarrel();
    expect(reached.size).toBeGreaterThan(100);
    expect(BROWSER_ONLY.filter((file) => reached.has(file))).toEqual([]);
  });

  it("offers each of those files by a subpath of its own", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "../package.json"), "utf8")) as { exports: Record<string, string> };
    const offered = new Set(Object.values(manifest.exports).map((target) => path.normalize(target.replace(/^\.\/src\//, ""))));
    expect(BROWSER_ONLY.filter((file) => !offered.has(file))).toEqual([]);
  });

  it("is not where the server gets them from: no server file imports a browser-only subpath", () => {
    const names = BROWSER_ONLY.map((file) => `@outpost/shared/${file.replace(/(\/index)?\.ts$/, "")}`);
    const source = path.resolve(import.meta.dirname, "../src");
    const found: string[] = [];
    for (const entry of fs.readdirSync(source, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
      const text = fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8");
      if (names.some((name) => text.includes(`"${name}"`))) found.push(path.relative(source, path.join(entry.parentPath, entry.name)));
    }
    expect(found).toEqual([]);
  });
});
