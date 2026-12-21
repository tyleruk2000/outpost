/**
 * Modules may import each other, but not in a loop: when `search` imports `kiwix` and `kiwix` imports `search`,
 * neither can be read, tested or loaded without the other, and the order they load in starts to matter. This reads
 * the import statements of every file under `src/modules` and fails on a loop between module folders. Imports of
 * types alone are left out, since they are gone when the code runs.
 *
 * There is none. The search modules (`search`, `semantic`, `retrieval`, `answers`, `kiwix`) were one until AR-5:
 * what they shared now lives with the lowest of them or in `core/`. `layers`, `maps` and `roads` were one until AR-3
 * (docs/audit/2-architecture.md): the OpenStreetMap and country code they shared (the `.osm.pbf` reader, the tag
 * tables, Geofabrik's region list, the country list and outlines, the route sources, the GeoTIFF reader) is in
 * `core/geo/`, and what is left points one way: `streets` imports `maps` and `roads`, `maps` imports `roads`.
 *
 * Two rules that keep it so: `core/` imports no module, and the settings service, which `app.ts` creates before any
 * module, imports none either.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const SRC = path.resolve(import.meta.dirname, "../src");
const MODULES = path.join(SRC, "modules");
const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?([^;'"]*?)\s*(?:from\s*)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, found);
    else if (/\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name)) found.push(full);
  }
  return found;
}

/** True when every name in the braces is marked `type`, so nothing is imported when the code runs. */
function typesOnly(names: string): boolean {
  const braces = /^\{([^}]*)\}$/.exec(names.trim());
  if (!braces) return false;
  const list = braces[1]!
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  return list.length > 0 && list.every((name) => name.startsWith("type "));
}

/** The files a file imports from when the code runs, by their paths; with `types`, those it imports types from too. */
function runtimeImports(file: string, types = false): string[] {
  const targets: string[] = [];
  for (const match of fs.readFileSync(file, "utf8").matchAll(IMPORT)) {
    const spec = match[3] ?? match[4]!;
    if (!types && match[3] && (match[1] || typesOnly(match[2] ?? ""))) continue;
    if (spec.startsWith(".")) targets.push(path.resolve(path.dirname(file), spec));
  }
  return targets;
}

/** The module folder a path is in, or null for a path outside `src/modules`. */
function moduleOf(file: string): string | null {
  const inside = path.relative(MODULES, file);
  return inside.startsWith("..") ? null : inside.split(path.sep)[0]!;
}

/** Which module folders each module folder imports from, with one import that shows it. */
function moduleGraph(): Map<string, Map<string, string>> {
  const graph = new Map<string, Map<string, string>>();
  for (const file of sourceFiles(MODULES)) {
    const from = moduleOf(file)!;
    if (!graph.has(from)) graph.set(from, new Map());
    for (const target of runtimeImports(file)) {
      const to = moduleOf(target);
      if (to && to !== from && !graph.get(from)!.has(to)) {
        graph.get(from)!.set(to, `${path.relative(MODULES, file)} imports ${path.relative(MODULES, target)}`);
      }
    }
  }
  return graph;
}

/** Groups of modules that can each reach every other by imports (Tarjan's algorithm). */
function loops(graph: Map<string, Map<string, string>>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const found: string[][] = [];
  let next = 0;
  const visit = (node: string) => {
    index.set(node, next);
    low.set(node, next);
    next += 1;
    stack.push(node);
    onStack.add(node);
    for (const target of graph.get(node)?.keys() ?? []) {
      if (!index.has(target)) {
        visit(target);
        low.set(node, Math.min(low.get(node)!, low.get(target)!));
      } else if (onStack.has(target)) {
        low.set(node, Math.min(low.get(node)!, index.get(target)!));
      }
    }
    if (low.get(node) !== index.get(node)) return;
    const group: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      onStack.delete(member);
      group.push(member);
    } while (member !== node);
    if (group.length > 1) found.push(group.sort());
  };
  for (const node of graph.keys()) if (!index.has(node)) visit(node);
  return found;
}

test("no module folders import each other in a loop", () => {
  const graph = moduleGraph();
  // The reader works: these are imports that exist.
  expect(graph.get("kiwix")?.has("search")).toBe(true);
  expect(graph.get("answers")?.has("retrieval")).toBe(true);
  const shown = loops(graph).map((group) => ({
    loop: group.join(" "),
    imports: group.flatMap((from) => [...(graph.get(from) ?? [])].filter(([to]) => group.includes(to)).map(([, example]) => example)),
  }));
  expect(shown).toEqual([]);
});

test("search, search by meaning, retrieval, answers and the reference collections import one another one way only", () => {
  const graph = moduleGraph();
  const five = ["search", "semantic", "retrieval", "answers", "kiwix"];
  const among = new Map(five.map((name) => [name, new Map([...(graph.get(name) ?? [])].filter(([to]) => five.includes(to)))]));
  expect(loops(among)).toEqual([]);
  // Search is under the reference collections, retrieval and answers: it imports none of them.
  expect([...among.get("search")!.keys()].filter((name) => name !== "semantic")).toEqual([]);
});

test("maps, the reference layers and roads import one another one way only, and share through core/geo", () => {
  const graph = moduleGraph();
  const three = ["layers", "maps", "roads"];
  const among = new Map(three.map((name) => [name, [...(graph.get(name)?.keys() ?? [])].filter((to) => three.includes(to))]));
  // Maps draws on roads (which countries have a network, what a country's would take); nothing comes back.
  expect(Object.fromEntries(among)).toEqual({ layers: [], maps: ["roads"], roads: [] });
  // The layers' adapters and the route finder are their modules' own: no other module reaches into them, even for a type.
  const own = [path.join(MODULES, "layers", "adapters"), path.join(MODULES, "maps", "route-finder")];
  const reaching = sourceFiles(SRC).flatMap((file) =>
    runtimeImports(file, true)
      .filter((target) => own.some((dir) => target.startsWith(dir + path.sep)) && moduleOf(target) !== moduleOf(file))
      .map((target) => `${path.relative(SRC, file)} imports ${path.relative(SRC, target)}`),
  );
  expect(reaching).toEqual([]);
});

test("core imports no module, and neither does the settings service", () => {
  const fromModules = (dir: string) =>
    sourceFiles(dir).flatMap((file) =>
      runtimeImports(file)
        .filter((target) => moduleOf(target) !== null && moduleOf(target) !== moduleOf(file))
        .map((target) => `${path.relative(SRC, file)} imports ${path.relative(SRC, target)}`),
    );
  expect(fromModules(path.join(SRC, "core"))).toEqual([]);
  expect(fromModules(path.join(MODULES, "settings"))).toEqual([]);
});
