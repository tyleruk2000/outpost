// @vitest-environment node
/**
 * Features may import each other, but not in a loop: a file in one feature that imports
 * a file in another, which imports it back, makes the order the two load in matter. This
 * reads the import statements of every source file and fails on a loop that crosses
 * features. Imports of types alone are left out, since they are gone once built.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const SRC = path.resolve(import.meta.dirname, "..");
const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?([^;'"]*?)\s*(?:from\s*)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, found);
    else if (/\.tsx?$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name)) found.push(full);
  }
  return found;
}

/** True when every name in the braces is marked `type`, so nothing is imported once built. */
function typesOnly(names: string): boolean {
  const braces = /^\{([^}]*)\}$/.exec(names.trim());
  if (!braces) return false;
  const list = braces[1]!
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  return list.length > 0 && list.every((name) => name.startsWith("type "));
}

function importGraph(): Map<string, string[]> {
  const files = sourceFiles(SRC);
  const known = new Set(files);
  const graph = new Map<string, string[]>();
  for (const file of files) {
    const targets = new Set<string>();
    for (const match of fs.readFileSync(file, "utf8").matchAll(IMPORT)) {
      const spec = match[3] ?? match[4]!;
      if (match[3] && (match[1] || typesOnly(match[2] ?? ""))) continue;
      const base = spec.startsWith("@/")
        ? path.join(SRC, spec.slice(2))
        : spec.startsWith(".")
          ? path.resolve(path.dirname(file), spec)
          : null;
      if (!base) continue;
      const target = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")].find((candidate) =>
        known.has(candidate),
      );
      if (target && target !== file) targets.add(target);
    }
    graph.set(file, [...targets]);
  }
  return graph;
}

/** Groups of files that can each reach every other by imports (Tarjan's algorithm). */
function loops(graph: Map<string, string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const found: string[][] = [];
  const visit = (file: string) => {
    index.set(file, index.size);
    low.set(file, index.get(file)!);
    stack.push(file);
    onStack.add(file);
    for (const target of graph.get(file) ?? []) {
      if (!index.has(target)) {
        visit(target);
        low.set(file, Math.min(low.get(file)!, low.get(target)!));
      } else if (onStack.has(target)) low.set(file, Math.min(low.get(file)!, index.get(target)!));
    }
    if (low.get(file) !== index.get(file)) return;
    const group: string[] = [];
    for (;;) {
      const member = stack.pop()!;
      onStack.delete(member);
      group.push(member);
      if (member === file) break;
    }
    if (group.length > 1) found.push(group);
  };
  for (const file of graph.keys()) if (!index.has(file)) visit(file);
  return found;
}

const featureOf = (file: string) => {
  const parts = path.relative(SRC, file).split(path.sep);
  return parts[0] === "features" && parts.length > 2 ? parts[1]! : "(shared)";
};

test("no import loop crosses features", () => {
  const graph = importGraph();
  // The reading works at all: the overlays do import the layers of other features, through the list of them.
  const overlays = path.join(SRC, "features/maps/map/overlays.ts");
  const list = path.join(SRC, "features/maps/map/overlay-list.ts");
  expect(graph.get(overlays)).toContain(list);
  expect(graph.get(list)).toContain(path.join(SRC, "features/satellites/map-overlay.tsx"));
  expect(graph.get(path.join(SRC, "features/satellites/map-overlay.tsx"))).toContain(path.join(SRC, "features/satellites/map.tsx"));
  const crossing = loops(graph)
    .filter((group) => new Set(group.map(featureOf)).size > 1)
    .map((group) => group.map((file) => path.relative(SRC, file)).sort());
  expect(crossing).toEqual([]);
});
