/**
 * Outpost's memory is never swapped to the card. Measured on a Pi 5 (27 December 2026): with swap
 * allowed, Docker lets a container use as much swap again as its memory limit, and Outpost's own
 * pages went out to the SD card under pressure; reading them back held the server's thread for 3 and
 * 7 seconds. With `memswap_limit` equal to the memory limit there is no swap for the container, and
 * the limit is higher to leave room for what used to be swapped.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const compose = readFileSync(path.join(root, "compose.yaml"), "utf8");

/** The text of one service: from its name to the next key at the same depth. */
function service(name: string): string {
  const from = compose.indexOf(`\n  ${name}:\n`);
  expect(from, `the ${name} service`).toBeGreaterThan(-1);
  const rest = compose.slice(from + 1);
  const next = rest.slice(1).search(/\n {0,2}[A-Za-z#]/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

describe("Outpost's container and swap", () => {
  const outpost = service("outpost");
  const limit = /^\s+memory: (\S+)$/m.exec(outpost)?.[1];
  const withSwap = /^ {4}memswap_limit: (\S+)$/m.exec(outpost)?.[1];

  it("has a memory limit, and memory plus swap may be no more than it", () => {
    expect(limit).toBeDefined();
    expect(withSwap).toBe(limit);
  });

  it("follows OUTPOST_MEMORY_LIMIT and allows 1.5 GiB without one", () => {
    expect(limit).toMatch(/^\$\{OUTPOST_MEMORY_LIMIT:-1536m\}$/);
  });

  it("says the same in the example settings and the guide", () => {
    expect(readFileSync(path.join(root, ".env.example"), "utf8")).toMatch(/^OUTPOST_MEMORY_LIMIT=1536m$/m);
    expect(readFileSync(path.join(root, "docs/deployment.md"), "utf8")).toMatch(
      /`OUTPOST_MEMORY_LIMIT`, `KIWIX_MEMORY_LIMIT` \| `1536m`, `512m`/,
    );
  });
});
