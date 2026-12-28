/**
 * Outpost's memory is kept off swap. Measured on a Pi 5 (27 December 2026): Docker lets a container
 * use as much swap again as its memory limit, and Outpost's own pages went out to the SD card under
 * pressure; reading them back held the server's thread for 3 and 7 seconds.
 *
 * `memswap_limit` is memory and swap together. Equal to the memory limit it would mean no swap, but
 * that does not last: runc leaves a swap limit of nothing out of what it tells systemd, and systemd's
 * next reload puts the container back to no limit at all (seen on the Pi, Docker 27.5, runc 1.2.4).
 * A small allowance does last, so the two differ by 16 MiB. Compose cannot add, so the sum is a
 * setting of its own, OUTPOST_MEMORY_WITH_SWAP: `.env.example` carries it, `deploy/pi/install.sh`
 * works it out at each run, and without it (0) Docker's own rule applies, as before, so that an
 * `.env` from before this with a higher memory limit still starts.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const compose = read("compose.yaml");

/** The text of one service: from its name to the next key at the same depth. */
function service(name: string): string {
  const from = compose.indexOf(`\n  ${name}:\n`);
  expect(from, `the ${name} service`).toBeGreaterThan(-1);
  const rest = compose.slice(from + 1);
  const next = rest.slice(1).search(/\n {0,2}[A-Za-z#]/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

const MIB = 1024 * 1024;
const megabytes = (text: string | undefined) => Number(/^(\d+)m$/.exec(text ?? "")?.[1]) * MIB;

describe("Outpost's container and swap", () => {
  const outpost = service("outpost");
  const example = read(".env.example");

  it("takes its memory limit and its limit with swap from two settings, the second unset meaning Docker's rule", () => {
    expect(outpost).toMatch(/^\s+memory: \$\{OUTPOST_MEMORY_LIMIT:-1536m\}$/m);
    expect(outpost).toMatch(/^ {4}memswap_limit: \$\{OUTPOST_MEMORY_WITH_SWAP:-0\}$/m);
  });

  it("is given 1.5 GiB and 16 MiB of swap by the example settings", () => {
    const limit = megabytes(/^OUTPOST_MEMORY_LIMIT=(\S+)$/m.exec(example)?.[1]);
    const withSwap = megabytes(/^OUTPOST_MEMORY_WITH_SWAP=(\S+)$/m.exec(example)?.[1]);
    expect(limit).toBe(1536 * MIB);
    expect(withSwap - limit).toBe(16 * MIB);
  });

  it("is described the same way in the guide", () => {
    const guide = read("docs/deployment.md");
    expect(guide).toMatch(/`OUTPOST_MEMORY_LIMIT`, `KIWIX_MEMORY_LIMIT` \| `1536m`, `512m`/);
    expect(guide).toMatch(/`OUTPOST_MEMORY_WITH_SWAP` \| `1552m`/);
  });
});
