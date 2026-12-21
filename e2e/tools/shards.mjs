#!/usr/bin/env node
/**
 * Runs the browser tests in shards, each against servers and a data folder of its own.
 *
 *   pnpm e2e:shards                    four shards, one after another
 *   pnpm e2e:shards --shards=6         six
 *   pnpm e2e:shards --only=2           the second of them alone
 *   pnpm e2e:shards --at-once          all of them at the same time (a machine with cores to spare)
 *   pnpm e2e:shards -- --project=phone anything after `--` goes to Playwright as it is
 *
 * A shard is `playwright test --shard=i/N`: Playwright cuts the list of spec files into N runs of
 * about the same number of tests. Every run of the suite starts its servers on an empty folder
 * (playwright.config.ts), so a shard never sees what another left behind. Each shard here is also
 * given ports of its own (OUTPOST_E2E_PORT and OUTPOST_E2E_FILES_PORT, twenty apart, from
 * OUTPOST_E2E_SHARD_PORT or 8491), which is what lets them run at once, or beside a plain `pnpm e2e`
 * on the usual ports; and so a folder of its own for traces (test-results-<port>).
 *
 * It ends with each shard's counts and their sum, and fails if any shard failed.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const e2e = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const split = args.indexOf("--");
const own = split === -1 ? args : args.slice(0, split);
const forPlaywright = split === -1 ? [] : args.slice(split + 1);

function option(name, fallback) {
  const found = own.find((arg) => arg.startsWith(`--${name}=`));
  return found ? Number(found.slice(name.length + 3)) : fallback;
}
const unknown = own.filter((arg) => !/^--(shards|only)=\d+$/.test(arg) && arg !== "--at-once");
if (unknown.length > 0) {
  console.error(`e2e shards: not understood: ${unknown.join(" ")}. Put Playwright's own options after "--".`);
  process.exit(2);
}
const count = option("shards", 4);
const only = option("only", 0);
const atOnce = own.includes("--at-once");
const firstPort = Number(process.env.OUTPOST_E2E_SHARD_PORT ?? 8491);
if (!(count >= 1) || only < 0 || only > count) {
  console.error(`e2e shards: --shards=${count} --only=${only} names no shard.`);
  process.exit(2);
}

const summaries = fs.mkdtempSync(path.join(os.tmpdir(), "outpost-e2e-shards-"));
process.once("exit", () => fs.rmSync(summaries, { recursive: true, force: true }));

/** Runs one shard to its end and gives back what it counted. */
function run(index) {
  const port = firstPort + (index - 1) * 20;
  const summary = path.join(summaries, `${index}.json`);
  const started = Date.now();
  console.log(`e2e shards: ${index}/${count} on port ${port}`);
  return new Promise((resolve) => {
    const child = spawn("pnpm", ["exec", "playwright", "test", `--shard=${index}/${count}`, ...forPlaywright], {
      cwd: e2e,
      stdio: "inherit",
      shell: process.platform === "win32",
      env: {
        ...process.env,
        OUTPOST_E2E_PORT: String(port),
        // The same places beside the port as the usual 8471 and 8473 (CONTRIBUTING.md).
        OUTPOST_E2E_FILES_PORT: String(port + 2),
        OUTPOST_E2E_SUMMARY: summary,
      },
    });
    child.on("close", (status) => {
      let stats = null;
      try {
        stats = JSON.parse(fs.readFileSync(summary, "utf8")).stats;
      } catch {
        // No summary: the run stopped before it had a test to count (a server that did not start, say).
      }
      resolve({ index, status: status ?? 1, stats, minutes: (Date.now() - started) / 60_000 });
    });
  });
}

const wanted = only ? [only] : Array.from({ length: count }, (_, i) => i + 1);
const results = [];
if (atOnce) results.push(...(await Promise.all(wanted.map(run))));
else for (const index of wanted) results.push(await run(index));

const sum = { passed: 0, failed: 0, flaky: 0, skipped: 0 };
console.log("\ne2e shards:");
for (const { index, status, stats, minutes } of results) {
  if (!stats) {
    console.log(`  ${index}/${count}  did not run (Playwright ended with ${status})`);
    continue;
  }
  const line = { passed: stats.expected, failed: stats.unexpected, flaky: stats.flaky, skipped: stats.skipped };
  for (const key of Object.keys(sum)) sum[key] += line[key];
  const tests = line.passed + line.failed + line.flaky + line.skipped;
  console.log(
    `  ${index}/${count}  ${tests} tests: ${line.passed} passed, ${line.failed} failed, ${line.flaky} flaky, ${line.skipped} skipped, in ${minutes.toFixed(1)} minutes`,
  );
}
const total = sum.passed + sum.failed + sum.flaky + sum.skipped;
console.log(`  sum   ${total} tests: ${sum.passed} passed, ${sum.failed} failed, ${sum.flaky} flaky, ${sum.skipped} skipped`);
process.exit(results.every((result) => result.status === 0) ? 0 : 1);
