// @vitest-environment node
/**
 * The shared code points one way. `lib/` (with its libraries: `lib/map/`, `lib/pdf/`, …)
 * and `components/` are used by the screens; they never use a screen. A file in them that
 * imported anything under `features/` would tie every feature that uses it to the feature
 * it reached, and the features would fall back into one knot (audit AR-9).
 * docs/development/web-screens.md lists the shared folders.
 *
 * The app's shell is the one exception: the few components that put the screens together
 * (navigation, the sidebar, the command palette, the frame) import features by their nature.
 * They are listed in SHELL. A library in `lib/` may not import them either; another
 * component may (`components/page.tsx` reads the list of screens for a back link's name).
 *
 * Imports of types alone count too: a library that names a screen's type depends on it.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(import.meta.dirname, "..");

/** The folders whose files may not import a feature. */
const SHARED = ["lib", "components"];

/** The shell: components that put the screens together, and so import them. */
const SHELL: Record<string, string> = {
  "components/app-shell.tsx": "the frame every screen is shown in, with the notices of several features",
  "components/nav.ts": "every screen and where it belongs",
  "components/sidebar.tsx": "the navigation, with the household switcher",
  "components/mobile-nav.tsx": "the navigation on a phone",
  "components/command-palette.tsx": "finds any screen and the things in it",
  "components/connection-notice.tsx": "hands over to the out-of-reach app when the server is gone",
};

const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[^;'"]*?\s*from\s*)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, found);
    else if (/\.tsx?$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name) && !entry.name.startsWith("test-")) found.push(full);
  }
  return found;
}

const relative = (file: string) => path.relative(SRC, file).split(path.sep).join("/");

/** The files of the app each file imports, as paths from src/. */
function importGraph(): Map<string, string[]> {
  const files = sourceFiles(SRC);
  const known = new Set(files);
  const graph = new Map<string, string[]>();
  for (const file of files) {
    const targets = new Set<string>();
    for (const match of fs.readFileSync(file, "utf8").matchAll(IMPORT)) {
      const spec = (match[1] ?? match[2]!).split("?")[0]!;
      const base = spec.startsWith("@/")
        ? path.join(SRC, spec.slice(2))
        : spec.startsWith(".")
          ? path.resolve(path.dirname(file), spec)
          : null;
      if (!base) continue;
      const target = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")].find((candidate) =>
        known.has(candidate),
      );
      if (target && target !== file) targets.add(relative(target));
    }
    graph.set(relative(file), [...targets]);
  }
  return graph;
}

const inFolder = (file: string, folder: string) => file.startsWith(`${folder}/`);

/**
 * Each import from a shared file that goes the wrong way, as "from -> to": into `features/`
 * from anywhere shared but the shell, and from `lib/` into the shell as well (a component
 * may read the list of screens, as `components/page.tsx` does for a back link's name).
 */
function wrongWay(graph: Map<string, string[]>): string[] {
  const out: string[] = [];
  for (const [file, targets] of graph) {
    if (!SHARED.some((folder) => inFolder(file, folder)) || file in SHELL) continue;
    for (const target of targets)
      if (inFolder(target, "features") || (inFolder(file, "lib") && target in SHELL)) out.push(`${file} -> ${target}`);
  }
  return out.sort();
}

describe("shared code", () => {
  const graph = importGraph();

  it("is read by this guard: a library's imports are found, types included", () => {
    expect(graph.get("lib/queries.ts")).toContain("lib/api.ts");
    expect(graph.get("components/app-shell.tsx")?.some((file) => file.startsWith("features/"))).toBe(true);
    const planted = new Map(graph);
    planted.set("lib/map/planted.ts", ["lib/api.ts", "features/maps/maps-page.tsx", "components/nav.ts", "components/page.tsx"]);
    planted.set("components/planted.tsx", ["components/nav.ts", "features/maps/maps-page.tsx"]);
    expect(wrongWay(planted)).toEqual([
      "components/planted.tsx -> features/maps/maps-page.tsx",
      "lib/map/planted.ts -> components/nav.ts",
      "lib/map/planted.ts -> features/maps/maps-page.tsx",
    ]);
  });

  it("never imports a screen feature, and a library never imports the shell", () => {
    expect(wrongWay(graph)).toEqual([]);
  });

  it("names as the shell only components that do put screens together", () => {
    const notShell = Object.keys(SHELL).filter((file) => !graph.get(file)?.some((target) => inFolder(target, "features")));
    expect(notShell, "imports no screen: take it out of SHELL").toEqual([]);
  });
});
