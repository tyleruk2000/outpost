/**
 * Every per-household write the web app sends names its household
 * (docs/development/households.md, "A household write names its household"). The server
 * takes a write without one as the current household's, for older pages and scripts; this
 * app never relies on that. Each `api.post/put/patch/delete` to a per-household route in
 * the app's source must build its body with `namedFor(…)` or its URL with `forHousehold(…)`,
 * which refuse to send without a household.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..", "..");

/** The routes that write something of the current household's, as their path starts. */
const PER_HOUSEHOLD = [
  "/api/supplies/items",
  "/api/supplies/household",
  "/api/supplies/shopping",
  "/api/supplies/import/apply",
  "/api/garden/",
  "/api/event-log",
  "/api/routine-checks",
  "/api/keeping-in-touch",
  "/api/household-book",
  "/api/household-binder/made",
  "/api/emergency-plans",
  "/api/medical-sheets",
];
/** Writes to these are by the row's own id (or read nothing in): any household's, so they name none. */
const BY_ID = [/^\/api\/emergency-plans\/\$\{[^}]+\}\/(?!copy)/, /^\/api\/emergency-plans\/\$\{[^}]+\}$/, /^\/api\/medical-sheets\/\$\{/];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.|test-support|\.test-data\./.test(name) ? [path] : [];
  });
}

/** Each `api.<write>(…)` call in a file, with its text and the paths named in it. */
function writes(text: string): Array<{ call: string; paths: string[] }> {
  const found: Array<{ call: string; paths: string[] }> = [];
  for (const match of text.matchAll(/\bapi\.(post|put|patch|delete)\b/g)) {
    let at = text.indexOf("(", match.index);
    const start = at;
    let depth = 0;
    for (; at < text.length; at += 1) {
      if (text[at] === "(") depth += 1;
      else if (text[at] === ")" && --depth === 0) break;
    }
    const call = text.slice(match.index, at + 1);
    const paths = [...text.slice(start, at + 1).matchAll(/["`](\/api\/[^"`]*)["`]/g)].map((each) => each[1]!);
    found.push({ call, paths });
  }
  return found;
}

describe("the web app's per-household writes", () => {
  const all = sources(SRC).flatMap((file) => writes(readFileSync(file, "utf8")).map((write) => ({ ...write, file: relative(SRC, file) })));

  it("are found in the source", () => {
    // A guard that matches nothing proves nothing: these are known to be there.
    expect(all.filter((write) => write.paths.some((path) => path.startsWith("/api/supplies"))).length).toBeGreaterThan(8);
  });

  it("each name the household their screen was read for", () => {
    const unnamed = all.filter(
      (write) =>
        write.paths.some(
          (path) => PER_HOUSEHOLD.some((prefix) => path.startsWith(prefix)) && !BY_ID.some((pattern) => pattern.test(path)),
        ) && !/\b(namedFor|forHousehold)\(/.test(write.call),
    );
    expect(unnamed.map((write) => `${write.file}: ${write.call.split("\n")[0]}`)).toEqual([]);
  });
});
