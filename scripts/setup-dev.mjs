#!/usr/bin/env node
/**
 * Fetches, once, what development and the tests need and the repository does not hold:
 *
 *   map fonts and icons            scripts/fetch-map-assets.mjs
 *   the search-by-meaning model    scripts/fetch-embedding-model.mjs
 *   VOACAP's coefficients          scripts/fetch-voacap-data.mjs --cache
 *   Playwright's Chromium          playwright install chromium
 *
 *   pnpm setup:dev              fetch whatever of these is missing
 *   pnpm setup:dev --webkit     and Playwright's WebKit, for the iPhone specs
 *   pnpm setup:dev --check      say what would be fetched, and from where; fetch nothing
 *
 * THIS USES THE INTERNET, and it is the only thing here that does: it runs because you ran
 * it, never on `pnpm install`. What is already on this computer is left alone and not asked
 * for again, so a second run fetches nothing and makes no request. Each step is the script
 * named above, which checks what it fetched against a recorded checksum where it has one.
 *
 * It ends with `pnpm run doctor`'s report (apps/server/src/cli/doctor.ts), which says what
 * is still missing and how to get it: the P.533 engine is built, not fetched, and needs Docker.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const withWebkit = process.argv.includes("--webkit");
const checkOnly = process.argv.includes("--check");
const { doctorChecks, doctorReport } = await import("../apps/server/src/cli/doctor.ts");

/** What each thing is fetched with: the arguments after `node`, or a pnpm command. */
const steps = {
  "map-assets": { from: "github.com (Protomaps' assets and Natural Earth)", node: ["scripts/fetch-map-assets.mjs"] },
  model: { from: "huggingface.co", node: ["scripts/fetch-embedding-model.mjs"] },
  voacap: { from: "github.com (the hfcast-engine repository)", node: ["scripts/fetch-voacap-data.mjs", "--cache"] },
  chromium: { from: "Playwright's download server", pnpm: ["--filter", "@outpost/e2e", "exec", "playwright", "install", "chromium"] },
  webkit: { from: "Playwright's download server", pnpm: ["--filter", "@outpost/e2e", "exec", "playwright", "install", "webkit"] },
};

const before = doctorChecks();
const node = before.find((check) => check.id === "node");
if (!node.present) {
  console.error(`setup: ${node.what}. Outpost needs it: ${node.get}.`);
  process.exit(1);
}
const wanted = before.filter((check) => !check.present && (check.setUp || (withWebkit && check.id === "webkit")));

if (wanted.length === 0) {
  console.log("setup: everything this fetches is already here. Nothing was fetched.");
} else {
  console.log(
    checkOnly ? "setup: this would be fetched, with the internet (nothing is, with --check):" : "setup: fetching, with the internet:",
  );
  for (const check of wanted) console.log(`  ${check.what}, from ${steps[check.id].from}`);
  if (checkOnly) process.exit(0);
  for (const check of wanted) {
    const step = steps[check.id];
    console.log(`\nsetup: ${check.what} …`);
    const ran = step.node
      ? spawnSync(process.execPath, step.node, { cwd: root, stdio: "inherit" })
      : spawnSync("pnpm", step.pnpm, { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
    if (ran.status !== 0) {
      console.error(`\nsetup: that did not finish (${check.get}). Run pnpm setup:dev again when it can: what was fetched is kept.`);
      process.exit(1);
    }
  }
}

console.log(`\n${doctorReport(doctorChecks()).join("\n")}`);
