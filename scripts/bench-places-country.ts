/**
 * Where the server's thread is held while a country's nearby places are read from its
 * OpenStreetMap file, installed, checked for duplicates and removed (outpost-g1h3). Run by
 * hand, under the heap the Raspberry Pi's 1 GiB limit gives Node:
 *
 *   node --max-old-space-size=536 scripts/bench-places-country.ts                  England's size (523,614 records)
 *   node --max-old-space-size=536 scripts/bench-places-country.ts --records 1000000
 *   node --max-old-space-size=536 scripts/bench-places-country.ts --records 60000 --shared 8000 --own 2000
 *
 * Nothing is fetched. Unlike scripts/bench-places-pack.ts (imported CSV files of one kind,
 * spread evenly), the places here are shaped as England's are (test/fixtures/layers/
 * country-like.ts): in towns, of every kind, rights of way with their numbers, shops with
 * brands and postcodes, some naming their Wikidata item. A throwaway server holds, as the
 * Pi did, an older and smaller country's set sharing `--shared` of the large set's objects
 * (the United Kingdom's, 89,326 with England's 72,900), and the Food Standards Agency's
 * shops for the same country (installed as a finished download is) and a council's list of
 * hospitals and stations (imported); the large set is read from its file the way a country
 * file is (`layers.readCountryFile`), then a set of Wikidata's nuclear sites is installed;
 * with `--update` the large set is read again, replacing itself; then the large set is
 * removed, and the rest after it.
 *
 * A timer ticks every 5 ms; every gap of more than `--over` ms (default 200) is a stretch in
 * which the thread answered nothing, listed with the steps it fell in and this thread's own
 * working time in it. Each step of the store is timed by wrapping it. The heap and the
 * process's resident memory are sampled at each tick; the most of each is reported.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { writeCountryPbf, writeFsaAnswer, writeImportCsv, writeWikidataNuclear } from "../apps/server/test/fixtures/layers/country-like.ts";
import { importCsv, installDownloaded, readCountrySet, removeSet, storageRoot } from "../apps/server/test/fixtures/layers/country-sets.ts";
import { createTestApp } from "../apps/server/test/helpers.ts";

const { values: options } = parseArgs({
  options: {
    records: { type: "string", default: "523614" },
    shared: { type: "string", default: "72900" },
    own: { type: "string", default: "16426" },
    over: { type: "string", default: "200" },
    dir: { type: "string" },
    json: { type: "string" },
    "skip-removal": { type: "boolean", default: false },
    update: { type: "boolean", default: false },
  },
});
const RECORDS = Number(options.records);
const SHARED = Math.min(Number(options.shared), RECORDS);
const OWN = Number(options.own);
const OVER = Number(options.over);

const own = !options.dir;
const dir = options.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "outpost-bench-country-"));
const app = await createTestApp({}, dir, { voacapData: false });
const sqlite = app.ctx.sqlite;
const store = app.ctx.services.layers.store;

// ── Steps, timed ────────────────────────────────────────────────────────────

interface Span {
  name: string;
  start: number;
  end: number;
}
const spans: Span[] = [];
let stage = "setup";
const wrapped = store as unknown as Record<string, (...args: unknown[]) => unknown>;
// The steps a set's installation and removal go through (whichever of them this version of the store has).
for (const name of [
  "adopt",
  "publish",
  "findDuplicates",
  "removeRows",
  "removeRowsNow",
  "releaseDuplicates",
  "countsOf",
  "layersOf",
  "readFiguresApart",
]) {
  if (typeof wrapped[name] !== "function") continue;
  const real = wrapped[name]!.bind(store);
  wrapped[name] = (...args: unknown[]) => {
    const start = performance.now();
    const done = (value: unknown) => {
      spans.push({ name: `${stage}: ${name}`, start, end: performance.now() });
      return value;
    };
    const result = real(...args);
    return result instanceof Promise ? result.then(done) : done(result);
  };
}

// ── The probe ───────────────────────────────────────────────────────────────

interface Gap {
  ms: number;
  cpuMs: number;
  at: number;
  stage: string;
}
const gaps: Gap[] = [];
const threadMs = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};
let longestCpu = { ms: 0, stage: "" };
let last = performance.now();
let lastCpu = threadMs();
/** The stage at the last tick: a gap belongs to the work that began before it. */
let lastStage = stage;
let peakHeap = 0;
let peakRss = 0;
const startTicker = () => {
  last = performance.now();
  lastCpu = threadMs();
  return setInterval(tick, 5);
};
const tick = () => {
  const now = performance.now();
  const cpu = threadMs();
  if (now - last > OVER) gaps.push({ ms: now - last, cpuMs: cpu - lastCpu, at: last, stage: lastStage });
  if (cpu - lastCpu > longestCpu.ms) longestCpu = { ms: cpu - lastCpu, stage: lastStage };
  const held = perStage.get(lastStage) ?? { wallMs: 0, workMs: 0 };
  held.wallMs = Math.max(held.wallMs, now - last);
  held.workMs = Math.max(held.workMs, cpu - lastCpu);
  perStage.set(lastStage, held);
  lastStage = stage;
  last = now;
  lastCpu = cpu;
  const memory = process.memoryUsage();
  peakHeap = Math.max(peakHeap, memory.heapUsed);
  peakRss = Math.max(peakRss, memory.rss);
};
/** The longest stretch between two ticks in each stage: by the clock, and of this thread's own work. */
const perStage = new Map<string, { wallMs: number; workMs: number }>();
let ticker: NodeJS.Timeout | undefined;
const delay = monitorEventLoopDelay({ resolution: 10 });

// ── The sets ────────────────────────────────────────────────────────────────

const root = storageRoot(app);
for (const folder of ["country-files", "collections/reference/fsa", "collections/reference/wikidata", "imports"])
  fs.mkdirSync(path.join(root, folder), { recursive: true });
const databaseFile = path.join(app.ctx.config.dataDir, "outpost.db");

/** Each stage's working time: this thread's, and the process's with its workers, which a busy machine does not stretch. */
const work: Record<string, { threadS: number; processS: number }> = {};
async function timed<T>(name: string, run: () => Promise<T>): Promise<T> {
  stage = name;
  const start = performance.now();
  const thread = threadMs();
  const cpu = process.cpuUsage();
  const value = await run();
  spans.push({ name: `${name} (all)`, start, end: performance.now() });
  const used = process.cpuUsage(cpu);
  work[name] = {
    threadS: Number(((threadMs() - thread) / 1000).toFixed(1)),
    processS: Number(((used.user + used.system) / 1e6).toFixed(1)),
  };
  return value;
}

const report: Record<string, unknown> = {
  loadAverage: Number(os.loadavg()[0]!.toFixed(1)),
  records: RECORDS,
  shared: SHARED,
  own: OWN,
  over: OVER,
  heapLimitMB: Math.round((await import("node:v8")).getHeapStatistics().heap_size_limit / 2 ** 20),
};
const duplicatesOf = (id: string) =>
  (
    sqlite.prepare("SELECT count(*) AS n FROM reference_features WHERE collection_id = ? AND duplicate_of IS NOT NULL").get(id) as {
      n: number;
    }
  ).n;
try {
  const objects = {
    older: writeCountryPbf(path.join(root, "country-files/older.osm.pbf"), [
      { seed: 1, first: RECORDS - SHARED, count: SHARED },
      { seed: 2, first: 0, count: OWN },
    ]),
    large: writeCountryPbf(path.join(root, "country-files/large.osm.pbf"), [{ seed: 1, first: 0, count: RECORDS }]),
    shops: writeFsaAnswer(path.join(root, "collections/reference/fsa/shops.json"), 1, RECORDS),
    nuclear: writeWikidataNuclear(path.join(root, "collections/reference/wikidata/nuclear.json"), 1, 400),
    council: writeImportCsv(path.join(root, "imports/council.csv"), 1, RECORDS),
  };
  report.objects = objects;
  report.fileMB = fs.statSync(path.join(root, "country-files/large.osm.pbf")).size / 1e6;
  ticker = startTicker();
  delay.enable();

  const older = await timed("install older set", () => readCountrySet(app, "country-files/older.osm.pbf", "older", "Older set"));
  const shops = await timed("install shops", () => installDownloaded(app, "fsa", "food", "collections/reference/fsa/shops.json", "Shops"));
  const council = await timed("install council list", () => importCsv(app, "imports/council.csv", "Council list"));
  const large = await timed("install large set", () => readCountrySet(app, "country-files/large.osm.pbf", "large", "Large set"));
  const nuclear = await timed("install nuclear sites", () =>
    installDownloaded(app, "wikidata", "nuclear", "collections/reference/wikidata/nuclear.json", "Nuclear sites"),
  );
  const installedSeconds = (name: string) =>
    (spans.find((span) => span.name === `${name} (all)`)!.end - spans.find((span) => span.name === `${name} (all)`)!.start) / 1000;
  report.installed = {
    olderS: installedSeconds("install older set"),
    shopsS: installedSeconds("install shops"),
    councilS: installedSeconds("install council list"),
    largeS: installedSeconds("install large set"),
    nuclearS: installedSeconds("install nuclear sites"),
    largeRecords: large.records,
    duplicates: {
      older: duplicatesOf(older.id),
      shops: duplicatesOf(shops),
      council: duplicatesOf(council),
      large: duplicatesOf(large.id),
      nuclear: duplicatesOf(nuclear),
    },
  };
  report.databaseMB = fs.statSync(databaseFile).size / 1e6;
  if (options.update) {
    const updated = await timed("update large set", () => readCountrySet(app, "country-files/large.osm.pbf", "large", "Large set"));
    report.updatedS = installedSeconds("update large set");
    large.id = updated.id;
  }
  if (!options["skip-removal"]) {
    for (const [name, id] of [
      ["remove large set", large.id],
      ["remove nuclear sites", nuclear],
      ["remove shops", shops],
      ["remove council list", council],
      ["remove older set", older.id],
    ] as const)
      await timed(name, () => removeSet(app, id));
    report.removed = Object.fromEntries(
      ["remove large set", "remove nuclear sites", "remove shops", "remove council list", "remove older set"].map((name) => [
        name,
        installedSeconds(name),
      ]),
    );
  }
  stage = "done";
} finally {
  if (ticker) clearInterval(ticker);
  delay.disable();
  await app.close();
  if (own) fs.rmSync(dir, { recursive: true, force: true });
}

// ── What it found ───────────────────────────────────────────────────────────

const within = (gap: Gap) =>
  spans
    .filter((span) => span.start <= gap.at + gap.ms && span.end >= gap.at && !span.name.endsWith("(all)"))
    .map((span) => span.name)
    .filter((name, index, all) => all.indexOf(name) === index);
Object.assign(report, {
  longestGapMs: Math.round(delay.max / 1e6),
  longestWorkMs: Math.round(longestCpu.ms),
  longestWorkIn: longestCpu.stage,
  peakHeapMB: Math.round(peakHeap / 2 ** 20),
  peakRssMB: Math.round(peakRss / 2 ** 20),
  work,
  longestByStage: Object.fromEntries(
    [...perStage].map(([name, held]) => [name, { wallMs: Math.round(held.wallMs), workMs: Math.round(held.workMs) }]),
  ),
});
console.log(JSON.stringify(report, null, 2));
console.log(`\nSteps (ms):`);
const totals = new Map<string, { ms: number; calls: number; longest: number }>();
for (const span of spans) {
  const total = totals.get(span.name) ?? { ms: 0, calls: 0, longest: 0 };
  total.ms += span.end - span.start;
  total.calls += 1;
  total.longest = Math.max(total.longest, span.end - span.start);
  totals.set(span.name, total);
}
for (const [name, total] of totals)
  console.log(`  ${name}: ${total.ms.toFixed(0)} in ${total.calls} call(s), longest ${total.longest.toFixed(0)}`);
console.log(`\nThe thread held for more than ${OVER} ms: ${gaps.length} time(s)`);
for (const gap of gaps.sort((a, b) => b.ms - a.ms).slice(0, 40))
  console.log(
    `  ${gap.ms.toFixed(0)} ms (this thread working ${gap.cpuMs.toFixed(0)} ms) in "${gap.stage}"; steps: ${within(gap).join(", ") || "reading and writing batches"}`,
  );
if (options.json)
  fs.writeFileSync(
    options.json,
    JSON.stringify(
      {
        ...report,
        spans: [...totals].map(([name, total]) => ({ name, ...total })),
        gaps: gaps.map((gap) => ({ ...gap, steps: within(gap) })),
      },
      null,
      2,
    ),
  );
process.exit(0);
