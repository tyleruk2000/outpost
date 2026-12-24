/**
 * A module's `index.ts` registers its routes and wires its service (docs/development/server-modules.md); what
 * other modules use of it lives in the module's other files (`service.ts`, `types.ts` and the like). A module that
 * imports another module's `index.ts` loads that module's routes with it, and makes the routes' file the place
 * every change has to be made around (audit finding AR-13). This reads the import statements of every file under
 * `src/modules`, types included, and fails on one that names another module's `index.ts`.
 *
 * `src/modules/index.ts`, which registers every module, and `app.ts` are not modules: they are where the
 * registering functions are meant to be imported.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const SRC = path.resolve(import.meta.dirname, "../src");
const MODULES = path.join(SRC, "modules");
const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?[^;'"]*?\s*(?:from\s*)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

/**
 * Modules whose `index.ts` another module still imports, to be emptied as each is split. Each is the module
 * imported, with the importers it is allowed. kiwix is being split under CQ-9.
 */
const NOT_YET_SPLIT: Record<string, string[]> = {
  kiwix: ["satellites/wikipedia-offline.ts"],
};

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, found);
    else if (/\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name)) found.push(full);
  }
  return found;
}

/** The module folder a path is in, or null for a path outside the module folders (`src/modules/index.ts` among them). */
function moduleOf(file: string): string | null {
  const inside = path.relative(MODULES, file);
  if (inside.startsWith("..")) return null;
  const parts = inside.split(path.sep);
  return parts.length > 1 ? parts[0]! : null;
}

/** Every import, types included, of a module's own `index.ts`, by the file that makes it. */
function indexImports(files: string[]): Array<{ from: string; module: string }> {
  const found: Array<{ from: string; module: string }> = [];
  for (const file of files) {
    for (const match of fs.readFileSync(file, "utf8").matchAll(IMPORT)) {
      const spec = match[1] ?? match[2]!;
      if (!spec.startsWith(".")) continue;
      const target = path.resolve(path.dirname(file), spec);
      const module = moduleOf(target);
      if (module && target === path.join(MODULES, module, "index.ts")) found.push({ from: path.relative(MODULES, file), module });
    }
  }
  return found;
}

test("no module imports another module's index.ts", () => {
  // The reader works: the list of modules imports each one's index.ts.
  expect(indexImports([path.join(MODULES, "index.ts")]).map(({ module }) => module)).toContain("streets");

  const found = indexImports(sourceFiles(MODULES))
    .filter(({ from, module }) => {
      const own = moduleOf(path.join(MODULES, from));
      return own !== null && own !== module;
    })
    .filter(({ from, module }) => !NOT_YET_SPLIT[module]?.includes(from))
    .map(({ from, module }) => `${from} imports ${module}/index.ts`);
  expect(
    found,
    "Import what you need from the module's other files (service.ts, types.ts, ...), moving it out of index.ts if it is there.",
  ).toEqual([]);
});
