#!/usr/bin/env node
/**
 * Builds the packaged app: a self-contained directory that runs with nothing but a
 * Node 24 binary. The Docker image and portable drives both use it.
 *
 *   dist/app/
 *     server/outpost.mjs        where the server starts: it loads the bundled server,
 *     server/*-<hash>.mjs       which is the largest of the chunks beside it
 *     server/workers/*.mjs      worker threads (one file each)
 *     server/migrations/        SQL migrations
 *     server/borders.json       country outlines, read on first use
 *     server/node_modules/      the one native dependency (SQLite), with prebuilt
 *                               binaries for every supported platform
 *     THIRD-PARTY-LICENSES.txt  the licences of the projects bundled into the app
 *     server/ocr/               English language data for OCR (the engine itself is
 *                               WebAssembly inside workers/ocr.mjs)
 *     server/embed/             the model behind "search by meaning" and the
 *                               WebAssembly runtime that runs it, with their notices
 *     web/                      built web app, fonts and map assets included
 *     web/vendor/openpgp/       OpenPGP.js as published (LGPL), with its licences
 *     catalog/                  catalogue manifests
 *     engines/                  the HF propagation engine (WebAssembly), its antenna
 *                               files, the list of the coefficients it fetches, and
 *                               the solar cycle table, with their notices
 *     scripts/fetch-voacap-data.mjs  fetches those coefficients at set-up (optional)
 *
 * Usage: node scripts/build-app.mjs [--skip-web] [--out <dir>] [--without-model]
 *
 * The search-by-meaning model (scripts/fetch-embedding-model.mjs) is part of the app. Where it
 * has not been fetched the build stops before it touches anything, unless --without-model
 * says to leave it out: such an app says the built-in model is not installed, and the browser
 * tests of search by meaning are skipped against it.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { licenceOf, printFontNotices } from "./third-party-notices.mjs";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const out = path.resolve(outIndex >= 0 ? args[outIndex + 1] : path.join(root, "dist/app"));
const serverSrc = path.join(root, "apps/server/src");
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;

const log = (message) => console.log(`[build-app] ${message}`);

// Asked before the last build is removed: a build that will not be made leaves the one that is there.
const embedModel = JSON.parse(fs.readFileSync(path.join(serverSrc, "modules/semantic/built-in-model.json"), "utf8"));
const fetchedModels = path.join(root, "apps/server/models");
const modelFiles = Object.values(embedModel.files);
const withoutModel = args.includes("--without-model");
if (!withoutModel && !modelFiles.every((file) => fs.existsSync(path.join(fetchedModels, embedModel.name, file.path)))) {
  console.error(
    `[build-app] The search-by-meaning model is not in ${path.join(fetchedModels, embedModel.name)}, and it is part of the app.\n` +
      "[build-app] Fetch it once, with the internet: node scripts/fetch-embedding-model.mjs (or: pnpm setup:dev)\n" +
      "[build-app] To build an app without it, say so: node scripts/build-app.mjs --without-model\n" +
      "[build-app] Nothing was built, and what was in the output folder is as it was.",
  );
  process.exit(1);
}

function copyDir(from, to, filter = () => true) {
  fs.cpSync(from, to, { recursive: true, filter: (source) => filter(source) });
}

function findWorkers(dir, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) findWorkers(full, found);
    else if (entry.name.endsWith(".worker.ts")) found.push(full);
  }
  return found;
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "server"), { recursive: true });

// ── Web app ────────────────────────────────────────────────────────────────
if (!args.includes("--skip-web")) {
  log("building the web app");
  execFileSync("pnpm", ["--filter", "@outpost/web", "build"], { cwd: root, stdio: "inherit" });
}
const webDist = path.join(root, "apps/web/dist");
if (!fs.existsSync(path.join(webDist, "index.html"))) {
  throw new Error("apps/web/dist is missing. Run without --skip-web.");
}
copyDir(webDist, path.join(out, "web"));
// OpenPGP.js is LGPL: it must travel as the separate, unchanged file it is, beside its licences (apps/web/vite.config.ts).
for (const name of ["openpgp.min.mjs", "LGPL-3.0.txt", "GPL-3.0.txt", "NOTICE.txt"]) {
  if (!fs.existsSync(path.join(out, "web/vendor/openpgp", name))) {
    throw new Error(`web/vendor/openpgp/${name} is missing from the web build; refusing to package the Encryption screen without it.`);
  }
}
if (!fs.existsSync(path.join(out, "web/map-assets/fonts"))) {
  log("WARNING: map fonts and sprites are missing; maps will render without labels. Run `node scripts/fetch-map-assets.mjs` first.");
}

// ── Server ─────────────────────────────────────────────────────────────────
// Code bundled from CommonJS packages expects require, __dirname and __filename.
const banner = {
  js: [
    'import { createRequire as __outpostCreateRequire } from "node:module";',
    'import { fileURLToPath as __outpostFileURLToPath } from "node:url";',
    'import { dirname as __outpostDirname } from "node:path";',
    "const require = __outpostCreateRequire(import.meta.url);",
    "const __filename = __outpostFileURLToPath(import.meta.url);",
    "const __dirname = __outpostDirname(__filename);",
  ].join("\n"),
};
const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
  // Native code cannot be bundled; it is copied next to the bundle below.
  external: ["better-sqlite3", "pino-pretty"],
  banner,
  legalComments: "none",
  // Comments and indentation are a quarter of the bundle, and Node keeps a module's whole source in
  // memory for as long as it runs. Names are kept, so a stack trace still reads.
  minifyWhitespace: true,
  logLevel: "warning",
  define: { "process.env.OUTPOST_BUILD_VERSION": JSON.stringify(version) },
};

log("bundling the server");
await build({
  ...common,
  // A small file that switches on Node's compile cache and then loads the server, which is
  // a chunk of its own (apps/server/src/packaged.ts).
  entryPoints: { outpost: path.join(serverSrc, "packaged.ts") },
  outdir: path.join(out, "server"),
  outExtension: { ".js": ".mjs" },
  splitting: true,
  // Chunks stay beside the entry so that import.meta.dirname means the same everywhere.
  chunkNames: "[name]-[hash]",
});

const workers = findWorkers(serverSrc);
if (workers.length > 0) {
  log(`bundling ${workers.length} worker${workers.length === 1 ? "" : "s"}`);
  await build({
    ...common,
    entryPoints: Object.fromEntries(workers.map((file) => [path.basename(file, ".worker.ts"), file])),
    outdir: path.join(out, "server/workers"),
    outExtension: { ".js": ".mjs" },
  });
}

// One character that is not ASCII makes Node hold the whole file at two bytes a character for as
// long as it runs: 10 MB more for the server (measured on Node 26: a file of Latin-1 alone is
// still held so). esbuild writes such characters in strings as escapes, and comments are gone;
// it leaves a regular expression as written, so there they must be escapes in the source.
for (const dir of ["server", "server/workers"]) {
  for (const name of fs.readdirSync(path.join(out, dir)).filter((file) => file.endsWith(".mjs"))) {
    const text = fs.readFileSync(path.join(out, dir, name), "utf8");
    let at = 0;
    while (at < text.length && text.charCodeAt(at) < 0x80) at += 1;
    if (at === text.length) continue;
    const code = text.charCodeAt(at).toString(16).padStart(4, "0");
    throw new Error(
      `${dir}/${name} has a character that is not ASCII (U+${code.toUpperCase()}), most likely in a regular expression: write it as \\u${code}. It is in: ${JSON.stringify(text.slice(Math.max(0, at - 60), at + 20))}`,
    );
  }
}

copyDir(path.join(serverSrc, "db/migrations"), path.join(out, "server/migrations"));
// The country outlines, read when first asked which country a point is in (modules/layers/borders.ts).
fs.copyFileSync(path.join(serverSrc, "modules/layers/borders.json"), path.join(out, "server/borders.json"));

// SQLite: JavaScript wrapper plus a prebuilt binary per platform. Sources and the
// amalgamation are only needed to compile it, which the packaged app never does.
const sqlite = fs.realpathSync(path.join(root, "apps/server/node_modules/better-sqlite3"));
const sqliteOut = path.join(out, "server/node_modules/better-sqlite3");
fs.mkdirSync(sqliteOut, { recursive: true });
for (const item of ["lib", "prebuilds", "package.json", "LICENSE"]) {
  fs.cpSync(path.join(sqlite, item), path.join(sqliteOut, item), { recursive: true });
}

// OCR. The engine (Tesseract compiled to WebAssembly) is JavaScript with the binary
// inside it, so esbuild has already put it in workers/ocr.mjs; nothing native, and the
// same file runs on every platform. Its language data is a file read at run time, and
// has to travel beside it: see modules/ocr/tesseract-assets.ts for where it is looked for.
const ocrOut = path.join(out, "server/ocr");
const ocrPackage = (name) => fs.realpathSync(path.join(root, "apps/server/node_modules", name));
fs.mkdirSync(ocrOut, { recursive: true });
fs.copyFileSync(
  path.join(ocrPackage("@tesseract.js-data/eng"), "4.0.0_best_int/eng.traineddata.gz"),
  path.join(ocrOut, "eng.traineddata.gz"),
);
fs.copyFileSync(path.join(ocrPackage("tesseract.js-core"), "LICENSE"), path.join(ocrOut, "LICENSE-tesseract.txt"));
fs.writeFileSync(
  path.join(ocrOut, "NOTICE.txt"),
  [
    "OCR in Outpost uses Tesseract (https://github.com/tesseract-ocr/tesseract), compiled to",
    "WebAssembly by the tesseract.js-core project (https://github.com/naptha/tesseract.js-core).",
    "Both are under the Apache License 2.0; see LICENSE-tesseract.txt.",
    "",
    "eng.traineddata.gz is Tesseract's English model: the integer form of",
    "https://github.com/tesseract-ocr/tessdata_best (Apache License 2.0), as packaged by the",
    "tesseract.js project in @tesseract.js-data/eng (https://github.com/naptha/tessdata).",
    "",
  ].join("\n"),
);
if (!fs.existsSync(path.join(out, "server/workers/ocr.mjs"))) {
  throw new Error("The OCR worker was not bundled (server/workers/ocr.mjs is missing).");
}

// Satellite imagery is encoded as WebP by libwebp compiled to WebAssembly, from
// @jsquash/webp (Apache-2.0; libwebp BSD-3-Clause). modules/maps/imagery/webp.ts loads the
// codec by path from server/imagery/, the same on every platform.
{
  const webp = path.join(fs.realpathSync(path.join(root, "apps/server/node_modules/@jsquash/webp")));
  const imageryOut = path.join(out, "server/imagery");
  fs.mkdirSync(imageryOut, { recursive: true });
  for (const name of ["webp_enc_simd.js", "webp_enc_simd.wasm", "webp_enc.js", "webp_enc.wasm"]) {
    fs.copyFileSync(path.join(webp, "codec/enc", name), path.join(imageryOut, name));
  }
  // The decoder, for publishers whose GeoTIFFs hold WebP (imagery/cog.ts).
  for (const name of ["webp_dec.js", "webp_dec.wasm"]) {
    fs.copyFileSync(path.join(webp, "codec/dec", name), path.join(imageryOut, name));
  }
  fs.copyFileSync(path.join(webp, "LICENSE"), path.join(imageryOut, "LICENSE-jsquash-webp.txt"));
}

// Search by meaning. The code that drives the model is in workers/embed.mjs. The
// runtime (ONNX Runtime compiled to WebAssembly) is two files that it loads by path, the
// same on every platform, and the model is three more, fetched beforehand by
// scripts/fetch-embedding-model.mjs. See modules/semantic/built-in-model.ts for where
// each is looked for.
const embedOut = path.join(out, "server/embed");
fs.mkdirSync(embedOut, { recursive: true });
for (const name of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
  fs.copyFileSync(path.join(ocrPackage("onnxruntime-web"), "dist", name), path.join(embedOut, name));
}
if (!fs.existsSync(path.join(out, "server/workers/embed.mjs"))) {
  throw new Error("The embedding worker was not bundled (server/workers/embed.mjs is missing).");
}
if (!withoutModel) {
  for (const file of [...modelFiles.map((item) => item.path), "NOTICE.txt"]) {
    const target = path.join(embedOut, embedModel.name, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(fetchedModels, embedModel.name, file), target);
  }
  // The model's licence (Apache-2.0) and the runtime's (MIT, with the notices of what it is built from).
  fs.copyFileSync(
    path.join(ocrPackage("@huggingface/tokenizers"), "LICENSE"),
    path.join(embedOut, embedModel.name, "LICENSE-apache-2.0.txt"),
  );
  fs.copyFileSync(path.join(fetchedModels, "onnxruntime/LICENSE.txt"), path.join(embedOut, "LICENSE-onnxruntime.txt"));
  fs.copyFileSync(path.join(fetchedModels, "onnxruntime/ThirdPartyNotices.txt"), path.join(embedOut, "ThirdPartyNotices-onnxruntime.txt"));
} else {
  log(
    "WARNING: built without the search-by-meaning model (--without-model): the built-in option will say it is not installed, and the browser tests of search by meaning are skipped against this app.",
  );
}

// ── Everything else ────────────────────────────────────────────────────────
copyDir(path.join(root, "catalog"), path.join(out, "catalog"));

// HF propagation. The engine is WebAssembly that the propagation worker loads from a
// file, with the antenna files it reads and the solar cycle table, all committed in
// engines/ (see scripts/build-hf-engine.mjs). VOACAP's coefficients are not shipped:
// only their list (coefficients.json) is, with the script that fetches them at set-up
// (scripts/fetch-voacap-data.mjs); the app fetches them when a person asks. The Rust
// sources of Outpost's bridge, the engine's fetched source and the tests' copy of the
// coefficients (engines/voacap/.cache) stay behind.
const enginesOut = path.join(out, "engines");
copyDir(path.join(root, "engines/voacap/engine"), path.join(enginesOut, "voacap/engine"));
copyDir(path.join(root, "engines/voacap/data"), path.join(enginesOut, "voacap/data"));
fs.copyFileSync(path.join(root, "engines/voacap/NOTICE.txt"), path.join(enginesOut, "voacap/NOTICE.txt"));
fs.copyFileSync(path.join(root, "engines/voacap/coefficients.json"), path.join(enginesOut, "voacap/coefficients.json"));
// The second model (ITU P.533): only Outpost's own files, the recipe and the glue that
// "Build the P.533 engine" compiles with. Nothing of the ITU's is copied: not its source
// (engines/p533/.upstream), not a built engine (engines/p533/engine), not its maps.
copyDir(path.join(root, "engines/p533/glue"), path.join(enginesOut, "p533/glue"));
fs.mkdirSync(path.join(enginesOut, "p533/build"), { recursive: true });
fs.copyFileSync(path.join(root, "engines/p533/build/compile.sh"), path.join(enginesOut, "p533/build/compile.sh"));
fs.copyFileSync(path.join(root, "engines/p533/NOTICE.txt"), path.join(enginesOut, "p533/NOTICE.txt"));
fs.mkdirSync(path.join(out, "scripts"), { recursive: true });
fs.copyFileSync(path.join(root, "scripts/fetch-voacap-data.mjs"), path.join(out, "scripts/fetch-voacap-data.mjs"));
{
  const listed = JSON.parse(fs.readFileSync(path.join(root, "engines/voacap/coefficients.json"), "utf8"));
  for (const file of listed.files) {
    if (fs.existsSync(path.join(enginesOut, "voacap/data/itshfbc", file.path)))
      throw new Error(`${file.path} is one of VOACAP's coefficients, which Outpost does not ship; it must not be in the app.`);
  }
}
copyDir(path.join(root, "engines/solar"), path.join(enginesOut, "solar"));
if (!fs.existsSync(path.join(out, "server/workers/propagation.mjs"))) {
  throw new Error("The propagation worker was not bundled (server/workers/propagation.mjs is missing).");
}
fs.copyFileSync(path.join(root, "LICENSE"), path.join(out, "LICENSE"));
fs.writeFileSync(path.join(out, "VERSION"), `${version}\n`);

// ── Other people's licences ────────────────────────────────────────────────
// The bundles above contain other projects' code, and their licences ask that their
// notices travel with it. This lists every package the server and the web app depend on
// when running (a little more than what ends up in the bundles), each with the licence
// text found in the package.
/** Depended on by name, but replaced at build time and never shipped; see apps/web/vite.config.ts. */
const NOT_SHIPPED = new Set(["elkjs"]);
// Found by following "dependencies" from the two apps through node_modules, the way Node
// itself resolves them, so it needs nothing but the installed packages (no package store,
// which the Docker build does not keep).
const packages = new Map();
const visited = new Set();
function follow(dir) {
  const real = fs.realpathSync(dir);
  if (visited.has(real)) return;
  visited.add(real);
  const manifest = JSON.parse(fs.readFileSync(path.join(real, "package.json"), "utf8"));
  if (!manifest.private && !NOT_SHIPPED.has(manifest.name)) {
    const licence = licenceOf(manifest);
    // A package that names no licence is read by a person, and then named in KNOWN_LICENCES (third-party-notices.mjs).
    if (!licence)
      throw new Error(`${manifest.name} names no licence in its package.json and none is known for it; refusing to list it as unknown.`);
    const author = typeof manifest.author === "string" ? manifest.author : manifest.author?.name;
    const known = packages.get(manifest.name);
    packages.set(manifest.name, {
      name: manifest.name,
      versions: [...new Set([...(known?.versions ?? []), manifest.version])].sort(),
      paths: [...(known?.paths ?? []), real],
      licence,
      author,
      homepage: manifest.homepage,
    });
  }
  if (NOT_SHIPPED.has(manifest.name)) return;
  for (const name of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) {
    // Up through the folders above, as Node looks; an optional package for another platform is simply not there.
    for (let from = real; ; from = path.dirname(from)) {
      const candidate = path.join(from, "node_modules", name);
      if (fs.existsSync(path.join(candidate, "package.json"))) {
        follow(candidate);
        break;
      }
      if (path.dirname(from) === from) break;
    }
  }
}
for (const app of ["apps/server", "apps/web"]) follow(path.join(root, app));
const noticeFile = /^(licen[cs]e|copying|notice)(\.|-|$)/i;
const sections = [...packages.values()]
  .sort((a, b) => a.name.localeCompare(b.name))
  .map((item) => {
    const dir = item.paths?.[0];
    const texts = [];
    if (dir && fs.existsSync(dir)) {
      for (const name of fs.readdirSync(dir).sort()) {
        if (!noticeFile.test(name) || !fs.statSync(path.join(dir, name)).isFile()) continue;
        texts.push(fs.readFileSync(path.join(dir, name), "utf8").trim());
      }
    }
    const heading = `${item.name} ${(item.versions ?? []).join(", ")}`.trim();
    const facts = [`Licence: ${item.licence}`, item.author ? `Author: ${item.author}` : "", item.homepage ? item.homepage : ""].filter(
      Boolean,
    );
    const body =
      texts.length > 0 ? texts.join("\n\n") : "(The package ships no licence file; the licence named above is from its package.json.)";
    return `${"=".repeat(78)}\n${heading}\n${facts.join("\n")}\n${"=".repeat(78)}\n\n${body}\n`;
  });
if (sections.length < 50) throw new Error("The list of third-party licences came out almost empty; refusing to ship without it.");
// The print kit's fonts are files of this repository, built into the web app's JavaScript, so no package lists them.
const fontSections = printFontNotices(path.join(root, "apps/web/src/features/print-kit/fonts"));
fs.writeFileSync(
  path.join(out, "THIRD-PARTY-LICENSES.txt"),
  [
    "Outpost includes or depends on the following projects. Each is listed with its licence.",
    "Outpost itself is under the MIT licence in the file LICENSE beside this one.",
    "The OCR engine and its language data have their notices in server/ocr/.",
    "The search-by-meaning model and the runtime that runs it have theirs in server/embed/.",
    "OpenPGP.js (LGPL-3.0-or-later) is not part of Outpost's own code: it is shipped unchanged as a separate,",
    "replaceable file in web/vendor/openpgp/, with its licences and a notice of where its source is.",
    "The HF propagation engine (VOACAP) and its data have theirs in engines/voacap/.",
    "Map fonts, icons and data, and the catalogue's content, are credited in the app and in docs/architecture.md.",
    "The fonts built into printed pages are listed after the packages, each with its copyright line and licence.",
    "",
    ...sections,
    ...fontSections,
  ].join("\n"),
);
console.log(`[build-app] third-party licences: ${sections.length} packages, ${fontSections.length} sets of print fonts`);

let bytes = 0;
let files = 0;
(function measure(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) measure(full);
    else {
      bytes += fs.statSync(full).size;
      files += 1;
    }
  }
})(out);
log(`done: ${path.relative(root, out)} (${files} files, ${(bytes / 1e6).toFixed(1)} MB)`);
