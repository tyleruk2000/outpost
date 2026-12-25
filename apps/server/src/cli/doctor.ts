/**
 * Says what this computer has of the things Outpost's development and tests need, and for each one
 * that is missing, the command that gets it.
 *
 *   pnpm run doctor                        (`pnpm doctor` is a command of pnpm's own, about pnpm)
 *   node apps/server/src/cli/doctor.ts
 *
 * It only reports: it reads files and asks programs on this computer for their version. It fetches
 * nothing, writes nothing and never touches the network. `pnpm setup:dev` is the one that fetches.
 *
 * The tests' gates (apps/server/test/gates.ts) are each answered here by the same check the gate
 * itself makes; apps/server/test/doctor.test.ts holds the two lists together.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { appRoot } from "../core/paths.ts";
import { P533_MANIFEST } from "../modules/propagation/p533/files.ts";
import { coefficientsManifest, holdsVerifiedSet, VOACAP_CACHE_DIR } from "../modules/propagation/voacap/coefficients.ts";
import { builtInInstallation, defaultModelDir } from "../modules/semantic/built-in-model.ts";

export interface DoctorCheck {
  /** A short name. For a test gate, the gate's own name. */
  id: string;
  /** The gate in apps/server/test/gates.ts this answers, if it is one. */
  gate: boolean;
  /** What it is, in a few words. */
  what: string;
  /** Whether it is here. */
  present: boolean;
  /** What is lost without it. */
  without: string;
  /** How to get it. Said only when it is missing. */
  get: string;
  /** Whether `pnpm setup:dev` gets it. */
  setUp: boolean;
  /** Not part of setting an ordinary machine up (built when wanted, or opened by hand): missing is said, and is no fault. */
  optional: boolean;
}

const runs = (program: string, args: string[]) => spawnSync(program, args, { stdio: "ignore" }).error === undefined;

/** Where Playwright keeps a browser, asked of the copy the browser tests use. Null when it cannot be asked. */
function playwrightBrowser(name: "chromium" | "webkit"): string | null {
  const asked = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `import { ${name} } from "@playwright/test"; process.stdout.write(${name}.executablePath());`],
    { cwd: path.join(appRoot, "e2e"), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  return asked.status === 0 && asked.stdout ? asked.stdout : null;
}

/** Every check, made now. `env` is read for the two gates that are opened by a variable. */
export function doctorChecks(env: Record<string, string | undefined> = process.env): DoctorCheck[] {
  const wanted = JSON.parse(fs.readFileSync(path.join(appRoot, "package.json"), "utf8")).engines.node as string;
  const wantedMajor = Number(/\d+/.exec(wanted)?.[0] ?? 0);
  const voacapCache = env.OUTPOST_VOACAP_CACHE ?? VOACAP_CACHE_DIR;
  const p533Home = path.join(appRoot, "engines/p533");
  const p533Maps = env.OUTPOST_P533_MAPS_DIR ?? path.join(p533Home, ".cache/maps");
  const model = builtInInstallation(defaultModelDir()).installed;
  const chromium = playwrightBrowser("chromium");
  const webkit = playwrightBrowser("webkit");
  const packaged = path.join(appRoot, "dist/app");
  const packagedModel = path.join(packaged, "server/embed", path.basename(defaultModelDir()));

  return [
    {
      id: "node",
      gate: false,
      what: `Node.js ${wanted} (this is ${process.versions.node})`,
      present: Number(process.versions.node.split(".")[0]) >= wantedMajor,
      without: "the server does not start: it runs TypeScript directly",
      get: `install Node.js ${wantedMajor} (.nvmrc names it: nvm install, or fnm use)`,
      setUp: false,
      optional: false,
    },
    {
      id: "voacap",
      gate: true,
      what: "VOACAP's coefficients, for the tests",
      present: holdsVerifiedSet(voacapCache, coefficientsManifest()),
      without: "167 server tests of the HF engine skip, and the browser tests will not start",
      get: "node scripts/fetch-voacap-data.mjs --cache",
      setUp: true,
      optional: false,
    },
    {
      id: "model",
      gate: true,
      what: "the search-by-meaning model",
      present: model,
      without: "13 server tests skip, and build-app.mjs stops unless told --without-model",
      get: "node scripts/fetch-embedding-model.mjs",
      setUp: true,
      optional: false,
    },
    {
      id: "map-assets",
      gate: false,
      what: "map fonts and icons",
      present: fs.existsSync(path.join(appRoot, "apps/web/public/map-assets/SOURCE.json")),
      without: "the map has no labels or icons, in development and in the packaged app",
      get: "node scripts/fetch-map-assets.mjs",
      setUp: true,
      optional: false,
    },
    {
      id: "chromium",
      gate: false,
      what: "Playwright's Chromium, for the browser tests",
      present: chromium !== null && fs.existsSync(chromium),
      without: "pnpm e2e cannot run",
      get: "pnpm --filter @outpost/e2e exec playwright install chromium",
      setUp: true,
      optional: false,
    },
    {
      id: "openssl",
      gate: true,
      what: "the openssl program",
      present: runs("openssl", ["version"]),
      without: "the HTTPS tests that use it skip",
      get: "install openssl with this computer's package manager",
      setUp: false,
      optional: false,
    },
    {
      id: "curl",
      gate: true,
      what: "the curl program",
      present: runs("curl", ["--version"]),
      without: "the HTTPS tests that use it skip",
      get: "install curl with this computer's package manager",
      setUp: false,
      optional: false,
    },
    {
      id: "bash",
      gate: true,
      what: "bash, in /bin or /usr/bin",
      present: ["/bin/bash", "/usr/bin/bash"].some((file) => fs.existsSync(file)),
      without: "the tests of the streets service's script skip",
      get: "install bash with this computer's package manager",
      setUp: false,
      optional: false,
    },
    {
      id: "gpg",
      gate: false,
      what: "the gpg program (the web suite's live exchange with GnuPG)",
      present: runs("gpg", ["--version"]),
      without: "the web tests that exchange messages with a real gpg skip",
      get: "install GnuPG with this computer's package manager",
      setUp: false,
      optional: false,
    },
    {
      id: "ogrinfo",
      gate: false,
      what: "GDAL's ogrinfo (the web suite's reading of the range files, GPX and KML)",
      present: runs("ogrinfo", ["--version"]),
      without: "the web tests that open the exported range files with GDAL skip",
      get: "install GDAL with this computer's package manager (brew install gdal, apt install gdal-bin)",
      setUp: false,
      optional: true,
    },
    {
      id: "packaged-app",
      gate: false,
      what: "the packaged app in dist/app, with the search-by-meaning model in it",
      present: fs.existsSync(path.join(packaged, "server")) && fs.existsSync(packagedModel),
      without: "pnpm e2e has nothing to test, or (built with --without-model) skips its search-by-meaning specs",
      get: "node scripts/build-app.mjs",
      setUp: false,
      // Built from what is above, each time the browser tests are wanted: not part of setting a machine up.
      optional: true,
    },
    {
      id: "webkit",
      gate: false,
      what: "Playwright's WebKit, for the iPhone specs",
      present: webkit !== null && fs.existsSync(webkit),
      without: "pnpm e2e --project=iphone cannot run",
      get: "pnpm --filter @outpost/e2e exec playwright install webkit   (or: pnpm setup:dev --webkit)",
      setUp: false,
      optional: true,
    },
    {
      id: "p533",
      gate: true,
      what: "the P.533 engine, the ITU's maps and its reference cases",
      present:
        fs.existsSync(path.join(p533Home, "engine", P533_MANIFEST.wasm.file)) &&
        fs.existsSync(path.join(p533Home, ".upstream/ITURHFProp/Bin")) &&
        P533_MANIFEST.maps.files.every((file) => fs.existsSync(path.join(p533Maps, file.name))),
      without: "13 server tests of the second propagation model skip",
      get: "node scripts/build-p533-engine.mjs   (needs Docker, git and the internet)",
      setUp: false,
      optional: true,
    },
    {
      id: "valhalla",
      gate: true,
      what: "a real streets service (OUTPOST_TEST_VALHALLA=1)",
      present: env.OUTPOST_TEST_VALHALLA === "1",
      without: "3 server tests against a real Valhalla skip",
      get: "build the outpost-valhalla image, then run the tests with OUTPOST_TEST_VALHALLA=1",
      setUp: false,
      optional: true,
    },
    {
      id: "scale",
      gate: true,
      what: "the worldwide-list scale test (OUTPOST_SCALE=1)",
      present: env.OUTPOST_SCALE === "1",
      without: "1 slow server test of the repeater list at full size skips",
      get: "run the tests with OUTPOST_SCALE=1",
      setUp: false,
      optional: true,
    },
  ];
}

/** The report, a line for each check and a line or two to end on. */
export function doctorReport(checks: DoctorCheck[]): string[] {
  const lines: string[] = [];
  for (const check of checks) {
    const mark = check.present ? "here    " : check.optional ? "not here" : "MISSING ";
    lines.push(`${mark}  ${check.id.padEnd(13)} ${check.what}`);
    if (!check.present) {
      lines.push(`${" ".repeat(24)}without it: ${check.without}`);
      lines.push(`${" ".repeat(24)}to get it:  ${check.get}`);
    }
  }
  const missing = checks.filter((check) => !check.present && !check.optional);
  lines.push("");
  if (missing.length === 0) {
    lines.push(
      'Everything setting a machine up provides is here. What is marked "not here" is built or opened only when wanted: its line says how.',
    );
  } else {
    lines.push(`${missing.length} missing: ${missing.map((check) => check.id).join(", ")}.`);
    if (missing.some((check) => check.setUp)) {
      lines.push(
        `pnpm setup:dev fetches ${missing
          .filter((check) => check.setUp)
          .map((check) => check.id)
          .join(", ")} (it uses the internet).`,
      );
    }
  }
  return lines;
}

if (import.meta.main) {
  if (process.argv.includes("--json")) console.log(JSON.stringify(doctorChecks(), null, 2));
  else console.log(doctorReport(doctorChecks()).join("\n"));
}
